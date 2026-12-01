import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Attack tests for .github/workflows/release.yml: the invariants of the
// release path that the file itself must keep. The check reads the workflow
// line by line (no YAML dependency) and relies on its layout: jobs indented by
// two spaces, steps by six. Each mutation below must be caught.

const workflowPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".github", "workflows", "release.yml");

interface Step {
  uses: string | undefined;
  run: string;
  text: string;
  // The run block is neither a literal block (|) nor a plain scalar on one
  // line, so YAML may fold or join its lines in ways this reader does not.
  otherScalar: boolean;
}

interface Job {
  name: string;
  text: string;
  steps: Step[];
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function parseStep(lines: string[]): Step {
  const text = lines.join("\n");
  const uses = /^\s*(?:- )?uses:\s*(\S+)/m.exec(text)?.[1];
  let run = "";
  let otherScalar = false;
  lines.forEach((line, i) => {
    const m = /^(\s*)(- )?run\s*:\s*(.*)$/.exec(line);
    if (!m) return;
    const keyIndent = (m[1] ?? "").length + (m[2] ? 2 : 0);
    const value = (m[3] ?? "").trim();
    const deeper: string[] = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== "" && indentOf(next) <= keyIndent) break;
      deeper.push(next);
    }
    if (value === "|") {
      run += deeper.map((l) => `${l}\n`).join("");
    } else {
      // A plain scalar on one line; anything else (>, |-, quotes, a
      // continuation line) counts as another form, and its lines are kept.
      if (value === "" || /^[|>"'&*!]/.test(value) || deeper.some((l) => l.trim() !== "")) otherScalar = true;
      run += [value, ...deeper].map((l) => `${l}\n`).join("");
    }
  });
  return { uses, run, text, otherScalar };
}

function parseJobs(text: string): Job[] {
  const lines = text.split("\n");
  const start = lines.indexOf("jobs:");
  const jobs: Job[] = [];
  let current: { name: string; lines: string[] } | undefined;
  const flush = () => {
    if (!current) return;
    const steps: Step[] = [];
    let step: string[] | undefined;
    for (const line of current.lines) {
      if (/^ {6}- /.test(line)) {
        if (step) steps.push(parseStep(step));
        step = [line];
      } else if (step) {
        if (line.trim() !== "" && indentOf(line) < 6) {
          steps.push(parseStep(step));
          step = undefined;
        } else step.push(line);
      }
    }
    if (step) steps.push(parseStep(step));
    jobs.push({ name: current.name, text: current.lines.join("\n"), steps });
  };
  for (const line of lines.slice(start + 1)) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) {
      flush();
      current = { name: m[1] ?? "", lines: [] };
    } else if (current) current.lines.push(line);
  }
  flush();
  return jobs;
}

const installs = /\b(?:pnpm|npm|yarn)\s+(?:install|i|ci|add|exec|dlx|run)\b|\bnpx\b|pnpm\/action-setup/;

function stepIndex(job: Job, test: (s: Step) => boolean): number {
  return job.steps.findIndex(test);
}

