# T16 — Bind the published-versions approval rule to the run's starter

Status: accepted (2026-12-04, Simon Kraus, relayed: "Ja, angenommen", with the review
changes: the run's starter from the first attempt plus `actor`, an emeritus maintainer
pinned while fewer than two remain, decision 4 covering all three tag steps; budget
110); revision 1 (2026-12-04, see Revisions)

## Goal

The published-versions check proves a version only when the run's starter, a pinned
maintainer, started the attempt that published it, and another pinned maintainer
approved it in `npm-publish`.

## Context

Hardening of the published-versions check
([ADR 0012](../DECISIONS/0012-check-published-versions-on-a-schedule.md), spec
[T10](T10-published-versions-check.md)), as defense in depth. Tracked in
[issue #33](https://github.com/wardedauth/warded/issues/33) (decision 2); the slice's pull
request closes it.

Rule 4 today accepts an `approved` review for `npm-publish` by any user other than the
triggering actor of the attempt that published. It does not read who started the run, and
it does not ask whether either user is a maintainer. The runbook (`GOVERNANCE.md`,
Releases) already says that only the maintainer who started a release re-runs its run, and
that the other maintainer approves. Nothing in the check binds a version to that rule:

- GitHub lets any account with write access re-run a run, and so can a workflow token or
  an app that has `actions: write`. The re-run attempt then has another triggering actor
  than the run.
- A run started by a bot or an app has that bot or app as its actor. A maintainer can then
  approve the deployment, and to rule 4 they are "another user".

Facts from GitHub's documentation (contexts; REST API for workflow runs and their review
history), read on 2026-12-04:

- G1: A workflow run record has `actor` and `triggering_actor`, each with a numeric `id`
  and a `type` (`User`, `Bot`); so does the record of one attempt
  (`GET /repos/{owner}/{repo}/actions/runs/{id}/attempts/{n}`). `triggering_actor` is the
  user who started that attempt. The contexts documentation says `actor` is the user who
  triggered the initial run; the REST documentation only lists the field, and the
  recorded releases cannot tell the two readings apart. The check therefore takes the run's
  starter from the first attempt's `triggering_actor`, which is the user who started the
  run under either reading, and requires `actor` to match it too.
- G2: The review history (`GET .../actions/runs/{id}/approvals`) lists per run, not per
  attempt, each review's `state`, `environments`, and `user` (with `id`).
- G3: Whether "Prevent self-reviews" blocks the user who started the current attempt or the
  initial run is not documented. The check does not depend on it (decision 3).

Observed on 2026-12-04 with `gh api` and the npm registry:

- O1: `0.0.2` (run 46670960877, attempt 2) and `0.0.3` (run 47100826174, attempt 1) both
  have `actor` and `triggering_actor` `skraus2` (ID 64831402, `User`) and one approval in
  `npm-publish` by `LucaGruillich` (ID 123875400). Attempt 1 of run 46670960877 has
  `actor` and `triggering_actor` `skraus2` too. Both versions pass the new rule.
- O2: the attempt record is per attempt: attempt 1 of run 46670960877 reports `run_attempt`
  1 and conclusion `cancelled`, attempt 2 reports conclusion `success`. No run of this
  repository has attempts started by different users, so which user each field names after
  such a re-run is not observed (A3).

## Behaviour

### Rule 4: starter and approval

For the run attempt the provenance names (rules 2 and 3 unchanged), all of these hold
(decision 1):

1. **Starter.** The run's starter is the `triggering_actor.id` of its first attempt
   (`/attempts/1`; for the first attempt, its own record). The publishing attempt's
   `triggering_actor.id` and its `actor.id` both equal it: the user who started the run
   started this attempt too, whichever reading of `actor` holds (G1).
2. **Maintainer.** That ID is one of the pinned maintainers' IDs (Pins).
3. **Approval.** The run's review history holds an `approved` review for the environment
   `npm-publish` by a pinned maintainer whose ID differs from the starter's.

A version that fails any of them is `not proven`, with a reason that names which:

- `rule 4 (approval): the attempt was not started by the run's starter`
- `rule 4 (approval): the run's starter is not a pinned maintainer`
- `rule 4 (approval): no approval for npm-publish by another pinned maintainer`

