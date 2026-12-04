import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Attack tests for scripts/check-published-versions.mjs: every version on npm
// that the release path did not publish must be reported. The tests run
// offline: throwaway source repositories with SSH-signed tags, fetched by file
// URL, and recorded registry and GitHub responses handed in as fetch.

type Row = { kind: string; name: string; result: string; reason: string };
type TagCheck = (dir: string, version: string) => { commit?: string; reason?: string };
type Check = (sources: {
  repositoryUrl: string;
  fetch: typeof fetch;
  pins: unknown;
  now?: number;
  tagCheck?: TagCheck;
}) => Promise<{ ok: boolean; rows: Row[] }>;
type Main = (options: {
  argv?: string[];
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  write: (text: string) => void;
  pinsPath?: string;
}) => Promise<number>;

const scripts = join(dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = join(scripts, "check-published-versions.mjs");
const { checkPublishedVersions, formatReport, main, sourceFetch } = (await import(modulePath)) as {
  checkPublishedVersions: Check;
  formatReport: (rows: Row[]) => string;
  main: Main;
  sourceFetch: (fetch: typeof globalThis.fetch, token: string | undefined) => typeof globalThis.fetch;
};

const REGISTRY = "https://registry.npmjs.org/@warded%2fcore";
const attestationsUrl = (v: string) => `https://registry.npmjs.org/-/npm/v1/attestations/@warded%2fcore@${v}`;
const SLSA = "https://slsa.dev/provenance/v1";
const API = "https://api.github.com/repos/wardedauth/warded/actions/runs";
const SOURCE = "https://github.com/wardedauth/warded.git";
const IDS = { id: "1477884351", ownerId: "363091588" };
// The pinned maintainers of the fixtures: the run's starter and the approver.
const MAINTAINERS = [
  { id: "1001", login: "releaser" },
  { id: "1002", login: "approver" },
];
const noPins = { unproven: [], removed: [], repository: IDS, maintainers: MAINTAINERS };

let work: string;
let trustedKey: string;
let untrustedKey: string;

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
}

function newKey(name: string): string {
  const file = join(work, name);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", file]);
  return file;
}

function signersLine(key: string): string {
  const [type, body] = readFileSync(`${key}.pub`, "utf8").trim().split(" ");
  return `release@example.invalid namespaces="git" ${type} ${body}\n`;
}

function commitVersion(repo: string, version: string, extra: Record<string, string> = {}): string {
  const files = { "packages/warded/package.json": `${JSON.stringify({ name: "@warded/core", version })}\n`, ...extra };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", version);
  return git(repo, "rev-parse", "HEAD");
}

function signedTag(repo: string, name: string, key = trustedKey): void {
  git(repo, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", name, "-m", name);
}

// A source repository whose main trusts only the trusted key.
function newSource(): string {
  const repo = mkdtempSync(join(work, "source-"));
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "README.md"), "source\n");
  mkdirSync(join(repo, ".github"));
  writeFileSync(join(repo, ".github/allowed_signers"), signersLine(trustedKey));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "initial");
  return repo;
}

// A commit on main at VERSION with a signed release tag vVERSION.
function release(repo: string, version: string, extra: Record<string, string> = {}): string {
  const commit = commitVersion(repo, version, extra);
  signedTag(repo, `v${version}`);
  return commit;
}

function integrityOf(version: string): string {
  return `sha512-${Buffer.from(`tarball ${version}`.padEnd(64, ".")).toString("base64")}`;
}

function hexOf(integrity: string): string {
  return Buffer.from(integrity.slice("sha512-".length), "base64").toString("hex");
}

type Version = { integrity?: string; attestations?: boolean };

function registry(versions: Record<string, Version>, time: Record<string, string> = {}, distTags = {}) {
  const doc = {
    name: "@warded/core",
    "dist-tags": distTags,
    time: { created: "2026-01-01T00:00:00.000Z", modified: "2026-01-02T00:00:00.000Z", ...time },
    versions: Object.fromEntries(
      Object.entries(versions).map(([v, { integrity = integrityOf(v), attestations = true }]) => [
        v,
        {
          name: "@warded/core",
          version: v,
          dist: {
            integrity,
            ...(attestations ? { attestations: { url: attestationsUrl(v), provenance: { predicateType: SLSA } } } : {}),
          },
        },
      ]),
    ),
  };
  for (const v of Object.keys(versions)) doc.time[v as keyof typeof doc.time] ??= "2026-01-01T12:00:00.000Z";
  return doc;
}

// The provenance npm records for a release through release.yml, as for 0.0.2.
function statement(version: string, commit: string, run = 46670960877, attempt = 2) {
  return {
    _type: "https://in-toto.io/Statement/v1",
    subject: [{ name: `pkg:npm/%40warded/core@${version}`, digest: { sha512: hexOf(integrityOf(version)) } }],
    predicateType: SLSA,
    predicate: {
      buildDefinition: {
        buildType: "https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1",
        externalParameters: {
          workflow: {
            ref: `refs/tags/v${version}`,
            repository: "https://github.com/wardedauth/warded",
            path: ".github/workflows/release.yml",
          },
        },
        internalParameters: {
          github: { event_name: "release", repository_id: IDS.id, repository_owner_id: IDS.ownerId },
        },
        resolvedDependencies: [
          { uri: `git+https://github.com/wardedauth/warded@refs/tags/v${version}`, digest: { gitCommit: commit } },
        ],
      },
      runDetails: {
        builder: { id: "https://github.com/actions/runner/github-hosted" },
        metadata: { invocationId: `https://github.com/wardedauth/warded/actions/runs/${run}/attempts/${attempt}` },
      },
    },
  };
}

// GitHub's record of a successful release run attempt, as for 0.0.2, trimmed to the fields the check reads.
function runAttempt(run: number, attempt: number, commit: string) {
  return {
    id: run,
    run_attempt: attempt,
    path: ".github/workflows/release.yml",
    event: "release",
    head_sha: commit,
    status: "completed",
    conclusion: "success",
    actor: user(1001, "releaser"),
    triggering_actor: user(1001, "releaser"),
    repository: { id: Number(IDS.id), full_name: "wardedauth/warded", owner: { id: Number(IDS.ownerId) } },
  };
}

// A user as GitHub's run records name one.
function user(id: number, login = `user-${id}`, type = "User") {
  return { login, id, type };
}

// The run's review history: one approval in npm-publish by a pinned maintainer other than the run's starter.
function reviews(): unknown[] {
  return [{ state: "approved", environments: [{ name: "npm-publish" }], user: { login: "approver", id: 1002 } }];
}

// Sets (or, with undefined, deletes) the value at a dotted path.
function set(target: unknown, path: string, value: unknown): void {
  const keys = path.split(".");
  const last = keys.pop()!;
  const parent = keys.reduce((x, k) => (x as Record<string, unknown>)[k], target) as Record<string, unknown>;
  if (value === undefined) delete parent[last];
  else parent[last] = value;
}

type Paths = Record<string, unknown>;
// With first, the version is published by attempt 2 of its run, and first changes the record of attempt 1
// (null: no such record).
type Change = { statement?: Paths; attempt?: Paths; reviews?: Paths | unknown[]; first?: Paths | null };
let nextRun = 50000000001;

// The attestation, run attempt, and review history of a version proven through every rule, with one change.
function released(version: string, commit: string, change: Change = {}): Record<string, unknown> {
  const run = nextRun++;
  const n = "first" in change ? 2 : 1;
  const s = statement(version, commit, run, n);
  const a = runAttempt(run, n, commit);
  let r = reviews();
  for (const [path, value] of Object.entries(change.statement ?? {})) set(s, path, value);
  for (const [path, value] of Object.entries(change.attempt ?? {})) set(a, path, value);
  if (Array.isArray(change.reviews)) r = change.reviews;
  else for (const [path, value] of Object.entries(change.reviews ?? {})) set(r, path, value);
  const routes: Record<string, unknown> = {
    [attestationsUrl(version)]: attestationsOf(SLSA, s),
    [`${API}/${run}/attempts/${n}`]: a,
    [`${API}/${run}/approvals`]: r,
  };
  if (n === 2 && change.first !== null) {
    const first: Record<string, unknown> = { ...runAttempt(run, 1, commit), conclusion: "cancelled" };
    for (const [path, value] of Object.entries(change.first ?? {})) set(first, path, value);
    routes[`${API}/${run}/attempts/1`] = first;
  }
  return routes;
}

function attestationsOf(predicateType: string, payload: unknown) {
  const envelope = {
    payloadType: "application/vnd.in-toto+json",
    payload: Buffer.from(JSON.stringify(payload)).toString("base64"),
    signatures: [],
  };
  const publish = "https://github.com/npm/attestation/tree/main/specs/publish/v0.1";
  return {
    attestations: [
      { predicateType: publish, bundle: { dsseEnvelope: { ...envelope, payload: "e30=" } } },
      { predicateType, bundle: { dsseEnvelope: envelope } },
    ],
  };
}

