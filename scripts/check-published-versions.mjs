// Checks every version of @warded/core on npm against the release path
// (docs/specs/T10-published-versions-check.md). checkPublishedVersions takes its
// sources as parameters: the repository URL to fetch tags and main from, a
// fetch for the registry, and the pins of scripts/published-versions.json. It
// returns one row per version, removed version, and dist-tag, and ok only when
// every row passes. Rules 1 (tag) and 2 (provenance) are wired; until rules 3
// (run) and 4 (approval) are, no version is proven.
import { spawnSync } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "@warded/core";
const REPOSITORY = "https://github.com/wardedauth/warded";
export const SOURCE_URL = `${REPOSITORY}.git`;
export const REGISTRY_URL = "https://registry.npmjs.org/@warded%2fcore";
const attestationsUrl = (v) => `https://registry.npmjs.org/-/npm/v1/attestations/@warded%2fcore@${v}`;
const SLSA = "https://slsa.dev/provenance/v1";
const MAIN = "refs/remotes/origin/main";
const TAG_CHECK = join(dirname(fileURLToPath(import.meta.url)), "verify-release-tag.sh");
const PASSING = new Set(["proven", "pending", "pinned"]);

// A source that cannot be read: the row is "could not check", never a pass.
class SourceError extends Error {}

const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x) => typeof x === "string" && x !== "";

