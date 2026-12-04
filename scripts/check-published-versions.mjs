// Checks every version of @warded/core on npm against the release path
// (docs/specs/T10-published-versions-check.md, rule 4 as revised by
// docs/specs/T16-published-versions-starter.md): a version is proven by its
// signed tag on main (rule 1), its provenance (rule 2), its release run attempt
// (rule 3), and its start by the run's starter, a pinned maintainer, and another
// pinned maintainer's approval (rule 4). checkPublishedVersions
// takes its sources as parameters: the repository URL to fetch tags and main
// from, a fetch for the registry and the GitHub API, and the pins of
// scripts/published-versions.json. It returns one row per version, removed
// version, and dist-tag, and ok only when every row passes. Run as a command,
// it checks against the fixed sources, prints the rows as a table (also to the
// job summary), and exits non-zero for any finding.
import { spawnSync } from "node:child_process";
import { accessSync, appendFileSync, constants, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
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
const SELF = fileURLToPath(import.meta.url);
const TAG_CHECK = join(dirname(SELF), "verify-release-tag.sh");
const PINS = join(dirname(SELF), "published-versions.json");
const GITHUB_API = "https://api.github.com";
const RUNS = `${GITHUB_API}/repos/wardedauth/warded/actions/runs`;
const RELEASE_WORKFLOW = ".github/workflows/release.yml";
const HOUR = 60 * 60 * 1000;
// Clocks of the registry and the runner may differ: a publish time this far ahead still counts as now.
const CLOCK_SKEW = 5 * 60 * 1000;
const PASSING = new Set(["proven", "pending", "pinned"]);

// A source that cannot be read: the row is "could not check", never a pass.
class SourceError extends Error {}

const isObject = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x) => typeof x === "string" && x !== "";
const isString = (x) => typeof x === "string";
const isId = (x) => Number.isSafeInteger(x) && x > 0;
// A pinned GitHub ID: decimal digits without a leading zero, as GitHub's numbers print.
const pinnedId = (x) => typeof x === "string" && /^[1-9][0-9]*$/.test(x);

// The JSON body at url; with absent, undefined for a 404 instead of a source error.
async function getJson(fetch, url, { absent = false } = {}) {
  let response;
  try {
    response = await fetch(url, { redirect: "error", headers: { accept: "application/json" } });
  } catch (error) {
    throw new SourceError(`could not read ${url}: ${error.message}`);
  }
  if (absent && response.status === 404) return undefined;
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
  if (!isObject(pins) || Object.keys(pins).toSorted().join() !== "maintainers,removed,repository,unproven") {
    return "unknown or missing keys";
  }
  const { repository, maintainers } = pins;
  if (
    !isObject(repository) ||
    Object.keys(repository).toSorted().join() !== "id,ownerId" ||
    !Object.values(repository).every(pinnedId)
  ) {
    return "a broken repository entry";
  }
  if (!entries(pins.unproven, "integrity,reason,version") || !entries(pins.removed, "time,version")) {
    return "a broken entry";
  }
  if (!entries(maintainers, "id,login") || !maintainers.every((m) => pinnedId(m.id))) {
    return "a broken maintainers entry";
  }
  if (maintainers.length < 2) return "fewer than two maintainers";
  if (new Set(maintainers.map((m) => m.id)).size !== maintainers.length) return "a maintainer pinned twice";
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

function exec(command, args, cwd) {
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
    const r = exec("git", args, dir);
    if (!r.ok) throw new SourceError(`could not fetch the repository: ${r.err.split("\n").at(-1)}`);
  }
}

