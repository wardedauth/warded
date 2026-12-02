import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The release checks run against this repository's own package: the tarball
// npm pack writes for packages/warded, and a signed tag on a commit that holds
// its package.json. The release under test is v0.0.3. The pack skips the build
// and prepack, so dist/, LICENSE, and NOTICE may be missing: the tarball check
// covers the file name, the archive form, and the manifest, not the file set.

const scripts = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(scripts, "..", "packages", "warded");
const manifest = readFileSync(join(pkgDir, "package.json"), "utf8");
const TAG = "v0.0.3";

let work: string;
let keys = 0;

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

// A repository whose main trusts one fresh key and holds this package.json;
// HEAD carries the tag NAME, signed by that key.
function taggedRepo(name: string): string {
  const repo = mkdtempSync(join(work, "repo-"));
  const key = join(work, `key-${++keys}`);
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "release", "-f", key]);
  const [type, body] = readFileSync(`${key}.pub`, "utf8").trim().split(" ");
  mkdirSync(join(repo, ".github"));
  mkdirSync(join(repo, "packages", "warded"), { recursive: true });
  writeFileSync(join(repo, ".github", "allowed_signers"), `release@example.invalid namespaces="git" ${type} ${body}\n`);
  writeFileSync(join(repo, "packages", "warded", "package.json"), manifest);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "release");
  git(repo, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", name, "-m", name);
  return repo;
}

function checkTag(repo: string, tag: string) {
  const run = spawnSync("bash", [join(scripts, "verify-release-tag.sh"), tag, "refs/heads/main"], {
    cwd: repo,
    env: { ...gitEnv, TMPDIR: work },
    encoding: "utf8",
  });
  return { status: run.status, stderr: run.stderr };
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "release-version-"));
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("release of this package", () => {
  // T12 AC-9: the tag check accepts v0.0.3 for this package version, and refuses the old version
  it("accepts v0.0.3 for this package", () => {
    const accepted = checkTag(taggedRepo(TAG), TAG);
    expect(accepted.stderr).toBe("");
    expect(accepted.status).toBe(0);
    const refused = checkTag(taggedRepo("v0.0.2"), "v0.0.2");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("v0.0.2 does not match the package version 0.0.3");
  });

  // T12 AC-9: the tarball npm pack writes for this package passes the tarball check for v0.0.3
  it("packs a tarball the tarball check accepts for v0.0.3", { timeout: 60_000 }, () => {
    const out = mkdtempSync(join(work, "out-"));
    const pack = spawnSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out], {
      cwd: pkgDir,
      env: { ...process.env, npm_config_cache: join(work, "npm-cache"), npm_config_update_notifier: "false" },
      encoding: "utf8",
    });
    expect(pack.status).toBe(0);
    expect(readdirSync(out)).toEqual(["warded-core-0.0.3.tgz"]);
    const sha = createHash("sha256").update(readFileSync(join(out, "warded-core-0.0.3.tgz"))).digest("hex");
    const run = spawnSync("bash", [join(scripts, "verify-release-tarball.sh"), out, TAG, "warded-core-0.0.3.tgz", sha], {
      env: { ...process.env, TMPDIR: work },
      encoding: "utf8",
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
  });
});