// The lines of the block that starts at the first line matching `head`, up to
// the next line indented no deeper than it; blank lines and comments dropped,
// trailing comments cut.
function block(lines: string[], head: RegExp): string[] | undefined {
  const start = lines.findIndex((l) => head.test(l));
  const first = lines[start];
  if (first === undefined) return undefined;
  const out = [first.replace(/\s+#.*$/, "")];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (indentOf(line) <= indentOf(first)) break;
    out.push(line.replace(/\s+#.*$/, ""));
  }
  return out;
}

const tagGuard = '[[ "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "not a release tag: $TAG" >&2; exit 1; }';

// A check step fails the job when its script fails: no condition, no
// continue-on-error, no set +e, and no || except the guard's own exit 1.
function failsClosed(step: Step): boolean {
  if (/(?:^\s*|[;&|]\s*)!\s/m.test(step.run)) return false;
  return step.run.split("\n").every((l) => !l.includes("||") || l.trim() === tagGuard);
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

// The only lines of the publish job that name npm.
const publishNpmLines = [
  'have="$(npm --version)"',
  'echo "npm $have is too old for trusted publishing (needs $need)" >&2',
  'npm publish "./warded-core-${TAG#v}.tgz" --tag latest --access public \\',
];

// The reviewed text of the parts that guard the release, without blank and
// comment lines. A change to them is a change to this test too.
const reviewedHeader = `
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
    shell: bash`;
const reviewedCheckStart = `
  check:
    if: github.repository == 'wardedauth/warded'
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    permissions:
      contents: read
    env:
      TAG: \${{ github.event.release.tag_name }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: \${{ github.sha }}
          persist-credentials: false
          fetch-depth: 0
      - name: Verify the signed release tag
        run: |
          [[ "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "not a release tag: $TAG" >&2; exit 1; }
          git fetch --no-tags origin "+refs/tags/$TAG:refs/tags/$TAG" "+refs/heads/main:refs/remotes/origin/main"
          scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main`;
const reviewedBuildStart = `
  build:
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
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: \${{ github.sha }}
          persist-credentials: false
          fetch-depth: 0
      - name: Verify the signed release tag
        run: |
          [[ "$TAG" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "not a release tag: $TAG" >&2; exit 1; }
          git fetch --no-tags origin "+refs/tags/$TAG:refs/tags/$TAG" "+refs/heads/main:refs/remotes/origin/main"
          scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main`;
const reviewedPublish = `
  publish:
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
      - name: Check the npm version (trusted publishing needs 11.5.1 or newer)
        run: |
          need=11.5.1
          have="$(npm --version)"
          if [ "$(printf '%s\\n' "$need" "$have" | sort -V | head -n 1)" != "$need" ]; then
            echo "npm $have is too old for trusted publishing (needs $need)" >&2
            exit 1
          fi
      - name: Publish to npm
        working-directory: \${{ runner.temp }}/dist
        run: |
          npm publish "./warded-core-\${TAG#v}.tgz" --tag latest --access public \\
            --provenance --ignore-scripts --registry https://registry.npmjs.org/`;

function reviewed(lines: string[]): string {
  return lines.filter((l) => l.trim() !== "" && !l.trim().startsWith("#")).join("\n");
}

function violations(text: string): string[] {
  const found: string[] = [];
  const lines = text.split("\n");
  const code = lines.filter((l) => !l.trimStart().startsWith("#"));
  if (block(lines, /^on:/)?.join("\n") !== "on:\n  release:\n    types: [published]") {
    found.push("trigger: only a published release");
  }
  if (block(lines, /^defaults:/)?.join("\n") !== "defaults:\n  run:\n    shell: bash") {
    found.push("shell: bash with -e for every run block");
  }
  if (block(lines, /^permissions:/)?.join("\n") !== "permissions:\n  contents: read") {
    found.push("permissions: contents read for the workflow");
  }
  if (code.some((l) => /cache/.test(l) && !/^\s*package-manager-cache: false\s*$/.test(l))) {
    found.push("cache: no actions cache");
  }
  if (code.some((l) => /secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN|registry-url/.test(l))) {
    found.push("secrets: no token in the run");
  }
  // Every step runs, and every run block runs under the workflow's bash -e:
  // no condition or continue-on-error on a step, no other shell or defaults,
  // and no set + that turns errexit or pipefail off.
  if (code.some((l) => /^ {6,}(?:- )?(?:if|continue-on-error):/.test(l) || /^ {4}continue-on-error:/.test(l))) {
    found.push("steps: every step runs and fails the job");
  }
  if (code.some((l) => /^\s+(?:- )?shell:/.test(l) && l !== "    shell: bash") || code.some((l) => /^\s+defaults:/.test(l))) {
    found.push("shell: no other shell or defaults");
  }
  if (code.some((l) => /\bset\s+\+/.test(l))) found.push("shell: errexit stays on");
  // TAG comes only from the job-level env of each job; no step sets it, and no
  // step writes the environment or the path of the steps after it.
  const tagLines = code.filter((l) => /^\s*TAG:/.test(l));
  if (tagLines.length !== 3 || tagLines.some((l) => l !== "      TAG: ${{ github.event.release.tag_name }}")) {
    found.push("env: TAG only from the release event");
  }
  if (code.some((l) => /GITHUB_ENV|GITHUB_PATH/.test(l))) found.push("env: no step writes GITHUB_ENV or GITHUB_PATH");
  const jobsAt = lines.indexOf("jobs:");
  if (reviewed(lines.slice(0, Math.max(jobsAt, 0))) !== reviewedHeader.slice(1)) found.push("workflow: header as reviewed");
  const jobs = parseJobs(text);
  const jobText = (name: string) => reviewed(`  ${name}:\n${jobs.find((jb) => jb.name === name)?.text ?? ""}`.split("\n"));
  const startsAs = (name: string, start: string) => (jobText(name) + "\n").startsWith(start.slice(1) + "\n");
  if (!startsAs("check", reviewedCheckStart)) found.push("check: starts as reviewed, up to the tag check");
  if (!startsAs("build", reviewedBuildStart)) found.push("build: starts as reviewed, up to the tag check");
  if (jobText("publish") !== reviewedPublish.slice(1)) found.push("publish: as reviewed");
  // Keys only in plain spelling outside run blocks, so no quoted or flow-style
  // key hides from the checks here.
  if (jobs.some((j) => j.steps.some((st) => st.otherScalar))) found.push("run: a literal block or one plain line");
  const runLines = new Set(jobs.flatMap((j) => j.steps.flatMap((st) => st.run.split("\n"))));
  if (code.some((l) => !runLines.has(l) && /^\s*(?:- )?[\w-]+\s+:(?:\s|$)/.test(l))) found.push("keys: plain spelling only");
  if (code.some((l) => !runLines.has(l) && (/^\s*(?:- )?["'][^"']+["']\s*:/.test(l) || /^\s*(?:- )?\{/.test(l)))) {
    found.push("keys: plain spelling only");
  }
  if (jobs.map((j) => j.name).join(",") !== "check,build,publish") found.push("jobs: check, build, publish");
  for (const job of jobs) {
    for (const step of job.steps) {
      if (step.run.includes("${{")) found.push(`${job.name}: no expression inside a run block`);
      for (const line of step.run.split("\n")) {
        for (const m of line.matchAll(/\$\{?TAG\b/g)) {
          const quotes = (line.slice(0, m.index).match(/(?<!\\)"/g) ?? []).length;
          if (quotes % 2 === 0) found.push(`${job.name}: TAG unquoted`);
        }
      }
      if (step.uses && !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(step.uses)) {
        found.push(`${job.name}: action not pinned to a commit SHA: ${step.uses}`);
      }
    }
    if (!/^ {4}env:\n {6}TAG: \$\{\{ github\.event\.release\.tag_name \}\}$/m.test(job.text)) {
      found.push(`${job.name}: TAG comes from the release event`);
    }
    const needs = { check: [], build: ["    needs: check"], publish: ["    needs: build"] }[job.name] ?? [];
    const jobLines = job.text.split("\n");
    if (jobLines.filter((l) => /^ {4}needs:/.test(l)).join("\n") !== needs.join("\n")) found.push(`${job.name}: runs after the job before it`);
    if (jobLines.filter((l) => /^ {4}if:/.test(l)).join("\n") !== "    if: github.repository == 'wardedauth/warded'") {
      found.push(`${job.name}: no condition beyond the repository`);
    }
    const checkout = job.steps[0];
    if (
      !checkout?.uses?.startsWith("actions/checkout@") ||
      !/ref: \$\{\{ github\.sha \}\}/.test(checkout.text) ||
      !/fetch-depth: 0/.test(checkout.text) ||
      !/persist-credentials: false/.test(checkout.text)
    ) {
      found.push(`${job.name}: checks out github.sha with full history`);
    }
    const tagCheck = stepIndex(
      job,
      (s) =>
        s.run.includes('"+refs/heads/main:refs/remotes/origin/main"') &&
        s.run.includes('scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main'),
    );
    const tagStep = job.steps[tagCheck];
    if (tagStep) {
      const guard = tagStep.run.split("\n").findIndex((l) => l.trim() === tagGuard);
      const fetch = tagStep.run.split("\n").findIndex((l) => /\bgit fetch\b/.test(l));
      if (guard < 0 || guard > fetch) found.push(`${job.name}: tag form checked before the fetch`);
      if (!failsClosed(tagStep)) found.push(`${job.name}: tag check fails closed`);
      if (/^\s*env:/m.test(tagStep.text)) found.push(`${job.name}: tag check has no env of its own`);
      if (/^\s*working-directory:/m.test(tagStep.text)) found.push(`${job.name}: tag check runs in the checkout`);
      if (commands(tagStep.run).join("\n") !== tagCheckCommands.join("\n")) {
        found.push(`${job.name}: tag check runs exactly the guard, the fetch, and the check`);
      }
    }
    const firstSetup = stepIndex(job, (s) => (s.uses ?? "").startsWith("actions/setup-node@") || installs.test(s.uses ?? "") || installs.test(s.run));
    if (tagCheck < 0 || (firstSetup >= 0 && firstSetup < tagCheck)) found.push(`${job.name}: tag check before any setup or install`);
    const permissions = ["    permissions:", "      contents: read", ...(job.name === "publish" ? ["      id-token: write"] : [])];
    if (block(job.text.split("\n"), /^ {4}permissions:/)?.join("\n") !== permissions.join("\n")) {
      found.push(`${job.name}: explicit permissions`);
    }
    const idToken = /id-token:/.test(job.text);
    if (job.name !== "publish" && idToken) found.push(`${job.name}: no id-token`);
    if (job.name === "check" && stepIndex(job, (s) => s.run.includes("scripts/list-release-changes.sh refs/remotes/origin/main")) < 0) {
      found.push("check: lists the release-file changes");
    }
    if (job.name === "publish") {
      if (!/^ {6}id-token: write\b/m.test(job.text)) found.push("publish: id-token write");
      if (!/^ {4}environment: npm-publish\s*$/m.test(job.text)) found.push("publish: environment npm-publish");
      for (const step of job.steps) {
        if (step.uses && !step.uses.startsWith("actions/")) found.push(`publish: GitHub-owned actions only: ${step.uses}`);
        if (installs.test(step.uses ?? "") || installs.test(step.run)) found.push("publish: installs nothing");
        const tools = /\b(?:pnpm|yarn|npx|node|corepack|bun|deno)\b/.test(step.run);
        const npm = commands(step.run).some((l) => /\bnpm\b/.test(l) && !publishNpmLines.includes(l));
        if (tools || npm) found.push("publish: runs only the release scripts and npm publish");
      }
      const tarballCheck = stepIndex(job, (s) => s.run.includes("scripts/verify-release-tarball.sh"));
      const publish = stepIndex(job, (s) => /\bnpm publish\b/.test(s.run));
      const tarballStep = job.steps[tarballCheck];
      if (tarballStep && !failsClosed(tarballStep)) found.push("publish: tarball check fails closed");
      if (tarballStep && block(tarballStep.text.split("\n"), /^\s*env:/)?.slice(1).map((l) => l.trim().split(":")[0]).join(",") !== "SHA256") {
        found.push("publish: tarball check gets only SHA256 from its env");
      }
      if (tarballStep && /^\s*working-directory:/m.test(tarballStep.text)) found.push("publish: tarball check runs in the checkout");
      if (tarballStep && commands(tarballStep.run).join("\n") !== tarballCheckCommands.join("\n")) {
        found.push("publish: tarball check runs exactly the check");
      }
      if (tarballCheck < 0 || tarballCheck < tagCheck || publish < tarballCheck) {
        found.push("publish: tag check, then tarball check, then publish");
      }
      if (publish >= 0 && !/--ignore-scripts/.test(job.steps[publish]?.run ?? "")) found.push("publish: --ignore-scripts");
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
      "publish: tag check, then tarball check, then publish",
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

  // T5 AC-7: the publish job runs no package tool besides npm publish.
  it("refuses a lifecycle script or a build in the publish job", () => {
    for (const command of ["npm pack", "pnpm build", "node scripts/x.mjs"]) {
      const text = mutate("      - name: Check the tarball\n", `      - run: ${command}\n      - name: Check the tarball\n`);
      expect(violations(text)).toContain("publish: runs only the release scripts and npm publish");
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
    const always = mutate("      - name: Publish to npm\n", "      - name: Publish to npm\n        if: always()\n");
    expect(violations(always)).toContain("steps: every step runs and fails the job");
    const jobTolerated = mutate(/(  publish:\n)/, "$1    continue-on-error: true\n");
    expect(violations(jobTolerated)).toContain("steps: every step runs and fails the job");
    const stepShell = mutate("      - name: Check the tarball\n", "      - name: Check the tarball\n        shell: bash {0}\n");
    expect(violations(stepShell)).toContain("shell: no other shell or defaults");
    const jobDefaults = mutate(/(  publish:\n)/, "$1    defaults:\n      run:\n        shell: sh\n");
    expect(violations(jobDefaults)).toContain("shell: no other shell or defaults");
    for (const off of ["set +o errexit", "set +eu"]) {
      const text = mutate("      - name: Publish to npm\n", `      - run: ${off}\n      - name: Publish to npm\n`);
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
      expect(violations(text)).toContain("publish: runs only the release scripts and npm publish");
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
  it("refuses quoted keys and a check outside the checkout", () => {
    const quoted = mutate("      - name: Check the tarball\n", '      - name: Check the tarball\n        "continue-on-error": true\n');
    expect(violations(quoted)).toContain("keys: plain spelling only");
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
    expect(violations(spaced)).toContain("keys: plain spelling only");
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
    const text = mutate("      - name: Publish to npm\n", "      - name: Publish to npm\n        env:\n          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}\n");
    expect(violations(text)).toContain("secrets: no token in the run");
  });
});