Users are compared by their numeric GitHub ID, never by login. A version is `pending`
only when rule 4 holds in full, as today (T10, "pending").

### Pins

`scripts/published-versions.json` gains the key `maintainers`: a list of entries with
exactly the keys `id` (the GitHub user ID, a non-empty string of digits without a leading
zero, as the repository IDs are pinned) and `login` (the GitHub login, a non-empty string, a
label for people; the check never compares it). It holds at least two entries with distinct IDs. Today:

```json
"maintainers": [
  { "id": "64831402", "login": "skraus2" },
  { "id": "123875400", "login": "LucaGruillich" }
]
```

A missing, empty, or broken list, an entry with other keys, a single entry, or an ID
pinned twice is a broken pin file: the run fails with one `could not check` row, as for
any other broken pin. The record of a run attempt that lacks `actor.id`, or whose ID is not
a safe positive integer, is a missing field: the version is `could not check` (rule 3),
as for `triggering_actor.id` today. So is a first attempt whose record cannot be read,
lacks `triggering_actor.id`, or is not attempt 1 of the same run: the publishing attempt
exists, so a missing first attempt is a source error, not a finding.

### Runbook (`GOVERNANCE.md`, Releases)

- "Checking published versions" describes rule 4 as above.
- Pins: the maintainers' GitHub user IDs are pins and change only through a pull request
  agreed by all maintainers. The pull request that adds a maintainer to the table under
  "Maintainers" adds their ID. The reviewer checks the ID against the login
  (`gh api users/<login> --jq .id`). A maintainer who becomes emeritus leaves the pins as a
  retired signing key leaves `.github/allowed_signers`: only once every dist-tag points to
  a version that remaining maintainers started and approved (otherwise a new release comes
  first). The pull request that removes them pins every version they started or approved
  as unproven, with the reason (decision 1). The pins keep at least two maintainers: while
  fewer than two would remain, an emeritus maintainer stays pinned until a new maintainer
  is pinned. Until removed, rule 4 accepts their account as starter or approver, also for
  a new release; the environment `npm-publish` no longer lists them as a reviewer, and
  the audit log remains the check.
- "Two-person rule": the published-versions check refuses a version whose publishing
  attempt was not started by the run's starter, or whose approver is not another pinned
  maintainer. The sentence that GitHub does not document which user it blocks stays
  (decision 3).
- "Re-running a release run" (decision 4): the tag fetch and the tag check run together
  in one step of each job of `release.yml` ("Verify the signed release tag" in `check` and
  `build`, "Verify the signed release tag after the approval" in `publish`). A timeout, a
  cancellation, a runner failure, or any other failure during such a step is a failed
  check. The one exception is a fetch error that the log shows as git's error before the
  tag check started. "In the tag fetch" leaves the list of timeouts outside a check step.
  Revised by T17 (see Revisions).

### Documents

- Spec T10: revision 2 points to this spec for every passage that describes rule 4, the
  pins, or the fields rule 3 reads: rules 3 and 4, "pending", Pins, Error handling, Data,
  Runbook and documents, limit L1, and AC-1, AC-5, and AC-8. Its other rules stay as they
  are.
- Spec T15: the sentence that counts a timeout in the tag fetch as a cause outside the
  checks is revised as under "Re-running a release run" above, and G4 and the out-of-scope
  item on the published-versions check, which describe rule 4 as comparing only with the
  triggering actor, gain a note; one note points to this spec for all three.
- Threat model (section 3, Published-versions check): rule 4 as above. L1 changes: the
  review history is still per run, but a second account passes only if it is pinned, and an
  emeritus maintainer's account passes until the pull request that unpins them. A
  new limit L5 covers re-runs. Only the runbook limits who re-runs, and GitHub lets any
  account with write access, a workflow token, or an app re-run. The check refuses a
  version whose publishing attempt was not started by the run's starter, or whose run a
  bot, an app, or an unpinned account started. That detects such a version after it is
  live; it does not prevent it. The npm approval by the starter still stands before a
  version goes live. The sentence that GitHub does not document which user
  "Prevent self-reviews" blocks stays, with the note that the check does not rely on it.
