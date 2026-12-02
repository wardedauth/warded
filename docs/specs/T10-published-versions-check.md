# T10 — Check published versions against signed release tags on a schedule

Status: draft (scope of issue #11)

## Goal

A scheduled, read-only check proves for every version of `@warded/core` on npm that the
release path published it, and fails its run for every version it cannot prove.

## Context

The threat model (section 3, Build and release) keeps a residual risk: one compromised
repository admin account can publish without a signing key and without a second
maintainer, by pushing a `v*` tag outside `main`, removing the protection of
`npm-publish`, and publishing a release. Today a maintainer finds such a version by
comparing npm with the signed tags after every release and once a month (`GOVERNANCE.md`,
Releases). This check makes that comparison regular. It detects; it does not prevent.
Prevention through npm staged publishing is a separate question (issue #17).

State on npm on 2026-12-02: `0.0.1` (published by hand, no provenance), `0.0.2` (the first
release through `release.yml`, with provenance naming run 46670960877, attempt 2, approved
in `npm-publish` by a maintainer other than the one who started it); dist-tag `latest` is
`0.0.2`; the registry also keeps publish times of the removed versions `0.0.0` and
`0.0.0-stage`.

## Behaviour

The check is a script, `scripts/check-published-versions.mjs`, run by the workflow
`.github/workflows/published-versions.yml`. It uses Node.js built-ins and the tools the
release scripts already need (`git`, `ssh-keygen`, `jq`); it adds no dependency and
installs nothing. It also runs on a maintainer's machine, without a token.

### Inputs

- The package list and the pinned exceptions in `scripts/published-versions.json`, read
  from the checked-out `main` (code-owned, changed only through a reviewed pull request).
- The npm registry: the package document of each listed package and the attestations
  of each version, over HTTPS from `registry.npmjs.org`.
- The repository: tags `v*` and `main`, fetched fresh from `origin`.
- The GitHub REST API: the workflow run attempt that the provenance names, and the
  review history (approvals) of that run.

npm and GitHub are trusted, as in the threat model; their responses are read as they come,
without verifying the Sigstore bundle of the attestation (assumption A1).

### What proves a version

A version `V` of `@warded/core` in the registry's `versions` is **proven** when all of
these hold:

1. **Tag.** The release tag check `scripts/verify-release-tag.sh vV refs/remotes/origin/main`
   passes, unchanged, with the tagged commit checked out: `vV` is an annotated tag on
   `main`, SSH-signed by a key in `.github/allowed_signers` as it is on `main` now, and
   the package version at its commit is `V`.
2. **Provenance.** The version carries an attestation with predicate type
   `https://slsa.dev/provenance/v1` whose statement names:
   - the subject `pkg:npm/%40warded/core@V` with a `sha512` digest equal to the version's
     `dist.integrity`;
   - the workflow repository `https://github.com/wardedauth/warded`, path
     `.github/workflows/release.yml`, and ref `refs/tags/vV`;
   - the resolved source commit equal to the commit of tag `vV`;
   - an invocation `https://github.com/wardedauth/warded/actions/runs/<id>/attempts/<n>`.
3. **Run.** That run attempt exists in `wardedauth/warded`, runs
   `.github/workflows/release.yml` for event `release` on the tag's commit, is
   `completed`, and concluded `success`.
4. **Approval.** The run's review history holds an `approved` review for the environment
   `npm-publish` by a user other than the triggering actor of that attempt.

A version is **pending** when 1, 2, and the identity parts of 3 hold, the attempt is not
yet `completed`, and the version was published less than one hour ago (the registry's
publish time). Pending is reported and does not fail the run; the run that follows the
release decides.

### Pinned exceptions

`scripts/published-versions.json` pins what the rules above cannot prove:

- **Unproven versions:** version, `dist.integrity`, and reason. Today only `0.0.1`
  ("published by hand to reserve the name, before the release workflow"). Such a version
  passes only while its integrity equals the pinned one.
- **Removed versions:** version and the publish time the registry keeps for it. Today
  `0.0.0` and `0.0.0-stage`.

### Further rules

- Every key of the registry's `time` other than `created` and `modified` that is not in
  `versions` is a removed version and must be pinned with the same time; an unknown one is
  a finding (it was downloadable while it existed).
- Every dist-tag must point to a version that is proven, pending, or pinned.
- A version that is neither proven, pending, nor pinned is a finding, whatever its form
  (a prerelease included).
- Only `@warded/core` is checked. Packages added later to the scope `@warded` need a
  decision on their tag names first (out of scope).

### Report

- The script writes one line per version and per removed version: the version, the
  result (`proven`, `pending`, `pinned`, `not proven`, `could not check`), and the
  reason. In the workflow the same table goes to the job summary.
- It exits 0 when every version is proven, pending, or pinned; otherwise non-zero, and
  the run fails. GitHub's notification of the failed run is the report (decision 1).
- It prints no token. It sends a token (`GITHUB_TOKEN` or `GH_TOKEN`) only to
  `api.github.com`, and none when neither is set.

### Workflow

`.github/workflows/published-versions.yml`:

- triggers: `schedule` once a day, `workflow_run` after each completed run of the
  workflow `release`, and `workflow_dispatch`; the jobs run only in
  `wardedauth/warded`;
- permissions: `contents: read` and `actions: read`, nothing else, no OIDC token, no
  secret beyond the workflow's own read-only token;
- checks out `main` without persisted credentials, fetches the `v*` tags and `main`
  fresh, sets up Node.js from `.nvmrc` without a cache, installs nothing, and runs the
  script; GitHub-owned actions only, pinned to a commit SHA;
- reads nothing from the triggering event: the `workflow_run` trigger only starts a
  check of everything.

## Permissions

The workflow token reads only: `contents: read`, `actions: read`. Decision 4: read-only
permissions here are not a class C question; any write permission added later is.

## Data

`scripts/published-versions.json` (new, code-owned): the package list and the pinned
exceptions above. No other data is stored.

## Edge cases

- The release run's publish step is not its last moment: a check between the publish and
  the run's end sees an incomplete attempt (pending within the hour).
- The registry may serve a package document a few minutes old; the run after a release
  can miss the new version, and the next daily run checks it.
- A re-run of a release: the provenance names the attempt that published; that attempt
  must be the successful one. The review history is per run, not per attempt (limit L1).
- A key retired from `.github/allowed_signers` makes the tag check fail for its old tags;
  the pull request that retires it pins those versions as unproven, with the reason.
- GitHub disables scheduled workflows in a public repository after 60 days without
  activity, and mails a scheduled run's failure only to the user who last changed its
  schedule. The monthly runbook step below covers both.
- Rate limits: the workflow uses its token; a local run without a token uses GitHub's
  anonymous limit, enough for a few versions.

## Error handling

Fail closed. A network error, a non-2xx response, a body that is not the expected JSON, a
missing field, a rate limit, or a failing git command makes the version `could not check`
and fails the run; nothing is skipped. A broken or unknown entry in
`scripts/published-versions.json` fails the run.

## Runbook and documents

- `GOVERNANCE.md` (Releases): the scheduled check replaces the manual comparison. After
  every release, the approver confirms that the check run following it passed. Once a
  month, a maintainer confirms that the workflow is enabled and that its last scheduled
  run passed. A failed run that is not explained by a missing release run is a security
  incident (`SECURITY.md`). Pinned exceptions change only through a pull request agreed
  by all maintainers.
- Threat model (section 3): the residual risk names the scheduled check and its limits
  (L1, L2).
- `docs/quality/security-checklist.md` (section 13): the check's files join the release
  path, with questions and required attack tests.
- ADR 0012 records decisions 1–4.

## Decisions (Simon, 2026-12-02)

1. A finding fails the scheduled run; no issue is opened (an issue would need
   `issues: write` and could make an unfixed problem public).
2. A version is proven by tag, provenance, run, and approval as above; `0.0.1` and the
   removed versions are pinned exceptions; unknown removed versions and dist-tags on
   unproven versions are findings.
3. npm staged publishing is a separate question (issue #17), not part of this task.
4. Triggers daily, after each release run, and on demand; token `contents: read` and
   `actions: read`; the monthly manual comparison is replaced by the monthly look at the
   check.

## Assumptions and limits

- A1: npm and GitHub responses are trusted as the threat model trusts both services; the
  Sigstore signature of the attestation is not verified.
- L1: GitHub's review history is per run, not per attempt, and names a GitHub user, not a
  maintainer: an approval on an earlier attempt, or by a second account an attacker
  controls, passes rule 4. The audit log remains the check for that.
- L2: A repository admin can disable or change the workflow; that is in the audit log,
  and the monthly look at the check finds a disabled or missing run.

## Out of scope

Changes to `release.yml`, `allowed_signers`, the release scripts, rulesets, or npm
settings; npm staged publishing (#17); packages other than `@warded/core`; verifying
package contents; opening issues or advisories automatically.

## Acceptance criteria

- AC-1: A version with a signed tag on `main`, matching provenance, a successful release
  run attempt on the tag's commit, and an approval by another user is proven; the
  recorded data of `0.0.2` is proven.
- AC-2: A version whose tag is missing, lightweight, unsigned, signed by a key not in
  `allowed_signers` on `main`, not on `main`, or not equal to the package version is not
  proven.
- AC-3: A version without provenance, or whose provenance has another predicate type,
  subject, digest, repository, workflow path, ref, source commit, or an invocation
  outside `wardedauth/warded`, is not proven.
- AC-4: A version whose run attempt is missing, runs another workflow, event, or commit,
  or did not conclude `success` is not proven; an attempt not yet completed is pending
  within one hour of the publish time and not proven after it.
- AC-5: A version whose run has no approval, only rejections, an approval for another
  environment, or an approval only by the attempt's triggering actor is not proven.
- AC-6: A pinned unproven version passes only with its pinned integrity; any other
  version without proof, a prerelease included, is a finding.
- AC-7: A removed version not pinned, or pinned with another publish time, is a finding;
  a dist-tag on a version that is not proven, pending, or pinned is a finding.
- AC-8: A network error, a non-2xx response, malformed JSON, a missing field, a rate
  limit, a failing git command, or a broken config fails the run as `could not check`;
  none of them passes.
- AC-9: The report lists every version with result and reason, the exit code is non-zero
  for any finding, no token appears in the output, and a token is sent only to
  `api.github.com`, none when no token is set.
- AC-10: The workflow has exactly the triggers `schedule`, `workflow_run` (workflow
  `release`, type `completed`), and `workflow_dispatch`; permissions `contents: read` and
  `actions: read` only; the repository guard; GitHub-owned actions pinned to a SHA;
  checkout without persisted credentials; no cache, no install, no expression inside a
  `run` block, and no secret other than the workflow token.
- AC-11 (manual): `GOVERNANCE.md`, the threat model, the security checklist, and ADR 0012
  say what the sections above require.
- AC-12 (manual): after the merge, a maintainer starts the workflow on `main`; it passes
  against the live registry (`0.0.1` pinned, `0.0.2` proven, removed versions pinned).

## AC → test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/check-published-versions.test.ts` "proves a version released through the release path" |
| AC-2 | `scripts/test/check-published-versions.test.ts` "refuses a version without a valid release tag" |
| AC-3 | `scripts/test/check-published-versions.test.ts` "refuses a version whose provenance does not match" |
| AC-4 | `scripts/test/check-published-versions.test.ts` "refuses a version without a successful release run" |
| AC-5 | `scripts/test/check-published-versions.test.ts` "refuses a version without a second maintainer's approval" |
| AC-6 | `scripts/test/check-published-versions.test.ts` "accepts a pinned version only with its pinned integrity" |
| AC-7 | `scripts/test/check-published-versions.test.ts` "refuses unknown removed versions and dist-tags on unproven versions" |
| AC-8 | `scripts/test/check-published-versions.test.ts` "fails closed when a source cannot be read" |
| AC-9 | `scripts/test/check-published-versions.test.ts` "reports every version and keeps the token to GitHub" |
| AC-10 | `scripts/test/published-versions-workflow.test.ts` "keeps the check workflow read-only and pinned" |
| AC-11 | manual (Simon) |
| AC-12 | manual (a maintainer, after the merge) |
