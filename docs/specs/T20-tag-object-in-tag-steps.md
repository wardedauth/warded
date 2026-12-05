# T20 — Print the fetched tag object in each tag step of the release workflow

Status: accepted (2026-12-05, Simon Kraus, direct: "Angenommen", with Q1 "Ja, normal
reviewen (Recommended)" and Q2 "Ja, auch beim Beenden (Recommended)"; review closed at the
round cap with its last finding fixed and not re-reviewed); revision 2 with decision 7
accepted (2026-12-05, Simon Kraus, direct: "Angenommen (Recommended)")

## Goal

Each tag step of the release workflow prints the tag object it fetched and the `main`
commit it checks against before any check of the tag object, and the runbook compares that tag
object with the one the starter shared before the push.

## Context

Tracked in [issue #36](https://github.com/wardedauth/warded/issues/36); the slice's pull
request closes it. Simon Kraus chose this feature on 2026-12-04: "#36 release.yml
(Empfohlen)".

Each job of `release.yml` has one tag step ("Verify the signed release tag" in `check`
and `build`, "Verify the signed release tag after the approval" in `publish`). It checks
the tag's form, fetches `refs/tags/vX.Y.Z` and `main`, and runs
`scripts/verify-release-tag.sh "$TAG" refs/remotes/origin/main`. The log shows git's
error or the script's reason, but not which tag object git fetched.

The runbook (`GOVERNANCE.md`, Releases) has the starter note the tag object
(`git rev-parse vX.Y.Z`) and share it with the other maintainers before the push, and
compares it with the tag on GitHub (`git ls-remote`) only later. A tag that is moved or
deleted while a run goes on and restored before that comparison leaves no trace: the log
shows a failed check, `ls-remote` shows the shared object, and the release ends as
abandoned without an incident. With the fetched tag object in the log of every tag step,
the comparison reads what each step actually checked.

## Behaviour

### The tag check prints what it checks (decisions 1 and 2)

`scripts/verify-release-tag.sh` prints two lines to standard output before any check of
the tag object:

1. Right after it resolves `refs/tags/TAG` exactly (as today, `git show-ref --verify`):
   `release tag check: refs/tags/TAG is TYPE ID`, where `ID` is the full object ID the
   ref points to (the ID `git rev-parse refs/tags/vX.Y.Z` prints) and `TYPE` is git's
   type of that object (`tag` for an annotated tag, `commit` for a lightweight tag).
2. Right after it resolves `MAIN_REF` exactly and peels it to a commit:
   `release tag check: MAIN_REF is commit ID`, with `MAIN_REF` as passed
   (`refs/remotes/origin/main` in the workflow) and the full commit ID.

Example for an accepted tag:

```
release tag check: refs/tags/v0.0.4 is tag 0123…(full ID)
release tag check: refs/remotes/origin/main is commit 4567…(full ID)
release tag check: v0.0.4 may be released
```

To print both lines first, the script resolves `MAIN_REF` (its full-ref check, its
lookup, and its peeling to a commit) right after the tag ref, before it checks the tag
object's type and name (decision 1). Every reason and exit status stays; only that
resolution moves earlier, and the checks of the tag object keep their order. A tag ref
whose object is missing already fails at the exact lookup (`git show-ref --verify`
refuses it as a bad ref; observed with git 2.56.1), with today's reason "no tag" and no
line. If git cannot read the type of an object that exists (a corrupted object), the
script fails with today's reason for that case ("not an annotated tag") and exit status
1 (`|| fail`), before the tag line; this cannot happen after the workflow's fetch and is
covered by review, not by a test. The script's header comment names the two lines and the new order. The lines carry only ref names,
object IDs, and git's object type: the tag name has passed the form check before, and
nothing from the tag object's content (tagger, message, signature) is printed, so a tag
message cannot write to the log or issue a workflow command.

When resolving fails, the script fails as today and prints what it resolved so far:

- a name that is not `vX.Y.Z`, no ref `refs/tags/TAG`, a tag ref whose object is
  missing, or an object whose type git cannot read: no line;
- `MAIN_REF` that is not a full ref name, is missing, or does not peel to a commit: the
  tag line only.

`release.yml` stays unchanged: each tag step runs the script after the fetch, so each
prints the lines (decision 1). Standard error keeps only the reasons; the success line
stays on standard output.

### Runbook (`GOVERNANCE.md`, Releases; decision 3)

A *tag line* is the line `release tag check: refs/tags/vX.Y.Z is …` in the log of a tag
step. It *shows the shared tag object* when it names type `tag` and exactly the ID the
starter shared before the push.

- **Starting a release:** the starter shares the full ID that
  `git rev-parse refs/tags/vX.Y.Z` prints (the exact ref, as the script looks it up), not
  an abbreviation.
- **Before approving** (approver in `npm-publish`): the tag lines of the tag steps in
  `check` and `build` of the attempt show the shared tag object. For an attempt after the
  first, so do the tag lines of every earlier attempt of the run.
- **Approving on npm** (starter): the tag lines of all three tag steps in the attempt
  that staged the version, and of every earlier attempt of the run, show the shared tag
  object.
- **Re-running a release run:** after a failed check in a tag step and before the release
  ends, the starter reads the tag line of every tag step of every attempt of the run, in
  addition to the `ls-remote` comparison of today. A tag line that names another type or
  ID is a security incident ([SECURITY.md](../../SECURITY.md)), whatever `ls-remote`
  shows later; the report names the run, the attempt, the step, and the tag line.
- In every item above, a tag line that does not show the shared tag object means the
  check does not match: the approver rejects the deployment, the starter does not approve
  on npm, and the mismatch is a security incident.
- A tag step whose log is missing (the run's logs or the run itself deleted) counts as a
  tag line that does not show the shared tag object, in every item above: the approver
  rejects, the starter does not approve on npm, no stage matches the run, and it is a
  security incident (decision 7). Anyone with write access can delete a run's logs or a
  completed run, so a missing log could hide the trace these comparisons keep.
- A tag step whose log exists but has no tag line failed before the script resolved the
  tag (a fetch error, a missing ref or object, or, outside the workflow, an object git
  cannot read); the rules of today for such a step stay as they are.
- **Ending a release without an approval on npm** (decision 6, Q2 at H1): a release can end
  with no failed tag step and no approval, for example after failed tests or a rejection
  in `npm-publish` for another reason. Today "Ending an abandoned release" does the checks
  under "Approving on npm" that need no approval, and "Rejecting on npm" matches a stage
  to a run only with an "unchanged tag object"; neither says whether the tag lines count.
  They do. Whoever ends the release (the starter, or the maintainer who ends it
  as abandoned) reads the tag line of every tag step of every attempt of the run before
  the release ends, and a stage matches its run only if every tag line of that run shows
  the shared tag object. Another type or ID is a security incident, as above.
  Otherwise a tag re-signed by an allowed signer would stay unreported when its release
  fails a later check.
- The main line is for the record: the incident report quotes it, and no runbook check
  compares it.

### Runbook: a deployment waiting without a review request (decision 4)

In "Re-running a release run", after the starter's message (unchanged) and before the
starter cancels the run, while the deployment still waits, the approver reads the run's
pending deployments with
`gh api repos/wardedauth/warded/actions/runs/<run>/pending_deployments`. The approver's
confirmation to all maintainers that no review request reached them records what the
call returned for `npm-publish`: listed or not, its reviewers, and
`current_user_can_approve` (which only the caller sees). The starter cancels for a
re-run only after that confirmation; a call made after the cancel shows nothing and does
not count. Without that confirmation the cause is not shown, no re-run follows, and the
starter ends the release as abandoned, which cancels the run as "Ending an abandoned
release" says. The recorded result is for the record
only: apart from decision 5 it changes no decision, and the rest of that item, and who decides
whether the cause is shown, stay as they are.

GitHub's documentation (REST "Get pending deployments for a workflow run", read on
2026-12-04): the call lists the environments of a run that wait for protection rules,
each with `reviewers` and `current_user_can_approve`; anyone with read access may call
it. The documentation does not say what an empty list means.

Decision 5 (Q1 at H1): when the call lists `npm-publish` and says the approver can
approve (`current_user_can_approve` true), the approver reviews the deployment as usual
("Before approving") instead of confirming, the starter tells all maintainers that the
message no longer applies, and nothing is cancelled. The request exists, so the waiting
has no cause outside the checks.

### Documents

- `GOVERNANCE.md`, Releases: the items above. "Checks" names the tag line.
- Threat model (section 3): the tag check prints the fetched tag object and the `main`
  commit, and the runbook compares the tag object with the shared one at both approvals,
  after a failed tag check, and when a release ends without an approval on npm. The printed IDs come from the script on the run's commit,
  which the approver checks is the tagged commit on `main`, the same limit as for the tag
  check itself. It names that write access deletes a run's logs or a completed run, that
  the organization audit log documents only the deletion of a run, and that a missing log
  of a tag step counts as a mismatch (decision 7).
- `docs/quality/security-checklist.md`, section 13: the tag-check question asks whether
  the tag check prints the fetched tag object and the `main` commit before any check of
  the tag object,
  from git only, and whether the runbook compares the tag object with the shared one and
  counts a tag step whose log is missing as a mismatch.
- ADR 0023 records decisions 1 to 3 and 6, which extends decision 3. Decisions 4 and 5
  are runbook text only and are recorded here.
- Spec T17: no change. Its out-of-scope item on `release.yml` and the scripts stays as
  history; this spec is the later task it left open.

## Permissions

None change. The workflow, its jobs, their tokens, and the environment `npm-publish` stay
as they are. The pending-deployments call needs read access only.

## Data

None. The lines go to the job log only, not to the job summary (decision 2).

## Edge cases

- **Lightweight tag:** the tag line names type `commit` and the commit ID; the check
  fails as today ("not an annotated tag"). It does not show the shared tag object.
- **Tag object of another name:** the tag line names its ID; the check fails as today.
- **Tag moved to another signed tag object by an allowed signer:** every check passes,
  but the tag line names another ID than the shared one; the approver rejects, or the
  starter does not approve on npm, and it is an incident.
- **Tag deleted and restored during the run:** the tag step of the deleted interval
  fails in the fetch with git's error and has no tag line (a missing release tag is an
  incident today); a later step prints the shared ID again.
