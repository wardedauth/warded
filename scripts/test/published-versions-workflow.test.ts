import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import { type Document, Parser, Scalar, isAlias, isMap, isScalar, parse, parseAllDocuments, visit } from "yaml";

// Attack tests for .github/workflows/published-versions.yml: the check of the
// published versions stays read-only, runs the script from main, and hands the
// workflow token to the script step only. The file is parsed as YAML and its
// structure compared, so every spelling YAML allows for a key counts the same;
// on top of that it must use plain YAML only, as release.yml does.

const workflowPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".github", "workflows", "published-versions.yml");

const parseOptions = { merge: true, uniqueKeys: true, strict: true } as const;

type Obj = Record<string, unknown>;

interface Entry {
  path: string[];
  key: string;
  value: unknown;
}

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const obj = (value: unknown): Obj => (isObj(value) ? value : {});
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): Obj[] => (Array.isArray(value) ? value.map(obj) : []);
const same = isDeepStrictEqual;
const at = (e: Entry) => e.path.join(".");

// Every key and value of the document, with the path of keys and indexes to it.
function entries(value: unknown, path: string[] = []): Entry[] {
  const children: [string, unknown][] = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : isObj(value) ? Object.entries(value) : [];
  return children.flatMap(([key, child]) => [{ path: [...path, key], key, value: child }, ...entries(child, [...path, key])]);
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

// A run value is a literal block or a plain scalar on one line.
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

const installs = /\b(?:pnpm|npm|yarn)\s+(?:install|i|ci|add|exec|dlx|run)\b|\bnpx\b|\bcorepack\b|pnpm\/action-setup/;
// The guard names the pinned repository ID, which a rename or a transfer keeps.
const pins = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "published-versions.json"), "utf8")) as { repository: { id: string } };
const repositoryCondition = `github.repository_id == '${pins.repository.id}'`;
const readOnly = { contents: "read", actions: "read" };
const tokenExpression = "${{ github.token }}";
const scriptRun = "node scripts/check-published-versions.mjs";
const triggers = { schedule: [{ cron: "" }], workflow_run: { workflows: ["release"], types: ["completed"] }, workflow_dispatch: null };

// The reviewed check job, as YAML. It is compared as a parsed structure, so
// comments, layout, and key order do not matter. A change to it is a change
// to this test too.
const reviewedJob = parse(`
    if: ${repositoryCondition}
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: main
          persist-credentials: false
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version-file: .nvmrc
          package-manager-cache: false
      - name: Check every published version
        env:
          GH_TOKEN: \${{ github.token }}
        run: node scripts/check-published-versions.mjs
`);