- `docs/quality/security-checklist.md` (section 13, published-versions check): the
  rule-4 question and the required attack tests (see Acceptance criteria).
- ADR 0022 records decision 1 and refines ADR 0012, which stays unchanged. Its
  consequences name decision 4, which refines the causes outside the checks of ADR 0021,
  which stays unchanged too.

## Permissions

None change. The workflow token stays `contents: read` and `actions: read`. The actor IDs
come from the run attempt record that rule 3 already reads. Pins, the maintainers
included, are code-owned (ADR 0012) and change only through a pull request agreed by all
maintainers.

## Data

`scripts/published-versions.json`: the new key `maintainers` (see Pins). No other data.

## Edge cases

- **Re-run by the starter** (as `0.0.2`): the attempt's triggering actor and `actor` equal
  the run's starter, and the version is proven when the other maintainer approved.
- **Re-run by another maintainer, a non-maintainer, a workflow token, or an app:** the
  attempt's triggering actor differs from the run's starter, so the version is not proven,
  whoever approved.
- **Run started by a bot or an app** (a release published with its token): the run's
  starter is not pinned, so the version is not proven, even when every attempt was started
  by it and a maintainer approved.
- **Approval only by the starter, by an unpinned user, for another environment, or only
  rejections:** not proven.
- **An approval by a pinned maintainer and a rejection by another user:** proven, as
  today. Rule 4 asks for one approval and ignores rejections.
- **An approval given on an earlier attempt of the same run:** passes, because the review
  history is per run (L1, unchanged).
- **A maintainer renames their GitHub account:** the ID stays, and so does the result. The
  `login` label may be corrected in a later pull request.
- **A maintainer's account is deleted:** the run record and the review history no longer
  name their ID, so their versions are `not proven`, or `could not check` where GitHub
  leaves the user out. The check fails until a new release moves every dist-tag and a
  pull request pins those versions, as for a retired maintainer.
- **A maintainer becomes emeritus:** see Runbook. Until the pull request that removes
  them, their versions stay proven, and rule 4 accepts their account for a new release
  too. With two maintainers today, an emeritus stays pinned until a new maintainer is
  pinned.
- **A version still running within the hour whose rule 4 fails:** `not proven`, not
  `pending`.

## Error handling

Fail closed, as in T10. A broken `maintainers` pin fails the run. A missing or malformed
`actor.id` or `triggering_actor.id`, or a first attempt that cannot be read, makes the
version `could not check`. A malformed
review makes the version `could not check`, as today. No result counts as a pass unless
all three parts of rule 4 hold.

## Assumptions and limits

- A1: GitHub's records are trusted, as in T10 (A1).
- L1 (changed): the review history is per run, not per attempt, so an approval on an
  earlier attempt passes. A second account an attacker controls passes only if it is
  pinned, which takes a pull request agreed by all maintainers. The audit log remains the
  check for both.
- A2: the check detects and does not prevent. A version that fails rule 4 is already live
  when it is reported, and every `not proven` result is a security incident
  (`GOVERNANCE.md`).
- A3: the run's starter is read from two sources: the first attempt's record, which is per
  attempt (O2), and the `actor` field, which the contexts documentation defines as the
  user who started the initial run (G1). Part 1 refuses a re-run by another user if either
  holds. Only if neither held would it accept the re-runner as the starter; even then,
  parts 2 and 3 still require a pinned re-runner and another pinned maintainer as the
  approver. Not observed with different users (O2); the slice's test cannot show it
  either.

## Out of scope

- Changes to `release.yml`, the rulesets, the environment `npm-publish`, the workflow's
  token, `.github/allowed_signers`, or npm settings. The tag fetch stays in its step
  (decision 4).
- Binding the tag's signing key to the run's starter.
- Binding an approval to one attempt (L1).
- Checking the maintainers' pins against GitHub's list of collaborators or environment
  reviewers.

## Decisions (Simon, 2026-12-04, relayed: "Ja, alle A")

