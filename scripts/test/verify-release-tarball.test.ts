import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Attack tests for scripts/verify-release-tarball.sh: a tarball from a
// compromised build job must not be published as anything but @warded/core at
// the version of the release tag. The archives are written by hand, so they
// can carry entries and headers that tar tools would refuse to create.

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "verify-release-tarball.sh");

let work: string;

type Entry = {
  name: string;
  content?: string | Buffer;
  nameBytes?: Buffer;
  size?: string;
  type?: string;
  prefix?: string;
  magic?: string;
  badChecksum?: boolean;
};

const BLOCK = 512;

// One ustar header plus content padded to whole blocks, as npm pack writes it.
function entry(e: Entry): Buffer {
  const { name, content = "", type = "0", prefix = "", magic = "ustar\u000000", badChecksum } = e;
  const header = Buffer.alloc(BLOCK);
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  if (e.nameBytes) e.nameBytes.copy(header, 0);
  else header.write(name, 0, 100, "utf8");
  header.write("000644 \0", 100, "ascii");
  header.write("000000 \0", 108, "ascii");
  header.write("000000 \0", 116, "ascii");
  header.write(e.size ?? `${body.length.toString(8).padStart(11, "0")} `, 124, 12, "latin1");
  header.write("00000000000 ", 136, "ascii");
  header.write("        ", 148, "ascii");
  header.write(type, 156, "latin1");
  header.write(magic, 257, "latin1");
  header.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${(sum + (badChecksum ? 1 : 0)).toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return Buffer.concat([header, body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK)]);
}

// The entries, then TAIL (by default the end-of-archive marker of two zero blocks).
function archive(entries: Entry[], tail: Buffer = Buffer.alloc(2 * BLOCK)): Buffer {
  return Buffer.concat([...entries.map(entry), tail]);
}

function manifest(name: string, version: string, extra: Record<string, unknown> = {}): Entry {
  return { name: "package/package.json", content: JSON.stringify({ name, version, ...extra }) };
}

const good: Entry[] = [
  manifest("@warded/core", "1.2.3"),
  { name: "package/dist/index.js", content: "export const VERSION = '1.2.3';\n" },
];

type Options = { tag?: string; file?: string; sha?: string; extra?: boolean; link?: boolean };

function run(dir: string, tag: string, file: string, sha: string): { status: number | null; stderr: string } {
  const result = spawnSync("bash", [script, dir, tag, file, sha], {
    env: { ...process.env, TMPDIR: work },
    encoding: "utf8",
  });
  return { status: result.status, stderr: result.stderr };
}