function violations(source: string): string[] {
  const found: string[] = [];
  const docs = parseAllDocuments(source, parseOptions);
  const parsed = Array.isArray(docs) ? docs : [];
  const clean = parsed.length === 1 && parsed.every((d) => d.errors.length === 0 && d.warnings.length === 0);
  const doc = parsed[0];
  let resolved: unknown;
  try {
    resolved = doc?.toJS();
  } catch {
    resolved = undefined;
  }
  if (!clean || !doc || resolved === undefined) return ["yaml: parses cleanly as one document"];
  if (!plainYaml(source, doc)) found.push("yaml: plain keys, no tags, anchors, or aliases");
  if (!runStyles(source, doc)) found.push("run: a literal block or one plain line");

  const wf = obj(resolved);
  const all = entries(wf);
  const values = all.flatMap((e) => (typeof e.value === "string" ? [e] : []));
  const jobs = obj(wf.jobs);
  const jobList = Object.entries(jobs).map(([name, job]) => ({ name, job: obj(job), steps: list(obj(job).steps) }));
  const steps = jobList.flatMap((j) => j.steps);

  if (Object.keys(wf).toSorted().join(",") !== "jobs,name,on,permissions" || wf.name !== "published versions") {
    found.push("workflow: only name, triggers, permissions, and jobs");
  }
  const on = obj(wf.on);
  const cron = str(list(on.schedule)[0]?.cron);
  const sameTriggers = same({ ...on, schedule: [{ cron: "" }] }, triggers) && list(on.schedule).length === 1 && Object.keys(list(on.schedule)[0] ?? {}).join() === "cron";
  if (!sameTriggers || !/^[0-5]?\d (?:1?\d|2[0-3]) \* \* \*$/.test(cron)) {
    found.push("trigger: daily, after the release workflow, and on demand");
  }
  const permissions = all.filter((e) => e.key === "permissions");
  if (!same(wf.permissions, readOnly) || permissions.some((e) => at(e) !== "permissions" && !same(e.value, readOnly))) {
    found.push("permissions: contents and actions read only");
  }
  if (jobList.length === 0 || jobList.some(({ job }) => job.if !== repositoryCondition)) found.push("jobs: run only in the repository with the pinned ID");
  for (const step of steps) {
    const uses = str(step.uses);
    if ("uses" in step && !/^actions\/[\w.-]+@[0-9a-f]{40}$/.test(uses)) found.push(`actions: GitHub-owned and pinned to a commit SHA: ${uses}`);
  }
  for (const { name, steps: jobSteps } of jobList) {
    const checkout = jobSteps[0];
    if (!str(checkout?.uses).startsWith("actions/checkout@") || !same(checkout?.with, { ref: "main", "persist-credentials": false })) {
      found.push(`${name}: checks out main without persisted credentials`);
    }
  }
  if (source.includes("github.event")) found.push("expressions: no github.event in the file");
  if (all.some((e) => /cache/.test(e.key) && !(e.key === "package-manager-cache" && e.value === false))) found.push("cache: no actions cache");
  if (steps.some((s) => installs.test(str(s.uses)) || installs.test(str(s.run)))) found.push("install: nothing is installed");
  if (steps.some((s) => str(s.run).includes("${{"))) found.push("run: no expression inside a run block");
  // The token: one expression, in the env of the step that runs the script.
  const tokens = values.filter((e) => /\$\{\{/.test(str(e.value)) && /token|secret/i.test(str(e.value)));
  const tokenStep = steps.find((s) => obj(s.env).GH_TOKEN !== undefined);
  if (
    tokens.length !== 1 ||
    tokens[0]?.value !== tokenExpression ||
    tokens[0]?.key !== "GH_TOKEN" ||
    tokenStep === undefined ||
    str(tokenStep.run) !== scriptRun ||
    Object.keys(obj(tokenStep.env)).join() !== "GH_TOKEN"
  ) {
    found.push("token: only GH_TOKEN in the env of the script step");
  }
  if (values.some((e) => /\bsecrets\b/.test(str(e.value)))) found.push("token: no secret");
  if (Object.keys(jobs).join() !== "check" || !same(jobs.check, reviewedJob)) found.push("check: as reviewed");
  return found;
}

const workflow = readFileSync(workflowPath, "utf8");

function mutate(from: string | RegExp, to: string): string {
  const next = workflow.replace(from, to);
  expect(next).not.toBe(workflow);
  return next;
}

describe("published-versions.yml", () => {
  // T10 AC-10: the workflow as committed keeps every invariant.
  it("keeps the check workflow read-only and on main", () => {
    expect(violations(workflow)).toEqual([]);
  });

  // T10 AC-10: exactly the three triggers, the schedule daily.
  it("refuses another trigger or schedule", () => {
    const push = mutate("  workflow_dispatch:\n", "  workflow_dispatch:\n  push:\n");
    expect(violations(push)).toContain("trigger: daily, after the release workflow, and on demand");
    const target = mutate("  workflow_dispatch:\n", "  workflow_dispatch:\n  pull_request_target:\n");
    expect(violations(target)).toContain("trigger: daily, after the release workflow, and on demand");
    const other = mutate("workflows: [release]", "workflows: [ci]");
    expect(violations(other)).toContain("trigger: daily, after the release workflow, and on demand");
    const requested = mutate("types: [completed]", "types: [requested]");
    expect(violations(requested)).toContain("trigger: daily, after the release workflow, and on demand");
    const weekly = mutate(/cron: "([^"]*) \* \* \*"/, 'cron: "$1 * * 0"');
    expect(violations(weekly)).toContain("trigger: daily, after the release workflow, and on demand");
    const noDispatch = mutate("  workflow_dispatch:\n", "");
    expect(violations(noDispatch)).toContain("trigger: daily, after the release workflow, and on demand");
    const inputs = mutate("  workflow_dispatch:\n", "  workflow_dispatch:\n    inputs:\n      url:\n        type: string\n");
    expect(violations(inputs)).toContain("trigger: daily, after the release workflow, and on demand");
  });

  // T10 AC-10: contents and actions read, nothing else, for the workflow and every job.
  it("refuses wider permissions", () => {
    const oidc = mutate("  actions: read\n", "  actions: read\n  id-token: write\n");
    expect(violations(oidc)).toContain("permissions: contents and actions read only");
    const write = mutate("  contents: read\n", "  contents: write\n");
    expect(violations(write)).toContain("permissions: contents and actions read only");
    const all = mutate(/permissions:\n  contents: read\n  actions: read\n/, "permissions: read-all\n");
    expect(violations(all)).toContain("permissions: contents and actions read only");
    const job = mutate("    runs-on: ubuntu-24.04\n", "    runs-on: ubuntu-24.04\n    permissions:\n      issues: write\n");
    expect(violations(job)).toContain("permissions: contents and actions read only");
  });

  // T10 AC-10: the job runs only in the repository itself, guarded by its pinned ID, so a rename or a
  // transfer cannot turn the check into a skipped job that fails nothing.
  it("refuses a job without the repository guard", () => {
    const always = mutate(`    if: ${repositoryCondition}\n`, "    if: always()\n");
    expect(violations(always)).toContain("jobs: run only in the repository with the pinned ID");
    const none = mutate(`    if: ${repositoryCondition}\n`, "");
    expect(violations(none)).toContain("jobs: run only in the repository with the pinned ID");
    const byName = mutate(`    if: ${repositoryCondition}\n`, "    if: github.repository == 'wardedauth/warded'\n");
    expect(violations(byName)).toContain("jobs: run only in the repository with the pinned ID");
    const otherId = mutate(`    if: ${repositoryCondition}\n`, "    if: github.repository_id == '1'\n");
    expect(violations(otherId)).toContain("jobs: run only in the repository with the pinned ID");
  });

  // T10 AC-10: GitHub-owned actions only, each pinned to a commit SHA.
  it("refuses an action by tag or from another owner", () => {
    const tag = mutate(/actions\/setup-node@[0-9a-f]{40}/, "actions/setup-node@v7");
    expect(violations(tag)).toContain("actions: GitHub-owned and pinned to a commit SHA: actions/setup-node@v7");
    const other = mutate(/actions\/(setup-node@[0-9a-f]{40})/, "someone/$1");
    expect(violations(other)).toContain(`actions: GitHub-owned and pinned to a commit SHA: ${/someone\/setup-node@[0-9a-f]{40}/.exec(other)?.[0]}`);
  });

  // T10 AC-10: main is checked out, whatever the trigger, and no credentials stay behind.
  it("refuses a checkout of another ref or with persisted credentials", () => {
    const event = mutate("          ref: main\n", "          ref: ${{ github.sha }}\n");
    expect(violations(event)).toContain("check: checks out main without persisted credentials");
    const defaultRef = mutate("          ref: main\n", "");
    expect(violations(defaultRef)).toContain("check: checks out main without persisted credentials");
    const persisted = mutate("persist-credentials: false", "persist-credentials: true");
    expect(violations(persisted)).toContain("check: checks out main without persisted credentials");
  });

  // T10 AC-10: no github.event expression anywhere: the workflow_run trigger only starts a check of everything.
  it("refuses a github.event expression", () => {
    const ref = mutate("          ref: main\n", "          ref: ${{ github.event.workflow_run.head_sha }}\n");
    expect(violations(ref)).toContain("expressions: no github.event in the file");
    const env = mutate("          GH_TOKEN: ${{ github.token }}\n", "          GH_TOKEN: ${{ github.token }}\n          RUN: ${{ github.event.workflow_run.id }}\n");
    expect(violations(env)).toContain("expressions: no github.event in the file");
  });

  // T10 AC-10: no cache, no install, no expression inside a run block.
  it("refuses a cache, an install, or an expression in a run block", () => {
    const cache = mutate("package-manager-cache: false", "cache: npm");
    expect(violations(cache)).toContain("cache: no actions cache");
    for (const command of ["npm ci", "pnpm install --frozen-lockfile", "npx some-tool", "corepack enable"]) {
      const text = mutate("      - name: Check every published version\n", `      - run: ${command}\n      - name: Check every published version\n`);
      expect(violations(text)).toContain("install: nothing is installed");
    }
    const expression = mutate(`run: ${scriptRun}`, `run: ${scriptRun} \${{ github.ref_name }}`);
    expect(violations(expression)).toContain("run: no expression inside a run block");
  });

  // T10 AC-10: the token goes to the script step only, as GH_TOKEN, and no secret appears.
  it("refuses a token anywhere but the script step", () => {
    const jobEnv = mutate("    runs-on: ubuntu-24.04\n", `    runs-on: ubuntu-24.04\n    env:\n      GH_TOKEN: ${tokenExpression}\n`);
    expect(violations(jobEnv)).toContain("token: only GH_TOKEN in the env of the script step");
    const workflowEnv = mutate("jobs:\n", `env:\n  GITHUB_TOKEN: ${tokenExpression}\n\njobs:\n`);
    expect(violations(workflowEnv)).toContain("token: only GH_TOKEN in the env of the script step");
    const setup = mutate("          package-manager-cache: false\n", `          package-manager-cache: false\n          token: ${tokenExpression}\n`);
    expect(violations(setup)).toContain("token: only GH_TOKEN in the env of the script step");
    const secret = mutate(tokenExpression, "${{ secrets.GITHUB_TOKEN }}");
    expect(violations(secret)).toContain("token: only GH_TOKEN in the env of the script step");
    expect(violations(secret)).toContain("token: no secret");
    const extra = mutate("          GH_TOKEN: ${{ github.token }}\n", "          GH_TOKEN: ${{ github.token }}\n          NODE_OPTIONS: --require ./x.js\n");
    expect(violations(extra)).toContain("token: only GH_TOKEN in the env of the script step");
  });

  // T10 AC-10: nothing runs besides the reviewed steps, and every step fails the job.
  it("refuses changes to the reviewed job", () => {
    const tolerated = mutate("      - name: Check every published version\n", "      - name: Check every published version\n        continue-on-error: true\n");
    expect(violations(tolerated)).toContain("check: as reviewed");
    const orTrue = mutate(`run: ${scriptRun}`, `run: ${scriptRun} || true`);
    expect(violations(orTrue)).toContain("check: as reviewed");
    expect(violations(orTrue)).toContain("token: only GH_TOKEN in the env of the script step");
    const second = mutate(/(\njobs:\n)/, `$1  other:\n    if: ${repositoryCondition}\n    runs-on: ubuntu-24.04\n    steps:\n      - run: true\n`);
    expect(violations(second)).toContain("check: as reviewed");
  });

  // T10 AC-10: a key in another YAML spelling, or a file another parser could read differently, fails.
  it("refuses YAML that is not plain or does not parse cleanly", () => {
    const quoted = mutate("      - name: Check every published version\n", '      - name: Check every published version\n        "continue-on-error": true\n');
    expect(violations(quoted)).toContain("yaml: plain keys, no tags, anchors, or aliases");
    const folded = mutate(`run: ${scriptRun}`, `run: >\n          ${scriptRun}`);
    expect(violations(folded)).toContain("run: a literal block or one plain line");
    const duplicate = mutate(`        run: ${scriptRun}\n`, `        run: ${scriptRun}\n        run: true\n`);
    expect(violations(duplicate)).toEqual(["yaml: parses cleanly as one document"]);
    expect(violations(`${workflow}---\nname: other\n`)).toEqual(["yaml: parses cleanly as one document"]);
  });
});
