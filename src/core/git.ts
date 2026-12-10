// The only module allowed to run git. Every command goes through refuse(),
// including the ones this class issues itself.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { program } from "./programs.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { normalizePath } from "../validate/match.js";

export class GitRefusal extends Error {
  constructor(public readonly args: string[], public readonly reason: string) {
    super(`git refusal: ${reason} (${args.join(" ")})`);
  }
}
export type GitLog = (entry: { args: string[]; cwd: string; ms: number; ok: boolean; stderr?: string }) => void;

// The log for the async context a git command is issued in: each voyage scopes its own, so overlapping voyages
// never see each other's commands.
const gitLogContext = new AsyncLocalStorage<GitLog | undefined>();
/** Run `fn` (sync or async) with `log` receiving every git command issued inside it. */
export function withGitLog<T>(log: GitLog, fn: () => T): T { return gitLogContext.run(log, fn); }
/** Run `fn` with no context log, even inside an enclosing withGitLog. */
export function withoutGitLog<T>(fn: () => T): T { return gitLogContext.run(undefined, fn); }

const OWNED_BRANCH = /^(nexus|system)\//;
const EXCLUDE_LINE = ".nexus/worktrees/";
/** A branch or a remote as it may stand on a git command line: never an option, a refspec or a range. */
const PLAIN_NAME = /^[A-Za-z0-9][\w./-]*$/;
const plainName = (name: string): boolean => PLAIN_NAME.test(name) && !name.includes("..") && !name.endsWith("/") && !name.endsWith(".lock");
/** The two things this module does that it otherwise never does, each allowed for one exact command. */
type Exception = "land" | "push";
// Subcommands that write to a working tree.
const TREE_WRITERS = /^(checkout|switch|reset|stash|rebase|commit|merge|clean)$/;
// Inherited variables that would point git at some other repository, index or object store than the cwd's.
const REDIRECT_ENV = new Set(["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CEILING_DIRECTORIES"]);

export type ConflictKind = "both_modified" | "both_added" | "deleted_by_us" | "deleted_by_them" | "other";
export type Conflict = { path: string; kind: ConflictKind };
const CONFLICT_KINDS: Record<string, ConflictKind> = { UU: "both_modified", AA: "both_added", DU: "deleted_by_us", UD: "deleted_by_them", DD: "other", AU: "other", UA: "other" };
// `git status --porcelain=v1 -z` record stream -> the unmerged entries. NUL-separated, so a path with a space or a quote
// arrives as it is.
function conflictsZ(out: string): Conflict[] {
  const conflicts: Conflict[] = []; const tokens = out.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!; if (token.length < 4) continue;
    const code = token.slice(0, 2);
    if (code[0] === "R" || code[0] === "C") { i++; continue; }   // a rename or copy carries its old path as the next field
    const kind = Object.hasOwn(CONFLICT_KINDS, code) ? CONFLICT_KINDS[code] : undefined;
    if (kind) conflicts.push({ path: normalizePath(token.slice(3)), kind });
  }
  return conflicts.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// `git status --porcelain -z` record stream -> every path named (renames/copies
// contribute both sides; the original path is its own NUL-terminated field).
function statusPathsZ(out: string): string[] {
  const tokens = out.split("\0");
  const paths: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    paths.push(normalizePath(entry.slice(3)));
    if (/[RC]/.test(entry.slice(0, 2)) && tokens[i + 1]) paths.push(normalizePath(tokens[++i]!));
  }
  return paths;
}

// `git diff --name-status -z` record stream: status NUL path NUL, plus a second
// path field for R/C records.
function diffPathsZ(out: string): string[] {
  const tokens = out.split("\0");
  const paths: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i++];
    if (!status) continue;
    const first = tokens[i++];
    if (first) paths.push(normalizePath(first));
    if (/^[RC]/.test(status)) {
      const second = tokens[i++];
      if (second) paths.push(normalizePath(second));
    }
  }
  return paths;
}

// First positional argument, skipping flags and the values of flags that take one.
function firstPositional(args: string[], valueFlags: string[] = []): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (valueFlags.includes(a)) { i++; continue; }
    if (!a.startsWith("-")) return a;
  }
  return undefined;
}