// Writes the artifact directory and runs the check like the publish job does.
// DATA is the gzip file itself; entries are packed into a plain archive first.
function check(data: Entry[] | Buffer, options: Options = {}): { status: number | null; stderr: string } {
  const dir = mkdtempSync(join(work, "artifact-"));
  const file = options.file ?? "warded-core-1.2.3.tgz";
  const gz = Buffer.isBuffer(data) ? data : gzipSync(archive(data));
  if (options.link) {
    writeFileSync(join(work, file), gz);
    symlinkSync(join(work, file), join(dir, file));
  } else {
    writeFileSync(join(dir, file), gz);
  }
  if (options.extra) writeFileSync(join(dir, ".npmrc"), "registry=https://example.invalid/\n");
  const sha = options.sha ?? createHash("sha256").update(gz).digest("hex");
  return run(dir, options.tag ?? "v1.2.3", file, sha);
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "verify-release-tarball-"));
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("verify-release-tarball", () => {
  // T5 AC-4: only warded-core-<version>.tgz, the handed-over SHA-256, one manifest naming @warded/core at the tag's version
  it("accepts @warded/core at the version of the tag", () => {
    const result = check(good);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  // T5 AC-4: the archive form npm pack writes is the one the check accepts
  it("accepts the tarball npm pack writes", { timeout: 60_000 }, () => {
    const pkg = mkdtempSync(join(work, "pkg-"));
    const out = mkdtempSync(join(work, "out-"));
    mkdirSync(join(pkg, "dist"));
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@warded/core", version: "1.2.3", files: ["dist"] }));
    writeFileSync(join(pkg, "dist", "index.js"), "export {};\n");
    const pack = spawnSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out], {
      cwd: pkg,
      env: { ...process.env, npm_config_cache: join(work, "npm-cache"), npm_config_update_notifier: "false" },
      encoding: "utf8",
    });
    expect(pack.status).toBe(0);
    expect(readdirSync(out)).toEqual(["warded-core-1.2.3.tgz"]);
    const result = check(readFileSync(join(out, "warded-core-1.2.3.tgz")));
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  // T5 AC-5: another version in the file name
  it("refuses a tarball named for another version", () => {
    const result = check(good, { file: "warded-core-9.9.9.tgz" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not belong to tag v1.2.3");
  });

  // T5 AC-5: another name in the file name
  it("refuses a tarball named for another package", () => {
    const result = check(good, { file: "warded-1.2.3.tgz" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not belong to tag v1.2.3");
  });

  // T5 AC-5: another version in the manifest
  it("refuses a manifest with another version", () => {
    const result = check([manifest("@warded/core", "9.9.9")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("holds @warded/core@9.9.9");
  });

  // T5 AC-5: another name in the manifest
  it("refuses a manifest with another name", () => {
    const result = check([manifest("warded", "1.2.3")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("holds warded@1.2.3");
  });

  // T5 AC-5: an entry outside package/
  it("refuses a second manifest under another top-level folder", () => {
    const result = check([...good, { name: "evil/package.json", content: '{"name":"@warded/core","version":"9.9.9"}' }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("entry outside package/: evil/package.json");
  });

  // T5 AC-5: an entry outside package/: a file named package itself
  it("refuses a file that is the package folder itself", () => {
    const result = check([...good, { name: "package", content: "x\n" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("entry outside package/: package");
  });

  // T5 AC-5: an entry outside package/ whose path comes from the ustar prefix field
  it("refuses an entry whose prefix field puts it outside package/", () => {
    const result = check([...good, { prefix: "evil", name: "package/package.json", content: "{}" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("entry outside package/: evil/package/package.json");
  });

  // T5 AC-5: a second manifest
  it("refuses a second package/package.json", () => {
    const result = check([...good, manifest("@warded/core", "9.9.9")]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("duplicate entry: package/package.json");
  });

  // T5 AC-5: a second manifest whose path comes from the prefix field
  it("refuses a second manifest split across the prefix and name fields", () => {
    const result = check([...good, { prefix: "package", name: "package.json", content: "{}" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("duplicate entry: package/package.json");
  });

  // T5 AC-5: a second manifest behind a lone zero block
  it("refuses a second manifest behind a lone zero block", () => {
    const hidden = archive([manifest("@warded/core", "9.9.9")]);
    const result = check(gzipSync(archive(good, Buffer.concat([Buffer.alloc(BLOCK), hidden]))));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("after the end-of-archive marker");
  });

  // T5 AC-5: any non-zero byte after the end-of-archive marker
  it("refuses a non-zero byte after the end-of-archive marker", () => {
    const tail = Buffer.alloc(3 * BLOCK);
    tail[3 * BLOCK - 1] = 1;
    const result = check(gzipSync(archive(good, tail)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("after the end-of-archive marker");
  });

  // T5 AC-5: a pax (x, g) or GNU (L, K) extension header
  it.each(["x", "g", "L", "K"])("refuses an extension header of type %s", (type) => {
    const result = check([{ name: "package/PaxHeader", content: "30 path=package/package.json\n", type }, ...good]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`extension header (type ${type})`);
  });

  // T5 AC-5: a symbolic or hard link entry
  it.each(["1", "2"])("refuses a link entry of type %s", (type) => {
    const result = check([...good, { name: "package/link.js", type }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("link entry: package/link.js");
  });

  // T5 AC-5: any other entry type
  it.each(["3", "4", "6", "7", "\0", "S"])("refuses an entry of type %j", (type) => {
    const result = check([...good, { name: "package/odd", type }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("entry of type");
  });

  // T5 AC-5: a header that is not plain ustar
  it("refuses an old GNU header", () => {
    const result = check([{ ...manifest("@warded/core", "1.2.3"), magic: "ustar  \0" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a ustar header");
  });

  // T5 AC-5: a bad header checksum
  it("refuses a header with a bad checksum", () => {
    const result = check([...good, { name: "package/x.js", content: "x\n", badChecksum: true }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("bad header checksum");
  });

  // T5 AC-5: an empty, . or .. segment
  it.each(["package//package.json", "package/./package.json", "package/../package.json"])(
    "refuses the path %s",
    (name) => {
      const result = check([...good, { name, content: "{}" }]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("empty, . or .. segment");
    },
  );

  // T5 AC-5: a second manifest that differs only in case
  it("refuses a second manifest that differs only in case", () => {
    const result = check([...good, { name: "package/PACKAGE.json", content: "{}" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("duplicate entry: package/PACKAGE.json");
  });

  // T5 AC-5: two entries that differ only in Unicode normalization
  it("refuses two entries that differ only in Unicode normalization", () => {
    const result = check([...good, { name: "package/caf\u00e9.js" }, { name: "package/cafe\u0301.js" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("duplicate entry: package/cafe\u0301.js");
  });

  // T5 AC-5: a manifest whose publishConfig would change how npm publishes
  it.each([{ tag: "next" }, { provenance: false }, { registry: "https://example.invalid/" }, { access: "restricted" }])(
    "refuses a publishConfig of %j",
    (publishConfig) => {
      const result = check([manifest("@warded/core", "1.2.3", { publishConfig })]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("publishConfig");
    },
  );

  // T5 AC-4: the publishConfig the package carries today
  it("accepts a publishConfig of access public", () => {
    const result = check([manifest("@warded/core", "1.2.3", { publishConfig: { access: "public" } })]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  // T5 AC-5: a directory entry with a body, which would hide a header from a reader that skips it
  it("refuses a directory entry with a non-zero size", () => {
    const hidden = entry(manifest("@warded/core", "9.9.9"));
    const result = check([...good, { name: "package/dist2/", type: "5", content: hidden }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("bad size field: package/dist2/");
  });

  // T5 AC-5: a size field that is not plain octal
  it.each(["0000000001x ", "\u0080\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0010"])(
    "refuses the size field %j",
    (size) => {
      const result = check([...good, { name: "package/x.js", content: "x", size }]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("bad size field: package/x.js");
    },
  );

  // T5 AC-5: an archive that ends inside a block
  it("refuses an archive that is not made of whole blocks", () => {
    const result = check(gzipSync(Buffer.concat([archive(good), Buffer.alloc(100)])));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("whole 512-byte blocks");
  });

  // T5 AC-5: an entry whose body runs past the end of the archive
  it("refuses a truncated entry", () => {
    const result = check([...good, { name: "package/big.js", content: "x", size: `${(4096).toString(8).padStart(11, "0")} ` }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("truncated entry: package/big.js");
  });

  // T5 AC-5: a name that is not UTF-8
  it("refuses a name that is not valid UTF-8", () => {
    const result = check([...good, { name: "", nameBytes: Buffer.from([0x70, 0x61, 0x63, 0x6b, 0xff]) }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not valid UTF-8");
  });

  // T5 AC-5: an archive larger than the reader's limit
  it("refuses an archive that unpacks to more than 64 MiB", () => {
    const result = check(gzipSync(archive(good, Buffer.alloc(64 * 1024 * 1024 + BLOCK))));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a single readable gzip stream");
  });

  // T5 AC-5: a missing manifest
  it("refuses a missing manifest", () => {
    const result = check([{ name: "package/dist/index.js", content: "x\n" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("exactly one package/package.json");
  });

  // T5 AC-5: an invalid manifest
  it("refuses an invalid manifest", () => {
    const result = check([{ name: "package/package.json", content: "{ not json" }]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not valid JSON");
  });

  // T5 AC-5: an archive without its end-of-archive marker
  it("refuses an archive without an end-of-archive marker", () => {
    const result = check(gzipSync(archive(good, Buffer.alloc(0))));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no end-of-archive marker");
  });

  // T5 AC-5: data after the gzip stream, which zlib would skip without an error
  it("refuses zero bytes after the gzip stream", () => {
    const result = check(Buffer.concat([gzipSync(archive(good)), Buffer.alloc(8)]));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a single readable gzip stream");
  });

  // T5 AC-5: any further file in the directory
  it("refuses an artifact with more than the tarball", () => {
    const result = check(good, { extra: true });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("must hold exactly the file");
  });

  // T5 AC-5: a symbolic link in the directory
  it("refuses a tarball that is a symbolic link", () => {
    const result = check(good, { link: true });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("must hold exactly the file");
  });

  // T5 AC-5: a hash mismatch
  it("refuses a tarball whose hash differs from the build job's", () => {
    const result = check(good, { sha: "0".repeat(64) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("does not match the build job");
  });

  // T5 AC-5: a tag that is not vX.Y.Z
  it("refuses a tag that is not vMAJOR.MINOR.PATCH", () => {
    const result = check(good, { tag: "latest" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("not a release tag");
  });
});
