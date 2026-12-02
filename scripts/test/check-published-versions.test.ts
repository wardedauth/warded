import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Attack tests for scripts/check-published-versions.mjs: every version on npm
// that the release path did not publish must be reported. The tests run
// offline: throwaway source repositories with SSH-signed tags, fetched by file
// URL, and recorded registry responses handed in as fetch.

type Row = { kind: string; name: string; result: string; reason: string };
type Check = (sources: { repositoryUrl: string; fetch: typeof fetch; pins: unknown }) => Promise<{
  ok: boolean;
  rows: Row[];
}>;

const scripts = join(dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = join(scripts, "check-published-versions.mjs");
const { checkPublishedVersions } = (await import(modulePath)) as { checkPublishedVersions: Check };

const REGISTRY = "https://registry.npmjs.org/@warded%2fcore";
const attestationsUrl = (v: string) => `https://registry.npmjs.org/-/npm/v1/attestations/@warded%2fcore@${v}`;
const SLSA = "https://slsa.dev/provenance/v1";
const noPins = { unproven: [], removed: [] };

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
function statement(version: string, commit: string) {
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
        resolvedDependencies: [
          { uri: `git+https://github.com/wardedauth/warded@refs/tags/v${version}`, digest: { gitCommit: commit } },
        ],
      },
      runDetails: {
        builder: { id: "https://github.com/actions/runner/github-hosted" },
        metadata: { invocationId: "https://github.com/wardedauth/warded/actions/runs/46670960877/attempts/2" },
      },
    },
  };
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

// Recorded responses by URL; every other URL is a 404. Logs each request.
function recorded(routes: Record<string, unknown>, onRequest: (url: string) => void = () => {}) {
  const requests: string[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    expect(init?.redirect).toBe("error");
    onRequest(url);
    return url in routes ? Response.json(routes[url]) : new Response("not found", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, requests };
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

describe("check-published-versions", () => {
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

  // T10 AC-2: a valid tag only in the caller's clone, with GIT_DIR and an insteadOf for the source URL set by the caller
  it("takes tags only from the source URL, whatever the caller's git environment", async () => {
    const source = newSource();
    commitVersion(source, "2.0.0");
    const caller = newSource();
    const commit = release(caller, "2.0.0");
    vi.stubEnv("GIT_DIR", join(caller, ".git"));
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", `url.file://${caller}.insteadOf`);
    vi.stubEnv("GIT_CONFIG_VALUE_0", `file://${source}`);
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
    };
    const routes: Record<string, unknown> = {};
    const commits: Record<string, string> = {};
    for (const v of Object.keys(reasons)) commits[v] = release(repo, v);
    // The positive control: a commit whose tree holds a marker file that must never reach the disk.
    const marker = `tagged-tree-${Date.now()}.txt`;
    commits["3.1.0"] = release(repo, "3.1.0", { [`packages/warded/${marker}`]: "tagged\n" });
    commitVersion(repo, "3.1.1");
    Object.entries(variants).forEach(([, change], i) => {
      const v = `3.0.${i + 2}`;
      const s = statement(v, commits[v]!);
      change(s);
      routes[attestationsUrl(v)] = attestationsOf(SLSA, s);
    });
    routes[attestationsUrl("3.0.1")] = attestationsOf("https://slsa.dev/provenance/v0.2", statement("3.0.1", commits["3.0.1"]!));
    routes[attestationsUrl("3.1.0")] = attestationsOf(SLSA, statement("3.1.0", commits["3.1.0"]!));
    const versions = Object.fromEntries([...Object.keys(reasons), "3.1.0"].map((v) => [v, {}]));
    versions["3.0.0"] = { attestations: false };
    routes[REGISTRY] = registry(versions);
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
    expect(requests).not.toContain(attestationsUrl("3.0.0"));
    // Rules 1 and 2 pass; the run is the first rule not reached.
    expect(rowOf(rows, "version", "3.1.0")).toEqual({
      kind: "version",
      name: "3.1.0",
      result: "not proven",
      reason: "rule 3 (run): not checked yet",
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.length).toBeGreaterThan(0);
    expect(seen[0]!.map((p) => basename(p))).not.toContain(marker);
    expect(readdirSync(scratch)).toEqual([]);
  });

  // T10 AC-6: a pinned version passes by its integrity alone, with no tag or attestation request
  it("accepts a pinned version only by its pinned integrity", async () => {
    const pins = {
      unproven: [{ version: "0.5.0", integrity: integrityOf("0.5.0"), reason: "published by hand" }],
      removed: [],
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
  it("pins 0.0.1 and the removed versions as the registry records them", async () => {
    const pins: unknown = JSON.parse(readFileSync(join(scripts, "published-versions.json"), "utf8"));
    const doc = registry(
      {
        "0.0.1": {
          integrity: "sha512-sjeM2xdmep9KxZbpv4sy93rLr8rie0OFeEkKuvt49IWV8czA7G/gxdU1qmRGcCorF4xzxZz+vJL7qTFGDZS3yw==",
          attestations: false,
        },
      },
      {
        "0.0.0": "2026-08-12T16:54:38.586Z",
        "0.0.0-stage": "2026-11-30T23:21:45.426Z",
        "0.0.1": "2026-11-30T23:23:22.125Z",
      },
    );
    const { fetch } = recorded({ [REGISTRY]: doc });
    const { ok, rows } = await checkPublishedVersions({ repositoryUrl: "file:///nonexistent", fetch, pins });
    expect(rows.map((r) => [r.kind, r.name, r.result])).toEqual([
      ["version", "0.0.1", "pinned"],
      ["removed", "0.0.0", "pinned"],
      ["removed", "0.0.0-stage", "pinned"],
    ]);
    expect(ok).toBe(true);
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
});
