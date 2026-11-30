import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Attack tests for scripts/verify-release-tag.sh: every way to get a release
// past the signed-tag check must be refused. Each test builds its own
// throwaway repository with SSH-signed tags.

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "verify-release-tag.sh");

let work: string;
let trustedKey: string;
let untrustedKey: string;

// Git without the user's or the system's configuration.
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

function commitFiles(repo: string, files: Record<string, string>, message: string): string {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function packageJson(version: string): string {
  return `${JSON.stringify({ name: "warded", version })}\n`;
}

// A repository whose main trusts only the trusted key, at package version 1.2.3.
function newRepo(): string {
  const repo = mkdtempSync(join(work, "repo-"));
  git(repo, "init", "-q", "-b", "main");
  commitFiles(
    repo,
    {
      ".github/allowed_signers": signersLine(trustedKey),
      "packages/warded/package.json": packageJson("1.2.3"),
    },
    "initial",
  );
  return repo;
}

// A tag object written by hand, so it can carry any signature block.
function handTag(repo: string, name: string, message: string): void {
  const commit = git(repo, "rev-parse", "HEAD");
  const body = [
    `object ${commit}`,
    "type commit",
    `tag ${name}`,
    "tagger Test <test@example.invalid> 1767225600 +0000",
    "",
    message,
  ].join("\n");
  const object = execFileSync("git", ["mktag"], { cwd: repo, env: gitEnv, input: body, encoding: "utf8" }).trim();
  git(repo, "update-ref", `refs/tags/${name}`, object);
}

const pgpBlock = [
  "-----BEGIN PGP SIGNATURE-----",
  "",
  "iQEzBAABCAAdFiEEAAAAAAAAAAAAAAAAAAAAAAAAAAAFAmXtest=",
  "=abcd",
  "-----END PGP SIGNATURE-----",
  "",
].join("\n");

function signedTag(repo: string, name: string, key: string, target = "HEAD"): void {
  git(repo, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", name, "-m", name, target);
}

function check(repo: string, tag: string): { status: number | null; stderr: string } {
  const run = spawnSync("bash", [script, tag, "main"], {
    cwd: repo,
    env: { ...gitEnv, TMPDIR: work },
    encoding: "utf8",
  });
  return { status: run.status, stderr: run.stderr };
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "verify-release-tag-"));
  trustedKey = newKey("trusted");
  untrustedKey = newKey("untrusted");
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

// T1 AC-5: a release tag that is lightweight, unsigned, signed by a key not on main,
// not on main, or not equal to v plus the package version stops the release.
describe("verify-release-tag", () => {
  it("accepts a tag on main, signed by an allowed key, matching the version", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    expect(check(repo, "v1.2.3").status).toBe(0);
  });

  it("refuses a name that is not vMAJOR.MINOR.PATCH", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3-x", trustedKey);
    const result = check(repo, "v1.2.3-x");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a release tag");
  });

  it("refuses a lightweight tag", () => {
    const repo = newRepo();
    git(repo, "tag", "v1.2.3");
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not an annotated tag");
  });

  it("refuses an annotated tag without a signature", () => {
    const repo = newRepo();
    git(repo, "tag", "-a", "v1.2.3", "-m", "v1.2.3");
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not signed by a key");
  });

  it("refuses a tag with an OpenPGP signature", () => {
    const repo = newRepo();
    handTag(repo, "v1.2.3", `v1.2.3\n${pgpBlock}`);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no SSH signature");
  });

  it("refuses an SSH header in the message followed by an OpenPGP signature", () => {
    const repo = newRepo();
    handTag(repo, "v1.2.3", `v1.2.3\n-----BEGIN SSH SIGNATURE-----\n${pgpBlock}`);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no SSH signature");
  });

  it("refuses a tag signed by a key that main does not allow", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", untrustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not signed by a key");
  });

  it("refuses a key that only the tagged branch adds to allowed_signers", () => {
    const repo = newRepo();
    git(repo, "switch", "-q", "-c", "attack");
    commitFiles(
      repo,
      { ".github/allowed_signers": signersLine(trustedKey) + signersLine(untrustedKey) },
      "add a key",
    );
    signedTag(repo, "v1.2.3", untrustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not signed by a key");
  });

  it("refuses a signed tag on a commit that is not on main", () => {
    const repo = newRepo();
    git(repo, "switch", "-q", "-c", "side");
    commitFiles(repo, { "packages/warded/extra.txt": "x\n" }, "side change");
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("which is not on main");
  });

  it("refuses when the checkout is not the tagged commit", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    commitFiles(repo, { "README.md": "later\n" }, "later change");
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not the tagged commit");
  });

  it("refuses a tag that does not match the package version", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.4", trustedKey);
    const result = check(repo, "v1.2.4");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not match the package version 1.2.3");
  });

  it("refuses when main has no allowed_signers", () => {
    const repo = newRepo();
    git(repo, "rm", "-q", ".github/allowed_signers");
    git(repo, "commit", "-q", "-m", "drop the signers");
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no .github/allowed_signers on main");
  });

  it("refuses when the main ref does not exist", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const run = spawnSync("bash", [script, "v1.2.3", "origin/missing"], {
      cwd: repo,
      env: { ...gitEnv, TMPDIR: work },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("no .github/allowed_signers on origin/missing");
  });

  it("refuses a ref that points to a signed tag object of another name", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const object = git(repo, "rev-parse", "refs/tags/v1.2.3");
    git(repo, "update-ref", "refs/tags/v2.0.0", object);
    const result = check(repo, "v2.0.0");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("created under another name");
  });
});
