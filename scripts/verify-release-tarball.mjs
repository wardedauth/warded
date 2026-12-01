// Usage: node scripts/verify-release-tarball.mjs FILE VERSION SHA256
//
// Called by verify-release-tarball.sh. Reads the release tarball with Node.js
// built-ins and its own header parser, and accepts only the plain form npm pack
// writes, so no entry can be hidden from this check or renamed after it:
//   - the SHA-256 of FILE is SHA256 (the handover between the jobs),
//   - FILE is one gzip stream holding whole 512-byte tar blocks,
//   - every header is POSIX ustar with a valid checksum, and every entry is a
//     regular file or a directory; extension headers (pax x and g, GNU L and K),
//     links, and every other type are refused,
//   - each path, built from the prefix and name fields, lies under package/
//     without empty, "." or ".." segments, and no two paths are the same after
//     case folding and Unicode normalization,
//   - the archive ends with a zero block followed only by zero bytes,
//   - there is exactly one package/package.json, naming @warded/core at VERSION,
//     with no publishConfig beyond {"access": "public"}: npm publish applies the
//     tarball's publishConfig (dist-tag, registry, provenance) to the publish.
// Exit 0 when every check passes; otherwise exit 1 with the reason on stderr.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { gunzipSync } from "node:zlib";

const NAME = "@warded/core";
const BLOCK = 512;
const MAX_SIZE = 64 * 1024 * 1024;

function fail(reason) {
  process.stderr.write(`release tarball check: ${reason}\n`);
  process.exit(1);
}

const [file, version, sha256] = process.argv.slice(2);
if (!file || !version || !sha256) fail("usage: verify-release-tarball.mjs FILE VERSION SHA256");
const gz = readFileSync(file);
if (createHash("sha256").update(gz).digest("hex") !== sha256) {
  fail(`the SHA-256 of ${basename(file)} does not match the build job`);
}

function gunzip(data) {
  try {
    const { buffer, engine } = gunzipSync(data, { info: true, maxOutputLength: MAX_SIZE });
    return engine.bytesWritten === data.length ? buffer : null;
  } catch {
    return null;
  }
}
const tar = gunzip(gz);
if (!tar) fail(`${basename(file)} is not a single readable gzip stream`);
if (tar.length % BLOCK !== 0) fail("the archive is not made of whole 512-byte blocks");

const utf8 = new TextDecoder("utf-8", { fatal: true });

// A NUL-terminated text field.
function text(header, start, length) {
  const field = header.subarray(start, start + length);
  const end = field.indexOf(0);
  try {
    return utf8.decode(end === -1 ? field : field.subarray(0, end));
  } catch {
    return fail("an entry name is not valid UTF-8");
  }
}

// An octal number field, as npm pack writes it: digits, then spaces or NULs.
function octal(header, start, length) {
  const digits = header.toString("latin1", start, start + length).replace(/[ \0]+$/, "");
  return /^[0-7]+$/.test(digits) ? Number.parseInt(digits, 8) : -1;
}

function checksum(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum;
}

const isZero = (data) => data.every((byte) => byte === 0);
const manifests = [];
const seen = new Set();
let offset = 0;
for (;;) {
  if (offset >= tar.length) fail("the archive has no end-of-archive marker");
  const header = tar.subarray(offset, offset + BLOCK);
  if (isZero(header)) {
    if (!isZero(tar.subarray(offset))) fail("non-zero data after the end-of-archive marker");
    break;
  }
  const at = `in block ${offset / BLOCK}`;
  if (octal(header, 148, 8) !== checksum(header)) fail(`bad header checksum ${at}`);
  if (header.toString("latin1", 257, 265) !== "ustar\u000000") fail(`not a ustar header ${at}`);
  const type = String.fromCharCode(header[156]);
  if ("xgLK".includes(type)) fail(`extension header (type ${type}) ${at}`);

  const name = text(header, 0, 100);
  const prefix = text(header, 345, 155);
  const path = prefix ? `${prefix}/${name}` : name;
  if (type === "1" || type === "2") fail(`link entry: ${path}`);
  if (type !== "0" && type !== "5") fail(`entry of type ${JSON.stringify(type)}: ${path}`);
  const size = octal(header, 124, 12);
  if (size < 0 || (type === "5" && size !== 0)) fail(`bad size field: ${path}`);

  const segments = (type === "5" ? path.replace(/\/$/, "") : path).split("/");
  if (segments[0] !== "package" || (type === "0" && segments.length < 2)) fail(`entry outside package/: ${path}`);
  if (segments.some((s) => s === "" || s === "." || s === "..")) fail(`entry with an empty, . or .. segment: ${path}`);
  const key = segments.join("/").normalize("NFC").toLowerCase();
  if (seen.has(key)) fail(`duplicate entry: ${path}`);
  seen.add(key);

  const start = offset + BLOCK;
  offset = start + Math.ceil(size / BLOCK) * BLOCK;
  if (offset > tar.length) fail(`truncated entry: ${path}`);
  if (type === "0" && path === "package/package.json") manifests.push(tar.subarray(start, start + size));
}

if (manifests.length !== 1) fail("the tarball needs exactly one package/package.json");
let manifest;
try {
  manifest = JSON.parse(utf8.decode(manifests[0]));
} catch {
  fail("package/package.json is not valid JSON");
}
const found = `${manifest?.name ?? "?"}@${manifest?.version ?? "?"}`;
if (manifest?.name !== NAME || manifest?.version !== version) {
  fail(`the tarball holds ${found}, the release is ${NAME}@${version}`);
}
const publishConfig = JSON.stringify(manifest.publishConfig ?? { access: "public" });
if (publishConfig !== '{"access":"public"}') fail(`the manifest sets publishConfig ${publishConfig}`);
process.stdout.write(`release tarball check: ${basename(file)} may be published as ${NAME}@${version}\n`);
