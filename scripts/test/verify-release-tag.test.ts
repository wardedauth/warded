import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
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
  return `${JSON.stringify({ name: "@warded/core", version })}\n`;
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

// Writes a tag object by hand, so it can carry any signature block, and points
// refs/tags/NAME at it.
function writeTag(repo: string, name: string, object: string): void {
  const id = execFileSync("git", ["mktag"], { cwd: repo, env: gitEnv, input: object, encoding: "utf8" }).trim();
  git(repo, "update-ref", `refs/tags/${name}`, id);
}

function handTag(repo: string, name: string, message: string): void {
  const commit = git(repo, "rev-parse", "HEAD");
  const header = [`object ${commit}`, "type commit", `tag ${name}`, "tagger Test <test@example.invalid> 1767225600 +0000"];
  writeTag(repo, name, `${header.join("\n")}\n\n${message}`);
}

const pgpBlock = [
  "-----BEGIN PGP SIGNATURE-----",
  "",
  "iQEzBAABCAAdFiEEAAAAAAAAAAAAAAAAAAAAAAAAAAAFAmXtest=",
  "=abcd",
  "-----END PGP SIGNATURE-----",
  "",
].join("\n");

const x509Block = [
  "-----BEGIN SIGNED MESSAGE-----",
  "MIAGCSqGSIb3DQEHAqCAMIACAQExDTALBglghkgBZQMEAgEwgAYJKoZIhvcNAQcBAAA=",
  "-----END SIGNED MESSAGE-----",
  "",
].join("\n");

