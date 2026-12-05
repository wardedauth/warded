# 0023 — Print the fetched release tag object and compare it with the shared one
Date: 2026-12-04 · Status: accepted

## Context

Each job of the release workflow has one tag step: it checks the tag's form, fetches
`refs/tags/vX.Y.Z` and `main`, and runs `scripts/verify-release-tag.sh`
([ADR 0008](0008-signed-tags-and-approved-releases.md)). The log shows git's error or the
script's reason, but not which tag object git fetched. The runbook (`GOVERNANCE.md`,
Releases) has the starter share the tag object (`git rev-parse vX.Y.Z`) before the push,
and compares it with the tag on GitHub (`git ls-remote`) only later. A tag that is moved
or deleted while a run goes on, and restored before that comparison, leaves no trace in
the log: the release ends as abandoned after a failed check, without an incident. A tag
re-signed by an allowed signer on the same commit passes every check, and only the
comparison at the npm approval catches it.

Changes to the release workflow and the release scripts need the agreement of all
maintainers ([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Problem

Where should the fetched tag object become visible, what should be shown, and what does
the runbook do with it?

## Options

**Where it is printed.**

- **In the tag check script.** It prints the lines right after resolving the tag ref and
  `main`, before any check of the tag object. The workflow stays unchanged; all three
  tag steps and a local run print the same; the script's tests cover it. A missing `main` is then reported
  before a lightweight tag or a tag of another name. The script is a release file like
  the workflow.
- **In the workflow.** Two lines in each tag step between the fetch and the check. Matches
  the wording "each tag step" literally, but repeats the code three times, widens the
  workflow's rule that a tag step runs exactly the guard, the fetch, and the check, and
  prints nothing in a local run.

**What is printed.**

- **The tag ref's object ID, its git object type, and the `main` commit ID**, in the log.
  The ID is the one the starter shares; the type shows a lightweight tag at once.
- **The same plus the tagged commit, also in the job summary.** More to read; the summary
  step of the publish job is fixed by the workflow's tests.
- **The whole tag object** (tagger, message, signature). The most detail, but attacker-
  chosen text in the log, where a line such as `::warning::` is a workflow command; the
  comparison uses the ID anyway.

**What the runbook does with it.**

- **Compare at both approvals and after a failed tag check.** The approver in
  `npm-publish` compares the tag lines of `check` and `build`, the starter those of all
  three jobs before approving on npm, and after a failed tag check the starter reads every
  tag line of the run. Another ID is a security incident, also when the tag is restored
  later. No workflow check changes.
- **The same plus a comparison between jobs in the workflow** (the check job passes the ID
  as an output; build and publish stop on another ID). Mechanical, but a new input to the
  publish job and a larger change to the release workflow; the shared ID itself stays a
  manual comparison.
- **Only after a failed tag check.** Less work per release; a re-signed tag shows only at
  the npm approval.
- **No runbook change.** The log shows the ID, but nothing requires anyone to read it.

## Recommendation

Print in the script; print the ID, the type, and the `main` commit, in the log only; and
compare at both approvals and after a failed tag check. The script keeps the workflow
unchanged and the output tested in one place. IDs and a type from git cannot carry text
from the tag into the log. The comparison at the approvals catches a re-signed tag
before staging, and the comparison after a failed check keeps the evidence of a moved or
restored tag that `ls-remote` alone loses.

## Decision

Simon Kraus, 2026-12-04, direct, answering the three questions above:

- Where: "Im Prüfskript (Recommended)".
- What: "ID, Typ, main-Commit (Recommended)".
- Runbook: "Vergleich bei Freigaben+Fehlern (Recommended)".

`scripts/verify-release-tag.sh` prints `release tag check: refs/tags/TAG is TYPE ID` and
`release tag check: MAIN_REF is commit ID` before any check of the tag object. The
release workflow does not change. The runbook compares the tag line with the shared tag
object as above, and a tag line that names another type or ID is a security incident.

On 2026-12-05, accepting the specification, Simon extended the runbook comparison to a
release that ends without an approval on npm: "Ja, auch beim Beenden (Recommended)".
Whoever ends such a release compares every tag line of its run, and a stage matches its
run only if every tag line shows the shared tag object.

This ADR is `proposed` until the pull request that carries it is approved by all
maintainers, and `accepted` from then on.

## Consequences

- The `ls-remote` comparison stays; the tag lines add what each tag step actually
  checked. The `main` line is for the incident record; no runbook check compares it.
- The starter shares the full tag object ID from `git rev-parse refs/tags/vX.Y.Z` (the exact ref), not an abbreviation.
- The printed IDs come from the script on the run's commit, so they are only as
  trustworthy as that commit; the approver's check that it is the tagged commit on `main`
  carries that, as for the tag check itself.
- A changed order of reasons: a missing `main` is reported before a lightweight tag or a
  tag of another name. Every reason and exit status stays.
- Revisit if the comparison should become mechanical (a job output compared in the
  workflow), or if GitHub's log retention becomes shorter than a release can take.
