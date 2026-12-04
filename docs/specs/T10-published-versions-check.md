# T10 — Check published versions against signed release tags on a schedule

Status: accepted (2026-12-02, Simon Kraus: "Angenommen"; scope of issue #11); revision 1
accepted (2026-12-02, Simon Kraus: "Angenommen"; see Revisions); revision 2 (2026-12-04)
points to [T16](T16-published-versions-starter.md) for rule 4 and the maintainer pins;
revision 3 (2026-12-04, Simon Kraus, relayed: "Ja, A") matches the runbook on a recreated
repository and the monthly look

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
installs nothing. It also runs on a maintainer's machine, without a token, with the same
result: from the clone it runs in it reads only itself, its pins, and
`scripts/verify-release-tag.sh`.

The check covers `@warded/core` only; the package name, the tag form `vV`, and the path
`packages/warded/package.json` are fixed in the script. Packages added later to the scope
`@warded` need a decision on their tag names first (out of scope).

### Sources

- **Pins:** `scripts/published-versions.json` next to the script (code-owned, changed only
  through a reviewed pull request), described below.
- **Registry:** the package document of `@warded/core` and the attestations of each
  version, over HTTPS from `registry.npmjs.org`.
- **Repository:** the script creates its own empty temporary repository, fetches into it
  from the fixed URL `https://github.com/wardedauth/warded.git` with `--no-tags` and only
  the refspecs `+refs/tags/v*:refs/tags/v*` and `+refs/heads/main:refs/remotes/origin/main`,
  and runs every git command there, the tag check included, in an environment without
  any inherited `GIT_*` variable, with `GIT_CONFIG_GLOBAL=/dev/null`,
  `GIT_CONFIG_NOSYSTEM=1`, and `GIT_NO_REPLACE_OBJECTS=1`. The command line has no option
  to change the URL. No tree of a tagged commit is ever written to disk: the tag check
  gets the tagged commit as a detached `HEAD` without a checkout. Tag checks run one after
  another, each setting `HEAD` right before it runs.
- **GitHub REST API:** the workflow run attempt that the provenance names, and the review
  history (approvals) of that run, from `api.github.com`.

npm and GitHub are trusted, as in the threat model; their responses are read as they come,
without verifying the Sigstore bundle of the attestation (assumption A1). Every request
refuses redirects; a redirect counts as a read failure.

### What proves a version

A version `V` in the registry's `versions` is **proven** when all of these hold:

1. **Tag.** The release tag check `scripts/verify-release-tag.sh vV refs/remotes/origin/main`
   passes, unchanged, in the temporary repository with the tagged commit as `HEAD`: `vV`
   is an annotated tag on `main`, SSH-signed by a key in `.github/allowed_signers` as it
   is on `main` now, and the package version at its commit is `V`. The script checks once,
   before any version, that `git`, `ssh-keygen`, and `jq` are present (if not, every
   version is `could not check`); after that, any non-zero exit of the tag check makes the
   version `not proven`, with the check's message as the reason.
2. **Provenance.** The version's document names an attestations URL, and the attestation
   with predicate type `https://slsa.dev/provenance/v1` states:
   - the subject `pkg:npm/%40warded/core@V` with a `sha512` digest equal to the version's
     `dist.integrity`;
   - the workflow repository `https://github.com/wardedauth/warded`, path
     `.github/workflows/release.yml`, and ref `refs/tags/vV`;
   - the resolved source commit equal to the commit of tag `vV`;
   - an invocation `https://github.com/wardedauth/warded/actions/runs/<id>/attempts/<n>`;
   - the repository IDs `predicate.buildDefinition.internalParameters.github.repository_id`
     and `repository_owner_id` equal to the pinned ones, compared as strings, as the
     provenance carries them. A missing or non-string ID is a missing field (Error
     handling); another value makes the version `not proven`. This is a first check only:
     the npm CLI writes these IDs from the publishing job's environment, which an attacker
     who controls the workflow can set; rule 3 binds the IDs.
   A version whose document names no attestations is not proven ("no provenance"); its
   attestations are not requested.
3. **Run** (revised by T16, see Revisions). That run attempt exists in `wardedauth/warded`; its identity (repository by
   name, and by `repository.id` and `repository.owner.id` equal to the pinned IDs; workflow
   path `.github/workflows/release.yml`; event `release`; head commit equal to the tag's
   commit) matches; it is `completed`; and it concluded `success`. The API returns the IDs
   as numbers: each must be a safe integer whose decimal string equals the pin; a missing
   or non-integer ID is a missing field (Error handling).
4. **Approval** (revised by T16, see Revisions). The run's review history holds an `approved` review for the environment
   `npm-publish` by a user other than the triggering actor of that attempt.

A version is **pending** (revised by T16, see Revisions) when rules 1, 2, and 4 and the identity of rule 3 hold, the
attempt is not yet `completed`, and the version was published less than one hour ago (the
registry's publish time). Pending is reported and does not fail the run; a later run
decides.

The repository IDs bind a version to the repository, not only its name: an organisation
admin can delete `wardedauth/warded`, create it again under the same name with new IDs and
a `main` whose `allowed_signers` they choose, and publish from it; rule 1 and every name
check would pass for that version. GitHub's record of the run attempt carries the IDs of
the repository the run belongs to, and GitHub is trusted (A1), so rule 3 refuses such a
version, within limit L4; the provenance's IDs alone would not, since the publishing job
writes them.

### Pins

Revised by T16 (see Revisions): the pins also hold the maintainers.

`scripts/published-versions.json` pins what the rules above cannot prove:

- **Unproven versions:** version, `dist.integrity`, and reason. Today only `0.0.1`
  ("published by hand to reserve the name, before the release workflow"). A pinned version
  is judged by its integrity alone: it passes while the integrity equals the pinned one,
  with no tag, attestation, or GitHub request.
- **Removed versions:** version and the publish time the registry keeps for it. Today
  `0.0.0` and `0.0.0-stage`.
- **Repository:** the IDs GitHub assigned to `wardedauth/warded` and to its owner, in one
  entry `"repository": { "id": "1477884351", "ownerId": "363091588" }` with exactly these
  keys, each a non-empty string of digits (on 2026-12-02 equal to the `0.0.2` provenance and
  to `id` and `owner.id` of the repository in the GitHub API). Rule 2 compares against them;
  pinned unproven versions are not affected.

### Further rules

- Every key of the registry's `time` other than `created` and `modified` that is not in
  `versions` is a removed version and must be pinned with the same time; an unknown one is
  a finding (it was downloadable while it existed).
- Every dist-tag must point to a proven or pending version; a dist-tag on a pinned or
  unknown version is a finding (decision 2).
- A version that is neither proven, pending, nor pinned is a finding, whatever its form
  (a prerelease included).

### Report

- The script writes one line per version, removed version, and dist-tag: the name, the
  result (`proven`, `pending`, `pinned`, `not proven`, `could not check`), and the
  reason, which names the rule that failed (or, for a version that passes rules 1 and 2
  only, the first rule not reached). In the workflow the same table goes to the job
  summary. Names and reasons come from outside: the script escapes `|`, backticks, and
  line breaks in every cell, so no value can add or change a row.
- It exits 0 when every version is proven, pending, or pinned and every dist-tag passes;
  otherwise non-zero, and the run fails. GitHub's notification of the failed run is the
  report (decision 1); who receives it is limit L3.
- It prints no token. It sends a token (`GITHUB_TOKEN` or `GH_TOKEN`) only to
  `api.github.com`, and none when neither is set.

### Workflow

`.github/workflows/published-versions.yml`:

- triggers: `schedule` once a day, `workflow_run` after each completed run of the
  workflow `release`, and `workflow_dispatch`; the jobs run only in
  `wardedauth/warded`;
- permissions: `contents: read` and `actions: read`, nothing else, no OIDC token, no
  secret beyond the workflow's own read-only token;
- checks out `ref: main` without persisted credentials, whatever the trigger; sets up
  Node.js from `.nvmrc` without a cache; installs nothing; runs the script; GitHub-owned
  actions only, pinned to a commit SHA;
- uses no `github.event` expression anywhere: the `workflow_run` trigger only starts a
  check of everything;
- passes the workflow token to the script step only, as `GH_TOKEN: ${{ github.token }}`
  in its `env`; no other expression names a token.

## Permissions

The workflow token reads only: `contents: read`, `actions: read`. Decision 4: read-only
permissions here are not a class C question; any write permission added later is.

## Data

Revised by T16 (see Revisions). `scripts/published-versions.json` (new, code-owned): the pins above, the repository IDs
included. No other data is stored.

## Edge cases

- The release run's publish step is not its last moment: a check between the publish and
  the run's end sees an incomplete attempt (pending within the hour).
- The registry may serve a package document a few minutes old; a check run right after a
  release can miss the new version. The runbook asks for a run that lists it as proven.
- A re-run of a release: the provenance names the attempt that published; that attempt
  must be the successful one. The review history is per run, not per attempt (limit L1).
- A key retired from `.github/allowed_signers` makes the tag check fail for its old tags;
  the pull request that retires it pins those versions as unproven, with the reason. A
  key is retired only once every dist-tag points to a version signed by a remaining key
  (otherwise a new release comes first).
- A legitimate release whose publishing attempt failed after npm accepted the package, or
  a release run or review history that is no longer available: the version is not
  proven. After the maintainers have checked it, a pull request agreed by all of them pins
  it as unproven, with the reason, as for retired keys; a new release moves every dist-tag
  off it before or with that pin.
- The repository is renamed, transferred, or recreated: a rename keeps both IDs but changes
  the name the script fixes, a transfer to another owner changes the owner ID and the name,
  and a recreated repository has new IDs. After a rename or transfer GitHub redirects the
  old URL, so every version is `could not check` (the fetch refuses the redirect) until the
  fixed name changes; after that, every version published before it is not proven. In a
  recreated repository the workflow's guard, which names the pinned repository ID, skips
  the job, so nothing fails there until the guard names the new ID; after that, every
  version published before the recreation is not proven. The fixed name, the pinned IDs,
  and the guard then change only through a pull request agreed by all maintainers, which
  pins every earlier version as unproven, with the reason, as for retired keys. Until a
  release from the new repository moves every dist-tag to a version proven under the new
  pins, the check fails on the dist-tags; the pull request says so. A recreated repository
  is legitimate only after the maintainers have ruled out the attack above.
- GitHub disables scheduled workflows in a public repository after 60 days without
  activity. The monthly runbook step covers it.
- Rate limits: the workflow uses its token; a local run without a token uses GitHub's
  anonymous limit, enough for a few versions.

## Error handling

Revised by T16 (see Revisions). Fail closed. A network error, a redirect, a non-2xx response from a source that should
exist, a body that is not the expected JSON, a missing field, a rate limit, or a failing
git command makes the version `could not check` and fails the run; nothing is skipped.
A broken, unknown, or missing entry in `scripts/published-versions.json` (the repository
IDs included) fails the run.

## Runbook and documents

Revised by T16 and by revision 3 (see Revisions).

- `GOVERNANCE.md` (Releases): the scheduled check replaces the manual comparison.
  - After every release, the approver confirms that a run of the workflow on `main`
    (scheduled, after the release run, or started on `main`) after the release lists the
    new version as `proven`, and starts the workflow on `main` again if none does yet.
  - Once a month, a maintainer confirms that the workflow is enabled and that in its last
    scheduled run the job `check` ran and passed; a skipped job is not a pass.
  - Every `not proven` result is a security incident (`SECURITY.md`). Only `could not
    check` from a source error followed by a passing run, and `pending` within the hour,
    are not.
  - Pins, the repository IDs included, change only through a pull request agreed by all
    maintainers. A signing key is retired, and a version that cannot be proven is pinned,
    only once every dist-tag points to a proven version (a moved repository excepted, see
    Edge cases).
- Threat model (section 3): the residual risk names the scheduled check, that it binds
  every version to the repository's IDs through GitHub's record of its release run, so a
  run with the original pins refuses a version from a repository deleted and recreated
  under the same name, and its limits (L1–L4).
- `docs/quality/security-checklist.md` (section 13): the check's files join the release
  path, with questions and required attack tests.
- ADR 0012 records decisions 1–4; decision 5 refines what decision 2 calls matching
  provenance and is recorded here.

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
5. (Revision 1) A version is bound to the repository by its IDs as well as its name: rule
   3 compares GitHub's record of the run attempt with the pinned IDs, and rule 2 compares
   the provenance's IDs as a first check; the IDs are pins.

## Assumptions and limits

- A1: npm and GitHub responses are trusted as the threat model trusts both services; the
  Sigstore signature of the attestation is not verified.
- L1 (revised by T16, see Revisions): GitHub's review history is per run, not per attempt, and names a GitHub user, not a
  maintainer: an approval on an earlier attempt, or by a second account an attacker
  controls, passes rule 4. The audit log remains the check for that.
- L2: A repository admin can disable or change the workflow, delete runs, or rename the
  release workflow on a tag so that `workflow_run` does not fire; that is in the audit
  log, a deleted run makes its version `not proven`, and the daily run does not depend on
  the release workflow's name.
- L3: GitHub notifies one user of a failed run: for a scheduled run, the user who last
  changed its schedule; for the other triggers, the user the run is attributed to. That
  user can be the compromised account. In the worst case a finding is seen at the next
  release or the next monthly look, up to a month later.
- L4: The repository IDs are pins, read from the clone the check runs in. In a repository
  recreated by an attacker, the workflow, the script, and its pins come from the attacker's
  `main` (as in L2), so the attacker can change them, and the ID binding (rule 3) holds only
  in a run from a clone made before the recreation, such as a maintainer's machine. Unless
  it is changed there, the workflow's guard skips the job in a recreated repository, so
  nothing fails; the monthly look, which does not count a skipped job as a pass, and the
  audit log remain the checks for a deleted repository.

## Out of scope

Changes to `release.yml`, `allowed_signers`, the release scripts, rulesets, or npm
settings; npm staged publishing (#17); packages other than `@warded/core`; verifying
package contents; opening issues or advisories automatically.

## Acceptance criteria

- AC-1 (revised by T16, see Revisions): A version with a signed tag on `main`, matching provenance, a successful release
  run attempt on the tag's commit, and an approval by another user is proven; the
  recorded registry, attestation, run, and review data of `0.0.2` passes rules 2–4 when
  the tag check reports the recorded commit.
- AC-2: A version whose tag is missing, lightweight, unsigned, signed by a key not in
  `allowed_signers` on `main`, not on `main`, or not equal to the package version is not
  proven; a tag that exists only in the clone the script runs in, and not at the source
  URL, does not prove a version, also with `GIT_DIR` or other `GIT_*` variables set by
  the caller; no tagged tree is written to disk; a missing `ssh-keygen` or `jq` makes
  every version `could not check`.
- AC-3: A version without provenance (no attestations named, and none requested), or
  whose provenance has another predicate type, subject, digest, repository, workflow
  path, ref, source commit, or an invocation outside `wardedauth/warded`, is not proven.
- AC-4: A version whose run attempt is missing, runs another workflow, event, or commit,
  or did not conclude `success` is not proven; an attempt not yet completed is pending
  within one hour of the publish time when rules 1, 2, and 4 hold, and not proven
  otherwise.
- AC-5 (revised by T16, see Revisions): A version whose run has no approval, only rejections, an approval for another
  environment, or an approval only by the attempt's triggering actor is not proven.
- AC-6: A pinned unproven version passes by its pinned integrity alone, without tag,
  attestation, or GitHub requests, and is a finding with any other integrity; any other
  version without proof, a prerelease included, is a finding.
- AC-7: A removed version not pinned, or pinned with another publish time, is a finding;
  a dist-tag on a version that is not proven or pending, a pinned one included, is a
  finding.
- AC-8 (revised by T16, see Revisions): A network error, a redirect, a non-2xx response from a source that should exist,
  malformed JSON, a missing field, a rate limit, a failing git command, or a broken pin
  file fails the run as `could not check`; none of them passes.
- AC-9: The report lists every version, removed version, and dist-tag with result and
  a reason naming the failing rule; a name or reason holding `|`, a backtick, or a line
  break cannot add or change a row; the exit code is non-zero for any finding; no token
  appears in the output; a token is sent only to `api.github.com`, with redirects
  refused, and none when no token is set.
- AC-10: The workflow has exactly the triggers `schedule`, `workflow_run` (workflow
  `release`, type `completed`), and `workflow_dispatch`; permissions `contents: read` and
  `actions: read` only; the repository guard; GitHub-owned actions pinned to a SHA;
  checkout of `ref: main` without persisted credentials; no `github.event` expression in
  the file; no cache, no install, no expression inside a `run` block; the script step's
  `env` sets `GH_TOKEN: ${{ github.token }}`, and no other expression names a token or a
  secret.
- AC-11 (manual): `GOVERNANCE.md`, the threat model, the security checklist, and ADR 0012
  say what the sections above require.
- AC-12 (manual): after the merge, a maintainer starts the workflow on `main`; it passes
  against the live registry (`0.0.1` pinned, `0.0.2` proven, removed versions pinned,
  `latest` on `0.0.2`), and the maintainer notes who received the notification.
- AC-13: A version whose provenance names another repository ID or owner ID than the pinned
  ones, under the right repository name, is not proven; provenance without either ID, or
  with one that is not a string, fails the run as `could not check`; so does a pin file
  whose repository entry is missing, has other keys, or holds an ID that is a number, empty,
  or not only digits. A version whose provenance carries the pinned IDs but whose run
  attempt's record names another `repository.id` or `repository.owner.id` is not proven;
  a run record without either ID, or with one that is not a safe integer, is `could not
  check`. The committed pin file proves the recorded `0.0.2`.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/check-published-versions.test.ts` "proves a version released through the release path" |
| AC-2 | `scripts/test/check-published-versions.test.ts` "refuses a version without a valid release tag at the source" |
| AC-3 | `scripts/test/check-published-versions.test.ts` "refuses a version whose provenance does not match" |
| AC-4 | `scripts/test/check-published-versions.test.ts` "refuses a version without a successful release run" |
| AC-5 | `scripts/test/check-published-versions.test.ts` "refuses a version without a second person's approval" |
| AC-6 | `scripts/test/check-published-versions.test.ts` "accepts a pinned version only by its pinned integrity" |
| AC-7 | `scripts/test/check-published-versions.test.ts` "refuses unknown removed versions and dist-tags on unproven versions" |
| AC-8 | `scripts/test/check-published-versions.test.ts` "fails closed when a source cannot be read", "fails closed on a missing field", "fails closed when the repository or the pin file cannot be read" |
| AC-9 | `scripts/test/check-published-versions.test.ts` "reports every version and keeps the token to GitHub" |
| AC-10 | `scripts/test/published-versions-workflow.test.ts` "keeps the check workflow read-only and on main" |
| AC-11 | manual (Simon) |
| AC-12 | manual (a maintainer, after the merge) |
| AC-13 | `scripts/test/check-published-versions.test.ts` "refuses provenance from a repository recreated under the same name" |

## Revisions

- Revision 1 (2026-12-02, accepted the same day, Simon Kraus: "Angenommen"): Simon
  decided that rule 2 binds a version to the repository by its IDs, not only by its name
  ("Ja, A wie empfohlen", relayed). Because the
  npm CLI writes the provenance's IDs from the publishing job's environment, the binding
  rests on GitHub's record of the run attempt (rule 3), with rule 2's comparison as a first
  check. Changed: rules 2 and 3, a note on the binding, Pins, Edge cases (rename, transfer,
  recreation), Error handling, Data, Runbook and documents (pins, threat model), decision
  5, limit L4, and AC-13. ADR 0012 is unchanged: its decision, proof by tag, provenance,
  run, and approval, covers the binding.
- Revision 2 (2026-12-04): [T16](T16-published-versions-starter.md) binds rule 4 to the
  run's starter and to maintainers pinned by their GitHub user IDs
  ([ADR 0022](../DECISIONS/0022-bind-the-approval-rule-to-the-runs-starter.md)). Wherever
  this spec describes rule 4, the pins, or the fields rule 3 reads, T16 holds: rules 3 and
  4, "pending", Pins, Error handling, Data, Runbook and documents, limit L1, and AC-1,
  AC-5, and AC-8. The other rules stay as they are.
- Revision 3 (2026-12-04, Simon Kraus, relayed: "Ja, A"): Edge cases, Runbook and
  documents, and limit L4 now say what `GOVERNANCE.md` (Releases) and the threat model
  already say: the workflow's guard skips the job in a recreated repository until it
  names the new ID, and the monthly look requires that the job `check` ran and passed in
  the last scheduled run. No rule changes.
