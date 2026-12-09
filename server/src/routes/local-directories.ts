import { Router } from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import { loadConfig } from "../config.js";
import { instanceSettingsService } from "../services/instance-settings.js";
import { badRequest, forbidden } from "../errors.js";
import { assertBoard } from "./authz.js";

/**
 * Local folder browsing for the "Add local folder" picker in the project
 * dialogs. The server is the only side that can see the host filesystem, so
 * the picker needs an endpoint; it stays deliberately narrow:
 *
 *  - board actors only (an agent must never enumerate the host filesystem),
 *  - `local_trusted` deployments only, where the browser and the server are
 *    the same trusted machine,
 *  - never on managed-sandbox-only instances, which refuse local `cwd`
 *    workspaces anyway (see assertNoManagedSandboxWorkspacePath).
 *
 * Only directory names are returned: never file contents, never file names.
 */

const MAX_ENTRIES = 500;

const querySchema = z.object({
  path: z.string().max(4096).optional(),
  showHidden: z.enum(["true", "false"]).optional(),
});

export interface LocalDirectoryEntry {
  name: string;
  path: string;
  isGitRepository: boolean;
}

export interface LocalDirectoryListing {
  path: string;
  parent: string | null;
  home: string;
  isGitRepository: boolean;
  truncated: boolean;
  directories: LocalDirectoryEntry[];
}

async function isGitRepository(directory: string): Promise<boolean> {
  try {
    // A worktree checkout keeps `.git` as a file, so existence is the test.
    await fs.stat(path.join(directory, ".git"));
    return true;
  } catch {
    return false;
  }
}

function expandHome(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

export function localDirectoryRoutes(db: Db) {
  const router = Router();
  const instanceSettings = instanceSettingsService(db);

  router.get("/local-directories", async (req, res) => {
    assertBoard(req);
    if (loadConfig().deploymentMode !== "local_trusted") {
      throw forbidden("Local folders can only be browsed on a local trusted instance.");
    }
    if ((await instanceSettings.getExperimental()).enableManagedSandboxOnly === true) {
      throw forbidden(
        "This instance runs agents only in the platform-managed environment; local folders are not configurable.",
      );
    }

    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) throw badRequest("Invalid local directory query", parsed.error.flatten());

    const requested = parsed.data.path?.trim();
    const target = requested ? path.resolve(expandHome(requested)) : os.homedir();
    if (!path.isAbsolute(target)) throw badRequest("Local folder path must be an absolute path.");

    let stats;
    try {
      stats = await fs.stat(target);
    } catch {
      throw badRequest(`No such folder: ${target}`);
    }
    if (!stats.isDirectory()) throw badRequest(`Not a folder: ${target}`);

    let entries;
    try {
      entries = await fs.readdir(target, { withFileTypes: true });
    } catch {
      throw forbidden(`Folder is not readable: ${target}`);
    }

    const showHidden = parsed.data.showHidden === "true";
    const candidates = [];
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (!showHidden && entry.name.startsWith(".")) continue;
      candidates.push(entry);
    }
    candidates.sort((a, b) => a.name.localeCompare(b.name));

    const directories: LocalDirectoryEntry[] = [];
    for (const entry of candidates.slice(0, MAX_ENTRIES)) {
      const child = path.join(target, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          if (!(await fs.stat(child)).isDirectory()) continue;
        } catch {
          continue;
        }
      }
      directories.push({ name: entry.name, path: child, isGitRepository: await isGitRepository(child) });
    }

    const parent = path.dirname(target);
    const listing: LocalDirectoryListing = {
      path: target,
      parent: parent === target ? null : parent,
      home: os.homedir(),
      isGitRepository: await isGitRepository(target),
      truncated: candidates.length > MAX_ENTRIES,
      directories,
    };
    res.json(listing);
  });

  return router;
}
