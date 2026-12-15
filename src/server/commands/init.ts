import fs from "node:fs";
import path from "node:path";
import { DEFAULT_CONFIG, landingSettings, normalizeConfig } from "../../config/schema.js";
import { Git } from "../../core/git.js";
import { openDb } from "../../db/open.js";
import { Refusal } from "../errors.js";
import { galaxyPaths } from "../galaxy.js";

export function initGalaxy(repoRoot: string, opts: { force?: boolean; realRoles?: boolean; patchConfig?: (config: any) => void } = {}): { configPath: string; dbFile: string; ships: number; warnings: string[] } {
  const paths = galaxyPaths(repoRoot);
  const configPath = path.join(paths.nexusDir, "config.json");
  if (fs.existsSync(configPath) && !opts.force) throw new Refusal(`already initialized: ${configPath} exists (use --force to overwrite)`);
  fs.mkdirSync(paths.nexusDir, { recursive: true });
  // patchConfig lets callers (tests) start from a non-default config so the roster matches it.
  const initial = structuredClone(DEFAULT_CONFIG);
  if (opts.realRoles) for (const role of Object.values(initial.roles)) role.splice(0, role.length, ...role.filter((provider) => provider !== "fake"));
  opts.patchConfig?.(initial);
  fs.writeFileSync(configPath, JSON.stringify(initial, null, 2) + "\n");
  fs.writeFileSync(path.join(paths.nexusDir, ".gitignore"), "nexus.db*\nworktrees/\nstate/\nserver.json\n");

  if (fs.existsSync(path.join(repoRoot, ".git"))) {
    const exclude = path.join(repoRoot, ".git", "info", "exclude");
    let text = ""; try { text = fs.readFileSync(exclude, "utf8"); } catch { /* none yet */ }
    const lines = text.split(/\r?\n/);
    const additions = [".nexus/worktrees/", "__pycache__/", "*.py[cod]", ".pytest_cache/", ".mypy_cache/", ".ruff_cache/", "*.egg-info/", "node_modules/", ".DS_Store", "Thumbs.db"].filter((line) => !lines.includes(line));
    if (additions.length > 0) {
      const eol = text.includes("\r\n") ? "\r\n" : "\n";
      fs.mkdirSync(path.dirname(exclude), { recursive: true });
      fs.writeFileSync(exclude, text + (text === "" || text.endsWith("\n") ? "" : eol) + additions.join(eol) + eol);
    }
  }

  const config = normalizeConfig(initial);
  let warnings: string[] = [];
  if (fs.existsSync(path.join(repoRoot, ".git"))) {
    try {
      const landing = landingSettings(config);
      if (landing.via === "merge") {
        const git = new Git(repoRoot);
        const current = git.currentBranch();
        if (!git.branchExists(landing.branch) && current !== landing.branch) {
          warnings = [`systems land on '${landing.branch}', and this repository has no such branch${current === null ? "" : ` (it is on '${current}')`}: rename the branch (git branch -m ${landing.branch}) or set landing.branch in .nexus/config.json before the first system`];
        }
      }
    } catch { warnings = []; }
  }
  const db = openDb(paths.dbFile, { stats: config.db.stats });
  try {
    // No fleet is registered up front: a ship is commissioned the first time a job needs one (fleet.* counts are ignored).
    return { configPath, dbFile: paths.dbFile, ships: db.all("ships.all").length, warnings };
  } finally { db.close(); }
}
