#!/usr/bin/env node
// Export Paperclip data to CSV files (UTF-8 with BOM, so Excel shows
// Vietnamese correctly). Read-only: runs inside a READ ONLY transaction.
//
// Usage:
//   node scripts/local-ops/export-csv.mjs [--company FIN] [--out <dir>] [--since 2026-11-01]
//
//   --company  company issue prefix (FIN) or id; default: all companies
//   --out      output folder; default ~/Documents/paperclip-exports/<timestamp>
//   --since    only rows created on/after this date (issues, comments, runs, costs)
//
// Env: DATABASE_URL (default: the embedded database at 127.0.0.1:54329)
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const requireFromDb = createRequire(path.join(repoRoot, "packages/db/package.json"));
const postgres = (await import(requireFromDb.resolve("postgres"))).default;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    out[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
const outDir = path.resolve(args.out ?? path.join(os.homedir(), "Documents", "paperclip-exports", stamp));
const since = args.since ? new Date(args.since) : new Date(0);
if (Number.isNaN(since.getTime())) throw new Error(`Invalid --since: ${args.since}`);

const databaseUrl = process.env.DATABASE_URL ?? "postgres://paperclip:paperclip@127.0.0.1:54329/paperclip";
const sql = postgres(databaseUrl, { max: 1, connect_timeout: 5 });

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const s = value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function writeCsv(name, rows) {
  const file = path.join(outDir, `${name}.csv`);
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(","))];
  writeFileSync(file, "﻿" + lines.join("\r\n") + "\r\n", "utf8");
  console.log(`  ${name}.csv  ${rows.length} rows`);
}

try {
  mkdirSync(outDir, { recursive: true });
  await sql.begin("read only", async (tx) => {
    const companies = await tx`
      select id, name, issue_prefix, status, budget_monthly_cents, spent_monthly_cents, created_at
      from companies order by created_at`;
    const selected = args.company
      ? companies.filter((c) => c.id === args.company || c.issue_prefix?.toLowerCase() === String(args.company).toLowerCase())
      : companies;
    if (selected.length === 0) throw new Error(`Company not found: ${args.company}. Known: ${companies.map((c) => c.issue_prefix).join(", ")}`);
    const ids = selected.map((c) => c.id);
    console.log(`Exporting ${selected.map((c) => `${c.name} (${c.issue_prefix})`).join(", ")} → ${outDir}`);

    writeCsv("companies", selected);
    writeCsv("agents", await tx`
      select a.id, c.issue_prefix as company, a.name, a.role, a.title, a.status, a.adapter_type,
             a.budget_monthly_cents, a.spent_monthly_cents, a.last_heartbeat_at, a.created_at
      from agents a join companies c on c.id = a.company_id
      where a.company_id = any(${ids}) order by c.issue_prefix, a.name`);
    writeCsv("projects", await tx`
      select p.id, c.issue_prefix as company, p.name, p.status, p.description, la.name as lead_agent,
             p.target_date, p.archived_at, p.created_at
      from projects p join companies c on c.id = p.company_id
      left join agents la on la.id = p.lead_agent_id
      where p.company_id = any(${ids}) order by c.issue_prefix, p.name`);
    writeCsv("issues", await tx`
      select i.identifier, c.issue_prefix as company, i.title, i.status, i.priority, p.name as project,
             aa.name as assignee_agent, i.assignee_user_id, parent.identifier as parent,
             i.created_at, i.started_at, i.completed_at, i.cancelled_at, i.updated_at, i.description, i.id
      from issues i join companies c on c.id = i.company_id
      left join projects p on p.id = i.project_id
      left join agents aa on aa.id = i.assignee_agent_id
      left join issues parent on parent.id = i.parent_id
      where i.company_id = any(${ids}) and i.hidden_at is null and i.created_at >= ${since}
      order by i.created_at`);
    writeCsv("comments", await tx`
      select i.identifier as issue, i.title as issue_title, ic.author_type,
             coalesce(a.name, ic.author_user_id) as author, ic.created_at, ic.body, ic.id
      from issue_comments ic join issues i on i.id = ic.issue_id
      left join agents a on a.id = ic.author_agent_id
      where ic.company_id = any(${ids}) and ic.deleted_at is null and ic.created_at >= ${since}
      order by ic.created_at`);
    writeCsv("runs", await tx`
      select r.id, a.name as agent, r.invocation_source, r.status, r.started_at, r.finished_at,
             extract(epoch from (r.finished_at - r.started_at))::int as duration_seconds,
             i.identifier as issue, r.error_code, r.error,
             (r.usage_json->>'model') as model, (r.usage_json->>'inputTokens')::bigint as input_tokens,
             (r.usage_json->>'outputTokens')::bigint as output_tokens
      from heartbeat_runs r join agents a on a.id = r.agent_id
      left join issues i on i.id::text = (r.context_snapshot->>'issueId')
      where r.company_id = any(${ids}) and r.created_at >= ${since}
      order by r.created_at`);
    writeCsv("costs", await tx`
      select ce.occurred_at, a.name as agent, i.identifier as issue, p.name as project, ce.provider, ce.model,
             ce.input_tokens, ce.cached_input_tokens, ce.output_tokens, ce.cost_cents, ce.cost_status, ce.billing_type
      from cost_events ce left join agents a on a.id = ce.agent_id
      left join issues i on i.id = ce.issue_id
      left join projects p on p.id = ce.project_id
      where ce.company_id = any(${ids}) and ce.occurred_at >= ${since}
      order by ce.occurred_at`);
  });
  console.log("Done.");
} finally {
  await sql.end();
}
