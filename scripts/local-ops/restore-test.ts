// Prove a Paperclip backup can actually be restored.
//
// Restores a backup into a fresh scratch database on the same Postgres server
// (never touches the live `paperclip` database), compares row counts of key
// tables with the live database, then drops the scratch database.
//
// Usage (from the repo root):
//   server/node_modules/.bin/tsx scripts/local-ops/restore-test.ts [file] [--keep]
//
//   file    a *.sql.gz from data/backups, or an encrypted *.tar.gz.enc made by
//           offsite-backup.sh (decrypted with the Keychain passphrase).
//           Default: the newest *.sql.gz in ~/.paperclip/instances/default/data/backups
//   --keep  keep the scratch database for inspection (it is named in the output)
//
// Env: DATABASE_URL (default: the embedded database at 127.0.0.1:54329)
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import postgres from "../../packages/db/node_modules/postgres/src/index.js";
import { runDatabaseRestore } from "../../packages/db/src/backup-lib.ts";

const TABLES = ["companies", "agents", "projects", "issues", "issue_comments", "heartbeat_runs", "cost_events", "company_secrets", "plugins", "plugin_config"];

const argv = process.argv.slice(2);
const keep = argv.includes("--keep");
const fileArg = argv.find((a) => !a.startsWith("--"));
const liveUrl = process.env.DATABASE_URL ?? "postgres://paperclip:paperclip@127.0.0.1:54329/paperclip";
const backupDir = path.join(os.homedir(), ".paperclip/instances/default/data/backups");

function newestBackup(): string {
  const files = readdirSync(backupDir).filter((f) => f.endsWith(".sql.gz"))
    .map((f) => path.join(backupDir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!files[0]) throw new Error(`No *.sql.gz in ${backupDir}`);
  return files[0];
}

function decryptOffsite(file: string, workDir: string): string {
  const passphrase = process.env.PAPERCLIP_OFFSITE_PASSPHRASE
    ?? execFileSync("security", ["find-generic-password", "-a", os.userInfo().username, "-s", "paperclip-offsite-backup", "-w"], { encoding: "utf8" }).trim();
  const result = spawnSync("/bin/sh", ["-c", 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:PP -in "$1" | tar -xzf - -C "$2"', "sh", file, workDir], {
    env: { ...process.env, PP: passphrase },
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`Decrypt failed: ${result.stderr}`);
  const dbDir = path.join(workDir, "db");
  const sqlGz = readdirSync(dbDir).find((f) => f.endsWith(".sql.gz"));
  if (!sqlGz) throw new Error("Encrypted bundle has no db/*.sql.gz");
  for (const key of ["master.key"]) {
    try { statSync(path.join(workDir, "instance/secrets", key)); } catch { throw new Error(`Bundle is missing instance/secrets/${key}`); }
  }
  console.log("Bundle decrypted; contains db backup and instance/secrets/master.key");
  return path.join(dbDir, sqlGz);
}

async function counts(url: string): Promise<Record<string, number | null>> {
  const sql = postgres(url, { max: 1, connect_timeout: 5 });
  try {
    const out: Record<string, number | null> = {};
    for (const t of TABLES) {
      try { out[t] = (await sql.unsafe(`select count(*)::int as n from "${t}"`))[0].n; } catch { out[t] = null; }
    }
    return out;
  } finally {
    await sql.end();
  }
}

const workDir = mkdtempSync(path.join(os.tmpdir(), "paperclip-restore-"));
const scratchDb = `paperclip_restore_check_${Date.now()}`;
const scratchUrl = (() => { const u = new URL(liveUrl); u.pathname = `/${scratchDb}`; return u.toString(); })();
const admin = postgres(liveUrl, { max: 1, connect_timeout: 5 });
let created = false;
let ok = false;
try {
  const input = fileArg ? path.resolve(fileArg) : newestBackup();
  const backupFile = input.endsWith(".enc") ? decryptOffsite(input, workDir) : input;
  console.log(`Backup:  ${backupFile}`);
  console.log(`Scratch: ${scratchDb}`);

  await admin.unsafe(`create database "${scratchDb}"`);
  created = true;
  const started = Date.now();
  await runDatabaseRestore({ connectionString: scratchUrl, backupFile });
  console.log(`Restored in ${((Date.now() - started) / 1000).toFixed(1)}s`);

  const [restored, live] = await Promise.all([counts(scratchUrl), counts(liveUrl)]);
  console.log("\ntable               restored     live");
  for (const t of TABLES) console.log(`${t.padEnd(18)} ${String(restored[t] ?? "-").padStart(9)} ${String(live[t] ?? "-").padStart(8)}`);
  const empty = ["companies", "agents", "issues"].filter((t) => !restored[t]);
  if (empty.length) throw new Error(`Restored database has no rows in: ${empty.join(", ")}`);
  ok = true;
  console.log("\nRESTORE TEST PASSED (live counts may be slightly higher: they include work after the backup)");
} finally {
  if (created && !keep) {
    await admin.unsafe(`drop database if exists "${scratchDb}" with (force)`);
  } else if (created) {
    console.log(`Kept scratch database: ${scratchDb} (drop it with: drop database "${scratchDb}")`);
  }
  await admin.end();
  rmSync(workDir, { recursive: true, force: true });
  if (!ok) process.exitCode = 1;
}