- **Tag repointed before `check` and restored afterwards:** the tag line of `check` names
  the other object, so the incident shows in the log, also when `ls-remote` later shows
  the shared object.
- **`main` missing or not a full ref name:** the tag line only, then the failure as
  today.
- **The starter shared an abbreviated ID:** the comparison uses the full ID from the
  starter's own `git rev-parse refs/tags/vX.Y.Z`; the runbook asks for the full ID to be
  shared.
- **The tag ref points to a missing object:** the exact lookup refuses it; no tag line,
  "no tag", exit 1.
- **The tag ref points to an existing object git cannot read** (a corrupted object,
  possible only outside the workflow): no tag line, "not an annotated tag", exit 1.
- **`MAIN_REF` points to a tree or blob:** the tag line only, then today's reason.
- **A re-run after a transport error:** the failed step has no tag line; the re-run's
  tag lines are compared like the others.
- **Run logs or the run deleted:** the tag steps have no log; each counts as a tag line
  that does not show the shared tag object, so no approval follows and it is an incident
  (decision 7).
- **Local run of the script:** prints the same lines; nothing depends on that.

## Error handling

Fail closed, as today. Printing does not change any exit status: a failed resolution
fails the script with today's reason, and a type git cannot read fails it with today's
reason for that case and exit status 1 (`|| fail`, never git's own exit status). No
printed line counts as a pass.

## Assumptions and limits

- A1: the script and the workflow run from the run's commit. A changed copy of the
  script on a commit outside `main` could print anything; the approver's check that the
  run's commit is the tagged commit on `main` carries that, as for the tag check today.
- A2: the comparison is done by people, from the log. A maintainer who does not read the
  tag line misses a mismatch; the published-versions check does not read it.
- A3: GitHub keeps run logs for a limited time (90 days by default); the comparisons run
  while the release is in progress.

## Out of scope

- Any change to `release.yml`, the rulesets, the environment `npm-publish`,
  `.github/allowed_signers`, or npm settings (decision 1).
- A mechanical comparison of the tag object between jobs (passing it as a job output);
  decision 3 chose the runbook comparison.
- Printing the tagged commit, the tag object's content, or anything in the job summary
  (decision 2).
- What causes a deployment to wait without a review request (a dropped earlier task;
  ADR 0021 covers the case).

## Decisions (Simon, 2026-12-04, direct)

Asked as class C questions on #36; his answers, verbatim:

1. Where: "Im Prüfskript (Recommended)". `scripts/verify-release-tag.sh` prints the
   lines; `release.yml` stays unchanged. Accepted trade-off: a missing `main` is now
   reported before a lightweight tag or a tag of another name.
2. What: "ID, Typ, main-Commit (Recommended)". The full ID of `refs/tags/vX.Y.Z`, its git
   object type, and the full `main` commit ID, in the log only.
3. Runbook: "Vergleich bei Freigaben+Fehlern (Recommended)". The approver compares in the
   logs of `check` and `build`, the starter before the npm approval in all three, and
   after a failed tag check the starter compares every log; another ID is an incident,
   also if the tag is restored later. No check in the workflow changes.
4. Optional addition, Simon's choice: "Ja, mit aufnehmen". The approver reads
   `pending_deployments` for a deployment waiting without a review request.

At H1 (Simon, 2026-12-05, direct), on the questions the spec review raised:

5. Q1: "Ja, normal reviewen (Recommended)". A pending deployment the approver can approve
   is reviewed as usual, and nothing is cancelled.
6. Q2: "Ja, auch beim Beenden (Recommended)". Whoever ends a release without an approval
   on npm compares every tag line of its run, and a stage matches its run only if every
   tag line shows the shared tag object.

In delivery (Simon, 2026-12-05, relayed by the orchestrator), on a security review
finding that a deleted run log leaves a tag step without a tag line:

7. "A: als Abweichung (Empf.)". A tag step whose log is missing (logs or run deleted)
   counts as a tag line that does not show the shared tag object: the approver rejects,
   the starter does not approve on npm, no stage matches the run, and it is a security
   incident. A step whose log exists without a tag line keeps today's rules. ADR 0023 does
   not change.

## Acceptance criteria

- AC-1: For an accepted tag, the script prints on standard output, in this order, the tag
  line with type `tag` and the tag object's full ID, the main line with the full commit ID
  of `MAIN_REF`, and the success line; standard error stays empty and the exit status is
  0.
- AC-2: For every refused tag whose ref resolves (a lightweight tag, an unsigned tag, an
  OpenPGP or X.509 signature, a key `main` does not allow, a commit not on `main`, a
  checkout that is not the tagged commit, a version mismatch, a tag object of another
  name, `main` without `.github/allowed_signers`), the script prints the tag line with the
  type and ID git resolved, and the main line, before it fails with today's reason and exit
  status 1. A lightweight tag prints type `commit`.
- AC-3: With a missing or non-full `MAIN_REF`, or one that points to a tree or blob, the
  script prints the tag line only and fails with today's reason and exit status 1; with a
  bad name, no ref `refs/tags/TAG`, or a tag ref whose object is missing, it prints
  no line and fails with today's reason and exit status 1.
- AC-4: Nothing from the tag object's content reaches standard output: a signed tag whose
  message holds `::warning::`, a fake tag line, and the starter's email prints only the
  two lines and the success line.
- AC-5: Each input of the existing attack tests keeps its reason and exit status (the
  tests pass unchanged apart from reading standard output); the one accepted exception is
  the precedence of decision 1, where a missing or non-full `MAIN_REF` is now reported
  before a lightweight tag or a tag of another name, and `release.yml` is
  unchanged (its attack tests pass).
- AC-6 (manual): `GOVERNANCE.md`, the threat model, and checklist section 13 say what
  Runbook and Documents require, including the pending-deployments call, decisions 5,
  6, and 7, and the full ID shared from `git rev-parse refs/tags/vX.Y.Z`; ADR 0023
  records decisions 1 to 3 and 6.
- AC-7 (manual): at the next release, the starter checks that the tag lines of all three
  tag steps show the shared tag object and that the runbook steps read as written.

## AC → planned test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/verify-release-tag.test.ts` "accepts a tag on main, signed by an allowed key, matching the version" (extended: standard output) |
| AC-2 | same file, new "prints the fetched tag object and main before any check", over the refused cases |
| AC-3 | same file, cases "refuses when the main ref does not exist", "refuses a MAIN_REF that is not a full ref name", "looks the tag up only as refs/tags/TAG", "refuses a name that is not vMAJOR.MINOR.PATCH" (extended: standard output), and new cases for a `MAIN_REF` on a tree or blob and a tag ref whose object is missing ("no tag") |
| AC-4 | same file, new "prints nothing from the tag object's content" |
| AC-5 | the existing tests of `verify-release-tag.test.ts` and `release-workflow.test.ts` |
| AC-6 | manual (Simon, in the pull request) |
| AC-7 | manual (the starter, at the next release) |