1. Rule 4 requires: the attempt's triggering actor equals the run's actor; that user is
   in a pinned list of maintainers (`maintainers` in `scripts/published-versions.json`);
   and the approver is another pinned maintainer. A maintainer leaves the pins under the
   rule for retiring a signing key. The accepted spec takes "the run's actor" as the run's
   starter, the first attempt's triggering actor, and requires the attempt's `actor` to
   equal it too (Status; Behaviour, Rule 4).
2. A neutral public issue tracks the hardening, without an attack scenario; Simon opens
   it.
3. GitHub's blocking behaviour on a re-run is not described beyond "not documented".
4. Fail closed for the shared step: a timeout or other failure in the step that fetches
   and checks the tag is a failed check, except a fetch error the log shows before the
   tag check started. Runbook text only. This revises the T15 sentence on the tag fetch.
   Revised by T17 (see Revisions).

## Acceptance criteria

- AC-1: A version whose publishing attempt was started by the run's starter, a pinned
  maintainer, and whose run holds an approval in `npm-publish` by another pinned
  maintainer is proven. The recorded data of `0.0.2`, with its attempt 1 recorded as well
  (O1), passes with the maintainers pinned in `scripts/published-versions.json`.
- AC-2: A version whose publishing attempt's triggering actor differs from the run's
  starter (another maintainer, an unpinned user, or a bot) is not proven, also when another
  pinned maintainer, or the run's starter, approved; so is one whose attempt's `actor`
  differs from the first attempt's triggering actor, whichever of the two fields the
  attacker's re-run changes.
- AC-3: A version whose run's starter is not a pinned maintainer (a bot, an app, or an
  unpinned user) is not proven, also when the first attempt's and the publishing attempt's
  triggering actor and `actor` all name that starter and a pinned maintainer approved.
- AC-4: A version whose run has no approval, only rejections, an approval for another
  environment, or approvals only by the starter or by unpinned users is not proven. The
  IDs decide, not the logins.
- AC-5: A version whose attempt is still running within the hour and fails rule 4 is not
  proven, not pending.
- AC-6: A pin file whose `maintainers` is missing, empty, a single entry, has an entry with
  other keys, an ID that is a JSON number, not digits, or has a leading zero, an empty or
  non-string login, or pins an ID twice fails the run as broken pins. A run attempt record
  without a valid `actor.id`, or a first attempt that cannot be read, lacks
  `triggering_actor.id`, or is another run's or attempt's record, makes the version
  `could not check`.
- AC-7 (manual): `GOVERNANCE.md`, the threat model, checklist section 13, and specs T10
  and T15 say what Runbook and Documents require, ADR 0022 records decision 1, and no
  public text names GitHub's blocking behaviour beyond "not documented".
- AC-8 (manual): after the merge, a maintainer starts the published-versions workflow on
  `main`. It passes and lists `0.0.2` and `0.0.3` as proven and `latest` on `0.0.3`.

## AC → planned test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/check-published-versions.test.ts` "proves a version released through the release path" (extended with maintainer pins and the real pin file) |
| AC-2 | same file, new "refuses an attempt not started by the run's starter" |
| AC-3 | same file, new "refuses a run whose starter is not a pinned maintainer" |
| AC-4 | same file, "refuses a version without a second person's approval" (extended: unpinned approver, IDs decide) |
| AC-5 | same file, new case in "refuses a version without a successful release run" or its own test, "a running attempt that fails rule 4 is not pending" |
| AC-6 | same file, "fails closed on a missing field" (`actor.id`, the first attempt) and "fails closed when the repository or the pin file cannot be read" (broken `maintainers`) |
| AC-7 | manual (Simon, in the pull request) |
| AC-8 | manual (a maintainer, after the merge) |

## Revisions

- Revision 1 (2026-12-04, accepted the same day, Simon Kraus, relayed: "Ja, angenommen"):
  [T17](T17-vanished-release-tag.md) narrows the exception of decision 4 to a transport
  error, where git could not reach GitHub or read its answer. Git reporting that the
  release tag or `main` does not exist is a failed check, and a missing or moved release
  tag is also a security incident. Decision 4 and the runbook item above are kept as history.