// Rule 1: the release tag check, unchanged, with the tagged commit as a detached HEAD. Returns the commit.
function checkTag(dir, version) {
  const tag = `v${version}`;
  const head = (...args) => {
    if (!exec("git", args, dir).ok) throw new SourceError(`could not set HEAD for ${tag}`);
  };
  head("symbolic-ref", "HEAD", "refs/heads/unset");
  const commit = exec("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], dir);
  if (commit.ok) head("update-ref", "--no-deref", "HEAD", commit.out);
  const r = exec("bash", ["--noprofile", "--norc", TAG_CHECK, tag, MAIN], dir);
  if (!r.ok) return { reason: (r.err.split("\n").at(-1) ?? "").replace(/^release tag check: /, "") || "failed" };
  return { commit: commit.out };
}

// Rule 2: the SLSA provenance npm recorded for the version. Returns the run attempt it names, or a reason.
async function checkProvenance(fetch, version, dist, commit, ids) {
  if (!isObject(dist.attestations)) return { reason: "no provenance" };
  if (dist.attestations.url !== attestationsUrl(version)) return { reason: "the attestations URL is not the registry's" };
  const body = await getJson(fetch, attestationsUrl(version));
  if (!isObject(body) || !Array.isArray(body.attestations)) throw new SourceError("malformed attestations");
  const slsa = body.attestations.filter((a) => isObject(a) && a.predicateType === SLSA);
  if (slsa.length !== 1) {
    return { reason: `${slsa.length === 0 ? "no" : "more than one"} attestation with predicate type ${SLSA}` };
  }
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
  const github = build?.internalParameters?.github;
  const [repositoryId, ownerId] = ["repository_id", "repository_owner_id"].map((k) => text(github?.[k], k));
  const run = /^https:\/\/github\.com\/wardedauth\/warded\/actions\/runs\/([1-9][0-9]*)\/attempts\/([1-9][0-9]*)$/.exec(invocation);
  const integrity = /^sha512-([A-Za-z0-9+/]+={0,2})$/.exec(text(dist.integrity, "dist.integrity"));
  const mismatch = (() => {
    if (text(s?.predicateType, "predicateType") !== SLSA) return `no attestation with predicate type ${SLSA}`;
    const subject = `pkg:npm/%40warded/core@${version}`;
    if (subjects.length !== 1 || subjects[0]?.name !== subject) return `the subject is not ${subject}`;
    const digest = text(subjects[0].digest?.sha512, "subject digest");
    if (!integrity || digest !== Buffer.from(integrity[1], "base64").toString("hex")) {
      return "the subject's sha512 digest is not dist.integrity";
    }
    if (repository !== REPOSITORY) return `the workflow repository is not ${REPOSITORY}`;
    if (path !== RELEASE_WORKFLOW) return `the workflow path is not ${RELEASE_WORKFLOW}`;
    if (ref !== `refs/tags/${tag}`) return `the workflow ref is not refs/tags/${tag}`;
    if (deps.length !== 1 || deps[0]?.uri !== `git+${REPOSITORY}@refs/tags/${tag}` || deps[0].digest?.gitCommit !== commit) {
      return `the source commit is not the commit of ${tag}`;
    }
    if (!run || !run.slice(1).every((n) => Number.isSafeInteger(Number(n)))) {
      return "the invocation is not a run attempt of wardedauth/warded";
    }
    if (repositoryId !== ids.id) return "the repository ID is not the pinned one";
    if (ownerId !== ids.ownerId) return "the owner ID is not the pinned one";
    return null;
  })();
  return mismatch ? { reason: mismatch } : { run: Number(run[1]), attempt: Number(run[2]) };
}

// Reads the value at a dotted path; a missing one, or one of another type, is a source error.
function field(record, path, ok, what) {
  const value = path.split(".").reduce((x, k) => (isObject(x) ? x[k] : undefined), record);
  if (!ok(value)) throw new SourceError(`${what} has no ${path}`);
  return value;
}

// Rule 3: GitHub's record of the run attempt the provenance names. Returns its status, its actor and triggering
// actor, and the run's starter (the first attempt's triggering actor), or a reason.
async function checkRun(fetch, { run, attempt }, tag, commit, ids) {
  const record = await getJson(fetch, `${RUNS}/${run}/attempts/${attempt}`, { absent: true });
  if (record === undefined) return { reason: "the run attempt does not exist" };
  const get = (path, ok = isString) => field(record, path, ok, "the run attempt");
  const [id, number, repositoryId, ownerId] = ["id", "run_attempt", "repository.id", "repository.owner.id"].map((p) => get(p, isId));
  const [name, path, event, head, status] = ["repository.full_name", "path", "event", "head_sha", "status"].map((p) => get(p));
  const [actor, triggering] = ["actor.id", "triggering_actor.id"].map((p) => get(p, isId));
  if (id !== run || number !== attempt) return { reason: "the record is not the run attempt the provenance names" };
  if (name !== "wardedauth/warded") return { reason: "the run's repository is not wardedauth/warded" };
  if (String(repositoryId) !== ids.id) return { reason: "the run's repository ID is not the pinned one" };
  if (String(ownerId) !== ids.ownerId) return { reason: "the run's owner ID is not the pinned one" };
  if (path !== RELEASE_WORKFLOW) return { reason: `the run's workflow path is not ${RELEASE_WORKFLOW}` };
  if (event !== "release") return { reason: "the run's event is not release" };
  if (head !== commit) return { reason: `the run's head commit is not the commit of ${tag}` };
  if (status === "completed" && record.conclusion !== "success") {
    return { reason: `the run attempt concluded ${record.conclusion}` };
  }
  // The first attempt's record, read even for a re-run that published: a missing one is a source error.
  const first = attempt === 1 ? record : await getJson(fetch, `${RUNS}/${run}/attempts/1`);
  const [firstId, firstNumber, starter] = ["id", "run_attempt", "triggering_actor.id"].map((p) =>
    field(first, p, isId, "the first attempt"),
  );
  if (firstId !== run || firstNumber !== 1) throw new SourceError("the first attempt's record is not attempt 1 of the run");
  return { status, actor, triggering, starter };
}

// Rule 4, by numeric user IDs: the run's starter started the attempt and is a pinned maintainer, and another pinned
// maintainer approved npm-publish in the run. Returns the approver's login, or a reason.
async function checkApproval(fetch, run, { actor, triggering, starter }, maintainers) {
  if (actor !== starter || triggering !== starter) return { reason: "the attempt was not started by the run's starter" };
  const pinned = new Set(maintainers.map((m) => m.id));
  if (!pinned.has(String(starter))) return { reason: "the run's starter is not a pinned maintainer" };
  const history = await getJson(fetch, `${RUNS}/${run}/approvals`);
  if (!Array.isArray(history)) throw new SourceError("the review history is not a list");
  const reviews = history.map((review) => {
    const get = (path, ok = isString) => field(review, path, ok, "a review");
    const [state, login, user] = [get("state"), get("user.login"), get("user.id", isId)];
    const names = get("environments", Array.isArray).map((e) => field(e, "name", isString, "a review's environment"));
    const other = user !== starter && pinned.has(String(user));
    return { approved: state === "approved" && names.includes("npm-publish") && other, login };
  });
  const approver = reviews.find((r) => r.approved)?.login;
  return approver === undefined ? { reason: "no approval for npm-publish by another pinned maintainer" } : { approver };
}

export async function checkPublishedVersions({ repositoryUrl, fetch, pins, now = Date.now(), tagCheck = checkTag }) {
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
      const tag = tagCheck(dir, version);
      const refused = (reason) => ({ result: "not proven", reason: `${rule}: ${reason}` });
      if (tag.reason) return refused(tag.reason);
      rule = "rule 2 (provenance)";
      const provenance = await checkProvenance(fetch, version, entry.dist, tag.commit, pins.repository);
      if (provenance.reason) return refused(provenance.reason);
      rule = "rule 3 (run)";
      const run = await checkRun(fetch, provenance, `v${version}`, tag.commit, pins.repository);
      if (run.reason) return refused(run.reason);
      rule = "rule 4 (approval)";
      const approval = await checkApproval(fetch, provenance.run, run, pins.maintainers);
      if (approval.reason) return refused(approval.reason);
      if (run.status !== "completed") {
        rule = "rule 3 (run)";
        const published = isString(doc.time[version]) ? Date.parse(doc.time[version]) : Number.NaN;
        if (Number.isNaN(published)) throw new SourceError(`the registry has no publish time for ${version}`);
        if (published - now > CLOCK_SKEW) return refused("the publish time is more than five minutes later than now");
        if (now - published >= HOUR) return refused(`the run attempt is ${run.status} an hour after the publish`);
        return { result: "pending", reason: `${rule}: the run attempt is ${run.status}, published less than an hour ago` };
      }
      const which = `run ${provenance.run} attempt ${provenance.attempt}`;
      return { result: "proven", reason: `proven: ${which}, approved for npm-publish by ${approval.approver}` };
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

// A fetch that refuses redirects and sends the token, if any, only to the GitHub API.
export function sourceFetch(fetch, token) {
  return (url, init = {}) => {
    const headers = new Headers(init.headers);
    headers.delete("authorization");
    if (token && new URL(url).origin === GITHUB_API) headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers, redirect: "error" });
  };
}