function signedTag(repo: string, name: string, key: string, target = "HEAD"): void {
  git(repo, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", name, "-m", name, target);
}

type Result = { status: number | null; stdout: string; stderr: string };

function check(repo: string, tag: string, main = "refs/heads/main", env: NodeJS.ProcessEnv = gitEnv): Result {
  const run = spawnSync("bash", [script, tag, main], {
    cwd: repo,
    env: { ...env, TMPDIR: work },
    encoding: "utf8",
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

// The lines the check prints before any check of the tag object: the object
// refs/tags/TAG points to, with git's type for it, and the commit of MAIN_REF.
function tagLine(repo: string, tag: string, type: string): string {
  return `release tag check: refs/tags/${tag} is ${type} ${git(repo, "rev-parse", `refs/tags/${tag}`)}\n`;
}

function mainLine(repo: string, main = "refs/heads/main"): string {
  const commit = git(repo, "rev-parse", "--verify", `${git(repo, "show-ref", "--verify", "--hash", main)}^{commit}`);
  return `release tag check: ${main} is commit ${commit}\n`;
}

// Stand-ins for gpg and gpgsm that log every call: they show whether git hands
// a tag to the OpenPGP or X.509 program.
function stubSigners(): { env: NodeJS.ProcessEnv; log: string } {
  const bin = mkdtempSync(join(work, "bin-"));
  const log = join(bin, "calls.log");
  for (const program of ["gpg", "gpgsm"]) {
    writeFileSync(join(bin, program), `#!/bin/sh\necho ${program} >> '${log}'\nexit 0\n`);
    chmodSync(join(bin, program), 0o755);
  }
  return { env: { ...gitEnv, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` }, log };
}

// Runs plain git and then the check on the tag, with the stand-ins on PATH.
// Returns which program git handed the tag to, the check's result, and
// whether the check ran either program.
function verifyWithStubs(repo: string, tag: string): { git: string; result: Result; checkRanStub: boolean } {
  const stub = stubSigners();
  spawnSync("git", ["verify-tag", tag], { cwd: repo, env: stub.env });
  const called = readFileSync(stub.log, "utf8").trim();
  rmSync(stub.log);
  const result = check(repo, tag, "refs/heads/main", stub.env);
  return { git: called, result, checkRanStub: existsSync(stub.log) };
}

// git reads the tag as PROGRAM's format; the check refuses it as not SSH and never runs PROGRAM.
const refusedAsNotSsh = (program: string) => ({
  git: program,
  result: { status: 1, stdout: expect.any(String), stderr: expect.stringContaining("no SSH signature") },
  checkRanStub: false,
});

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "verify-release-tag-"));
  trustedKey = newKey("trusted");
  untrustedKey = newKey("untrusted");
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("verify-release-tag", () => {
  // T5 AC-1: an annotated vX.Y.Z tag on main, SSH-signed by an allowed key, checked out, matching the version
  // T20 AC-1: it prints the tag line, the main line, and the success line, in this order
  it("accepts a tag on main, signed by an allowed key, matching the version", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      tagLine(repo, "v1.2.3", "tag") + mainLine(repo) + "release tag check: v1.2.3 may be released\n",
    );
    expect(result.stdout).toMatch(/^release tag check: refs\/tags\/v1\.2\.3 is tag [0-9a-f]{40,64}\n/);
  });

  // T5 AC-2: a name that is not vX.Y.Z
  it("refuses a name that is not vMAJOR.MINOR.PATCH", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3-x", trustedKey);
    const result = check(repo, "v1.2.3-x");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a release tag");
  });

  // T5 AC-2: a lightweight tag
  it("refuses a lightweight tag", () => {
    const repo = newRepo();
    git(repo, "tag", "v1.2.3");
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not an annotated tag");
  });

  // T5 AC-2: an unsigned annotated tag
  it("refuses an annotated tag without a signature", () => {
    const repo = newRepo();
    git(repo, "tag", "-a", "v1.2.3", "-m", "v1.2.3");
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no SSH signature");
  });

  // T5 AC-3: an OpenPGP signature
  it("refuses a tag with an OpenPGP signature", () => {
    const repo = newRepo();
    handTag(repo, "v1.2.3", `v1.2.3\n${pgpBlock}`);
    expect(verifyWithStubs(repo, "v1.2.3")).toEqual(refusedAsNotSsh("gpg"));
  });

  // T5 AC-3: an X.509 signature
  it("refuses a tag with an X.509 signature", () => {
    const repo = newRepo();
    handTag(repo, "v1.2.3", `v1.2.3\n${x509Block}`);
    expect(verifyWithStubs(repo, "v1.2.3")).toEqual(refusedAsNotSsh("gpgsm"));
  });

  // T5 AC-3: an SSH header line followed by another signature block
  it("refuses an SSH header in the message followed by an OpenPGP signature", () => {
    const repo = newRepo();
    handTag(repo, "v1.2.3", `v1.2.3\n-----BEGIN SSH SIGNATURE-----\n${pgpBlock}`);
    expect(verifyWithStubs(repo, "v1.2.3")).toEqual(refusedAsNotSsh("gpg"));
  });

  // T5 AC-3: a non-SSH header that git recognises only by prefix, after a valid SSH signature
  it("refuses a valid SSH signature followed by a header git reads as OpenPGP by prefix", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const signed = execFileSync("git", ["cat-file", "tag", "v1.2.3"], { cwd: repo, env: gitEnv, encoding: "utf8" });
    writeTag(repo, "v1.2.3", `${signed}-----BEGIN PGP SIGNATURE----- trailing\n`);
    expect(verifyWithStubs(repo, "v1.2.3")).toEqual(refusedAsNotSsh("gpg"));
  });

  // T5 AC-2: a key not allowed on main
  it("refuses a tag signed by a key that main does not allow", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", untrustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not signed by a key");
  });

  // T5 AC-2: a key that only the tagged branch adds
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

  // T5 AC-2: a commit not on main
  it("refuses a signed tag on a commit that is not on main", () => {
    const repo = newRepo();
    git(repo, "switch", "-q", "-c", "side");
    commitFiles(repo, { "packages/warded/extra.txt": "x\n" }, "side change");
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("which is not on refs/heads/main");
  });

  // T5 AC-2: a checkout that is not the tagged commit
  it("refuses when the checkout is not the tagged commit", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    commitFiles(repo, { "README.md": "later\n" }, "later change");
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not the tagged commit");
  });

  // T5 AC-2: a version mismatch
  it("refuses a tag that does not match the package version", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.4", trustedKey);
    const result = check(repo, "v1.2.4");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not match the package version 1.2.3");
  });

  // T5 AC-2: a main without .github/allowed_signers
  it("refuses when main has no allowed_signers", () => {
    const repo = newRepo();
    git(repo, "rm", "-q", ".github/allowed_signers");
    git(repo, "commit", "-q", "-m", "drop the signers");
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no .github/allowed_signers on refs/heads/main");
  });

  // T5 AC-2: a missing main ref
  it("refuses when the main ref does not exist", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3", "refs/remotes/origin/missing");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no commit refs/remotes/origin/missing");
  });

  // T5 AC-2: a missing main ref, with a tag named exactly like it pointing at a branch that adds a key
  it("refuses a missing MAIN_REF even when a tag carries its name", () => {
    const repo = newRepo();
    git(repo, "switch", "-q", "-c", "attack");
    commitFiles(
      repo,
      { ".github/allowed_signers": signersLine(trustedKey) + signersLine(untrustedKey) },
      "add a key",
    );
    git(repo, "tag", "refs/remotes/origin/main");
    signedTag(repo, "v1.2.3", untrustedKey);
    const result = check(repo, "v1.2.3", "refs/remotes/origin/main");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no commit refs/remotes/origin/main");
  });

  // T5 AC-2: a commit not on main, when a shallow fetch hides the path from the tag to main
  it("refuses when shallow history cannot show the tag is on main", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    commitFiles(repo, { "README.md": "later\n" }, "later change");
    const shallow = join(work, `shallow-${Date.now()}`);
    git(work, "clone", "-q", "--depth", "1", "--no-tags", "--branch", "main", `file://${repo}`, shallow);
    git(shallow, "fetch", "-q", "--depth", "1", "origin", "refs/tags/v1.2.3:refs/tags/v1.2.3");
    git(shallow, "checkout", "-q", "--detach", "v1.2.3^{commit}");
    const result = check(shallow, "v1.2.3", "refs/remotes/origin/main");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("which is not on refs/remotes/origin/main");
  });

  // T5 AC-2: a key not allowed on main, added through a replace object for main's signer file
  it("ignores a replace object that swaps the signer file on main", () => {
    const repo = newRepo();
    const blob = git(repo, "rev-parse", "main:.github/allowed_signers");
    const swapped = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: repo,
      env: gitEnv,
      input: signersLine(trustedKey) + signersLine(untrustedKey),
      encoding: "utf8",
    }).trim();
    git(repo, "replace", blob, swapped);
    signedTag(repo, "v1.2.3", untrustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not signed by a key");
  });

  // T5 AC-2: a lightweight tag: refs/tags/TAG missing, a tag object stored under another ref of a similar name
  it("looks the tag up only as refs/tags/TAG", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const object = git(repo, "rev-parse", "refs/tags/v1.2.3");
    git(repo, "update-ref", "-d", "refs/tags/v1.2.3");
    git(repo, "update-ref", "refs/refs/tags/v1.2.3", object);
    git(repo, "update-ref", "refs/tags/v1.2.3/x", object);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no tag v1.2.3");
  });

  // T5 AC-2: a short MAIN_REF, which a tag of the same name could stand in for
  it("refuses a MAIN_REF that is not a full ref name", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3", "main");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("MAIN_REF must be a full ref name");
  });

  // T5 AC-2: a key not allowed on main, added by a branch that a tag named like MAIN_REF points to
  it("takes the signers from MAIN_REF, not from a tag named like it", () => {
    const repo = newRepo();
    git(repo, "switch", "-q", "-c", "attack");
    commitFiles(
      repo,
      { ".github/allowed_signers": signersLine(trustedKey) + signersLine(untrustedKey) },
      "add a key",
    );
    git(repo, "tag", "refs/heads/main");
    git(repo, "tag", "refs/remotes/origin/main");
    git(repo, "update-ref", "refs/remotes/origin/main", "main");
    signedTag(repo, "v1.2.3", untrustedKey);
    for (const main of ["refs/heads/main", "refs/remotes/origin/main"]) {
      const result = check(repo, "v1.2.3", main);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`is not signed by a key in .github/allowed_signers on ${main}`);
    }
  });

  // T5 AC-2: a ref pointing to a tag object of another name
  it("refuses a ref that points to a signed tag object of another name", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const object = git(repo, "rev-parse", "refs/tags/v1.2.3");
    git(repo, "update-ref", "refs/tags/v2.0.0", object);
    const result = check(repo, "v2.0.0");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("created under another name");
  });
  // Refused tags whose ref resolves: each with the type the tag line names and today's reason.
  const resolvedRefusals: { name: string; type: string; reason: string; setup: () => { repo: string; tag: string } }[] = [
    {
      name: "a lightweight tag",
      type: "commit",
      reason: "not an annotated tag",
      setup: () => {
        const repo = newRepo();
        git(repo, "tag", "v1.2.3");
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "an unsigned tag",
      type: "tag",
      reason: "no SSH signature",
      setup: () => {
        const repo = newRepo();
        git(repo, "tag", "-a", "v1.2.3", "-m", "v1.2.3");
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "an OpenPGP signature",
      type: "tag",
      reason: "no SSH signature",
      setup: () => {
        const repo = newRepo();
        handTag(repo, "v1.2.3", `v1.2.3\n${pgpBlock}`);
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "an X.509 signature",
      type: "tag",
      reason: "no SSH signature",
      setup: () => {
        const repo = newRepo();
        handTag(repo, "v1.2.3", `v1.2.3\n${x509Block}`);
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "a key main does not allow",
      type: "tag",
      reason: "is not signed by a key in .github/allowed_signers on refs/heads/main",
      setup: () => {
        const repo = newRepo();
        signedTag(repo, "v1.2.3", untrustedKey);
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "a commit not on main",
      type: "tag",
      reason: "which is not on refs/heads/main",
      setup: () => {
        const repo = newRepo();
        git(repo, "switch", "-q", "-c", "side");
        commitFiles(repo, { "packages/warded/extra.txt": "x\n" }, "side change");
        signedTag(repo, "v1.2.3", trustedKey);
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "a checkout that is not the tagged commit",
      type: "tag",
      reason: "not the tagged commit",
      setup: () => {
        const repo = newRepo();
        signedTag(repo, "v1.2.3", trustedKey);
        commitFiles(repo, { "README.md": "later\n" }, "later change");
        return { repo, tag: "v1.2.3" };
      },
    },
    {
      name: "a version mismatch",
      type: "tag",
      reason: "does not match the package version 1.2.3",
      setup: () => {
        const repo = newRepo();
        signedTag(repo, "v1.2.4", trustedKey);
        return { repo, tag: "v1.2.4" };
      },
    },
    {
      name: "a tag object of another name",
      type: "tag",
      reason: "created under another name",
      setup: () => {
        const repo = newRepo();
        signedTag(repo, "v1.2.3", trustedKey);
        git(repo, "update-ref", "refs/tags/v2.0.0", git(repo, "rev-parse", "refs/tags/v1.2.3"));
        return { repo, tag: "v2.0.0" };
      },
    },
    {
      name: "main without .github/allowed_signers",
      type: "tag",
      reason: "no .github/allowed_signers on refs/heads/main",
      setup: () => {
        const repo = newRepo();
        git(repo, "rm", "-q", ".github/allowed_signers");
        git(repo, "commit", "-q", "-m", "drop the signers");
        signedTag(repo, "v1.2.3", trustedKey);
        return { repo, tag: "v1.2.3" };
      },
    },
  ];

  // T20 AC-2: every refused tag whose ref resolves prints the tag line and the main line before today's reason
  it.each(resolvedRefusals)("prints the fetched tag object and main before any check: $name", ({ type, reason, setup }) => {
    const { repo, tag } = setup();
    const result = check(repo, tag);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(reason);
    expect(result.stdout).toBe(tagLine(repo, tag, type) + mainLine(repo));
  });

  // T20 AC-3: a missing MAIN_REF prints the tag line only
  it("prints the tag line only when the main ref does not exist", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3", "refs/remotes/origin/missing");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no commit refs/remotes/origin/missing");
    expect(result.stdout).toBe(tagLine(repo, "v1.2.3", "tag"));
  });

  // T20 AC-3: a MAIN_REF that is not a full ref name prints the tag line only
  it("prints the tag line only for a MAIN_REF that is not a full ref name", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const result = check(repo, "v1.2.3", "main");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("MAIN_REF must be a full ref name");
    expect(result.stdout).toBe(tagLine(repo, "v1.2.3", "tag"));
  });

  // T20 AC-3: a MAIN_REF that points to a tree or a blob prints the tag line only
  it.each(["tree", "blob"])("prints the tag line only for a MAIN_REF that points to a %s", (kind) => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const object = git(repo, "rev-parse", kind === "tree" ? "main^{tree}" : "main:.github/allowed_signers");
    git(repo, "update-ref", "refs/remotes/origin/main", object);
    const result = check(repo, "v1.2.3", "refs/remotes/origin/main");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no commit refs/remotes/origin/main");
    expect(result.stdout).toBe(tagLine(repo, "v1.2.3", "tag"));
  });

  // T20 AC-3: a bad name prints no line
  it("prints no line for a name that is not vMAJOR.MINOR.PATCH", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3-x", trustedKey);
    const result = check(repo, "v1.2.3-x");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a release tag");
    expect(result.stdout).toBe("");
  });

  // T20 AC-3: no ref refs/tags/TAG prints no line, even with objects under refs of a similar name
  it("prints no line when refs/tags/TAG does not exist", () => {
    const repo = newRepo();
    signedTag(repo, "v1.2.3", trustedKey);
    const object = git(repo, "rev-parse", "refs/tags/v1.2.3");
    git(repo, "update-ref", "-d", "refs/tags/v1.2.3");
    git(repo, "update-ref", "refs/refs/tags/v1.2.3", object);
    git(repo, "update-ref", "refs/tags/v1.2.3/x", object);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no tag v1.2.3");
    expect(result.stdout).toBe("");
  });

  // T20 AC-3: a tag ref whose object is missing prints no line and fails as "no tag"
  it("prints no line when the tag ref points to a missing object", () => {
    const repo = newRepo();
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: repo,
      env: gitEnv,
      input: "gone\n",
      encoding: "utf8",
    }).trim();
    git(repo, "update-ref", "refs/tags/v1.2.3", blob);
    rmSync(join(repo, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no tag v1.2.3");
    expect(result.stdout).toBe("");
  });

  // T20 AC-5: decision 1's one change of precedence: a missing MAIN_REF is reported before a lightweight tag
  it("reports a missing MAIN_REF before a lightweight tag, after the tag line", () => {
    const repo = newRepo();
    git(repo, "tag", "v1.2.3");
    const result = check(repo, "v1.2.3", "refs/remotes/origin/missing");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("release tag check: no commit refs/remotes/origin/missing\n");
    expect(result.stdout).toBe(tagLine(repo, "v1.2.3", "commit"));
  });

  // A signed tag whose message holds a workflow command and a fake tag line, by a starter with their own email.
  function tagWithHostileMessage(repo: string, key: string): void {
    const message = [
      "v1.2.3",
      "",
      "::warning::from the tag message",
      "release tag check: refs/tags/v1.2.3 is tag 0000000000000000000000000000000000000000",
      "",
    ].join("\n");
    const starter = { ...gitEnv, GIT_COMMITTER_EMAIL: "starter@example.invalid" };
    execFileSync(
      "git",
      ["-c", "gpg.format=ssh", "-c", `user.signingkey=${key}`, "tag", "-s", "v1.2.3", "--cleanup=verbatim", "-F", "-"],
      { cwd: repo, env: starter, input: message },
    );
    expect(git(repo, "cat-file", "tag", "v1.2.3")).toContain("::warning::from the tag message");
  }

  function expectNoTagContent(output: string): void {
    expect(output).not.toContain("::warning::");
    expect(output).not.toContain("starter@example.invalid");
    expect(output).not.toContain("0000000000000000000000000000000000000000");
  }

  // T20 AC-4: nothing from the tag object's content reaches standard output
  it("prints nothing from the tag object's content", () => {
    const repo = newRepo();
    tagWithHostileMessage(repo, trustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(
      tagLine(repo, "v1.2.3", "tag") + mainLine(repo) + "release tag check: v1.2.3 may be released\n",
    );
    expectNoTagContent(result.stdout);
  });

  // T20 AC-4: a refused signature writes git's verification output to stderr, never the tag object's content
  it("prints nothing from the tag object's content when it refuses the signature", () => {
    const repo = newRepo();
    tagWithHostileMessage(repo, untrustedKey);
    const result = check(repo, "v1.2.3");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is not signed by a key in .github/allowed_signers on refs/heads/main");
    expect(result.stdout).toBe(tagLine(repo, "v1.2.3", "tag") + mainLine(repo));
    expectNoTagContent(result.stdout);
    expectNoTagContent(result.stderr);
  });
});