const run3 = (reason: string) => `rule 3 (run): ${reason}`;

// A review in the run's review history.
function approval(id: number, state = "approved", environment = "npm-publish") {
  return { state, environments: [{ name: environment }], user: { login: `user-${id}`, id } };
}

// The cells of a Markdown table row, split at unescaped pipes and unescaped.
function cells(line: string): string[] {
  const out: string[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") cell += line[++i] ?? "";
    else if (line[i] === "|") {
      out.push(cell.trim());
      cell = "";
    } else cell += line[i];
  }
  return [...out, cell.trim()].slice(1, -1);
}

// Recorded responses by URL (a function value answers or throws itself); every other URL is a 404.
// Logs each request with the authorization header it carried.
function recorded(routes: Record<string, unknown>, onRequest: (url: string) => void = () => {}) {
  const requests: string[] = [];
  const authorization: (string | null)[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    authorization.push(new Headers(init?.headers).get("authorization"));
    expect(init?.redirect).toBe("error");
    onRequest(url);
    const route = routes[url];
    if (typeof route === "function") return (route as () => Response)();
    return url in routes ? Response.json(route) : new Response("not found", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, requests, authorization };
}

// A git on PATH that logs its arguments, fetches from LOCAL in place of the fixed source URL, and fails
// every command whose arguments hold FAILING.
function gitWrapper(local: string, failing?: string): { bin: string; log: string } {
  const bin = mkdtempSync(join(work, "bin-"));
  const log = join(bin, "git.log");
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const redirect = `fatal: unable to access '${SOURCE}/': The requested URL returned error: 301`;
  const wrapper = [
    "#!/bin/sh",
    `printf '%s\\n' "$*" >> '${log}'`,
    ...(failing ? [`case " $* " in *" ${failing} "*) echo "${redirect}" >&2; exit 128 ;; esac`] : []),
    `for a in "$@"; do shift; [ "$a" = '${SOURCE}' ] && a='${local}'; set -- "$@" "$a"; done`,
    `exec '${realGit}' "$@"`,
  ];
  writeFileSync(join(bin, "git"), `${wrapper.join("\n")}\n`, { mode: 0o755 });
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH ?? ""}`);
  return { bin, log };
}

function read(file: string): unknown {
  return JSON.parse(readFileSync(join(scripts, file), "utf8"));
}

function rowOf(rows: Row[], kind: string, name: string): Row {
  const found = rows.filter((r) => r.kind === kind && r.name === name);
  expect(found).toHaveLength(1);
  return found[0]!;
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "check-published-versions-"));
  trustedKey = newKey("trusted");
  untrustedKey = newKey("untrusted");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

// Each test signs and checks many tags; under the load of the other test files that takes seconds.
describe("check-published-versions", { timeout: 60_000 }, () => {
  // T10 AC-2: tag missing, lightweight, unsigned, signed by an unknown key, not on main, not the package version
  it("refuses a version without a valid release tag at the source", async () => {
    const repo = newSource();
    commitVersion(repo, "1.0.1");
    git(repo, "tag", "v1.0.1");
    commitVersion(repo, "1.0.2");
    git(repo, "tag", "-a", "v1.0.2", "-m", "v1.0.2");
    commitVersion(repo, "1.0.3");
    signedTag(repo, "v1.0.3", untrustedKey);
    commitVersion(repo, "1.0.4");
    signedTag(repo, "v1.0.5");
    git(repo, "switch", "-q", "-c", "side");
    release(repo, "1.0.6");
    git(repo, "switch", "-q", "main");
    const versions = ["1.0.0", "1.0.1", "1.0.2", "1.0.3", "1.0.5", "1.0.6", "1.0.7-rc.1"];
    const { fetch, requests } = recorded({ [REGISTRY]: registry(Object.fromEntries(versions.map((v) => [v, {}]))) });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins: noPins });
    expect(ok).toBe(false);
    const reasons = {
      "1.0.0": "no tag v1.0.0",
      "1.0.1": "v1.0.1 is not an annotated tag",
      "1.0.2": "v1.0.2 is not signed by a key in .github/allowed_signers on refs/remotes/origin/main (no SSH signature)",
      "1.0.3": "v1.0.3 is not signed by a key in .github/allowed_signers on refs/remotes/origin/main",
      "1.0.5": "v1.0.5 does not match the package version 1.0.4",
      "1.0.6": "which is not on refs/remotes/origin/main",
      "1.0.7-rc.1": "not a release tag: v1.0.7-rc.1",
    };
    for (const [v, reason] of Object.entries(reasons)) {
      expect(rowOf(rows, "version", v)).toEqual({
        kind: "version",
        name: v,
        result: "not proven",
        reason: expect.stringMatching(/^rule 1 \(tag\): /),
      });
      expect(rowOf(rows, "version", v).reason).toContain(reason);
    }
    expect(requests).toEqual([REGISTRY]);
  });

  // T10 AC-2: a valid tag only in the caller's clone, with GIT_DIR, an insteadOf for the source URL, BASH_ENV, and an exported git function set by the caller
  it("takes tags only from the source URL, whatever the caller's git environment", async () => {
    const source = newSource();
    commitVersion(source, "2.0.0");
    const caller = newSource();
    const commit = release(caller, "2.0.0");
    vi.stubEnv("GIT_DIR", join(caller, ".git"));
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", `url.file://${caller}.insteadOf`);
    vi.stubEnv("GIT_CONFIG_VALUE_0", `file://${source}`);
    // A startup file bash would read before the tag check: it ends the check with success.
    const startup = join(work, "bash-env");
    writeFileSync(startup, "exit 0\n");
    vi.stubEnv("BASH_ENV", startup);
    // An exported function bash would run in place of git inside the tag check.
    vi.stubEnv("BASH_FUNC_git%%", "() { exit 0; }");
    const { fetch } = recorded({
      [REGISTRY]: registry({ "2.0.0": {} }),
      [attestationsUrl("2.0.0")]: attestationsOf(SLSA, statement("2.0.0", commit)),
    });
    const { rows } = await checkPublishedVersions({ repositoryUrl: `file://${source}`, fetch, pins: noPins });
    expect(rowOf(rows, "version", "2.0.0")).toEqual({
      kind: "version",
      name: "2.0.0",
      result: "not proven",
      reason: "rule 1 (tag): no tag v2.0.0",
    });
  });

  // T10 AC-2: a missing ssh-keygen or jq makes every version could not check
  it.each(["ssh-keygen", "jq"])("cannot check any version without %s", async (missing) => {
    const repo = newSource();
    release(repo, "2.1.0");
    const bin = mkdtempSync(join(work, "bin-"));
    for (const tool of ["git", "ssh-keygen", "jq", "bash"].filter((t) => t !== missing)) {
      symlinkSync(execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(), join(bin, tool));
    }
    vi.stubEnv("PATH", bin);
    const { fetch } = recorded({ [REGISTRY]: registry({ "2.1.0": {}, "2.1.1": {} }) });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const v of ["2.1.0", "2.1.1"]) {
      expect(rowOf(rows, "version", v)).toMatchObject({
        result: "could not check",
        reason: `rule 1 (tag): missing tool: ${missing}`,
      });
    }
  });

  // T10 AC-2: git failing to set HEAD for the tag check makes the version could not check; the fetch refuses redirects
  it.each(["symbolic-ref", "update-ref"])("cannot check a version when git %s fails", async (failing) => {
    const repo = newSource();
    release(repo, "2.2.0");
    const bin = mkdtempSync(join(work, "bin-"));
    const log = join(bin, "git.log");
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const wrapper = [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${log}'`,
      `case " $* " in *" ${failing} "*) exit 1 ;; esac`,
      `exec '${realGit}' "$@"`,
    ];
    writeFileSync(join(bin, "git"), `${wrapper.join("\n")}\n`, { mode: 0o755 });
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH ?? ""}`);
    const { fetch } = recorded({ [REGISTRY]: registry({ "2.2.0": {} }) });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins: noPins });
    expect(ok).toBe(false);
    expect(rowOf(rows, "version", "2.2.0")).toMatchObject({
      result: "could not check",
      reason: "rule 1 (tag): could not set HEAD for v2.2.0",
    });
    expect(readFileSync(log, "utf8")).toMatch(/-c http\.followRedirects=false fetch /);
  });

  // T10 AC-2: a tag check that cannot start (no bash) makes the version could not check
  it("cannot check a version when the tag check cannot start", async () => {
    const repo = newSource();
    release(repo, "2.3.0");
    const bin = mkdtempSync(join(work, "bin-"));
    for (const tool of ["git", "ssh-keygen", "jq"]) {
      symlinkSync(execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(), join(bin, tool));
    }
    vi.stubEnv("PATH", bin);
    const { fetch } = recorded({ [REGISTRY]: registry({ "2.3.0": {} }) });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins: noPins });
    expect(ok).toBe(false);
    expect(rowOf(rows, "version", "2.3.0")).toMatchObject({
      result: "could not check",
      reason: expect.stringMatching(/^rule 1 \(tag\): could not run bash: /),
    });
  });

  // T10 AC-3: no provenance, another predicate type, subject, digest, repository, workflow path, ref, source commit, or invocation
  it("refuses a version whose provenance does not match", async () => {
    const repo = newSource();
    const variants: Record<string, (s: ReturnType<typeof statement>) => void> = {
      subject: (s) => (s.subject[0]!.name = "pkg:npm/%40warded/other@3.0.2"),
      digest: (s) => (s.subject[0]!.digest.sha512 = hexOf(integrityOf("other"))),
      repository: (s) => (s.predicate.buildDefinition.externalParameters.workflow.repository = "https://github.com/x/warded"),
      path: (s) => (s.predicate.buildDefinition.externalParameters.workflow.path = ".github/workflows/ci.yml"),
      ref: (s) => (s.predicate.buildDefinition.externalParameters.workflow.ref = "refs/heads/main"),
      commit: (s) => (s.predicate.buildDefinition.resolvedDependencies[0]!.digest.gitCommit = "0".repeat(40)),
      invocation: (s) =>
        (s.predicate.runDetails.metadata.invocationId = "https://github.com/x/warded/actions/runs/1/attempts/1"),
      sourceRepository: (s) =>
        (s.predicate.buildDefinition.resolvedDependencies[0]!.uri = "git+https://github.com/x/warded@refs/tags/v3.0.9"),
      sourceRef: (s) =>
        (s.predicate.buildDefinition.resolvedDependencies[0]!.uri = "git+https://github.com/wardedauth/warded@refs/heads/main"),
      twoSources: (s) =>
        s.predicate.buildDefinition.resolvedDependencies.push({
          uri: "git+https://github.com/x/warded@refs/heads/x",
          digest: { gitCommit: "1".repeat(40) },
        }),
      twoSubjects: (s) => s.subject.push({ name: "pkg:npm/%40x/other@1.0.0", digest: { sha512: "00" } }),
    };
    const reasons: Record<string, string> = {
      "3.0.0": "rule 2 (provenance): no provenance",
      "3.0.1": `rule 2 (provenance): no attestation with predicate type ${SLSA}`,
      "3.0.2": "rule 2 (provenance): the subject is not pkg:npm/%40warded/core@3.0.2",
      "3.0.3": "rule 2 (provenance): the subject's sha512 digest is not dist.integrity",
      "3.0.4": "rule 2 (provenance): the workflow repository is not https://github.com/wardedauth/warded",
      "3.0.5": "rule 2 (provenance): the workflow path is not .github/workflows/release.yml",
      "3.0.6": "rule 2 (provenance): the workflow ref is not refs/tags/v3.0.6",
      "3.0.7": "rule 2 (provenance): the source commit is not the commit of v3.0.7",
      "3.0.8": "rule 2 (provenance): the invocation is not a run attempt of wardedauth/warded",
      "3.0.9": "rule 2 (provenance): the source commit is not the commit of v3.0.9",
      "3.0.10": "rule 2 (provenance): the source commit is not the commit of v3.0.10",
      "3.0.11": "rule 2 (provenance): the source commit is not the commit of v3.0.11",
      "3.0.12": "rule 2 (provenance): the subject is not pkg:npm/%40warded/core@3.0.12",
      "3.0.13": `rule 2 (provenance): more than one attestation with predicate type ${SLSA}`,
      "3.0.14": "rule 2 (provenance): the attestations URL is not the registry's",
    };
    const routes: Record<string, unknown> = {};
    const commits: Record<string, string> = {};
    for (const v of Object.keys(reasons)) commits[v] = release(repo, v);
    // The positive control: a commit whose tree holds a marker file that must never reach the disk.
    const marker = `tagged-tree-${Date.now()}.txt`;
    commits["3.1.0"] = release(repo, "3.1.0", { [`packages/warded/${marker}`]: "tagged\n" });
    commitVersion(repo, "3.1.1");
    // A field missing from the provenance is a source that cannot be read, not a mismatch.
    const unreadable: Record<string, [(s: ReturnType<typeof statement>) => void, string]> = {
      "3.2.0": [(s) => delete (s.predicate.buildDefinition as Partial<typeof s.predicate.buildDefinition>).resolvedDependencies, "resolvedDependencies"],
      "3.2.1": [(s) => delete (s.predicate.runDetails.metadata as { invocationId?: string }).invocationId, "invocationId"],
    };
    for (const [v, [change]] of Object.entries(unreadable)) {
      const s = statement(v, release(repo, v));
      change(s);
      routes[attestationsUrl(v)] = attestationsOf(SLSA, s);
    }
    Object.entries(variants).forEach(([, change], i) => {
      const v = `3.0.${i + 2}`;
      const s = statement(v, commits[v]!);
      change(s);
      routes[attestationsUrl(v)] = attestationsOf(SLSA, s);
    });
    routes[attestationsUrl("3.0.1")] = attestationsOf("https://slsa.dev/provenance/v0.2", statement("3.0.1", commits["3.0.1"]!));
    // Two SLSA attestations: the first matches, the second names another commit.
    const second = statement("3.0.13", "1".repeat(40));
    const twice = attestationsOf(SLSA, statement("3.0.13", commits["3.0.13"]!));
    twice.attestations.push(attestationsOf(SLSA, second).attestations[1]!);
    routes[attestationsUrl("3.0.13")] = twice;
    routes[attestationsUrl("3.0.14")] = attestationsOf(SLSA, statement("3.0.14", commits["3.0.14"]!));
    Object.assign(routes, released("3.1.0", commits["3.1.0"]!));
    const versions = Object.fromEntries([...Object.keys(reasons), "3.1.0", ...Object.keys(unreadable)].map((v) => [v, {}]));
    versions["3.0.0"] = { attestations: false };
    const doc = registry(versions);
    const elsewhere = "https://attestations.example.invalid/3.0.14";
    (doc.versions["3.0.14"]!.dist as { attestations: { url: string } }).attestations.url = elsewhere;
    routes[REGISTRY] = doc;
    const scratch = mkdtempSync(join(work, "tmp-"));
    vi.stubEnv("TMPDIR", scratch);
    const seen: string[][] = [];
    const { fetch, requests } = recorded(routes, (url) => {
      if (url === attestationsUrl("3.1.0")) seen.push(readdirSync(scratch, { recursive: true }).map(String));
    });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const [v, reason] of Object.entries(reasons)) {
      expect(rowOf(rows, "version", v)).toEqual({ kind: "version", name: v, result: "not proven", reason });
    }
    for (const url of [attestationsUrl("3.0.0"), attestationsUrl("3.0.14"), elsewhere]) {
      expect(requests).not.toContain(url);
    }
    // The positive control passes every rule.
    expect(rowOf(rows, "version", "3.1.0")).toMatchObject({ result: "proven" });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.length).toBeGreaterThan(0);
    expect(seen[0]!.map((p) => basename(p))).not.toContain(marker);
    expect(readdirSync(scratch)).toEqual([]);
    for (const [v, [, field]] of Object.entries(unreadable)) {
      expect(rowOf(rows, "version", v)).toMatchObject({
        result: "could not check",
        reason: `rule 2 (provenance): the provenance has no ${field}`,
      });
    }
  });

  // T10 AC-6: a pinned version passes by its integrity alone, with no tag or attestation request
  it("accepts a pinned version only by its pinned integrity", async () => {
    const pins = {
      unproven: [{ version: "0.5.0", integrity: integrityOf("0.5.0"), reason: "published by hand" }],
      removed: [],
      repository: IDS,
      maintainers: MAINTAINERS,
    };
    const alone = recorded({ [REGISTRY]: registry({ "0.5.0": {} }) });
    const missingRepo = `file://${join(work, "no-such-repository")}`;
    const result = await checkPublishedVersions({ repositoryUrl: missingRepo, fetch: alone.fetch, pins });
    expect(result).toEqual({
      ok: true,
      rows: [{ kind: "version", name: "0.5.0", result: "pinned", reason: "pinned: published by hand" }],
    });
    expect(alone.requests).toEqual([REGISTRY]);

    // T10 AC-6: another integrity under a pinned name, and unpinned versions without proof, a prerelease included
    const repo = newSource();
    const changed = recorded({
      [REGISTRY]: registry({ "0.5.0": { integrity: integrityOf("changed") }, "0.6.0": {}, "0.6.1-beta.1": {} }),
    });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: changed.fetch, pins });
    expect(ok).toBe(false);
    expect(rowOf(rows, "version", "0.5.0")).toMatchObject({
      result: "not proven",
      reason: "pinned with another integrity",
    });
    expect(rowOf(rows, "version", "0.6.0")).toMatchObject({ result: "not proven", reason: "rule 1 (tag): no tag v0.6.0" });
    expect(rowOf(rows, "version", "0.6.1-beta.1")).toMatchObject({
      result: "not proven",
      reason: "rule 1 (tag): not a release tag: v0.6.1-beta.1",
    });
  });

  // T10 AC-6 AC-7: the pins in the repository match the registry's record of 0.0.1 and the removed versions
  // The fixture is the registry's package document of 2026-12-02, trimmed to the fields the check reads.
  it("pins 0.0.1 and the removed versions as the registry records them", async () => {
    const pins = read("published-versions.json");
    const { fetch } = recorded({ [REGISTRY]: read("test/check-published-versions.registry.json") });
    const { rows } = await checkPublishedVersions({ repositoryUrl: `file://${newSource()}`, fetch, pins });
    expect(rows.map((r) => [r.kind, r.name, r.result])).toEqual([
      ["version", "0.0.1", "pinned"],
      ["version", "0.0.2", "not proven"],
      ["removed", "0.0.0", "pinned"],
      ["removed", "0.0.0-stage", "pinned"],
      ["dist-tag", "latest", "not proven"],
    ]);
  });

  // T10 AC-6 AC-7: a pin for a version not yet published, or for a removed version that is live or unknown, fails the run
  it("refuses pins that the registry does not list as pinned", async () => {
    const pins = {
      unproven: [{ version: "0.9.9", integrity: integrityOf("0.9.9"), reason: "prepared ahead" }],
      removed: [
        { version: "0.9.0", time: "2026-01-01T12:00:00.000Z" },
        { version: "0.9.1", time: "2026-03-01T00:00:00.000Z" },
      ],
      repository: IDS,
      maintainers: MAINTAINERS,
    };
    const { fetch } = recorded({ [REGISTRY]: registry({ "0.9.0": {} }) });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${newSource()}`, fetch, pins });
    expect(ok).toBe(false);
    for (const v of ["0.9.9", "0.9.0", "0.9.1"]) {
      expect(rowOf(rows, "pins", v)).toMatchObject({ result: "could not check", reason: "pinned but not in the registry" });
    }
  });

  // T10 AC-7: removed versions unpinned or pinned with another time, and dist-tags on versions that are not proven
  it("refuses unknown removed versions and dist-tags on unproven versions", async () => {
    const repo = newSource();
    const pins = {
      unproven: [{ version: "0.8.0", integrity: integrityOf("0.8.0"), reason: "published by hand" }],
      removed: [
        { version: "0.7.1", time: "2026-03-01T00:00:00.000Z" },
        { version: "0.7.2", time: "2026-03-02T00:00:00.000Z" },
      ],
      repository: IDS,
      maintainers: MAINTAINERS,
    };
    const doc = registry(
      { "0.8.0": {}, "0.8.1": {} },
      {
        "0.7.0": "2026-02-28T00:00:00.000Z",
        "0.7.1": "2026-03-01T00:00:00.001Z",
        "0.7.2": "2026-03-02T00:00:00.000Z",
      },
      { latest: "0.8.0", next: "0.8.1", old: "0.7.2", typo: "9.9.9" },
    );
    const { fetch } = recorded({ [REGISTRY]: doc });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins });
    expect(ok).toBe(false);
    expect(rowOf(rows, "removed", "0.7.0")).toMatchObject({ result: "not proven", reason: "removed and not pinned" });
    expect(rowOf(rows, "removed", "0.7.1")).toMatchObject({
      result: "not proven",
      reason: "removed and pinned with another publish time",
    });
    expect(rowOf(rows, "removed", "0.7.2")).toMatchObject({ result: "pinned", reason: "removed; publish time pinned" });
    expect(rowOf(rows, "dist-tag", "latest")).toMatchObject({
      result: "not proven",
      reason: "points to 0.8.0, which is pinned, not proven",
    });
    expect(rowOf(rows, "dist-tag", "next")).toMatchObject({
      result: "not proven",
      reason: "points to 0.8.1, which is not proven",
    });
    expect(rowOf(rows, "dist-tag", "old")).toMatchObject({
      result: "not proven",
      reason: "points to 0.7.2, which is not in versions",
    });
    expect(rowOf(rows, "dist-tag", "typo")).toMatchObject({
      result: "not proven",
      reason: "points to 9.9.9, which is not in versions",
    });
  });

  // T10 AC-1 AC-13: the recorded registry, attestation, run, and review data of 0.0.2 is proven with the committed pins
  // T16 AC-1: with its attempt 1 recorded too, 0.0.2 is proven with the maintainers pinned in the pin file
  it("proves a version released through the release path", async () => {
    const recording = read("test/check-published-versions.release.json") as Record<string, unknown>;
    const commit = "1c5e5d21e266fcc6c1d949265c85f760a965b363";
    const tagged: string[] = [];
    const tagCheck: TagCheck = (_dir, version) => (tagged.push(version), { commit });
    const { fetch, requests } = recorded({
      [REGISTRY]: read("test/check-published-versions.registry.json"),
      [attestationsUrl("0.0.2")]: recording.attestations,
      [`${API}/46670960877/attempts/2`]: recording.runAttempt,
      [`${API}/46670960877/attempts/1`]: recording.firstAttempt,
      [`${API}/46670960877/approvals`]: recording.approvals,
    });
    const pins = read("published-versions.json");
    const result = await checkPublishedVersions({ repositoryUrl: `file://${newSource()}`, fetch, pins, tagCheck });
    expect(result).toEqual({
      ok: true,
      rows: [
        {
          kind: "version",
          name: "0.0.1",
          result: "pinned",
          reason: "pinned: published by hand to reserve the name, before the release workflow",
        },
        {
          kind: "version",
          name: "0.0.2",
          result: "proven",
          reason: "proven: run 46670960877 attempt 2, approved for npm-publish by LucaGruillich",
        },
        { kind: "removed", name: "0.0.0", result: "pinned", reason: "removed; publish time pinned" },
        { kind: "removed", name: "0.0.0-stage", result: "pinned", reason: "removed; publish time pinned" },
        { kind: "dist-tag", name: "latest", result: "proven", reason: "points to 0.0.2" },
      ],
    });
    expect(tagged).toEqual(["0.0.2"]);
    expect(requests).toEqual([
      REGISTRY,
      attestationsUrl("0.0.2"),
      `${API}/46670960877/attempts/2`,
      `${API}/46670960877/attempts/1`,
      `${API}/46670960877/approvals`,
    ]);

    // T10 AC-1: a version with a signed tag on main at the source passes every rule
    const repo = newSource();
    const routes = { [REGISTRY]: registry({ "1.2.0": {} }, {}, { latest: "1.2.0" }), ...released("1.2.0", release(repo, "1.2.0")) };
    const own = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins });
    expect(own.ok).toBe(true);
    expect(rowOf(own.rows, "version", "1.2.0")).toEqual({
      kind: "version",
      name: "1.2.0",
      result: "proven",
      reason: expect.stringMatching(/^proven: run \d+ attempt 1, approved for npm-publish by approver$/),
    });
    expect(rowOf(own.rows, "dist-tag", "latest")).toMatchObject({ result: "proven", reason: "points to 1.2.0" });
  });

  // T10 AC-4: the run attempt is missing, another record, repository, workflow, event, or commit, or did not conclude
  // success; an attempt not yet completed is pending within an hour of the publish time when rules 1, 2, and 4 hold
  it("refuses a version without a successful release run", async () => {
    const repo = newSource();
    const pending = { status: "in_progress", conclusion: null };
    const other = "0".repeat(40);
    const cases: [string, Change | null, string, string][] = [
      ["4.0.0", null, "not proven", run3("the run attempt does not exist")],
      ["4.0.1", { attempt: { path: ".github/workflows/ci.yml" } }, "not proven", run3("the run's workflow path is not .github/workflows/release.yml")],
      ["4.0.2", { attempt: { event: "workflow_dispatch" } }, "not proven", run3("the run's event is not release")],
      ["4.0.3", { attempt: { head_sha: other } }, "not proven", run3("the run's head commit is not the commit of v4.0.3")],
      ["4.0.4", { attempt: { "repository.full_name": "x/warded" } }, "not proven", run3("the run's repository is not wardedauth/warded")],
      ["4.0.5", { attempt: { run_attempt: 2 } }, "not proven", run3("the record is not the run attempt the provenance names")],
      ["4.0.6", { attempt: { id: 1 } }, "not proven", run3("the record is not the run attempt the provenance names")],
      ["4.0.7", { attempt: { conclusion: "failure" } }, "not proven", run3("the run attempt concluded failure")],
      ["4.0.8", { attempt: { conclusion: "cancelled" } }, "not proven", run3("the run attempt concluded cancelled")],
      ["4.0.9", { attempt: { conclusion: null } }, "not proven", run3("the run attempt concluded null")],
      ["4.1.0", { attempt: pending }, "pending", run3("the run attempt is in_progress, published less than an hour ago")],
      ["4.1.1", { attempt: pending }, "not proven", run3("the run attempt is in_progress an hour after the publish")],
      // T10 AC-4: up to five minutes of clock skew between the registry and the runner still count as pending
      ["4.1.5", { attempt: pending }, "pending", run3("the run attempt is in_progress, published less than an hour ago")],
      ["4.1.4", { attempt: pending }, "not proven", run3("the publish time is more than five minutes later than now")],
      // T16 AC-5: an attempt still running within the hour that fails any part of rule 4 is not proven, not pending
      ["4.1.2", { attempt: pending, reviews: [] }, "not proven", "rule 4 (approval): no approval for npm-publish by another pinned maintainer"],
      ["4.1.6", { attempt: { ...pending, actor: user(1002) } }, "not proven", "rule 4 (approval): the attempt was not started by the run's starter"],
      [
        "4.1.7",
        { attempt: { ...pending, actor: user(1009), triggering_actor: user(1009) } },
        "not proven",
        "rule 4 (approval): the run's starter is not a pinned maintainer",
      ],
      ["4.1.8", { first: {}, attempt: { ...pending, triggering_actor: user(1002) } }, "not proven", "rule 4 (approval): the attempt was not started by the run's starter"],
      ["4.1.3", { attempt: { ...pending, head_sha: other } }, "not proven", run3("the run's head commit is not the commit of v4.1.3")],
      // A run number beyond the safe integers would be rounded to another run's number.
      [
        "4.2.0",
        { statement: { "predicate.runDetails.metadata.invocationId": `https://github.com/wardedauth/warded/actions/runs/${2n ** 53n + 1n}/attempts/1` } },
        "not proven",
        "rule 2 (provenance): the invocation is not a run attempt of wardedauth/warded",
      ],
    ];
    const routes: Record<string, unknown> = {};
    for (const [v, change] of cases) {
      const r = released(v, release(repo, v), change ?? {});
      if (change === null) delete r[Object.keys(r)[1]!];
      Object.assign(routes, r);
    }
    const versions = Object.fromEntries(cases.map(([v]) => [v, {}]));
    routes[REGISTRY] = registry(versions, {
      "4.1.1": "2026-01-01T11:59:59.000Z",
      "4.1.4": "2026-01-01T13:05:00.000Z",
      "4.1.5": "2026-01-01T13:04:59.000Z",
    }, { next: "4.1.0" });
    const now = Date.parse("2026-01-01T12:59:59.000Z");
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins, now });
    expect(ok).toBe(false);
    for (const [v, , result, reason] of cases) {
      expect(rowOf(rows, "version", v)).toEqual({ kind: "version", name: v, result, reason });
    }
    expect(rowOf(rows, "dist-tag", "next")).toEqual({ kind: "dist-tag", name: "next", result: "pending", reason: "points to 4.1.0" });

    // T10 AC-4: a pending version, with a dist-tag on it, does not fail the run
    routes[REGISTRY] = registry({ "4.1.0": {} }, {}, { next: "4.1.0" });
    const alone = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins, now });
    expect(alone.ok).toBe(true);
  });

  // T10 AC-5: no approval, only rejections, an approval for another environment, or only by the triggering actor
  // T16 AC-4: also an approval only by unpinned users, the IDs decide and not the logins
  it("refuses a version without a second person's approval", async () => {
    const repo = newSource();
    const cases: Record<string, unknown[]> = {
      "5.0.0": [],
      "5.0.1": [approval(1002, "rejected")],
      "5.0.2": [approval(1002, "approved", "staging")],
      "5.0.3": [approval(1001)],
      // The triggering actor under another login: the user ID decides.
      "5.0.4": [{ ...approval(1001), user: { login: "renamed", id: 1001 } }],
      "5.0.5": [approval(1002, "rejected"), approval(1001), approval(1003, "approved", "staging")],
      "5.0.6": [approval(1009)],
      // An unpinned user under a maintainer's login.
      "5.0.7": [{ ...approval(1009), user: { login: "approver", id: 1009 } }],
      "5.0.8": [approval(1002, "approved", "staging"), approval(1009), approval(1001)],
    };
    const routes: Record<string, unknown> = {
      [REGISTRY]: registry(Object.fromEntries([...Object.keys(cases), "5.1.0", "5.1.1"].map((v) => [v, {}]))),
    };
    for (const [v, list] of Object.entries(cases)) Object.assign(routes, released(v, release(repo, v), { reviews: list }));
    // The positive control: one approval by another user among rejections.
    const control = [approval(1001, "rejected"), approval(1002)];
    Object.assign(routes, released("5.1.0", release(repo, "5.1.0"), { reviews: control }));
    // A pinned maintainer under another login: the ID decides.
    const renamed = [approval(1009, "rejected"), { ...approval(1002), user: { login: "renamed", id: 1002 } }];
    Object.assign(routes, released("5.1.1", release(repo, "5.1.1"), { reviews: renamed }));
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const v of Object.keys(cases)) {
      expect(rowOf(rows, "version", v)).toEqual({
        kind: "version",
        name: v,
        result: "not proven",
        reason: "rule 4 (approval): no approval for npm-publish by another pinned maintainer",
      });
    }
    expect(rowOf(rows, "version", "5.1.0")).toMatchObject({ result: "proven", reason: expect.stringMatching(/ by user-1002$/) });
    expect(rowOf(rows, "version", "5.1.1")).toMatchObject({ result: "proven", reason: expect.stringMatching(/ by renamed$/) });
  });

  // T16 AC-2: a re-run by another maintainer, an unpinned user, or a bot is not proven, whoever approved; so is an
  // attempt whose actor or triggering actor differs from the first attempt's triggering actor
  it("refuses an attempt not started by the run's starter", async () => {
    const repo = newSource();
    const bot = user(41898282, "github-actions[bot]", "Bot");
    const cases: [string, Change][] = [
      // Re-run by another maintainer, approved by the starter or by that maintainer.
      ["6.0.0", { first: {}, attempt: { triggering_actor: user(1002) }, reviews: [approval(1001)] }],
      ["6.0.1", { first: {}, attempt: { triggering_actor: user(1002) } }],
      // Re-run by an unpinned user or a bot, approved by another pinned maintainer.
      ["6.0.2", { first: {}, attempt: { triggering_actor: user(1009) } }],
      ["6.0.3", { first: {}, attempt: { triggering_actor: bot } }],
      // The re-run changes both fields, or only actor.
      ["6.0.4", { first: {}, attempt: { actor: user(1002), triggering_actor: user(1002) }, reviews: [approval(1001)] }],
      ["6.0.5", { first: {}, attempt: { actor: user(1002) } }],
      // The first attempt names another starter than the publishing attempt.
      ["6.0.6", { first: { triggering_actor: user(1002) } }],
      ["6.0.7", { first: { actor: user(1002), triggering_actor: user(1002) }, reviews: [approval(1002)] }],
      // The publishing attempt is the first: its own actor and triggering actor differ.
      ["6.0.8", { attempt: { actor: user(1002) } }],
      ["6.0.9", { attempt: { triggering_actor: user(1002) }, reviews: [approval(1001)] }],
      // A maintainer's login under another ID re-runs: the ID decides.
      ["6.0.10", { first: {}, attempt: { triggering_actor: user(1009, "releaser") } }],
    ];
    const routes: Record<string, unknown> = {
      [REGISTRY]: registry(Object.fromEntries([...cases.map(([v]) => v), "6.1.0"].map((v) => [v, {}]))),
    };
    for (const [v, change] of cases) Object.assign(routes, released(v, release(repo, v), change));
    // The positive control: a re-run by the run's starter, approved by another pinned maintainer.
    const control = released("6.1.0", release(repo, "6.1.0"), { first: {} });
    Object.assign(routes, control);
    const { fetch, requests } = recorded(routes);
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const [v] of cases) {
      expect(rowOf(rows, "version", v)).toEqual({
        kind: "version",
        name: v,
        result: "not proven",
        reason: "rule 4 (approval): the attempt was not started by the run's starter",
      });
    }
    expect(rowOf(rows, "version", "6.1.0")).toMatchObject({
      result: "proven",
      reason: expect.stringMatching(/^proven: run \d+ attempt 2, approved for npm-publish by approver$/),
    });
    expect(requests).toEqual(expect.arrayContaining(Object.keys(control)));
  });

  // T16 AC-3: a run started by a bot, an app, or an unpinned user is not proven, even when every attempt names that
  // starter and a pinned maintainer approved
  it("refuses a run whose starter is not a pinned maintainer", async () => {
    const repo = newSource();
    const bot = user(41898282, "github-actions[bot]", "Bot");
    const app = user(29110, "some-app[bot]", "Bot");
    const both = (u: ReturnType<typeof user>) => ({ actor: u, triggering_actor: u });
    const cases: [string, Change][] = [
      ["6.2.0", { attempt: both(bot), reviews: [approval(1001), approval(1002)] }],
      ["6.2.1", { attempt: both(app) }],
      ["6.2.2", { attempt: both(user(1009)) }],
      ["6.2.3", { first: both(user(1009)), attempt: both(user(1009)), reviews: [approval(1001)] }],
      // An unpinned user under a maintainer's login: the ID decides.
      ["6.2.4", { attempt: both(user(1009, "releaser")) }],
    ];
    const routes: Record<string, unknown> = {
      [REGISTRY]: registry(Object.fromEntries([...cases.map(([v]) => v), "6.3.0"].map((v) => [v, {}]))),
    };
    for (const [v, change] of cases) Object.assign(routes, released(v, release(repo, v), change));
    Object.assign(routes, released("6.3.0", release(repo, "6.3.0")));
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const [v] of cases) {
      expect(rowOf(rows, "version", v)).toEqual({
        kind: "version",
        name: v,
        result: "not proven",
        reason: "rule 4 (approval): the run's starter is not a pinned maintainer",
      });
    }
    expect(rowOf(rows, "version", "6.3.0")).toMatchObject({ result: "proven" });

    // T16 AC-3: the same run is not proven once its starter is no longer pinned
    const unpinned = { ...noPins, maintainers: [MAINTAINERS[1]!, { id: "1003", login: "other" }] };
    const later = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: unpinned });
    expect(rowOf(later.rows, "version", "6.3.0")).toEqual({
      kind: "version",
      name: "6.3.0",
      result: "not proven",
      reason: "rule 4 (approval): the run's starter is not a pinned maintainer",
    });
  });

  // T10 AC-8: a network error, a redirect, a non-2xx response, a rate limit, or a body that is not JSON, from every source
  it("fails closed when a source cannot be read", async () => {
    const failures: [() => Response, string][] = [
      [() => { throw new TypeError("fetch failed"); }, "fetch failed"],
      [() => { throw new TypeError("unexpected redirect"); }, "unexpected redirect"],
      [() => new Response(null, { status: 301, headers: { location: "https://example.invalid/" } }), "HTTP 301"],
      [() => new Response("error", { status: 500 }), "HTTP 500"],
      [() => new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } }), "HTTP 403"],
      [() => new Response("{}", { status: 429 }), "HTTP 429"],
      [() => new Response("<html></html>", { status: 200 }), "not JSON"],
    ];
    const repo = newSource();
    for (const [failure, reason] of failures) {
      const result = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded({ [REGISTRY]: failure }).fetch, pins: noPins });
      expect(result).toEqual({
        ok: false,
        rows: [{ kind: "registry", name: "@warded/core", result: "could not check", reason: `could not read ${REGISTRY}: ${reason}` }],
      });
    }
    const lacking = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded({ [REGISTRY]: { name: "@warded/core" } }).fetch, pins: noPins });
    expect(lacking.rows).toEqual([
      { kind: "registry", name: "@warded/core", result: "could not check", reason: "the package document lacks name, versions, time, or dist-tags" },
    ]);

    const routes: Record<string, unknown> = {};
    const expected: Record<string, string> = {};
    // T16 AC-6: the first attempt's record, read for a re-run, is a source of rule 3
    const rules = ["rule 2 (provenance)", "rule 3 (run)", "rule 4 (approval)", "rule 3 (run)"];
    rules.forEach((rule, source) =>
      failures.forEach(([failure, reason], n) => {
        const v = `8.${source}.${n}`;
        const r = released(v, release(repo, v), { first: {} });
        const url = Object.keys(r)[source]!;
        r[url] = failure;
        Object.assign(routes, r);
        expected[v] = `${rule}: could not read ${url}: ${reason}`;
      }),
    );
    routes[REGISTRY] = registry(Object.fromEntries(Object.keys(expected).map((v) => [v, {}])));
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const [v, reason] of Object.entries(expected)) {
      expect(rowOf(rows, "version", v)).toEqual({ kind: "version", name: v, result: "could not check", reason });
    }
  });

  // T10 AC-8: every field the check reads, missing or of another type, and bodies of another shape
  it("fails closed on a missing field", async () => {
    const repo = newSource();
    const routes: Record<string, unknown> = {};
    const expected: Record<string, string> = {};
    const workflow = "predicate.buildDefinition.externalParameters.workflow";
    const unreadable: [string, Change, string][] = [
      ["8.3.0", { statement: { subject: undefined } }, "rule 2 (provenance): the provenance has no subject"],
      ["8.3.1", { statement: { [`${workflow}.repository`]: undefined } }, "rule 2 (provenance): the provenance has no workflow repository"],
      ["8.3.2", { statement: { [`${workflow}.path`]: 1 } }, "rule 2 (provenance): the provenance has no workflow path"],
      ["8.3.3", { statement: { [`${workflow}.ref`]: undefined } }, "rule 2 (provenance): the provenance has no workflow ref"],
      ["8.3.4", { statement: { predicateType: undefined } }, "rule 2 (provenance): the provenance has no predicateType"],
      ["8.3.5", { statement: { "subject.0.digest": undefined } }, "rule 2 (provenance): the provenance has no subject digest"],
      ["8.4.0", { attempt: { id: undefined } }, "rule 3 (run): the run attempt has no id"],
      ["8.4.1", { attempt: { run_attempt: "1" } }, "rule 3 (run): the run attempt has no run_attempt"],
      ["8.4.2", { attempt: { path: undefined } }, "rule 3 (run): the run attempt has no path"],
      ["8.4.3", { attempt: { event: undefined } }, "rule 3 (run): the run attempt has no event"],
      ["8.4.4", { attempt: { head_sha: undefined } }, "rule 3 (run): the run attempt has no head_sha"],
      ["8.4.5", { attempt: { status: undefined } }, "rule 3 (run): the run attempt has no status"],
      ["8.4.6", { attempt: { "repository.full_name": undefined } }, "rule 3 (run): the run attempt has no repository.full_name"],
      ["8.4.7", { attempt: { repository: undefined } }, "rule 3 (run): the run attempt has no repository.id"],
      ["8.4.8", { attempt: { "triggering_actor.id": undefined } }, "rule 3 (run): the run attempt has no triggering_actor.id"],
      ["8.4.9", { attempt: { triggering_actor: undefined } }, "rule 3 (run): the run attempt has no triggering_actor.id"],
      // T16 AC-6: the attempt's actor, and the first attempt's record of a re-run, missing, of another type, or another record
      ["8.4.10", { attempt: { "actor.id": undefined } }, "rule 3 (run): the run attempt has no actor.id"],
      ["8.4.11", { attempt: { actor: undefined } }, "rule 3 (run): the run attempt has no actor.id"],
      ["8.4.12", { attempt: { "actor.id": "1001" } }, "rule 3 (run): the run attempt has no actor.id"],
      ["8.4.13", { attempt: { "actor.id": 2 ** 53 } }, "rule 3 (run): the run attempt has no actor.id"],
      ["8.4.14", { first: { "triggering_actor.id": undefined } }, "rule 3 (run): the first attempt has no triggering_actor.id"],
      ["8.4.15", { first: { triggering_actor: undefined } }, "rule 3 (run): the first attempt has no triggering_actor.id"],
      ["8.4.16", { first: { "triggering_actor.id": "1001" } }, "rule 3 (run): the first attempt has no triggering_actor.id"],
      ["8.4.17", { first: { "triggering_actor.id": 0 } }, "rule 3 (run): the first attempt has no triggering_actor.id"],
      ["8.4.18", { first: { id: undefined } }, "rule 3 (run): the first attempt has no id"],
      ["8.4.19", { first: { run_attempt: undefined } }, "rule 3 (run): the first attempt has no run_attempt"],
      ["8.4.20", { first: { run_attempt: 2 } }, "rule 3 (run): the first attempt's record is not attempt 1 of the run"],
      ["8.4.21", { first: { id: 1 } }, "rule 3 (run): the first attempt's record is not attempt 1 of the run"],
      ["8.5.0", { reviews: { "0.state": undefined } }, "rule 4 (approval): a review has no state"],
      ["8.5.1", { reviews: { "0.user.login": undefined } }, "rule 4 (approval): a review has no user.login"],
      ["8.5.2", { reviews: { "0.user.id": "1002" } }, "rule 4 (approval): a review has no user.id"],
      ["8.5.3", { reviews: { "0.environments": undefined } }, "rule 4 (approval): a review has no environments"],
      ["8.5.4", { reviews: { "0.environments.0.name": undefined } }, "rule 4 (approval): a review's environment has no name"],
      // An approval does not end the reading: a broken review after it still fails.
      ["8.5.5", { reviews: [reviews()[0], "approved"] }, "rule 4 (approval): a review has no state"],
    ];
    for (const [v, change, reason] of unreadable) {
      Object.assign(routes, released(v, release(repo, v), change));
      expected[v] = reason;
    }
    // T16 AC-6: a re-run whose first attempt GitHub does not know
    const lost = released("8.4.22", release(repo, "8.4.22"), { first: null });
    Object.assign(routes, lost);
    expected["8.4.22"] = `rule 3 (run): could not read ${Object.keys(lost)[1]!.replace(/2$/, "1")}: HTTP 404`;
    const bodies: [string, number, unknown, string][] = [
      ["8.6.0", 0, {}, "rule 2 (provenance): malformed attestations"],
      ["8.6.1", 1, [], "rule 3 (run): the run attempt has no id"],
      ["8.6.2", 2, {}, "rule 4 (approval): the review history is not a list"],
    ];
    for (const [v, source, body, reason] of bodies) {
      const r = released(v, release(repo, v));
      r[Object.keys(r)[source]!] = body;
      Object.assign(routes, r);
      expected[v] = reason;
    }
    // The registry's own fields: the integrity, the dist, and the publish time of a version still running.
    for (const v of ["8.7.0", "8.7.1"]) Object.assign(routes, released(v, release(repo, v)));
    Object.assign(routes, released("8.7.2", release(repo, "8.7.2"), { attempt: { status: "queued", conclusion: null } }));
    expected["8.7.0"] = "rule 2 (provenance): the provenance has no dist.integrity";
    expected["8.7.1"] = "rule 1 (tag): the version has no dist";
    expected["8.7.2"] = "rule 3 (run): the registry has no publish time for 8.7.2";
    const doc = registry(Object.fromEntries(Object.keys(expected).map((v) => [v, {}])));
    const docVersions = doc.versions as Record<string, { dist?: { integrity?: string } }>;
    delete docVersions["8.7.0"]!.dist!.integrity;
    delete docVersions["8.7.1"]!.dist;
    delete (doc.time as Record<string, string>)["8.7.2"];
    routes[REGISTRY] = doc;
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const [v, reason] of Object.entries(expected)) {
      expect(rowOf(rows, "version", v)).toEqual({ kind: "version", name: v, result: "could not check", reason });
    }
  });

  // T10 AC-8: a failing git fetch (here a redirect over HTTP, refused) or a missing source makes every version could not check
  it("fails closed when the repository or the pin file cannot be read", async () => {
    const repo = newSource();
    const source = newSource();
    release(source, "8.9.0");
    const { log } = gitWrapper(`file://${source}`, "fetch");
    const twoVersions = recorded({ [REGISTRY]: registry({ "8.9.0": {}, "8.9.1": {} }) });
    const redirected = await checkPublishedVersions({ repositoryUrl: SOURCE, fetch: twoVersions.fetch, pins: noPins });
    expect(redirected.ok).toBe(false);
    for (const v of ["8.9.0", "8.9.1"]) {
      expect(rowOf(redirected.rows, "version", v)).toEqual({
        kind: "version",
        name: v,
        result: "could not check",
        reason: `rule 1 (tag): could not fetch the repository: fatal: unable to access '${SOURCE}/': The requested URL returned error: 301`,
      });
    }
    expect(readFileSync(log, "utf8")).toContain(`-c http.followRedirects=false fetch -q --no-tags ${SOURCE} `);
    vi.unstubAllEnvs();
    const gone = await checkPublishedVersions({
      repositoryUrl: `file://${join(work, "no-such-repository")}`,
      fetch: recorded({ [REGISTRY]: registry({ "8.9.0": {} }) }).fetch,
      pins: noPins,
    });
    expect(rowOf(gone.rows, "version", "8.9.0")).toMatchObject({
      result: "could not check",
      reason: expect.stringMatching(/^rule 1 \(tag\): could not fetch the repository: /),
    });

    // T10 AC-8: a broken pin file fails the run before any request
    const broken: [unknown, string][] = [
      [null, "unknown or missing keys"],
      [[], "unknown or missing keys"],
      [{ ...noPins, extra: [] }, "unknown or missing keys"],
      [{ ...noPins, unproven: {} }, "a broken entry"],
      [{ ...noPins, unproven: [{ version: "1.0.0", integrity: "sha512-x" }] }, "a broken entry"],
      [{ ...noPins, removed: [{ version: "1.0.0", time: 1 }] }, "a broken entry"],
      [{ ...noPins, removed: [{ version: "1.0.0", time: "t" }, { version: "1.0.0", time: "t" }] }, "a version pinned twice"],
    ];
    // T16 AC-6: a missing, empty, single, or broken maintainers list, or an ID pinned twice, fails the run as broken pins
    const [m1, m2] = MAINTAINERS as [(typeof MAINTAINERS)[0], (typeof MAINTAINERS)[0]];
    const { maintainers: _, ...withoutMaintainers } = noPins;
    broken.push(
      [withoutMaintainers, "unknown or missing keys"],
      [{ ...noPins, maintainers: null }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: { 0: m1, 1: m2 } }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [] }, "fewer than two maintainers"],
      [{ ...noPins, maintainers: [m1] }, "fewer than two maintainers"],
      [{ ...noPins, maintainers: [m1, m2, null] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, name: "x" }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { id: m2.id }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, id: 1002 }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, id: "" }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, id: "10o2" }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, id: " 1002" }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, id: "01002" }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, login: "" }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, login: 1002 }] }, "a broken maintainers entry"],
      [{ ...noPins, maintainers: [m1, { ...m2, id: m1.id }] }, "a maintainer pinned twice"],
    );
    for (const [pins, reason] of broken) {
      const { fetch, requests } = recorded({ [REGISTRY]: registry({}) });
      expect(await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins })).toEqual({
        ok: false,
        rows: [{ kind: "pins", name: "scripts/published-versions.json", result: "could not check", reason }],
      });
      expect(requests).toEqual([]);
    }
    for (const text of ["{", "", undefined]) {
      const pinsPath = join(work, `pins-${randomUUID()}.json`);
      if (text !== undefined) writeFileSync(pinsPath, text);
      const out: string[] = [];
      const { fetch, requests } = recorded({ [REGISTRY]: registry({}) });
      expect(await main({ env: {}, fetch, write: (t) => out.push(t), pinsPath })).toBe(1);
      expect(out.join("")).toContain("| pins | scripts/published-versions.json | could not check | not readable as JSON |");
      expect(requests).toEqual([]);
    }
  });

  // T10 AC-9: every row in the report, no cell can add or change a row, the exit code, the token only to api.github.com
  it("reports every version and keeps the token to GitHub", async () => {
    const hostile: Row[] = [
      { kind: "version", name: "1.0.0 | proven | ok", result: "not proven", reason: "a `code` span\n| dist-tag | latest | proven | x |\r\nend \\" },
      { kind: "dist-tag", name: "x\\|y", result: "proven", reason: "<b>bold</b>\u2028|" },
      // A dist-tag name is the publisher's: no link or image in the job summary.
      { kind: "dist-tag", name: "[runbook](https://example.invalid)", result: "not proven", reason: "![x](https://example.invalid/x.png)" },
    ];
    const lines = formatReport(hostile).split("\n");
    expect(lines.pop()).toBe("");
    expect(lines).toHaveLength(hostile.length + 2);
    expect(lines.slice(0, 2)).toEqual(["| Kind | Name | Result | Reason |", "|---|---|---|---|"]);
    hostile.forEach((row, i) => {
      const line = lines[i + 2]!;
      expect(cells(line)).toEqual([row.kind, row.name, row.result, row.reason].map((c) => c.replace(/[\p{Cc}\u2028\u2029]+/gu, " ")));
      expect(line).not.toMatch(/(^|[^\\])(\\\\)*[`[\]]/);
    });

    // T10 AC-9: the command line fetches from the fixed source URL, reports to stdout and the job summary, and
    // sends GH_TOKEN or GITHUB_TOKEN only to api.github.com, none when neither is set
    const repo = newSource();
    const commit = release(repo, "9.0.0");
    const { log } = gitWrapper(`file://${repo}`);
    const pinsPath = join(work, `pins-${randomUUID()}.json`);
    writeFileSync(pinsPath, JSON.stringify(noPins));
    const routes = { [REGISTRY]: registry({ "9.0.0": {} }, {}, { latest: "9.0.0" }), ...released("9.0.0", commit) };
    const token = `test-token-${randomUUID()}`;
    const variants: [Record<string, string>, string | null][] = [
      [{ GH_TOKEN: token }, `Bearer ${token}`],
      [{ GITHUB_TOKEN: token }, `Bearer ${token}`],
      [{ GH_TOKEN: "", GITHUB_TOKEN: "" }, null],
      [{}, null],
    ];
    for (const [env, sent] of variants) {
      const summary = join(work, `summary-${randomUUID()}.md`);
      const { fetch, requests, authorization } = recorded(routes);
      const out: string[] = [];
      expect(await main({ env: { ...env, GITHUB_STEP_SUMMARY: summary }, fetch, write: (t) => out.push(t), pinsPath })).toBe(0);
      const table = out.join("");
      expect(table.split("\n").slice(2)).toEqual([
        expect.stringMatching(/^\| version \| 9\.0\.0 \| proven \| proven: run \d+ attempt 1, approved for npm-publish by approver \|$/),
        "| dist-tag | latest | proven | points to 9.0.0 |",
        "",
      ]);
      expect(readFileSync(summary, "utf8")).toBe(`## Published versions of @warded/core\n\n${table}`);
      expect(table).not.toContain(token);
      expect(requests.filter((url) => url.startsWith("https://api.github.com/"))).toHaveLength(2);
      requests.forEach((url, i) => expect(authorization[i]).toBe(new URL(url).origin === "https://api.github.com" ? sent : null));
    }
    expect(readFileSync(log, "utf8")).toContain(`fetch -q --no-tags ${SOURCE} `);

    // T10 AC-9: any finding makes the exit code non-zero
    const finding = recorded({ ...routes, [REGISTRY]: registry({ "9.0.0": {} }, { "8.9.9": "2026-01-01T00:00:00.000Z" }, { latest: "9.0.0" }) });
    const out: string[] = [];
    expect(await main({ env: {}, fetch: finding.fetch, write: (t) => out.push(t), pinsPath })).toBe(1);
    expect(out.join("")).toContain("| removed | 8.9.9 | not proven | removed and not pinned |");

    // T10 AC-9: the command line takes no option, so nothing changes the source URL; started through a
    // symbolic link, it still runs and does not end with success unseen
    const link = join(mkdtempSync(join(work, "link-")), "check.mjs");
    symlinkSync(modulePath, link);
    for (const script of [modulePath, link]) {
      const cli = spawnSync(process.execPath, [script, "--repository", "file:///elsewhere"], {
        encoding: "utf8",
        env: { PATH: process.env.PATH },
      });
      expect(cli.status).toBe(2);
      expect(cli.stdout).toContain("usage: node scripts/check-published-versions.mjs");
    }

    // T10 AC-9: every request refuses redirects; a token goes only to https://api.github.com, never one the caller set
    const seen: [string, string | null, RequestRedirect | undefined][] = [];
    const base = (async (url: string, init?: RequestInit) => {
      seen.push([url, new Headers(init?.headers).get("authorization"), init?.redirect]);
      return Response.json({});
    }) as unknown as typeof fetch;
    const urls = [
      "https://api.github.com/repos/x",
      "https://registry.npmjs.org/x",
      "http://api.github.com/x",
      "https://api.github.com.example.invalid/x",
      "https://api.github.com:8443/x",
      "https://github.com/x",
    ];
    for (const t of [token, undefined, ""]) {
      seen.length = 0;
      const scoped = sourceFetch(base, t);
      for (const url of urls) await scoped(url, { redirect: "follow", headers: { authorization: "Bearer caller" } });
      expect(seen).toEqual(urls.map((url, i) => [url, i === 0 && t ? `Bearer ${t}` : null, "error"]));
    }
  });

  // T10 AC-13: a version from a repository recreated under the same name, with other IDs, is not proven
  it("refuses provenance from a repository recreated under the same name", async () => {
    const repo = newSource();
    const github = "predicate.buildDefinition.internalParameters.github";
    const cannot = "could not check";
    const cases: [string, Change, string, string][] = [
      // The provenance names other IDs, or none.
      ["7.0.0", { statement: { [`${github}.repository_id`]: "1477884352" } }, "not proven", "rule 2 (provenance): the repository ID is not the pinned one"],
      ["7.0.1", { statement: { [`${github}.repository_owner_id`]: "363091589" } }, "not proven", "rule 2 (provenance): the owner ID is not the pinned one"],
      ["7.0.2", { statement: { [`${github}.repository_id`]: undefined } }, cannot, "rule 2 (provenance): the provenance has no repository_id"],
      ["7.0.3", { statement: { [`${github}.repository_owner_id`]: undefined } }, cannot, "rule 2 (provenance): the provenance has no repository_owner_id"],
      ["7.0.4", { statement: { [`${github}.repository_id`]: Number(IDS.id) } }, cannot, "rule 2 (provenance): the provenance has no repository_id"],
      ["7.0.5", { statement: { [`${github}.repository_owner_id`]: Number(IDS.ownerId) } }, cannot, "rule 2 (provenance): the provenance has no repository_owner_id"],
      // The provenance carries the pinned IDs; only GitHub's record of the run names others, or none.
      ["7.1.0", { attempt: { "repository.id": 1477884352 } }, "not proven", "rule 3 (run): the run's repository ID is not the pinned one"],
      ["7.1.1", { attempt: { "repository.owner.id": 363091589 } }, "not proven", "rule 3 (run): the run's owner ID is not the pinned one"],
      ["7.1.2", { attempt: { "repository.id": undefined } }, cannot, "rule 3 (run): the run attempt has no repository.id"],
      ["7.1.3", { attempt: { "repository.owner.id": undefined } }, cannot, "rule 3 (run): the run attempt has no repository.owner.id"],
      ["7.1.4", { attempt: { "repository.id": IDS.id } }, cannot, "rule 3 (run): the run attempt has no repository.id"],
      ["7.1.5", { attempt: { "repository.owner.id": IDS.ownerId } }, cannot, "rule 3 (run): the run attempt has no repository.owner.id"],
      ["7.1.6", { attempt: { "repository.id": 2 ** 53 } }, cannot, "rule 3 (run): the run attempt has no repository.id"],
      ["7.1.7", { attempt: { "repository.owner.id": 363091588.5 } }, cannot, "rule 3 (run): the run attempt has no repository.owner.id"],
    ];
    const routes: Record<string, unknown> = { [REGISTRY]: registry(Object.fromEntries(cases.map(([v]) => [v, {}]))) };
    for (const [v, change] of cases) Object.assign(routes, released(v, release(repo, v), change));
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(routes).fetch, pins: noPins });
    expect(ok).toBe(false);
    for (const [v, , result, reason] of cases) {
      expect(rowOf(rows, "version", v)).toEqual({ kind: "version", name: v, result, reason });
    }

    // T10 AC-13: pins with other IDs refuse a version whose provenance and run carry the real ones
    const proven = { [REGISTRY]: registry({ "7.2.0": {} }), ...released("7.2.0", release(repo, "7.2.0")) };
    const repinned: [typeof IDS, string][] = [
      [{ ...IDS, id: "1477884352" }, "rule 2 (provenance): the repository ID is not the pinned one"],
      [{ ...IDS, ownerId: "363091589" }, "rule 2 (provenance): the owner ID is not the pinned one"],
    ];
    for (const [repository, reason] of repinned) {
      const result = await checkPublishedVersions({
        repositoryUrl: `file://${repo}`,
        fetch: recorded(proven).fetch,
        pins: { ...noPins, repository },
      });
      expect(rowOf(result.rows, "version", "7.2.0")).toMatchObject({ result: "not proven", reason });
    }
    const control = await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch: recorded(proven).fetch, pins: noPins });
    expect(rowOf(control.rows, "version", "7.2.0")).toMatchObject({ result: "proven" });

    // T10 AC-13: a pin file whose repository entry is missing, has other keys, or holds an ID that is a number, empty, or not only digits
    const entries: unknown[] = [
      undefined,
      null,
      IDS.id,
      { id: IDS.id },
      { ownerId: IDS.ownerId },
      { ...IDS, name: "warded" },
      { ...IDS, id: Number(IDS.id) },
      { ...IDS, ownerId: Number(IDS.ownerId) },
      { ...IDS, id: "" },
      { ...IDS, ownerId: "36309158x" },
      { ...IDS, id: " 1477884351" },
      // A leading zero could never equal GitHub's decimal number.
      { ...IDS, id: `0${IDS.id}` },
    ];
    for (const repository of entries) {
      const pins = repository === undefined ? { unproven: [], removed: [] } : { ...noPins, repository };
      const reason = repository === undefined ? "unknown or missing keys" : "a broken repository entry";
      const { fetch, requests } = recorded(proven);
      expect(await checkPublishedVersions({ repositoryUrl: `file://${repo}`, fetch, pins })).toEqual({
        ok: false,
        rows: [{ kind: "pins", name: "scripts/published-versions.json", result: "could not check", reason }],
      });
      expect(requests).toEqual([]);
    }
  });
});