// Names and reasons come from outside: escaped, no value can add or change a row of the Markdown table,
// nor become a link or an image in the job summary.
const cell = (value) => String(value).replace(/[\\|`<>[\]]/g, "\\$&").replace(/[\p{Cc}\u2028\u2029]+/gu, " ");

export function formatReport(rows) {
  const lines = rows.map((r) => `| ${[r.kind, r.name, r.result, r.reason].map(cell).join(" | ")} |`);
  return `${["| Kind | Name | Result | Reason |", "|---|---|---|---|", ...lines].join("\n")}\n`;
}

// The command line: no option, so nothing changes the sources. Returns the exit code.
export async function main({ argv = [], env, fetch, write, pinsPath = PINS }) {
  if (argv.length > 0) {
    write("usage: node scripts/check-published-versions.mjs (no options)\n");
    return 2;
  }
  let pins;
  try {
    pins = JSON.parse(readFileSync(pinsPath, "utf8"));
  } catch {
    pins = undefined;
  }
  const token = env.GH_TOKEN || env.GITHUB_TOKEN || undefined;
  const result =
    pins === undefined
      ? fail("pins", "scripts/published-versions.json", "not readable as JSON")
      : await checkPublishedVersions({ repositoryUrl: SOURCE_URL, fetch: sourceFetch(fetch, token), pins });
  const table = formatReport(result.rows);
  write(table);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `## Published versions of ${NAME}\n\n${table}`);
  return result.ok ? 0 : 1;
}

// Node resolves symbolic links in the main module's path, so the path it was started with is resolved as well.
const started = (() => {
  try {
    return realpathSync(process.argv[1] ?? "");
  } catch {
    return undefined;
  }
})();
if (started === realpathSync(SELF)) {
  process.exitCode = await main({
    argv: process.argv.slice(2),
    env: process.env,
    fetch: globalThis.fetch,
    write: (text) => process.stdout.write(text),
  });
}
