import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { type Document, Parser, Scalar, isAlias, isMap, isScalar, parse, parseAllDocuments, visit } from "yaml";

// Attack tests for .github/workflows/release.yml: the invariants of the
// release path that the file itself must keep. The check parses the workflow
// as YAML and compares structure, so every spelling YAML allows for a key
// (plain, quoted, explicit, tagged, aliased, merged) counts the same. On top of
// that the file must use plain YAML only, so the parser that runs the workflow
// cannot read it differently. Each mutation below must be caught.

const workflowPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".github", "workflows", "release.yml");

// Merge keys are resolved, so a key brought in through "<<" counts like one
// written in place; duplicate keys are errors.
const parseOptions = { merge: true, uniqueKeys: true, strict: true } as const;

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function obj(value: unknown): Obj {
  return isObj(value) ? value : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function list(value: unknown): Obj[] {
  return Array.isArray(value) ? value.map(obj) : [];
}

const same = isDeepStrictEqual;

// Every key and value of the document, with the path of keys and indexes to it.
function entries(value: unknown, path: string[] = []): Entry[] {
  const children: [string, unknown][] = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : isObj(value) ? Object.entries(value) : [];
  return children.flatMap(([key, child]) => [{ path: [...path, key], key, value: child }, ...entries(child, [...path, key])]);
}

// Every key and every string value of the document.
function strings(value: unknown): string[] {
  return entries(value).flatMap((e) => (typeof e.value === "string" ? [e.key, e.value] : [e.key]));
}

// Plain YAML only: every key a plain string scalar, and no tag, anchor, alias,
// explicit key, or directive anywhere in the source.
const refusedTokens = new Set(["tag", "anchor", "alias", "explicit-key-ind", "directive", "error"]);

function tokenTypes(token: unknown): string[] {
  if (Array.isArray(token)) return token.flatMap(tokenTypes);
  if (!isObj(token)) return [];
  return [...(typeof token.type === "string" ? [token.type] : []), ...Object.values(token).flatMap(tokenTypes)];
}

function plainYaml(source: string, doc: Document.Parsed): boolean {
  if (tokenTypes([...new Parser().parse(source)]).some((t) => refusedTokens.has(t))) return false;
  let plain = true;
  visit(doc, {
    Pair(_, pair) {
      const key = pair.key;
      if (!isScalar(key) || key.type !== Scalar.PLAIN || typeof key.value !== "string" || key.source === "<<") plain = false;
    },
    Node(_, node) {
      if (isAlias(node) || node.anchor !== undefined || node.tag !== undefined) plain = false;
    },
  });
  return plain;
}

// A run value is a literal block or a plain scalar on one line, so no folding
// or quoting rule of YAML changes what the shell gets from the reviewed text.
function runStyles(source: string, doc: Document.Parsed): boolean {
  let ok = true;
  visit(doc, {
    Pair(_, pair) {
      if (!isScalar(pair.key) || pair.key.value !== "run" || isMap(pair.value)) return;
      const value = pair.value;
      const literal = isScalar(value) && value.type === Scalar.BLOCK_LITERAL;
      const oneLine = isScalar(value) && value.type === Scalar.PLAIN && !source.slice(value.range?.[0], value.range?.[1]).includes("\n");
      if (!literal && !oneLine) ok = false;
    },
  });
  return ok;
}

const installs = /\b(?:pnpm|npm|yarn)\s+(?:install|i|ci|add|exec|dlx|run)\b|\bnpx\b|pnpm\/action-setup/;

const tagGuard = '[[ "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "not a release tag: $TAG" >&2; exit 1; }';
const tagSource = "${{ github.event.release.tag_name }}";
const repositoryCondition = "github.repository == 'wardedauth/warded'";

// A check step fails the job when its script fails: no condition, no
// continue-on-error, no set +e, and no || except the guard's own exit 1.
function failsClosed(run: string): boolean {
  if (/(?:^\s*|[;&|]\s*)!\s/m.test(run)) return false;
  return run.split("\n").every((l) => !l.includes("||") || l.trim() === tagGuard);
}

// The commands of a run block: its lines, trimmed, without blank lines and comments.
function commands(run: string): string[] {
  return run
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
}

// The check steps run exactly these commands, so nothing around a verify call
// (&, &&, if, a subshell) can keep its failure from failing the job.
const tagCheckCommands = [
  tagGuard,
  'git fetch --no-tags origin "+refs/tags/$TAG:refs/tags/$TAG" "+refs/heads/main:refs/remotes/origin/main"',
  'scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main',
];
const tarballCheckCommands = ['scripts/verify-release-tarball.sh "$RUNNER_TEMP/dist" "$TAG" "warded-core-${TAG#v}.tgz" "$SHA256"'];

// The only lines of the publish job that name npm. The job stages and never
// publishes: a version goes live only with a maintainer's approval on npm.
const publishNpmLines = [
  'have="$(npm --version)"',
  'echo "npm $have is too old for staged publishing (needs $need)" >&2',
  'npm stage publish "./warded-core-${TAG#v}.tgz" --tag latest --access public \\',
];

// The npm version check runs exactly these commands around its threshold,
// which is the first npm with "npm stage" or newer.
const stagingNpm = [11, 15, 0];
const npmVersionCommands = [
  'have="$(npm --version)"',
  `if [ "$(printf '%s\\n' "$need" "$have" | sort -V | head -n 1)" != "$need" ]; then`,
  'echo "npm $have is too old for staged publishing (needs $need)" >&2',
  "exit 1",
  "fi",
];

function atLeastStagingNpm(line: string | undefined): boolean {
  const m = /^need=(\d+)\.(\d+)\.(\d+)$/.exec(line ?? "");
  if (!m) return false;
  const need = m.slice(1).map(Number);
  const i = need.findIndex((n, k) => n !== stagingNpm[k]);
  return i < 0 || (need[i] ?? 0) > (stagingNpm[i] ?? 0);
}

// The summary for the npm approver comes from the checked tarball and TAG
// only: no output of npm, no other name of the tag.
const summaryCommands = [
  'tarball="warded-core-${TAG#v}.tgz"',
  "shasum=\"$(sha1sum \"$tarball\" | cut -d' ' -f1)\"",
  "{",
  'echo "## Staged version"',
  "echo",
  'echo "Approve only the staged version that shows exactly these values, after the checks in GOVERNANCE.md (Releases). The stage ID is in the log of the staging step."',
  "echo",
  "printf -- '- version: %s\\n' \"${TAG#v}\"",
  'echo "- dist-tag: latest"',
  "printf -- '- shasum (SHA-1 of the tarball): %s\\n' \"$shasum\"",
  '} >>"$GITHUB_STEP_SUMMARY"',
];

// The staging step runs exactly this, from the artifact directory.
const stageCommands = [
  'npm stage publish "./warded-core-${TAG#v}.tgz" --tag latest --access public \\',
  "--provenance --ignore-scripts --registry https://registry.npmjs.org/",
];
const artifactDirectory = "${{ runner.temp }}/dist";

const jobKeys = new Set(["needs", "if", "runs-on", "timeout-minutes", "environment", "permissions", "env", "outputs", "steps"]);
const stepKeys = new Set(["name", "id", "uses", "with", "run", "env", "working-directory"]);
const jobNeeds: Record<string, string> = { build: "check", publish: "build" };

// The reviewed parts that guard the release, as YAML. They are compared as
// parsed structures, so comments, layout, and key order do not matter. A
// change to them is a change to this test too.
const reviewedHeader = parse(`
name: release
on:
  release:
    types: [published]
permissions:
  contents: read
concurrency:
  group: release
  cancel-in-progress: false
defaults:
  run:
    shell: bash
`);
const reviewedTagCheck = `
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: \${{ github.sha }}
          persist-credentials: false
          fetch-depth: 0
      - name: Verify the signed release tag
        run: |
          # The name goes into a refspec: check its form before the fetch.
          [[ "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "not a release tag: $TAG" >&2; exit 1; }
          git fetch --no-tags origin "+refs/tags/$TAG:refs/tags/$TAG" "+refs/heads/main:refs/remotes/origin/main"
          scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main`;
const reviewedCheckStart = obj(
  parse(`
    if: github.repository == 'wardedauth/warded'
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    permissions:
      contents: read
    env:
      TAG: \${{ github.event.release.tag_name }}
    steps:${reviewedTagCheck}
`),
);
const reviewedBuildStart = obj(
  parse(`
    needs: check
    if: github.repository == 'wardedauth/warded'
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    permissions:
      contents: read
    env:
      TAG: \${{ github.event.release.tag_name }}
    outputs:
      sha256: \${{ steps.pack.outputs.sha256 }}
    steps:${reviewedTagCheck}
`),
);
const reviewedPublish = parse(`
    needs: build
    if: github.repository == 'wardedauth/warded'
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    environment: npm-publish
    permissions:
      contents: read
      id-token: write # npm trusted publishing
    env:
      TAG: \${{ github.event.release.tag_name }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: \${{ github.sha }}
          persist-credentials: false
          fetch-depth: 0
      - name: Verify the signed release tag after the approval
        run: |
          # The name goes into a refspec: check its form before the fetch.
          [[ "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "not a release tag: $TAG" >&2; exit 1; }
          git fetch --no-tags origin "+refs/tags/$TAG:refs/tags/$TAG" "+refs/heads/main:refs/remotes/origin/main"
          scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: package
          path: \${{ runner.temp }}/dist
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version-file: .nvmrc
          package-manager-cache: false
      - name: Check the tarball
        env:
          SHA256: \${{ needs.build.outputs.sha256 }}
        run: scripts/verify-release-tarball.sh "$RUNNER_TEMP/dist" "$TAG" "warded-core-\${TAG#v}.tgz" "$SHA256"
      - name: Check the npm version (staging needs 11.15.0 or newer)
        run: |
          need=11.15.0
          have="$(npm --version)"
          if [ "$(printf '%s\\n' "$need" "$have" | sort -V | head -n 1)" != "$need" ]; then
            echo "npm $have is too old for staged publishing (needs $need)" >&2
            exit 1
          fi
      - name: Write the summary for the approval on npm
        working-directory: \${{ runner.temp }}/dist
        run: |
          tarball="warded-core-\${TAG#v}.tgz"
          shasum="$(sha1sum "$tarball" | cut -d' ' -f1)"
          {
            echo "## Staged version"
            echo
            echo "Approve only the staged version that shows exactly these values, after the checks in GOVERNANCE.md (Releases). The stage ID is in the log of the staging step."
            echo
            printf -- '- version: %s\\n' "\${TAG#v}"
            echo "- dist-tag: latest"
            printf -- '- shasum (SHA-1 of the tarball): %s\\n' "$shasum"
          } >>"$GITHUB_STEP_SUMMARY"
      - name: Stage on npm
        working-directory: \${{ runner.temp }}/dist
        run: |
          npm stage publish "./warded-core-\${TAG#v}.tgz" --tag latest --access public \\
            --provenance --ignore-scripts --registry https://registry.npmjs.org/
`);

interface Entry {
  path: string[];
  key: string;
  value: unknown;
}

const at = (e: Entry) => e.path.join(".");
const cacheKey = (e: Entry) => /cache/.test(e.key) && !(e.key === "package-manager-cache" && e.value === false);
const run = (s: Obj | undefined) => str(s?.run);
const uses = (s: Obj | undefined) => str(s?.uses);

// The job matches the reviewed start: the same keys besides the steps, and the
// same steps up to the tag check.
function startsAs(job: Obj, start: Obj): boolean {
  const { steps, ...props } = job;
  const { steps: reviewedSteps, ...reviewedProps } = start;
  const head = list(reviewedSteps);
  return same(props, reviewedProps) && same(list(steps).slice(0, head.length), head);
}

function violations(source: string): string[] {
  const found: string[] = [];
  const docs = parseAllDocuments(source, parseOptions);
  const parsed = Array.isArray(docs) ? docs : [];
  if (parsed.length !== 1 || parsed.some((d) => d.errors.length > 0 || d.warnings.length > 0)) {
    found.push("yaml: parses cleanly as one document");
  }
  const doc = parsed[0];
  if (!doc) return found;
  if (!plainYaml(source, doc)) found.push("yaml: plain keys, no tags, anchors, or aliases");
  if (!runStyles(source, doc)) found.push("run: a literal block or one plain line");
  // An alias without its anchor parses without an error but cannot resolve.
  let resolved: unknown;
  try {
    resolved = doc.toJS();
  } catch {
    if (!found.includes("yaml: parses cleanly as one document")) found.push("yaml: parses cleanly as one document");
    return found;
  }
  const wf = obj(resolved);
  const all = entries(wf);
  const text = strings(wf);

  const { jobs: jobsValue, ...header } = wf;
  if (!same(header, reviewedHeader)) found.push("workflow: header as reviewed");
  if (!same(wf.on, { release: { types: ["published"] } })) found.push("trigger: only a published release");
  if (!same(wf.defaults, { run: { shell: "bash" } })) found.push("shell: bash with -e for every run block");
  if (!same(wf.permissions, { contents: "read" })) found.push("permissions: contents read for the workflow");
  if (all.some((e) => cacheKey(e) || (typeof e.value === "string" && /cache/.test(e.value)))) found.push("cache: no actions cache");
  if (text.some((s) => /secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN|registry-url/.test(s))) found.push("secrets: no token in the run");
  // Every step runs, and every run block runs under the workflow's bash -e:
  // no condition or continue-on-error on a step, no other shell or defaults,
  // and no set + that turns errexit or pipefail off.
  const jobs = obj(jobsValue);
  const jobList = Object.entries(jobs).map(([name, job]) => ({ name, job: obj(job), steps: list(obj(job).steps) }));
  if (jobList.some(({ job, steps }) => "continue-on-error" in job || steps.some((s) => "if" in s || "continue-on-error" in s))) {
    found.push("steps: every step runs and fails the job");
  }
  if (jobList.some(({ job, steps }) => Object.keys(job).some((k) => !jobKeys.has(k)) || steps.some((s) => Object.keys(s).some((k) => !stepKeys.has(k))))) {
    found.push("keys: only the keys a job or step needs");
  }
  if (all.some((e) => (e.key === "shell" && at(e) !== "defaults.run.shell") || (e.key === "defaults" && at(e) !== "defaults"))) {
    found.push("shell: no other shell or defaults");
  }
  if (text.some((s) => /\bset\s+\+/.test(s))) found.push("shell: errexit stays on");
  // TAG comes only from the job-level env of each job; no step sets it, and no
  // step writes the environment or the path of the steps after it.
  const tagEntries = all.filter((e) => e.key === "TAG");
  const tagPaths = ["jobs.check.env.TAG", "jobs.build.env.TAG", "jobs.publish.env.TAG"];
  if (!same(tagEntries.map(at), tagPaths) || tagEntries.some((e) => e.value !== tagSource)) {
    found.push("env: TAG only from the release event");
  }
  if (text.some((s) => /GITHUB_ENV|GITHUB_PATH/.test(s))) found.push("env: no step writes GITHUB_ENV or GITHUB_PATH");
  if (!startsAs(obj(jobs.check), reviewedCheckStart)) found.push("check: starts as reviewed, up to the tag check");
  if (!startsAs(obj(jobs.build), reviewedBuildStart)) found.push("build: starts as reviewed, up to the tag check");
  if (!same(jobs.publish, reviewedPublish)) found.push("publish: as reviewed");
  if (Object.keys(jobs).join(",") !== "check,build,publish") found.push("jobs: check, build, publish");
  for (const { name, job, steps } of jobList) {
    for (const step of steps) {
      if (run(step).includes("${{")) found.push(`${name}: no expression inside a run block`);
      for (const line of run(step).split("\n")) {
        for (const m of line.matchAll(/\$\{?TAG\b/g)) {
          const quotes = (line.slice(0, m.index).match(/(?<!\\)"/g) ?? []).length;
          if (quotes % 2 === 0) found.push(`${name}: TAG unquoted`);
        }
      }
      if ("uses" in step && !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(uses(step))) {
        found.push(`${name}: action not pinned to a commit SHA: ${uses(step)}`);
      }
    }
    if (obj(job.env).TAG !== tagSource) found.push(`${name}: TAG comes from the release event`);
    if (job.needs !== jobNeeds[name]) found.push(`${name}: runs after the job before it`);
    if (job.if !== repositoryCondition) found.push(`${name}: no condition beyond the repository`);
    const checkout = steps[0];
    const checkoutWith = obj(checkout?.with);
    if (
      !uses(checkout).startsWith("actions/checkout@") ||
      checkoutWith.ref !== "${{ github.sha }}" ||
      checkoutWith["fetch-depth"] !== 0 ||
      checkoutWith["persist-credentials"] !== false
    ) {
      found.push(`${name}: checks out github.sha with full history`);
    }
    const tagCheck = steps.findIndex(
      (s) =>
        run(s).includes('"+refs/heads/main:refs/remotes/origin/main"') &&
        run(s).includes('scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main'),
    );
    const tagStep = steps[tagCheck];
    if (tagStep) {
      const lines = run(tagStep).split("\n");
      const guard = lines.findIndex((l) => l.trim() === tagGuard);
      const fetch = lines.findIndex((l) => /\bgit fetch\b/.test(l));
      if (guard < 0 || guard > fetch) found.push(`${name}: tag form checked before the fetch`);
      if (!failsClosed(run(tagStep))) found.push(`${name}: tag check fails closed`);
      if ("env" in tagStep) found.push(`${name}: tag check has no env of its own`);
      if ("working-directory" in tagStep) found.push(`${name}: tag check runs in the checkout`);
      if (!same(commands(run(tagStep)), tagCheckCommands)) {
        found.push(`${name}: tag check runs exactly the guard, the fetch, and the check`);
      }
    }
    const firstSetup = steps.findIndex((s) => uses(s).startsWith("actions/setup-node@") || installs.test(uses(s)) || installs.test(run(s)));
    if (tagCheck < 0 || (firstSetup >= 0 && firstSetup < tagCheck)) found.push(`${name}: tag check before any setup or install`);
    const permissions = { contents: "read", ...(name === "publish" ? { "id-token": "write" } : {}) };
    if (!same(job.permissions, permissions)) found.push(`${name}: explicit permissions`);
    if (name !== "publish" && entries(job).some((e) => e.key === "id-token")) found.push(`${name}: no id-token`);
    if (name === "check" && !steps.some((s) => run(s).includes("scripts/list-release-changes.sh refs/remotes/origin/main"))) {
      found.push("check: lists the release-file changes");
    }
    if (name === "publish") {
      if (obj(job.permissions)["id-token"] !== "write") found.push("publish: id-token write");
      if (job.environment !== "npm-publish") found.push("publish: environment npm-publish");
      for (const step of steps) {
        if ("uses" in step && !uses(step).startsWith("actions/")) found.push(`publish: GitHub-owned actions only: ${uses(step)}`);
        if (installs.test(uses(step)) || installs.test(run(step))) found.push("publish: installs nothing");
        const tools = /\b(?:pnpm|yarn|npx|node|corepack|bun|deno)\b/.test(run(step));
        const npm = commands(run(step)).some((l) => /\bnpm\b/.test(l) && !publishNpmLines.includes(l));
        if (tools || npm) found.push("publish: runs only the release scripts and npm stage publish");
        if (/\bnpm\s+(?:publish|dist-tag)\b/.test(run(step))) found.push("publish: never npm publish or npm dist-tag");
      }
      const tarballCheck = steps.findIndex((s) => run(s).includes("scripts/verify-release-tarball.sh"));
      const versionCheck = steps.findIndex((s) => run(s).includes("npm --version"));
      const summary = steps.findIndex((s) => run(s).includes("$GITHUB_STEP_SUMMARY"));
      const stage = steps.findIndex((s) => /\bnpm stage publish\b/.test(run(s)));
      const tarballStep = steps[tarballCheck];
      if (tarballStep) {
        if (!failsClosed(run(tarballStep))) found.push("publish: tarball check fails closed");
        if (Object.keys(obj(tarballStep.env)).join(",") !== "SHA256") found.push("publish: tarball check gets only SHA256 from its env");
        if ("working-directory" in tarballStep) found.push("publish: tarball check runs in the checkout");
        if (!same(commands(run(tarballStep)), tarballCheckCommands)) found.push("publish: tarball check runs exactly the check");
      }
      if (tarballCheck < 0 || summary < 0 || stage < 0 || tarballCheck < tagCheck || summary < tarballCheck || stage < summary) {
        found.push("publish: tag check, then tarball check, then summary, then staging");
      }
      const versionStep = steps[versionCheck];
      const versionLines = commands(run(versionStep));
      if (
        !versionStep ||
        versionCheck > stage ||
        "env" in versionStep ||
        "working-directory" in versionStep ||
        !atLeastStagingNpm(versionLines[0]) ||
        !same(versionLines.slice(1), npmVersionCommands)
      ) {
        found.push("publish: npm 11.15.0 or newer checked before staging");
      }
      const summaryStep = steps[summary];
      if (
        !summaryStep ||
        "env" in summaryStep ||
        summaryStep["working-directory"] !== artifactDirectory ||
        !same(commands(run(summaryStep)), summaryCommands)
      ) {
        found.push("publish: summary from the checked tarball and TAG only");
      }
      if (steps.filter((s) => /GITHUB_STEP_SUMMARY/.test(JSON.stringify(s))).length !== 1) {
        found.push("publish: only the summary step writes the summary");
      }
      const stageStep = steps[stage];
      if (!stageStep || "env" in stageStep || stageStep["working-directory"] !== artifactDirectory || !same(commands(run(stageStep)), stageCommands)) {
        found.push("publish: stages exactly the checked tarball from the artifact directory");
      }
      if (!stageStep || !/--ignore-scripts/.test(run(stageStep))) found.push("publish: --ignore-scripts");
    }
  }
  return found;
}

const workflow = readFileSync(workflowPath, "utf8");

function mutate(from: string | RegExp, to: string): string {
  const next = workflow.replace(from, to);
  expect(next).not.toBe(workflow);
  return next;
}

describe("release.yml", () => {
  // T5 AC-7: the workflow as committed keeps every invariant.
  // T9 AC-1: read with a YAML parser, as one clean document of plain YAML.
  // T12 AC-1: the publish job as committed stages the checked tarball and never publishes.
  // T12 AC-4: every other part of the release path keeps its invariants (the tests below).
  it("keeps every invariant of the release path", () => {
    expect(violations(workflow)).toEqual([]);
  });

  // T5 AC-7: an expression of outside input inside a run block is caught.
  it("refuses an expression inside a run block", () => {
    const text = mutate("      - run: pnpm lint\n", '      - run: echo "${{ github.event.release.name }}"\n');
    expect(violations(text)).toContain("check: no expression inside a run block");
  });

  // T5 AC-7: the tag name is always quoted.
  it("refuses an unquoted tag name", () => {
    const text = mutate('scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main', "scripts/verify-release-tag.sh $TAG refs/remotes/origin/main");
    expect(violations(text)).toContain("check: TAG unquoted");
  });

  // T5 AC-7: only a published release starts the workflow.
  it("refuses another trigger", () => {
    const text = mutate("    types: [published]\n", "    types: [published]\n  push:\n");
    expect(violations(text)).toContain("trigger: only a published release");
  });

  // T5 AC-7: only the publish job has an OIDC token.
  it("refuses id-token in the build job", () => {
    const text = mutate(/(  build:[\s\S]*?permissions:\n      contents: read\n)/, "$1      id-token: write\n");
    expect(violations(text)).toContain("build: no id-token");
  });

  // T5 AC-7: no actions cache.
  it("refuses a cache", () => {
    const text = mutate(/package-manager-cache: false/, "cache: pnpm");
    expect(violations(text)).toContain("cache: no actions cache");
  });

  // T5 AC-7: every action is pinned to a commit SHA.
  it("refuses an action pinned to a tag", () => {
    const text = mutate(/actions\/upload-artifact@[0-9a-f]{40}/, "actions/upload-artifact@v7");
    expect(violations(text)).toContain("build: action not pinned to a commit SHA: actions/upload-artifact@v7");
  });

  // T5 AC-7: the publish job runs only GitHub-owned actions and installs nothing.
  it("refuses a third-party action or an install in the publish job", () => {
    const thirdParty = mutate(/(publish:[\s\S]*?)actions\/setup-node@/, "$1someone/setup-node@");
    expect(violations(thirdParty)).toContain(
      `publish: GitHub-owned actions only: ${/someone\/setup-node@[0-9a-f]{40}/.exec(thirdParty)?.[0]}`,
    );
    const install = mutate("      - name: Check the tarball\n", "      - run: npm ci\n      - name: Check the tarball\n");
    expect(violations(install)).toContain("publish: installs nothing");
  });

  // T5 AC-7: the tag check runs before any install, and again in the publish job.
  it("refuses an install before the tag check", () => {
    const text = mutate(/(  check:[\s\S]*?fetch-depth: 0\n)/, "$1\n      - run: pnpm install --frozen-lockfile\n");
    expect(violations(text)).toContain("check: tag check before any setup or install");
    const noRecheck = mutate("scripts/verify-release-tag.sh \"$TAG\" refs/remotes/origin/main\n\n      - uses: actions/download-artifact", "true\n\n      - uses: actions/download-artifact");
    expect(violations(noRecheck)).toContain("publish: tag check before any setup or install");
  });

  // T5 AC-7: every job checks out the commit of the release event.
  it("refuses a checkout of the tag by name", () => {
    const text = mutate(/(  build:[\s\S]*?)ref: \$\{\{ github\.sha \}\}/, "$1ref: ${{ github.ref }}");
    expect(violations(text)).toContain("build: checks out github.sha with full history");
  });

  // T5 AC-7: publish without lifecycle scripts, after the tarball check, in the environment.
  it("refuses a publish without --ignore-scripts, the tarball check, or the environment", () => {
    expect(violations(mutate(" --ignore-scripts", ""))).toContain("publish: --ignore-scripts");
    expect(violations(mutate("environment: npm-publish", "environment: other"))).toContain("publish: environment npm-publish");
    expect(violations(mutate(/run: scripts\/verify-release-tarball\.sh .*/, "run: true"))).toContain(
      "publish: tag check, then tarball check, then summary, then staging",
    );
  });

  // T5 AC-7: a second trigger, also after a blank line, is caught.
  it("refuses a trigger after a blank line", () => {
    const text = mutate("    types: [published]\n", "    types: [published]\n\n  workflow_dispatch:\n");
    expect(violations(text)).toContain("trigger: only a published release");
  });

  // T5 AC-7: every job keeps explicit, read-only permissions; only publish adds id-token.
  it("refuses wider permissions", () => {
    const writeAll = mutate(/(  build:[\s\S]*?)permissions:\n      contents: read\n/, "$1permissions: write-all\n");
    expect(violations(writeAll)).toContain("build: explicit permissions");
    const inherited = mutate(/(  build:[\s\S]*?)    permissions:\n      contents: read\n/, "$1");
    expect(violations(inherited)).toContain("build: explicit permissions");
    const workflowLevel = mutate("permissions:\n  contents: read\n", "permissions:\n  contents: read\n  id-token: write\n");
    expect(violations(workflowLevel)).toContain("permissions: contents read for the workflow");
    const contentsWrite = mutate(/(  check:[\s\S]*?)contents: read/, "$1contents: write");
    expect(violations(contentsWrite)).toContain("check: explicit permissions");
  });

  // T5 AC-7: the publish job runs no package tool besides npm stage publish.
  it("refuses a lifecycle script or a build in the publish job", () => {
    for (const command of ["npm pack", "pnpm build", "node scripts/x.mjs"]) {
      const text = mutate("      - name: Check the tarball\n", `      - run: ${command}\n      - name: Check the tarball\n`);
      expect(violations(text)).toContain("publish: runs only the release scripts and npm stage publish");
    }
  });

  // T5 AC-7: the tag and tarball checks fail closed, and the tag form is checked before the fetch.
  it("refuses a check that cannot fail the job", () => {
    const orTrue = mutate(/(publish:[\s\S]*?scripts\/verify-release-tag\.sh "\$TAG" refs\/remotes\/origin\/main)/, "$1 || true");
    expect(violations(orTrue)).toContain("publish: tag check fails closed");
    const skipped = mutate(/(publish:[\s\S]*?- name: Verify the signed release tag after the approval\n)/, "$1        if: false\n");
    expect(violations(skipped)).toContain("steps: every step runs and fails the job");
    const tolerated = mutate("      - name: Check the tarball\n", "      - name: Check the tarball\n        continue-on-error: true\n");
    expect(violations(tolerated)).toContain("steps: every step runs and fails the job");
    const noGuard = mutate(/(  build:[\s\S]*?)          # The name goes into a refspec: check its form before the fetch\.\n.*\n/, "$1");
    expect(violations(noGuard)).toContain("build: tag form checked before the fetch");
    const loose = mutate(/(  check:[\s\S]*?)\^v\[0-9\]\+/, "$1^v.*");
    expect(violations(loose)).toContain("check: tag form checked before the fetch");
    const noSetE = mutate("defaults:\n  run:\n    shell: bash\n", "");
    expect(violations(noSetE)).toContain("shell: bash with -e for every run block");
  });

  // T5 AC-7: no step after a check can run when the check fails, and errexit stays on.
  it("refuses a way around a failing check", () => {
    const always = mutate("      - name: Stage on npm\n", "      - name: Stage on npm\n        if: always()\n");
    expect(violations(always)).toContain("steps: every step runs and fails the job");
    const jobTolerated = mutate(/(  publish:\n)/, "$1    continue-on-error: true\n");
    expect(violations(jobTolerated)).toContain("steps: every step runs and fails the job");
    const stepShell = mutate("      - name: Check the tarball\n", "      - name: Check the tarball\n        shell: bash {0}\n");
    expect(violations(stepShell)).toContain("shell: no other shell or defaults");
    const jobDefaults = mutate(/(  publish:\n)/, "$1    defaults:\n      run:\n        shell: sh\n");
    expect(violations(jobDefaults)).toContain("shell: no other shell or defaults");
    for (const off of ["set +o errexit", "set +eu"]) {
      const text = mutate("      - name: Stage on npm\n", `      - run: ${off}\n      - name: Stage on npm\n`);
      expect(violations(text)).toContain("shell: errexit stays on");
    }
    const negated = mutate(/(publish:[\s\S]*?)scripts\/verify-release-tag\.sh "\$TAG"/, '$1! scripts/verify-release-tag.sh "$TAG"');
    expect(violations(negated)).toContain("publish: tag check fails closed");
  });

  // T5 AC-7: nothing wraps a check so that its failure is lost.
  it("refuses a check wrapped in other commands", () => {
    const background = mutate(/(run: scripts\/verify-release-tarball\.sh .*)/, "$1 &");
    expect(violations(background)).toContain("publish: tarball check runs exactly the check");
    const chained = mutate(/(  build:[\s\S]*?scripts\/verify-release-tag\.sh "\$TAG" refs\/remotes\/origin\/main)/, "$1 && :");
    expect(violations(chained)).toContain("build: tag check runs exactly the guard, the fetch, and the check");
    const wrapped = mutate(
      /(  check:[\s\S]*?)(scripts\/verify-release-tag\.sh "\$TAG" refs\/remotes\/origin\/main)/,
      "$1if $2; then :; fi",
    );
    expect(violations(wrapped)).toContain("check: tag check runs exactly the guard, the fetch, and the check");
  });

  // T5 AC-7: npm runs in the publish job only on the lines that need it.
  it("refuses npm in any other form in the publish job", () => {
    for (const command of ["echo `npm pack`", 'bash -c "npm pack"', "env npm pack"]) {
      const text = mutate("      - name: Check the tarball\n", `      - run: ${command}\n      - name: Check the tarball\n`);
      expect(violations(text)).toContain("publish: runs only the release scripts and npm stage publish");
    }
  });

  // T5 AC-7: no step replaces the tag of the release event.
  it("refuses a tag set by a step", () => {
    const stepEnv = mutate(
      "      - name: Verify the signed release tag after the approval\n",
      "      - name: Verify the signed release tag after the approval\n        env:\n          TAG: v0.0.1\n",
    );
    expect(violations(stepEnv)).toContain("env: TAG only from the release event");
    expect(violations(stepEnv)).toContain("publish: tag check has no env of its own");
    const tarballEnv = mutate("          SHA256: ${{ needs.build.outputs.sha256 }}\n", "          SHA256: ${{ needs.build.outputs.sha256 }}\n          RUNNER_TEMP: /tmp/other\n");
    expect(violations(tarballEnv)).toContain("publish: tarball check gets only SHA256 from its env");
    const githubEnv = mutate("      - name: Check the tarball\n", '      - run: echo "TAG=v0.0.1" >>"$GITHUB_ENV"\n      - name: Check the tarball\n');
    expect(violations(githubEnv)).toContain("env: no step writes GITHUB_ENV or GITHUB_PATH");
  });

  // T5 AC-7: no quoted key or other directory takes a check out of the rules above.
  // T9 AC-1: the parsed key counts, whatever its spelling.
  it("refuses quoted keys and a check outside the checkout", () => {
    const quoted = mutate("      - name: Check the tarball\n", '      - name: Check the tarball\n        "continue-on-error": true\n');
    expect(violations(quoted)).toContain("steps: every step runs and fails the job");
    expect(violations(quoted)).toContain("yaml: plain keys, no tags, anchors, or aliases");
    const elsewhere = mutate("      - name: Check the tarball\n", "      - name: Check the tarball\n        working-directory: /tmp/other\n");
    expect(violations(elsewhere)).toContain("publish: tarball check runs in the checkout");
    const tagElsewhere = mutate(
      "      - name: Verify the signed release tag after the approval\n",
      "      - name: Verify the signed release tag after the approval\n        working-directory: /tmp/other\n",
    );
    expect(violations(tagElsewhere)).toContain("publish: tag check runs in the checkout");
  });

  // T5 AC-7: no YAML scalar form folds or joins the lines of a check.
  it("refuses folded, continued, or quoted run blocks and keys with a space before the colon", () => {
    const continued = mutate(/(run: scripts\/verify-release-tarball\.sh .*\n)/, "$1          || true\n");
    expect(violations(continued)).toContain("run: a literal block or one plain line");
    expect(violations(continued)).toContain("publish: tarball check runs exactly the check");
    const folded = mutate(/(  build:[\s\S]*?- name: Verify the signed release tag\n        run: )\|/, "$1>");
    expect(violations(folded)).toContain("run: a literal block or one plain line");
    const quoted = mutate("      - run: pnpm lint\n", '      - run: "pnpm lint"\n');
    expect(violations(quoted)).toContain("run: a literal block or one plain line");
    const spaced = mutate("      - name: Check the tarball\n", "      - name: Check the tarball\n        continue-on-error : true\n");
    expect(violations(spaced)).toContain("steps: every step runs and fails the job");
  });

  // T5 AC-7: no env, step, or path around the checks changes what they run.
  it("refuses changes around the checks", () => {
    const jobBashEnv = mutate(/(  publish:[\s\S]*?    env:\n.*\n)/, "$1      BASH_ENV: scripts/x.sh\n");
    expect(violations(jobBashEnv)).toContain("publish: as reviewed");
    const workflowEnv = mutate("defaults:\n", "env:\n  BASH_ENV: scripts/x.sh\n\ndefaults:\n");
    expect(violations(workflowEnv)).toContain("workflow: header as reviewed");
    const rewrite = mutate("      - name: Check the tarball\n", "      - run: printf 'exit 0\\n' > scripts/verify-release-tarball.sh\n      - name: Check the tarball\n");
    expect(violations(rewrite)).toContain("publish: as reviewed");
    const downloadPath = mutate(/(name: package\n          path: )\$\{\{ runner\.temp \}\}\/dist(\n\n      - uses: actions\/setup-node)/, "$1.$2");
    expect(violations(downloadPath)).toContain("publish: as reviewed");
    const beforeTagCheck = mutate(/(  build:[\s\S]*?fetch-depth: 0\n)/, "$1\n      - run: printf 'exit 0\\n' > scripts/verify-release-tag.sh\n");
    expect(violations(beforeTagCheck)).toContain("build: starts as reviewed, up to the tag check");
  });

  // T5 AC-7: build and publish run only after the job before them succeeded.
  it("refuses a job that runs after a failed one", () => {
    const always = mutate(/(  build:\n    needs: check\n)    if: .*\n/, "$1    if: always()\n");
    expect(violations(always)).toContain("build: no condition beyond the repository");
    const noNeeds = mutate(/(  publish:\n)    needs: build\n/, "$1");
    expect(violations(noNeeds)).toContain("publish: runs after the job before it");
  });

  // T5 AC-7: no npm token or other secret reaches the run.
  it("refuses a token", () => {
    const text = mutate("      - name: Stage on npm\n", "      - name: Stage on npm\n        env:\n          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}\n");
    expect(violations(text)).toContain("secrets: no token in the run");
  });

  // T9 AC-2: a key after a tag check counts the same in every YAML spelling.
  it("catches a key in any YAML spelling after a tag check", () => {
    const spellings = {
      explicit: "      - run: pnpm test\n        ? continue-on-error\n        : true\n",
      tagged: "      - run: pnpm test\n        !!str if: false\n",
      alias: "      - name: &key continue-on-error\n        run: pnpm test\n        *key : true\n",
      merge: "      - run: pnpm test\n        env: &tolerate\n          continue-on-error: true\n        <<: *tolerate\n",
    };
    for (const [spelling, step] of Object.entries(spellings)) {
      const found = violations(mutate("      - run: pnpm test\n", step)).map((f) => `${spelling}: ${f}`);
      expect(found).toContain(`${spelling}: steps: every step runs and fails the job`);
      expect(found).toContain(`${spelling}: yaml: plain keys, no tags, anchors, or aliases`);
    }
  });

  // T9 AC-3: the tarball check fails closed on its own.
  it("refuses a tarball check that cannot fail the job", () => {
    const text = mutate(/(run: scripts\/verify-release-tarball\.sh .*)/, "$1 || true");
    expect(violations(text)).toContain("publish: tarball check fails closed");
  });

  // T9 AC-4: a workflow that another parser could read differently fails.
  it("refuses a workflow that does not parse cleanly", () => {
    const duplicate = mutate("      - run: pnpm test\n", "      - run: pnpm test\n        run: true\n");
    expect(violations(duplicate)).toContain("yaml: parses cleanly as one document");
    const second = `${workflow}---\nname: other\n`;
    expect(violations(second)).toContain("yaml: parses cleanly as one document");
    const broken = mutate("      - run: pnpm test\n", "      - run: pnpm test\n     bad: [\n");
    expect(violations(broken)).toContain("yaml: parses cleanly as one document");
    const unresolved = mutate("      - run: pnpm test\n", "      - run: pnpm test\n        *missing : true\n");
    expect(violations(unresolved)).toContain("yaml: parses cleanly as one document");
  });

  // T12 AC-1: the publish job stages and never publishes; a version goes live only with the approval on npm.
  it("refuses npm publish in the publish job", () => {
    const publish = mutate("npm stage publish ", "npm publish ");
    expect(violations(publish)).toContain("publish: never npm publish or npm dist-tag");
    expect(violations(publish)).toContain("publish: tag check, then tarball check, then summary, then staging");
    expect(violations(publish)).toContain("publish: stages exactly the checked tarball from the artifact directory");
    expect(violations(publish)).toContain("publish: --ignore-scripts");
    for (const command of ['npm publish "./warded-core-${TAG#v}.tgz"', "npm dist-tag add @warded/core@0.0.3 latest"]) {
      const text = mutate("      - name: Stage on npm\n", `      - run: ${command}\n      - name: Stage on npm\n`);
      expect(violations(text)).toContain("publish: never npm publish or npm dist-tag");
      expect(violations(text)).toContain("publish: runs only the release scripts and npm stage publish");
    }
    const tag = mutate("--tag latest --access public", "--tag next --access public");
    expect(violations(tag)).toContain("publish: stages exactly the checked tarball from the artifact directory");
    const provenance = mutate(" --provenance --ignore-scripts", " --ignore-scripts");
    expect(violations(provenance)).toContain("publish: stages exactly the checked tarball from the artifact directory");
    const elsewhere = mutate(/(- name: Stage on npm\n        working-directory: )\$\{\{ runner\.temp \}\}\/dist/, "$1.");
    expect(violations(elsewhere)).toContain("publish: stages exactly the checked tarball from the artifact directory");
    const noStage = mutate(/      - name: Stage on npm\n[\s\S]*$/, "");
    expect(violations(noStage)).toContain("publish: tag check, then tarball check, then summary, then staging");
    expect(violations(noStage)).toContain("publish: --ignore-scripts");
  });

  // T12 AC-2: the job needs an npm with "npm stage"; a lower threshold is refused.
  it("refuses an npm older than 11.15.0", () => {
    for (const need of ["11.5.1", "11.14.9", "10.99.0", "11.15", "0"]) {
      const text = mutate("need=11.15.0", `need=${need}`);
      expect(violations(text)).toContain("publish: npm 11.15.0 or newer checked before staging");
    }
    for (const need of ["11.15.1", "11.20.0", "12.0.0"]) {
      expect(violations(mutate("need=11.15.0", `need=${need}`))).toEqual(["publish: as reviewed"]);
    }
    const tolerant = mutate(/(\n *)exit 1\n( *)fi/, "$1true\n$2fi");
    expect(violations(tolerant)).toContain("publish: npm 11.15.0 or newer checked before staging");
    const versionBlock = /      - name: Check the npm version[^\n]*\n        run: \|\n(?: {10}.*\n)+/;
    const noCheck = mutate(versionBlock, "");
    expect(violations(noCheck)).toContain("publish: npm 11.15.0 or newer checked before staging");
    const block = versionBlock.exec(workflow)?.[0] ?? "";
    const afterStaging = `${noCheck}\n${block}`;
    expect(violations(afterStaging)).toContain("publish: npm 11.15.0 or newer checked before staging");
    const stepEnv = mutate(/(      - name: Check the npm version[^\n]*\n)/, "$1        env:\n          npm_config_globalconfig: ./npmrc\n");
    expect(violations(stepEnv)).toContain("publish: npm 11.15.0 or newer checked before staging");
    const elsewhere = mutate(/(      - name: Check the npm version[^\n]*\n)/, "$1        working-directory: /tmp/other\n");
    expect(violations(elsewhere)).toContain("publish: npm 11.15.0 or newer checked before staging");
  });

  // T12 AC-3: the summary for the npm approver holds version, dist-tag, and the SHA-1 shasum of the checked tarball.
  it("writes the tarball's shasum to the summary before staging", () => {
    const summary = list(obj(obj(obj(parse(workflow)).jobs).publish).steps).find((s) => run(s).includes("$GITHUB_STEP_SUMMARY"));
    expect(summary?.["working-directory"]).toBe(artifactDirectory);
    const dir = mkdtempSync(join(tmpdir(), "release-summary-"));
    try {
      const tarball = randomBytes(4096);
      writeFileSync(join(dir, "warded-core-0.0.3.tgz"), tarball);
      const script = join(dir, "summary.sh");
      writeFileSync(script, run(summary));
      const out = join(dir, "summary.md");
      // As GitHub runs "shell: bash": bash --noprofile --norc -eo pipefail.
      const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
        cwd: dir,
        env: { PATH: process.env.PATH, TAG: "v0.0.3", GITHUB_STEP_SUMMARY: out },
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      const sha1 = createHash("sha1").update(tarball).digest("hex");
      const written = readFileSync(out, "utf8");
      expect(written).toContain("- version: 0.0.3\n");
      expect(written).toContain("- dist-tag: latest\n");
      expect(written).toContain(`- shasum (SHA-1 of the tarball): ${sha1}\n`);
      expect(written).not.toContain("v0.0.3");
      // A missing tarball fails the step instead of writing an empty shasum.
      rmSync(join(dir, "warded-core-0.0.3.tgz"));
      const missing = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], {
        cwd: dir,
        env: { PATH: process.env.PATH, TAG: "v0.0.3", GITHUB_STEP_SUMMARY: join(dir, "missing.md") },
        encoding: "utf8",
      });
      expect(missing.status).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // T12 AC-3: nothing from npm and no other name of the tag reaches the summary, and it comes before staging.
  it("refuses a summary from npm's output, outside TAG, or after staging", () => {
    const fromNpm = mutate(`shasum="$(sha1sum "$tarball" | cut -d' ' -f1)"`, 'shasum="$(npm view @warded/core dist.shasum)"');
    expect(violations(fromNpm)).toContain("publish: summary from the checked tarball and TAG only");
    expect(violations(fromNpm)).toContain("publish: runs only the release scripts and npm stage publish");
    const sha256 = mutate(`shasum="$(sha1sum "$tarball"`, `shasum="$(sha256sum "$tarball"`);
    expect(violations(sha256)).toContain("publish: summary from the checked tarball and TAG only");
    const refName = mutate(`%s\\n' "\${TAG#v}"`, `%s\\n' "\${GITHUB_REF_NAME#v}"`);
    expect(violations(refName)).toContain("publish: summary from the checked tarball and TAG only");
    const expression = mutate(`%s\\n' "\${TAG#v}"`, `%s\\n' "\${{ github.event.release.tag_name }}"`);
    expect(violations(expression)).toContain("publish: no expression inside a run block");
    expect(violations(expression)).toContain("publish: summary from the checked tarball and TAG only");
    const stepEnv = mutate(
      "      - name: Write the summary for the approval on npm\n",
      "      - name: Write the summary for the approval on npm\n        env:\n          VERSION: ${{ github.event.release.name }}\n",
    );
    expect(violations(stepEnv)).toContain("publish: summary from the checked tarball and TAG only");
    const elsewhere = mutate(/(- name: Write the summary for the approval on npm\n        working-directory: )\$\{\{ runner\.temp \}\}\/dist/, "$1.");
    expect(violations(elsewhere)).toContain("publish: summary from the checked tarball and TAG only");
    const teed = mutate("--registry https://registry.npmjs.org/\n", '--registry https://registry.npmjs.org/ | tee -a "$GITHUB_STEP_SUMMARY"\n');
    expect(violations(teed)).toContain("publish: only the summary step writes the summary");
    const after = mutate(/(      # For the maintainer who approves on npm[\s\S]*?)(      # Run from the artifact directory[\s\S]*)$/, "$2\n$1");
    expect(violations(after)).toContain("publish: tag check, then tarball check, then summary, then staging");
    const noSummary = mutate(/      # For the maintainer who approves on npm[\s\S]*?(      # Run from the artifact directory)/, "$1");
    expect(violations(noSummary)).toContain("publish: tag check, then tarball check, then summary, then staging");
    expect(violations(noSummary)).toContain("publish: summary from the checked tarball and TAG only");
  });
});