/**
 * Resolve symlinks and Windows 8.3 short names (realpathSync.native expands them; plain realpathSync does not) so paths
 * compare equal to what git prints. A not-yet-existing path is resolved via its deepest existing ancestor.
 */
export function realPath(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  for (let cur = abs; ; ) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch {}
    try { return path.join(fs.realpathSync(cur), ...rest); } catch {}
    const parent = path.dirname(cur);
    if (parent === cur) return abs;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
}

export class Git {
  private readonly wtRoot: string;
  private readonly ceiling: string;
  public readonly repoRoot: string;
  constructor(repoRoot: string, private readonly opts: { log?: GitLog } = {}) {
    this.repoRoot = realPath(path.resolve(repoRoot));
    this.wtRoot = this.canon(path.join(this.repoRoot, ".nexus", "worktrees"));
    this.ceiling = path.join(this.repoRoot, ".nexus", "worktrees");
  }
  /**
   * The child env: process.env minus every repo-redirecting GIT_* variable (case-insensitive, for Windows), plus a
   * discovery ceiling at .nexus/worktrees so a plain directory there can never resolve to the human's repository.
   * The ceiling stops git from walking up INTO .nexus/worktrees; a registered worktree is found at its own .git file,
   * and commands run at the repo root itself are unaffected.
   */
  static childEnv(ceiling: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(base)) if (!REDIRECT_ENV.has(k.toUpperCase())) env[k] = v;
    env["GIT_CEILING_DIRECTORIES"] = ceiling;
    return env;
  }
  canon(p: string): string {
    const abs = normalizePath(realPath(path.resolve(this.repoRoot, p))).replace(/\/+$/, "");
    return process.platform === "win32" ? abs.toLowerCase() : abs;
  }
  // The human's tree is the repo root and everything under it except the nexus worktrees.
  private isMainTree(cwd: string): boolean {
    const c = this.canon(cwd), root = this.canon(this.repoRoot);
    return (c === root || c.startsWith(root + "/")) && !this.underWorktrees(cwd);
  }
  private underWorktrees(p: string): boolean { return this.canon(p).startsWith(this.wtRoot + "/"); }

  private refuse(args: string[], cwd: string, exception?: Exception): void {
    // Skip leading global `-c key=value` pairs to find the real subcommand.
    let i = 0;
    while (args[i] === "-c") i += 2;
    const cmd = args[i];
    if (cmd === undefined || cmd.startsWith("-")) throw new GitRefusal(args, "global git options (-C, --git-dir, --no-pager, ...) are not allowed");
    const rest = args.slice(i + 1);
    // Two exceptions, reached only through pushBranch and landFastForward, each for one exact shape of command: one
    // branch pushed to itself and nothing with it, and a fast-forward-only merge of one commit at the repository's
    // root that never stashes the owner's changes out of its way and never replaces a file they have ignored. The
    // owner's own hooks run as they have set them up (pre-push, post-merge), as for any push or merge of theirs.
    const pushing = exception === "push" && i === 0 && args.length === 4 && args[1] === "--no-follow-tags" && plainName(args[2]!) && /^refs\/heads\/([^:+]+):refs\/heads\/\1$/.test(args[3]!);
    if (cmd === "push" && !pushing) throw new GitRefusal(args, "nothing is ever pushed");
    const landing = exception === "land" && i === 0 && args.length === 5 && cmd === "merge" && args[1] === "--ff-only" && args[2] === "--no-autostash" && args[3] === "--no-overwrite-ignore" && /^[0-9a-f]{40,64}$/.test(args[4]!) && this.canon(cwd) === this.canon(this.repoRoot);
    if (TREE_WRITERS.test(cmd ?? "") && this.isMainTree(cwd) && !landing) {
      throw new GitRefusal(args, "the human's working tree is never written to");
    }
    // Judge the repository git will resolve to, not the path string: under .nexus/worktrees a tree- or index-writer
    // runs only inside a registered worktree (a leftover plain directory there is not one).
    if ((TREE_WRITERS.test(cmd ?? "") || cmd === "add") && this.underWorktrees(cwd) && !this.registeredWorktreeOf(cwd)) {
      throw new GitRefusal(args, `${cwd} is not a registered nexus worktree`);
    }
    if (cmd === "branch" && rest.some((a) => a === "--delete" || /^-[a-zA-Z]*[dD]/.test(a))) {
      const names = rest.filter((a) => !a.startsWith("-"));
      if (names.length === 0 || !names.every((n) => OWNED_BRANCH.test(n))) throw new GitRefusal(args, "only nexus/* and system/* branches may be deleted");
    }
    if (cmd === "worktree" && rest[0] === "remove") {
      const dir = firstPositional(rest.slice(1));
      if (!dir || !this.underWorktrees(path.resolve(cwd, dir))) throw new GitRefusal(args, "only worktrees under .nexus/worktrees may be removed");
    }
    if (cmd === "worktree" && rest[0] === "add") {
      const dir = firstPositional(rest.slice(1), ["-b", "-B", "--reason"]);
      if (!dir || !this.underWorktrees(path.resolve(cwd, dir))) throw new GitRefusal(args, "worktrees are created only under .nexus/worktrees");
    }
  }

  /** The registered worktree that contains `p` (itself or an ancestor under .nexus/worktrees), if any. */
  private registeredWorktreeOf(p: string): string | undefined {
    const list = new Set(this.worktreeList());
    for (let c = this.canon(p); c.startsWith(this.wtRoot + "/"); c = c.slice(0, c.lastIndexOf("/"))) {
      if (list.has(c)) return c;
    }
    return undefined;
  }

  private emit(entry: Parameters<GitLog>[0]): void {
    gitLogContext.getStore()?.(entry);
    this.opts.log?.(entry);
  }

  runRaw(args: string[], o: { cwd?: string } = {}): string { return this.#exec(args, o.cwd ?? this.repoRoot); }
  /** Private in the running program too, not only to the compiler: nothing outside this class can name an exception. */
  #exec(args: string[], cwd: string, exception?: Exception): string {
    this.refuse(args, cwd, exception);
    const t0 = performance.now();
    try {
      const out = execFileSync(program("git"), ["-c", "core.quotepath=false", "-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: Git.childEnv(this.ceiling), maxBuffer: 512 * 1024 * 1024 });
      this.emit({ args, cwd, ms: performance.now() - t0, ok: true });
      return out;
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      this.emit({ args, cwd, ms: performance.now() - t0, ok: false, ...(e.stderr ? { stderr: e.stderr } : {}) });
      throw new Error(`git ${args.join(" ")} failed: ${(e.stderr || e.message).trim()}`);
    }
  }
  run(args: string[], o: { cwd?: string } = {}): string { return this.runRaw(args, o).trimEnd(); }

  revParse(ref: string, cwd?: string): string { return this.run(["rev-parse", "--verify", `${ref}^{commit}`], cwd === undefined ? {} : { cwd }); }
  headSha(cwd?: string): string { return this.revParse("HEAD", cwd); }
  branchExists(name: string): boolean { return this.run(["branch", "--list", name]) !== ""; }
  createBranch(name: string, fromSha: string): void { this.run(["branch", name, fromSha]); }
  deleteBranch(name: string, o: { force?: boolean } = {}): boolean {
    if (!OWNED_BRANCH.test(name)) throw new GitRefusal(["branch", "-D", name], "only nexus/* and system/* branches may be deleted");
    try { this.run(["branch", o.force ? "-D" : "-d", name]); return true; } catch { return false; }
  }
  isAncestor(sha: string, ref: string): boolean {
    try { this.run(["merge-base", "--is-ancestor", sha, ref]); return true; } catch { return false; }
  }
  worktreeList(): string[] {
    return this.run(["worktree", "list", "--porcelain"]).split(/\r?\n/)
      .filter((l) => l.startsWith("worktree ")).map((l) => this.canon(l.slice("worktree ".length)));
  }

  private ensureExcluded(): void {
    const excl = path.join(this.repoRoot, ".git", "info", "exclude");
    let text = "";
    try { text = fs.readFileSync(excl, "utf8"); } catch {}
    if (!text.split(/\r?\n/).includes(EXCLUDE_LINE)) {
      fs.mkdirSync(path.dirname(excl), { recursive: true });
      fs.writeFileSync(excl, text + (text === "" || text.endsWith("\n") ? "" : "\n") + EXCLUDE_LINE + "\n");
    }
  }
  // An empty, unregistered directory at a worktree path is a leftover shell
  // (Windows `git worktree remove` leaves the folder behind). Delete it.
  private clearEmptyShell(dir: string): boolean {
    let entries: string[];
    try { entries = fs.readdirSync(dir); } catch { return false; }
    if (entries.length || this.worktreeList().includes(this.canon(dir))) return false;
    fs.rmdirSync(dir);
    return true;
  }

  worktreeAdd(dir: string, branch: string, fromSha: string): void {
    if (!this.underWorktrees(dir)) throw new GitRefusal(["worktree", "add", dir], "worktrees are created only under .nexus/worktrees");
    this.clearEmptyShell(dir);
    if (this.worktreeList().includes(this.canon(dir))) {
      if (fs.existsSync(dir)) return; // check-before-act: already there
      this.run(["worktree", "prune"]); // registered but the checkout is gone: re-create it below
    }
    if (fs.existsSync(dir)) throw new Error(`worktree path exists but is not registered: ${dir}`);
    this.ensureExcluded();
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    if (this.branchExists(branch)) this.run(["worktree", "add", dir, branch]);
    else this.run(["worktree", "add", dir, "-b", branch, fromSha]);
  }
  worktreeRemove(dir: string, o: { force?: boolean } = {}): void {
    if (!this.underWorktrees(dir)) throw new GitRefusal(["worktree", "remove", dir], "only worktrees under .nexus/worktrees may be removed");
    const registered = this.worktreeList().includes(this.canon(dir));
    if (registered && fs.existsSync(dir)) {
      // On Windows, while some process holds the folder, git unregisters the worktree, cannot delete the folder and
      // fails. The worktree is gone as far as git goes, which is what the caller asked for: only a worktree git still
      // lists is an error.
      try { this.run(["worktree", "remove", ...(o.force ? ["--force"] : []), dir]); }
      catch (err) { if (this.worktreeList().includes(this.canon(dir))) throw err; }
    } else if (registered) this.run(["worktree", "prune"]);
    // Windows leaves the folder; one that is still held stays behind, empty or not, and is nobody's worktree.
    if (fs.existsSync(dir)) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still held */ } }
  }

  /** A worktree at `sha` with no branch, under .nexus/worktrees. Already there: left as it is. */
  worktreeAddDetached(dir: string, sha: string): void {
    if (!this.underWorktrees(dir)) throw new GitRefusal(["worktree", "add", "--detach", dir], "worktrees are created only under .nexus/worktrees");
    this.clearEmptyShell(dir);
    if (this.worktreeList().includes(this.canon(dir))) {
      if (fs.existsSync(dir)) return;
      this.run(["worktree", "prune"]);
    }
    if (fs.existsSync(dir)) throw new Error(`worktree path exists but is not registered: ${dir}`);
    this.ensureExcluded();
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    this.run(["worktree", "add", "--detach", dir, this.revParse(sha)]);
  }

  statusPaths(cwd: string): string[] {
    return statusPathsZ(this.runRaw(["status", "--porcelain", "-z", "--untracked-files=all"], { cwd }));
  }
  diffPaths(cwd: string, range: string | null, o: { cached?: boolean } = {}): string[] {
    return diffPathsZ(this.runRaw(["diff", "--name-status", "-z", ...(o.cached ? ["--cached"] : []), ...(range ? [range] : [])], { cwd }));
  }
  untrackedPaths(cwd: string): string[] {
    return this.runRaw(["ls-files", "--others", "--exclude-standard", "-z"], { cwd }).split("\0").filter(Boolean).map(normalizePath);
  }
  commitAll(cwd: string, message: string, author: { name: string; email: string }): string | null {
    this.run(["add", "-A"], { cwd });
    if (this.run(["status", "--porcelain"], { cwd }) === "") return null;
    this.run(["-c", `user.name=${author.name}`, "-c", `user.email=${author.email}`, "commit", "-q", "-m", message], { cwd });
    return this.headSha(cwd);
  }
  mergeNoFF(cwd: string, branch: string, message: string, author?: { name: string; email: string }): { ok: true; sha: string } | { ok: false; conflict: true; files: string[]; kinds: Conflict[] } {
    const as = author ? ["-c", `user.name=${author.name}`, "-c", `user.email=${author.email}`] : [];
    try { this.run([...as, "merge", "--no-ff", "-m", message, branch], { cwd }); return { ok: true, sha: this.headSha(cwd) }; }
    catch (err) {
      if (!this.mergeInProgress(cwd)) throw err; // not a conflict (unknown branch, dirty tree, ...): surface the real error
      const files = this.run(["diff", "--name-only", "--diff-filter=U"], { cwd }).split(/\r?\n/).filter(Boolean).map(normalizePath);
      const kinds = this.conflictKinds(cwd);
      this.run(["merge", "--abort"], { cwd });
      return { ok: false, conflict: true, files, kinds };
    }
  }
  private mergeInProgress(cwd: string): boolean {
    try { this.run(["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd }); return true; } catch { return false; }
  }
  /** The paths a merge in progress could not combine, each with the kind of conflict. Empty when no merge is in progress. */
  conflictKinds(cwd: string): Conflict[] {
    return conflictsZ(this.runRaw(["status", "--porcelain=v1", "-z", "--untracked-files=no"], { cwd }));
  }
  /**
   * Merge `branch` into the checkout at `cwd` and commit the result whatever it is. A clean merge is an ordinary merge
   * commit. A conflicted one is committed as it stands, conflict markers included (where one side deleted a file the
   * other changed, the changed file is kept), with both parents and under `author`: the commit holds both sides, and a
   * later change resolves it. Never leaves a merge in progress. A failure that is not a conflict throws.
   */
  mergeKeepingConflicts(cwd: string, branch: string, message: string, author: { name: string; email: string }): { sha: string; conflicted: Conflict[] } {
    const as = ["-c", `user.name=${author.name}`, "-c", `user.email=${author.email}`];
    try { this.run([...as, "merge", "--no-ff", "-m", message, branch], { cwd }); return { sha: this.headSha(cwd), conflicted: [] }; }
    catch (err) {
      if (!this.mergeInProgress(cwd)) throw err;
      const conflicted = this.conflictKinds(cwd);
      this.run(["add", "-A"], { cwd });
      this.run([...as, "commit", "-q", "-m", message], { cwd });
      return { sha: this.headSha(cwd), conflicted };
    }
  }

  /** Whether this repository names `remote`. */
  hasRemote(remote: string): boolean { return plainName(remote) && this.run(["remote"]).split(/\r?\n/).includes(remote); }
  /** Where `remote` points, as git has it; null when this repository does not name it. */
  remoteUrl(remote: string): string | null {
    if (!this.hasRemote(remote)) return null;
    try { return this.run(["remote", "get-url", remote]) || null; } catch { return null; }
  }
  /** Fetch a remote's branches. Throws with git's own message (an unknown remote, no network). */
  fetchRemote(remote: string): void {
    if (!plainName(remote) || !this.run(["remote"]).split(/\r?\n/).includes(remote)) throw new GitRefusal(["fetch", remote], `'${remote}' is not a remote of this repository`);
    this.run(["fetch", "--no-tags", remote]);
  }
  /** How many commits `to` has that `from` does not. */
  commitsBetween(from: string, to: string): number { return Number(this.run(["rev-list", "--count", `${this.revParse(from)}..${this.revParse(to)}`])); }
  /** The branch checked out at `cwd` (default: the main tree), or null when HEAD is detached. */
  currentBranch(cwd?: string): string | null {
    try { return this.run(["symbolic-ref", "-q", "--short", "HEAD"], cwd === undefined ? {} : { cwd }) || null; } catch { return null; }
  }
  /**
   * Bring a nexus worktree to exactly `sha`, on no branch: tracked files as the commit has them, everything untracked
   * removed (a nested repository too), what the commit ignores kept (an installed `node_modules` survives). An ignore
   * file the commit does not have is removed first, so nothing left behind can hide itself from the cleaning. A
   * tracked folder that was swapped for a link is unlinked before anything is written, so nothing reaches outside. Only
   * inside a registered worktree under .nexus/worktrees: never the human's tree.
   */
  resetWorktreeTo(cwd: string, sha: string): void {
    const args = ["checkout", "--force", "--detach", sha];
    if (this.isMainTree(cwd)) throw new GitRefusal(args, "the human's working tree is never written to");
    if (this.registeredWorktreeOf(cwd) !== this.canon(cwd)) throw new GitRefusal(args, `${cwd} is not a registered nexus worktree`);
    const target = this.revParse(sha);
    // A folder git tracks, here or in the commit, that has become a link: git on Windows writes and deletes through
    // it, into wherever it leads. The link itself goes first, parents before children; its target is never entered.
    const folders = new Set<string>();
    for (const rev of ["HEAD", target]) for (const dir of this.runRaw(["ls-tree", "-r", "-d", "-z", "--name-only", rev], { cwd }).split("\0")) if (dir !== "") folders.add(dir);
    for (const dir of [...folders].sort()) {
      const abs = path.join(cwd, ...dir.split("/"));
      if (!fs.lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
      try { fs.unlinkSync(abs); } catch { fs.rmdirSync(abs); }
    }
    this.run(["checkout", "--force", "--detach", target], { cwd });
    for (const file of this.runRaw(["ls-files", "--others", "-z", "--", ":(glob)**/.gitignore"], { cwd }).split("\0").filter(Boolean)) {
      const abs = path.join(cwd, file);
      if (this.registeredWorktreeOf(path.dirname(abs)) === this.canon(cwd) && fs.lstatSync(abs, { throwIfNoEntry: false })?.isFile()) fs.rmSync(abs);
    }
    this.run(["clean", "-ffd", "-q"], { cwd });
  }
  /** The main tree's untracked files that are not ignored, exactly as git spells them (no trimming, on-disk case). */
  private untrackedExact(): string[] {
    return this.runRaw(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter((entry) => entry !== "" && !entry.endsWith("/"));
  }
  /**
   * The main tree's untracked files that `sha` tracks: git refuses to bring a commit in over them. `same` holds the
   * ones whose content is what the commit has, judged by the blob git would store for the working file, so line
   * endings git normalises do not count; `different` holds the rest. Each is spelled as it is on disk. On Windows a
   * file that differs from the commit's only by the case of its name counts too, as git there treats it. Also
   * `different`, whatever it holds: a file or folder the owner has ignored where the commit brings a file the main
   * tree does not track yet (git would replace it without a word), and an untracked file that is a tracked one under
   * another spelling (removing it would lose the tracked file, and the landing would not bring it back).
   */
  landingBlockers(sha: string): { same: string[]; different: string[] } {
    const untracked = this.untrackedExact();
    const same: string[] = [], different: string[] = [];
    const fold = (file: string): string => (process.platform === "win32" ? file.toLowerCase() : file);
    const blobs = new Map<string, { path: string; oid: string }>();
    for (const entry of this.runRaw(["ls-tree", "-r", "-z", this.revParse(sha)]).split("\0")) {
      const tab = entry.indexOf("\t"); if (tab < 0) continue;
      const [, type, oid] = entry.slice(0, tab).split(" ");
      const file = entry.slice(tab + 1);
      if (type === "blob" && oid) blobs.set(fold(file), { path: file, oid });
    }
    const tracked = new Set(this.runRaw(["ls-files", "-z"]).split("\0").filter(Boolean).map(fold));
    const seen = new Set<string>();
    for (const file of untracked.sort()) {
      const theirs = blobs.get(fold(file)); if (theirs === undefined) continue;
      seen.add(fold(file));
      if (tracked.has(fold(file))) { different.push(file); continue; }
      (this.run(["hash-object", `--path=${theirs.path}`, "--", file]) === theirs.oid ? same : different).push(file);
    }
    for (const [folded, theirs] of blobs) {
      if (tracked.has(folded) || seen.has(folded)) continue;
      // Something of the owner's where the landing needs a folder (a file named like one of the file's folders) stops
      // git as surely as a file at the path itself.
      const parts = theirs.path.split("/"); let blocked: string | null = null;
      for (let depth = 1; depth < parts.length && blocked === null; depth++) {
        let stat: fs.Stats | undefined;
        try { stat = fs.lstatSync(path.join(this.repoRoot, ...parts.slice(0, depth)), { throwIfNoEntry: false }); } catch { stat = undefined; }
        if (stat !== undefined && !stat.isDirectory()) blocked = parts.slice(0, depth).join("/");
      }
      if (blocked !== null) { different.push(blocked); continue; }
      let there: fs.Stats | undefined;
      try { there = fs.lstatSync(path.join(this.repoRoot, ...parts), { throwIfNoEntry: false }); } catch { there = undefined; }
      if (there !== undefined) different.push(theirs.path);
    }
    return { same, different: [...new Set(different)].sort() };
  }
  /**
   * Delete exactly these files of the main tree, so that a landing which brings the same content back tracked is not
   * refused by git. Each path must be, letter for letter, one git itself lists as an untracked, not ignored file of
   * this repository: so never a tracked file under another spelling, never anything in `.git`, never a file that
   * belongs to a repository or worktree nested inside. Nothing in `.nexus` either, except under `.nexus/specs` and
   * `.nexus/plans`: that is where a survey writes its spec and overview files by default, and those are the copies a
   * landing brings back tracked. A path that is not on that list, or that leads through a link, refuses the whole call
   * before anything is removed; so does any failure to ask git.
   */
  removeLandingFiles(paths: string[]): void {
    for (const abs of this.landingFileTargets(paths)) fs.rmSync(abs);
  }
  /** Everything `removeLandingFiles` would refuse for these paths, asked without removing anything. */
  checkLandingFiles(paths: string[]): void { this.landingFileTargets(paths); }
  private landingFileTargets(paths: string[]): string[] {
    if (paths.length === 0) return [];
    const refusal = (file: string, why: string): GitRefusal => new GitRefusal(["rm", file], why);
    const listed = new Set(this.untrackedExact());
    const root = this.canon(this.repoRoot);
    return paths.map((file) => {
      if (!listed.has(file)) throw refusal(file, "not an untracked file of this repository, as git lists it");
      const parts = file.split("/");
      // The survey's own two folders, spelled exactly; every other `.nexus` and every `.git`, anywhere in the path, refuses.
      const surveyed = parts.length >= 3 && parts[0] === ".nexus" && (parts[1] === "specs" || parts[1] === "plans");
      if (parts.some((part) => part === "" || part === "." || part === "..") || (surveyed ? parts.slice(2) : parts).some((part) => /^\.(git|nexus)$/i.test(part))) throw refusal(file, "not a path that may be removed");
      const abs = path.join(this.repoRoot, ...parts);
      // No link on the way: the folder git named must be the folder the disk reaches.
      const dir = parts.slice(0, -1).join("/");
      const expected = dir === "" ? root : `${root}/${process.platform === "win32" ? dir.toLowerCase() : dir}`;
      if (this.canon(path.dirname(abs)) !== expected) throw refusal(file, "not a path inside the repository");
      if (!fs.lstatSync(abs, { throwIfNoEntry: false })?.isFile()) throw refusal(file, "not a file in the main tree");
      return abs;
    });
  }
  /**
   * Move `branch` forward to `sha`, and never any other way: `sha` must contain the branch. When the branch is checked
   * out in the main tree this is `merge --ff-only --no-autostash --no-overwrite-ignore` there, the one command that writes
   * the human's tree; git's own refusal for their uncommitted changes is passed on and nothing has moved, and a file
   * of theirs in the commit's way (`landingBlockers(...).different`) refuses it first. Checked out nowhere, only the
   * ref moves. Refused while the main tree is in the middle of a rebase, a merge, a cherry-pick or a bisect, and
   * while any worktree is rebasing or bisecting this branch.
   */
  landFastForward(branch: string, sha: string): { before: string; after: string; inMainTree: boolean } {
    const { before, after, inMainTree } = this.landingCheck(branch, sha);
    if (before === after) return { before, after, inMainTree };
    if (inMainTree) this.#exec(["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", after], this.repoRoot, "land");
    else this.run(["update-ref", "-m", "nexus: land", `refs/heads/${branch}`, after, before]);
    return { before, after, inMainTree };
  }
  /**
   * Everything `landFastForward` would refuse, asked without moving anything, so that a landing is put on record only
   * when the move can follow. Also refuses when the branch is checked out in the main tree and the owner has
   * uncommitted changes, staged or not, to a file the landing changes. That is a little stricter than git, which lets
   * a staged change pass when it is exactly what lands; the refusal says what to do.
   */
  landingCheck(branch: string, sha: string): { before: string; after: string; inMainTree: boolean } {
    const args = ["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", sha];
    if (!plainName(branch)) throw new GitRefusal(args, `'${branch}' is not a branch name`);
    if (!this.branchExists(branch)) throw new GitRefusal(args, `there is no branch '${branch}'`);
    const after = this.revParse(sha), before = this.revParse(`refs/heads/${branch}`);
    const inMainTree = this.currentBranch() === branch;
    if (before === after) return { before, after, inMainTree };
    if (!this.isAncestor(before, after)) throw new GitRefusal(args, `'${branch}' has commits that ${after.slice(0, 7)} does not: only a fast-forward lands`);
    for (const mark of ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_START"]) {
      if (fs.existsSync(path.resolve(this.repoRoot, this.run(["rev-parse", "--git-path", mark])))) throw new GitRefusal(args, `the main tree is in the middle of something (${mark}): finish or abort it first`);
    }
    // A worktree that stopped in a rebase or a bisect of this branch reads as detached, and still owns the branch.
    const common = path.resolve(this.repoRoot, this.run(["rev-parse", "--git-common-dir"]));
    const linked = fs.existsSync(path.join(common, "worktrees")) ? fs.readdirSync(path.join(common, "worktrees")).map((name) => path.join(common, "worktrees", name)) : [];
    const said = (file: string): string => { try { return fs.readFileSync(file, "utf8").trim(); } catch { return ""; } };
    for (const dir of [common, ...linked]) {
      const busy = [said(path.join(dir, "rebase-merge", "head-name")), said(path.join(dir, "rebase-apply", "head-name"))].includes(`refs/heads/${branch}`) || said(path.join(dir, "BISECT_START")) === branch;
      if (busy) throw new GitRefusal(args, `'${branch}' is in the middle of a rebase or a bisect in a worktree: finish or abort it first`);
    }
    if (inMainTree) {
      const { different } = this.landingBlockers(after);
      if (different.length > 0) throw new GitRefusal(args, `the main tree has files of its own where the landing brings others: ${different.slice(0, 10).join(", ")}${different.length > 10 ? `, and ${different.length - 10} more` : ""}`);
      const landing = new Set(this.diffPaths(this.repoRoot, `${before}..${after}`));
      const theirs = this.diffPaths(this.repoRoot, "HEAD").filter((file) => landing.has(file));
      if (theirs.length > 0) throw new GitRefusal(args, `your uncommitted changes to ${theirs.slice(0, 10).join(", ")}${theirs.length > 10 ? `, and ${theirs.length - 10} more` : ""} would be overwritten by the landing: commit or stash them first`);
      return { before, after, inMainTree };
    }
    // Checked out in some other worktree, moving the ref would leave that folder behind its own branch.
    const elsewhere = this.run(["worktree", "list", "--porcelain"]).split(/\r?\n/).includes(`branch refs/heads/${branch}`);
    if (elsewhere) throw new GitRefusal(args, `'${branch}' is checked out in another worktree`);
    return { before, after, inMainTree };
  }
  /** Push exactly `refs/heads/<branch>` to a remote this repository names, never with force and with no tag: the one
   *  command that leaves the machine. */
  pushBranch(remote: string, branch: string): void {
    const ref = `refs/heads/${branch}`; const args = ["push", "--no-follow-tags", remote, `${ref}:${ref}`];
    if (!plainName(remote) || !this.run(["remote"]).split(/\r?\n/).includes(remote)) throw new GitRefusal(args, `'${remote}' is not a remote of this repository`);
    if (!plainName(branch)) throw new GitRefusal(args, "not a branch name");
    this.#exec(args, this.repoRoot, "push");
  }
}
