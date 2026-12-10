import { execFileSync } from "node:child_process";
import { program } from "../core/programs.js";

/**
 * The hosting service a landing by pull request goes through. One implementation: GitHub's `gh` command, which uses the
 * owner's own login. Every call is one `gh` process started without a shell, with fixed words and values passed as
 * separate arguments (the body goes in on stdin), and only its JSON or its printed URL is read. Tests put a stand-in
 * on the galaxy instead.
 */
export type Hosting = {
  /** null when pull requests can be opened from here, else why not, in words for the owner. */
  available(): string | null;
  // `repo` is where the remote points (its URL): every call names it, so the service never picks another repository
  // of the folder (a fork's parent, a set default).
  openPullRequest(p: { cwd: string; repo: string; base: string; head: string; title: string; body: string }): { number: number; url: string };
  pullRequest(p: { cwd: string; repo: string; number: number }): { state: "open" | "merged" | "closed"; mergeCommit: string | null };
  /** The open pull request for this head branch, if there is one, and the branch it targets. */
  findPullRequest(p: { cwd: string; repo: string; head: string }): { number: number; url: string; base: string | null } | null;
};

const TIMEOUT_MS = 60_000;
const firstLine = (text: string): string => text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";

function failure(error: unknown): string {
  const e = error as NodeJS.ErrnoException & { stderr?: Buffer | string; stdout?: Buffer | string };
  if (e.code === "ENOENT") return "the gh command was not found";
  return firstLine(String(e.stderr ?? "")) || firstLine(String(e.stdout ?? "")) || firstLine(e.message) || "gh failed";
}

function runGh(args: string[], cwd?: string, input?: string): string {
  try {
    return execFileSync(program("gh"), args, { ...(cwd !== undefined ? { cwd } : {}), ...(input !== undefined ? { input } : {}), encoding: "utf8", timeout: TIMEOUT_MS, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  } catch (error) { throw new Error(failure(error)); }
}

/** A pull request's number, read from the URL `gh` prints or returns. */
function numberOf(url: string): number {
  const n = Number(/\/pull\/(\d+)(?:[/?#].*)?$/.exec(url.trim())?.[1]);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`gh did not name a pull request: ${firstLine(url).slice(0, 200)}`);
  return n;
}

/** A hosting service that refuses everything, with one reason: what a test's galaxy gets, so no test reaches the real one. */
export function refusingHosting(why: string): Hosting {
  const refuse = (): never => { throw new Error(why); };
  return { available: () => why, openPullRequest: refuse, pullRequest: refuse, findPullRequest: refuse };
}

/** `run` is the one place a process is started; a test passes its own to pin the arguments and the parsing. */
/** A remote's URL as `gh --repo` takes it: a hosted repository, never something that could read as an option or a local path. */
function repoOf(url: string): string {
  const repo = url.trim();
  if (!/^(https:\/\/|ssh:\/\/|git@)[A-Za-z0-9][A-Za-z0-9@:/._~-]*$/.test(repo)) throw new Error(`the remote does not point at a hosted repository (${firstLine(repo).slice(0, 120)})`);
  return repo;
}
const PR_URL = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._~/-]+\/pull\/\d+$/;

export function ghHosting(run: (args: string[], cwd?: string, input?: string) => string = runGh): Hosting {
  const gh = run;
  return {
    available() {
      try { gh(["auth", "status"]); return null; }
      catch (error) { return (error as Error).message; }
    },
    openPullRequest({ cwd, repo, base, head, title, body }) {
      const out = gh(["pr", "create", "--repo", repoOf(repo), "--base", base, "--head", head, "--title", title, "--body-file", "-"], cwd, body);
      const url = out.split(/\r?\n/).map((line) => line.trim()).filter((line) => PR_URL.test(line)).at(-1);
      if (!url) throw new Error(`gh did not name a pull request: ${firstLine(out).slice(0, 200)}`);
      return { number: numberOf(url), url };
    },
    pullRequest({ cwd, repo, number }) {
      const got = JSON.parse(gh(["pr", "view", String(number), "--repo", repoOf(repo), "--json", "state,mergeCommit"], cwd)) as { state?: unknown; mergeCommit?: { oid?: unknown } | null };
      const state = got.state === "MERGED" ? "merged" : got.state === "CLOSED" ? "closed" : got.state === "OPEN" ? "open" : null;
      if (state === null) throw new Error(`gh gave an unknown state for pull request ${number}`);
      const oid = got.mergeCommit?.oid;
      return { state, mergeCommit: typeof oid === "string" && /^[0-9a-f]{7,64}$/.test(oid) ? oid : null };
    },
    findPullRequest({ cwd, repo, head }) {
      const got = JSON.parse(gh(["pr", "list", "--repo", repoOf(repo), "--head", head, "--state", "open", "--json", "number,url,baseRefName", "--limit", "1"], cwd)) as { number?: unknown; url?: unknown; baseRefName?: unknown }[];
      const first = Array.isArray(got) ? got[0] : undefined;
      if (!first) return null;
      if (typeof first.url !== "string" || !PR_URL.test(first.url) || numberOf(first.url) !== first.number) throw new Error("gh named a pull request this server cannot read");
      return { number: first.number, url: first.url, base: typeof first.baseRefName === "string" ? first.baseRefName : null };
    },
  };
}
