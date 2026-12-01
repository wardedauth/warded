import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Attack tests for scripts/list-release-changes.sh: no ref an attacker can
// create may shorten the list of release-file changes the approver reads.

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "list-release-changes.sh");

let work: string;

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

function commit(repo: string, files: Record<string, string>, message: string): string {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function list(repo: string, main = "refs/heads/main"): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync("bash", [script, main], { cwd: repo, env: gitEnv, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

const subjects = (stdout: string): string[] =>
  stdout
    .trim()
    .split("\n")
    .map((line) => line.split("\t")[3] ?? "");

// A main whose history touches each release file once, with other commits between.
function newRepo(): string {
  const repo = mkdtempSync(join(work, "repo-"));
  git(repo, "init", "-q", "-b", "main");
  commit(repo, { "README.md": "warded\n" }, "readme");
  commit(repo, { ".github/allowed_signers": "a\n" }, "add a signer");
  commit(repo, { ".github/workflows/release.yml": "on: release\n" }, "add the workflow");
  commit(repo, { "packages/warded/src/index.ts": "export {};\n" }, "core change");
  commit(repo, { "scripts/verify-release-tag.sh": "#!/bin/sh\n" }, "add the tag check");
  commit(repo, { "scripts/verify-release-tarball.mjs": "\n" }, "add the tarball reader");
  commit(repo, { "scripts/list-release-changes.sh": "#!/bin/sh\n" }, "add the listing");
  commit(repo, { "scripts/test/verify-release-tag.test.ts": "\n" }, "a test");
  return repo;
}

const all = [
  "add the listing",
  "add the tarball reader",
  "add the tag check",
  "add the workflow",
  "add a signer",
];

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "list-release-changes-"));
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("list-release-changes", () => {
  // T5 AC-6: every commit in the history of MAIN_REF that changed a release file, with hash, date, author, subject
  it("lists every change to a release file, and nothing else", () => {
    const repo = newRepo();
    const result = list(repo);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(subjects(result.stdout)).toEqual(all);
    const [hash, date, author] = result.stdout.split("\n")[0]?.split("\t") ?? [];
    expect(hash).toBe(git(repo, "rev-parse", "HEAD~1"));
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(author).toBe("Test");
  });

  // T5 AC-6: an extra v* tag, signed or not, on any commit does not remove an entry
  it("ignores v* tags on any commit", () => {
    const repo = newRepo();
    git(repo, "tag", "v9.9.9", "HEAD");
    git(repo, "tag", "-a", "v9.9.8", "-m", "v9.9.8", "HEAD~2");
    git(repo, "tag", "v0.0.1", "HEAD~6");
    expect(subjects(list(repo).stdout)).toEqual(all);
  });

  // T5 AC-6: a change made and undone on a merged branch is still listed (full history)
  it("lists changes on a merged branch that left the file as it was", () => {
    const repo = newRepo();
    git(repo, "switch", "-q", "-c", "side");
    commit(repo, { ".github/allowed_signers": "a\nb\n" }, "side adds a signer");
    commit(repo, { ".github/allowed_signers": "a\n" }, "side removes it again");
    git(repo, "switch", "-q", "main");
    git(repo, "merge", "-q", "--no-ff", "-m", "merge side", "side");
    const listed = subjects(list(repo).stdout);
    expect(listed).toEqual(expect.arrayContaining(["side adds a signer", "side removes it again", ...all]));
  });

  // T5 AC-6: it exits 1 in a shallow clone
  it("refuses a shallow clone", () => {
    const repo = newRepo();
    const shallow = join(work, `shallow-${Date.now()}`);
    git(work, "clone", "-q", "--depth", "2", "--branch", "main", `file://${repo}`, shallow);
    const result = list(shallow, "refs/remotes/origin/main");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("shallow clone");
  });

  // T5 AC-6: it exits 1 when MAIN_REF does not exist
  it("refuses a MAIN_REF that does not exist", () => {
    const repo = newRepo();
    const result = list(repo, "refs/remotes/origin/missing");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("no commit refs/remotes/origin/missing");
  });

  // T5 AC-6: a missing MAIN_REF, with a tag named exactly like it on an old commit
  it("refuses a missing MAIN_REF even when a tag carries its name", () => {
    const repo = newRepo();
    git(repo, "tag", "refs/remotes/origin/main", "HEAD~6");
    const result = list(repo, "refs/remotes/origin/main");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("no commit refs/remotes/origin/main");
  });

  // T5 AC-6: a subject or author that would hide older entries on the run's summary page
  it("escapes markup and drops control characters in subjects and author names", () => {
    const repo = newRepo();
    writeFileSync(join(repo, ".github/allowed_signers"), "a\nb\n");
    git(repo, "add", "-A");
    execFileSync("git", ["commit", "-q", "-m", "ok <!-- ```|&\r\u001b[2K"], {
      cwd: repo,
      env: { ...gitEnv, GIT_AUTHOR_NAME: "Eve `|& x" },
    });
    const run = list(repo);
    const first = run.stdout.split("\n")[0] ?? "";
    expect(first.split("\t").slice(2)).toEqual([
      "Eve &#96;&#124;&#38; x",
      "ok &#60;&#33;-- &#96;&#96;&#96;&#124;&#38;&#91;2K",
    ]);
    expect(subjects(run.stdout).slice(1)).toEqual(all);
  });

  // T5 AC-6: Markdown inline syntax split across two subjects, which would turn the entries between them into alt text
  it("escapes every Markdown inline character in subjects", () => {
    const repo = newRepo();
    commit(repo, { ".github/allowed_signers": "a\nb\n" }, "fix ![");
    commit(repo, { ".github/allowed_signers": "a\nc\n" }, "docs](https://attacker.example/1px.png) *_~$\\");
    const listed = subjects(list(repo).stdout);
    expect(listed.slice(0, 2)).toEqual([
      "docs&#93;&#40;https://attacker.example/1px.png&#41; &#42;&#95;&#126;&#36;&#92;",
      "fix &#33;&#91;",
    ]);
    expect(listed.slice(2)).toEqual(all);
  });

  // T5 AC-6: invisible or reordering Unicode characters in author names and subjects
  it("drops C1 controls, bidi controls, and zero-width characters", () => {
    const repo = newRepo();
    writeFileSync(join(repo, ".github/allowed_signers"), "a\nb\n");
    git(repo, "add", "-A");
    execFileSync("git", ["commit", "-q", "-m", "a\u200bb\u2066c\u0085d\u2028e\u202ef\u061cg\ufeffh"], {
      cwd: repo,
      env: { ...gitEnv, GIT_AUTHOR_NAME: "Eve\u202e x" },
    });
    const first = list(repo).stdout.split("\n")[0] ?? "";
    expect(first.split("\t").slice(2)).toEqual(["Eve x", "abcdefgh"]);
  });

  // T5 AC-6: invalid UTF-8 whose removal would join a bidi control or a C1 control back together
  it.each([
    [0xe2, 0xc2, 0x80, 0x80, 0xae],
    [0xe2, 0x80, 0xe2, 0x80, 0xae, 0xae],
    [0xc2, 0xc2, 0x85, 0x85],
  ])("drops controls hidden in invalid UTF-8: %j", (...bytes) => {
    const repo = newRepo();
    writeFileSync(join(repo, ".github/allowed_signers"), "a\nb\n");
    git(repo, "add", "-A");
    execFileSync("git", ["commit", "-q", "-F", "-"], {
      cwd: repo,
      env: gitEnv,
      input: Buffer.concat([Buffer.from("x"), Buffer.from(bytes), Buffer.from("y\n")]),
    });
    const subject = subjects(list(repo).stdout)[0] ?? "";
    expect(subject).toMatch(/^x.*y$/u);
    expect(subject).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  });

  // T5 AC-6: further invisible format characters
  it("drops every format character", () => {
    const repo = newRepo();
    commit(repo, { ".github/allowed_signers": "a\nb\n" }, "a\u00adb\u180ec\u2060d\u{e0041}e");
    expect(subjects(list(repo).stdout)[0]).toBe("abcde");
  });

  // T5 AC-6: a tab in the author name that would shift the subject column
  it("keeps four columns when a field holds a tab", () => {
    const repo = newRepo();
    writeFileSync(join(repo, ".github/allowed_signers"), "a\nb\n");
    git(repo, "add", "-A");
    execFileSync("git", ["commit", "-q", "-m", "add release key\twith a tab"], {
      cwd: repo,
      env: { ...gitEnv, GIT_AUTHOR_NAME: "Eve\tdocs: fix typo" },
    });
    const first = (list(repo).stdout.split("\n")[0] ?? "").split("\t");
    expect(first.slice(2)).toEqual(["Eve docs: fix typo", "add release key with a tab"]);
  });

  // T5 AC-6: a record git log hands over in another shape stops the listing instead of cutting it short
  it("refuses a malformed git log record without printing a partial list", () => {
    const repo = newRepo();
    const realGit = execFileSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const bin = mkdtempSync(join(work, "bin-"));
    const valid = `${"a".repeat(40)}\n2026-01-01\nTest\nadd a signer`;
    const malformed = `${"b".repeat(40)}\n+10000-01-01\nTest\nadd a key`;
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nif [ "$1" = log ]; then printf '%s\\0%s' '${valid}' '${malformed}'; exit 0; fi\nexec '${realGit}' "$@"\n`,
    );
    chmodSync(join(bin, "git"), 0o755);
    const run = spawnSync("bash", [script, "refs/heads/main"], {
      cwd: repo,
      env: { ...gitEnv, PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("cannot read the history of refs/heads/main");
  });

  // T5 AC-6: combining marks stacked on one character, and blank filler letters
  it("caps combining marks and drops blank fillers", () => {
    const repo = newRepo();
    const zalgo = `a${"\u0301".repeat(40)}b\u20dd`;
    writeFileSync(join(repo, ".github/allowed_signers"), "a\nb\n");
    git(repo, "add", "-A");
    // On stdin, because git on macOS precomposes Unicode in arguments.
    execFileSync("git", ["commit", "-q", "-F", "-"], {
      cwd: repo,
      env: gitEnv,
      input: `${zalgo}c\u3164\u115f\u1160\uffa0\u2800d\ue000e\n`,
    });
    expect(subjects(list(repo).stdout)[0]).toBe("a\u0301\u0301bcde");
  });

  // T5 AC-6: a replace object that hides the commit adding a signer
  it("ignores a replace object that rewrites a listed commit", () => {
    const repo = newRepo();
    const added = git(repo, "rev-parse", "HEAD~6");
    const parent = git(repo, "rev-parse", `${added}^`);
    const copy = git(repo, "commit-tree", `${parent}^{tree}`, "-p", parent, "-m", "add a signer");
    git(repo, "replace", added, copy);
    expect(subjects(list(repo).stdout)).toEqual(all);
  });

  // T5 AC-6: a short MAIN_REF, which a tag of the same name could stand in for
  it("refuses a MAIN_REF that is not a full ref name", () => {
    const repo = newRepo();
    const result = list(repo, "main");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("MAIN_REF must be a full ref name");
  });

  // T5 AC-6: a tag named like MAIN_REF on an old commit does not shorten the list
  it("ignores a tag named like MAIN_REF", () => {
    const repo = newRepo();
    git(repo, "update-ref", "refs/remotes/origin/main", "main");
    git(repo, "tag", "refs/heads/main", "HEAD~6");
    git(repo, "tag", "refs/remotes/origin/main", "HEAD~6");
    expect(subjects(list(repo).stdout)).toEqual(all);
    expect(subjects(list(repo, "refs/remotes/origin/main").stdout)).toEqual(all);
  });

  // T5 AC-6: an empty list, which can only mean the listing missed something
  it("refuses a history without any release-file change", () => {
    const repo = newRepo();
    const result = list(repo, "refs/heads/main");
    expect(result.status).toBe(0);
    git(repo, "switch", "-q", "--orphan", "empty");
    commit(repo, { "README.md": "other\n" }, "unrelated");
    const empty = list(repo, "refs/heads/empty");
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("no change to a release file");
  });

  // T5 AC-6: pathspec settings in the environment do not shorten the list
  it("ignores pathspec settings in the environment", () => {
    const repo = newRepo();
    const run = spawnSync("bash", [script, "refs/heads/main"], {
      cwd: repo,
      env: { ...gitEnv, GIT_LITERAL_PATHSPECS: "1" },
      encoding: "utf8",
    });
    expect(subjects(run.stdout)).toEqual(all);
  });
});
