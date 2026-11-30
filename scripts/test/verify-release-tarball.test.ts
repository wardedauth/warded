import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Attack tests for scripts/verify-release-tarball.sh: a tarball from a
// compromised build job must not be published as anything but warded at the
// version of the release tag. The tarballs are written by hand, so entries can
// carry names that tar tools would refuse to create.

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "verify-release-tarball.sh");

let work: string;

type Entry = { name: string; content: string };

// A minimal ustar archive: one 512-byte header per file, content padded to 512.
function tarball(entries: Entry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const { name, content } of entries) {
    const header = Buffer.alloc(512);
    const body = Buffer.from(content, "utf8");
    header.write(name, 0, 100, "utf8");
    header.write("0000644\0", 100, "ascii");
    header.write("0000000\0", 108, "ascii");
    header.write("0000000\0", 116, "ascii");
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124, "ascii");
    header.write("00000000000\0", 136, "ascii");
    header.write("        ", 148, "ascii");
    header.write("0", 156, "ascii");
    header.write("ustar\0", 257, "ascii");
    header.write("00", 263, "ascii");
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

function manifest(name: string, version: string): Entry {
  return { name: "package/package.json", content: JSON.stringify({ name, version }) };
}

const good: Entry[] = [
  manifest("warded", "1.2.3"),
  { name: "package/dist/index.js", content: "export const VERSION = '1.2.3';\n" },
];

// Writes the artifact directory and runs the check like the publish job does.
function check(
  entries: Entry[],
  options: { tag?: string; file?: string; sha?: string; extra?: boolean } = {},
): { status: number | null; stderr: string } {
  const dir = mkdtempSync(join(work, "artifact-"));
  const file = options.file ?? "warded-1.2.3.tgz";
  const data = tarball(entries);
  writeFileSync(join(dir, file), data);
  if (options.extra) writeFileSync(join(dir, ".npmrc"), "registry=https://example.invalid/\n");
  const sha = options.sha ?? createHash("sha256").update(data).digest("hex");
  const run = spawnSync("bash", [script, dir, options.tag ?? "v1.2.3", file, sha], {
    env: { ...process.env, TMPDIR: work },
    encoding: "utf8",
  });
  return { status: run.status, stderr: run.stderr };
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "verify-release-tarball-"));
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

// T1 AC-5: the publish job publishes only warded at the version of the release
// tag, whatever the build job hands over.
describe("verify-release-tarball", () => {
  it("accepts warded at the version of the tag", () => {
    expect(check(good).status).toBe(0);
  });

  it("refuses a tarball named for another version", () => {
    const result = check(good, { file: "warded-9.9.9.tgz" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not belong to tag v1.2.3");
  });

  it("refuses a manifest with another version", () => {
    const result = check([manifest("warded", "9.9.9")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("holds warded@9.9.9");
  });

  it("refuses a manifest with another name", () => {
    const result = check([manifest("not-warded", "1.2.3")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("holds not-warded@1.2.3");
  });

  it("refuses a second manifest under another top-level folder", () => {
    const result = check([...good, { name: "evil/package.json", content: '{"name":"warded","version":"9.9.9"}' }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("entry outside package/");
  });

  it("refuses a second package/package.json", () => {
    const result = check([...good, manifest("warded", "9.9.9")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("exactly one package/package.json");
  });

  it("refuses a .. segment", () => {
    const result = check([...good, { name: "package/../package.json", content: "{}" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("segment");
  });

  it("refuses a missing manifest", () => {
    const result = check([{ name: "package/dist/index.js", content: "x\n" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("exactly one package/package.json");
  });

  it("refuses an invalid manifest", () => {
    const result = check([{ name: "package/package.json", content: "{ not json" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not valid JSON");
  });

  it("refuses an artifact with more than the tarball", () => {
    const result = check(good, { extra: true });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("must hold exactly the file");
  });

  it("refuses a tarball whose hash differs from the build job's", () => {
    const result = check(good, { sha: "0".repeat(64) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not match the build job");
  });

  it("refuses a tag that is not vMAJOR.MINOR.PATCH", () => {
    const result = check(good, { tag: "latest" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a release tag");
  });
});