async function getJson(fetch, url) {
  let response;
  try {
    response = await fetch(url, { redirect: "error", headers: { accept: "application/json" } });
  } catch (error) {
    throw new SourceError(`could not read ${url}: ${error.message}`);
  }
  if (!response.ok) throw new SourceError(`could not read ${url}: HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new SourceError(`could not read ${url}: not JSON`);
  }
}

// The pins, or a reason why they are broken.
function readPins(pins) {
  const entries = (list, keys) =>
    Array.isArray(list) &&
    list.every((e) => isObject(e) && Object.keys(e).toSorted().join() === keys && Object.values(e).every(isText));
  if (!isObject(pins) || Object.keys(pins).toSorted().join() !== "removed,unproven") return "unknown or missing keys";
  if (!entries(pins.unproven, "integrity,reason,version") || !entries(pins.removed, "time,version")) {
    return "a broken entry";
  }
  const names = [...pins.unproven, ...pins.removed].map((e) => e.version);
  if (new Set(names).size !== names.length) return "a version pinned twice";
  return null;
}

// Git in the script's own repository only: of the caller's environment only these variables pass,
// so no GIT_* variable, configuration, BASH_ENV, or exported shell function reaches git or the tag check.
const PASSED = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL"];
function gitEnv() {
  const env = Object.fromEntries(PASSED.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_NO_REPLACE_OBJECTS: "1" };
}

function run(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, env: gitEnv(), encoding: "utf8" });
  if (r.error || r.status === null) throw new SourceError(`could not run ${command}: ${r.error?.message ?? r.signal}`);
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

function missingTool() {
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const found = (tool) =>
    dirs.some((d) => {
      try {
        accessSync(join(d, tool), constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  return ["git", "ssh-keygen", "jq"].find((tool) => !found(tool));
}

// A bare repository: tagged trees are never written to disk.
function fetchRepository(dir, url) {
  const steps = [
    ["init", "-q", "--bare", "--template=", dir],
    ["-C", dir, "-c", "http.followRedirects=false", "fetch", "-q", "--no-tags", url, "+refs/tags/v*:refs/tags/v*", `+refs/heads/main:${MAIN}`],
  ];
  for (const args of steps) {
    const r = run("git", args, dir);
    if (!r.ok) throw new SourceError(`could not fetch the repository: ${r.err.split("\n").at(-1)}`);
  }
}

// Rule 1: the release tag check, unchanged, with the tagged commit as a detached HEAD. Returns the commit.
function checkTag(dir, version) {
  const tag = `v${version}`;
  const head = (...args) => {
    if (!run("git", args, dir).ok) throw new SourceError(`could not set HEAD for ${tag}`);
  };
  head("symbolic-ref", "HEAD", "refs/heads/unset");
  const commit = run("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], dir);
  if (commit.ok) head("update-ref", "--no-deref", "HEAD", commit.out);
  const r = run("bash", ["--noprofile", "--norc", TAG_CHECK, tag, MAIN], dir);
  if (!r.ok) return { reason: (r.err.split("\n").at(-1) ?? "").replace(/^release tag check: /, "") || "failed" };
  return { commit: commit.out };
}

// Rule 2: the SLSA provenance npm recorded for the version.
async function checkProvenance(fetch, version, dist, commit) {
  if (!isObject(dist.attestations)) return "no provenance";
  if (dist.attestations.url !== attestationsUrl(version)) return "the attestations URL is not the registry's";
  const body = await getJson(fetch, attestationsUrl(version));
  if (!isObject(body) || !Array.isArray(body.attestations)) throw new SourceError("malformed attestations");
  const slsa = body.attestations.filter((a) => isObject(a) && a.predicateType === SLSA);
  if (slsa.length !== 1) return `${slsa.length === 0 ? "no" : "more than one"} attestation with predicate type ${SLSA}`;
  const envelope = slsa[0].bundle?.dsseEnvelope;
  if (envelope?.payloadType !== "application/vnd.in-toto+json" || !isText(envelope.payload)) {
    throw new SourceError("malformed attestation envelope");
  }
  let s;
  try {
    s = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8"));
  } catch {
    throw new SourceError("malformed attestation payload");
  }
  // A missing field is a source error; a field present with another value is a mismatch.
  const text = (value, what) => {
    if (typeof value !== "string") throw new SourceError(`the provenance has no ${what}`);
    return value;
  };
  const list = (value, what) => {
    if (!Array.isArray(value)) throw new SourceError(`the provenance has no ${what}`);
    return value;
  };
  const tag = `v${version}`;
  const build = s?.predicate?.buildDefinition;
  const subjects = list(s?.subject, "subject");
  const deps = list(build?.resolvedDependencies, "resolvedDependencies");
  const workflow = build?.externalParameters?.workflow;
  const [repository, path, ref] = ["repository", "path", "ref"].map((k) => text(workflow?.[k], `workflow ${k}`));
  const invocation = text(s?.predicate?.runDetails?.metadata?.invocationId, "invocationId");
  const integrity = /^sha512-([A-Za-z0-9+/]+={0,2})$/.exec(text(dist.integrity, "dist.integrity"));
  if (text(s?.predicateType, "predicateType") !== SLSA) return `no attestation with predicate type ${SLSA}`;
  const subject = `pkg:npm/%40warded/core@${version}`;
  if (subjects.length !== 1 || subjects[0]?.name !== subject) return `the subject is not ${subject}`;
  const digest = text(subjects[0].digest?.sha512, "subject digest");
  if (!integrity || digest !== Buffer.from(integrity[1], "base64").toString("hex")) {
    return "the subject's sha512 digest is not dist.integrity";
  }
  if (repository !== REPOSITORY) return `the workflow repository is not ${REPOSITORY}`;
  if (path !== ".github/workflows/release.yml") return "the workflow path is not .github/workflows/release.yml";
  if (ref !== `refs/tags/${tag}`) return `the workflow ref is not refs/tags/${tag}`;
  if (deps.length !== 1 || deps[0]?.uri !== `git+${REPOSITORY}@refs/tags/${tag}` || deps[0].digest?.gitCommit !== commit) {
    return `the source commit is not the commit of ${tag}`;
  }
  if (!/^https:\/\/github\.com\/wardedauth\/warded\/actions\/runs\/[1-9][0-9]*\/attempts\/[1-9][0-9]*$/.test(invocation)) {
    return "the invocation is not a run attempt of wardedauth/warded";
  }
  return null;
}

export async function checkPublishedVersions({ repositoryUrl, fetch, pins }) {
  const broken = readPins(pins);
  if (broken) return fail("pins", "scripts/published-versions.json", broken);
  let doc;
  try {
    doc = await getJson(fetch, REGISTRY_URL);
  } catch (error) {
    if (error instanceof SourceError) return fail("registry", NAME, error.message);
    throw error;
  }
  if (!isObject(doc) || doc.name !== NAME || ![doc.versions, doc.time, doc["dist-tags"]].every(isObject)) {
    return fail("registry", NAME, "the package document lacks name, versions, time, or dist-tags");
  }

  const rows = [];
  const results = new Map();
  const missing = missingTool();
  const dir = mkdtempSync(join(tmpdir(), "published-versions-"));
  let fetched;
  try {
    for (const [version, entry] of Object.entries(doc.versions)) {
      const row = { kind: "version", name: version, ...(await judge(version, entry)) };
      rows.push(row);
      results.set(version, row.result);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  async function judge(version, entry) {
    const pin = pins.unproven.find((p) => p.version === version);
    if (pin) {
      return entry?.dist?.integrity === pin.integrity
        ? { result: "pinned", reason: `pinned: ${pin.reason}` }
        : { result: "not proven", reason: "pinned with another integrity" };
    }
    let rule = "rule 1 (tag)";
    try {
      if (missing) throw new SourceError(`missing tool: ${missing}`);
      if (!isObject(entry?.dist)) throw new SourceError("the version has no dist");
      fetched ??= (fetchRepository(dir, repositoryUrl), true);
      const tag = checkTag(dir, version);
      if (tag.reason) return { result: "not proven", reason: `${rule}: ${tag.reason}` };
      rule = "rule 2 (provenance)";
      const provenance = await checkProvenance(fetch, version, entry.dist, tag.commit);
      if (provenance) return { result: "not proven", reason: `${rule}: ${provenance}` };
      return { result: "not proven", reason: "rule 3 (run): not checked yet" };
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
      return { result: "could not check", reason: `${rule}: ${error.message}` };
    }
  }

  for (const [version, time] of Object.entries(doc.time)) {
    if (version === "created" || version === "modified" || Object.hasOwn(doc.versions, version)) continue;
    const pin = pins.removed.find((p) => p.version === version);
    const [result, reason] = !pin
      ? ["not proven", "removed and not pinned"]
      : pin.time === time
        ? ["pinned", "removed; publish time pinned"]
        : ["not proven", "removed and pinned with another publish time"];
    rows.push({ kind: "removed", name: version, result, reason });
  }
  for (const pin of [...pins.unproven, ...pins.removed]) {
    const listed = pins.removed.includes(pin)
      ? Object.hasOwn(doc.time, pin.version) && !Object.hasOwn(doc.versions, pin.version)
      : Object.hasOwn(doc.versions, pin.version);
    if (!listed) rows.push({ kind: "pins", name: pin.version, result: "could not check", reason: "pinned but not in the registry" });
  }
  for (const [tag, version] of Object.entries(doc["dist-tags"])) {
    const target = results.get(version);
    const row = { kind: "dist-tag", name: tag };
    if (target === "proven" || target === "pending") rows.push({ ...row, result: target, reason: `points to ${version}` });
    else if (target === undefined) rows.push({ ...row, result: "not proven", reason: `points to ${version}, which is not in versions` });
    else {
      const result = target === "could not check" ? target : "not proven";
      const which = target === "pinned" ? "pinned, not proven" : target;
      rows.push({ ...row, result, reason: `points to ${version}, which is ${which}` });
    }
  }
  return { ok: rows.every((r) => PASSING.has(r.result)), rows };
}

function fail(kind, name, reason) {
  return { ok: false, rows: [{ kind, name, result: "could not check", reason }] };
}
