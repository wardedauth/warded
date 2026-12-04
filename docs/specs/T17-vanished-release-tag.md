# T17 — A vanished release tag is a failed check and an incident

Status: accepted (2026-12-04, Simon Kraus, relayed: "Ja, angenommen"); revisions 1 and
2 (2026-12-04, see Revisions)

## Goal

The runbook for re-running a release run ("Re-running a release run" in `GOVERNANCE.md`)
counts every failure in the step that fetches and checks the release tag as a failed
check, except "a fetch error that the log shows as git's error before the tag check
started" (T16, decision 4). That exception also covers git reporting that the tag does
not exist on GitHub, for example a deleted release tag. A re-run checks the tag again, so
no unsigned version can be staged, but the runbook lets the starter re-run instead of
ending the release, and it does not treat a vanished tag as an incident although no `v*`
tag is ever deleted. This task narrows the exception to transport errors. It changes
documents only.

Simon Kraus agreed on 2026-12-04 (relayed) that this follows T16 as its own small
runbook change: "Ja, danach ändern".

## Behaviour

1. The exception covers only a transport error: the log shows git's error, before the
   tag check started, that git could not reach GitHub or read its answer (a network,
   DNS, TLS, or HTTP 5xx error; an answer such as "repository not found" or an access
   error is not one).
2. Every other failure of the fetch is a failed check, in particular git reporting that
   a ref it fetches (the release tag or `main`) does not exist, or refusing the ref.
3. A release tag that git reports as missing is also a security incident
   ([SECURITY.md](../../SECURITY.md)): no `v*` tag is deleted, moved, or created again.
   The starter ends the release as abandoned, as for any failed check, and reports the
   incident with the run, the attempt, and git's error.
4. (Revision 1.) After a failed check in a tag step and before the release ends, the
   starter compares the tag `vX.Y.Z` on GitHub (`git ls-remote`) with the tag object they
   shared before the push. A tag that is missing or points to another object is a
   security incident, reported as under 3 with the tag object found.
5. (Revision 2.) After any failure in a tag step that is not a transport error, and
   before the release ends, the starter runs `scripts/verify-release-tag.sh` locally on
   the shared tag object, with the run's head commit checked out and `main` fetched. If
   it passes there, the failure came from a changed tag or `main` and is a security
   incident, whatever the comparison of 4 shows. Every incident on a tag step is
   reported with the run, the attempt, the failing step and its output, and the tag
   object found.

Proposed runbook text, replacing the end of the sentence on the shared step:

> … a timeout, a cancellation, a runner failure, or any other failure during such a step
> is a failed check, except a transport error: git's error in the log, before the tag
> check started, shows that git could not reach GitHub or read its answer (a network,
> DNS, TLS, or HTTP 5xx error). Git reporting that the release tag or `main` does not
> exist is a failed check, and a missing release tag is also a security incident
> ([SECURITY.md](SECURITY.md)): no `v*` tag is ever deleted.

## Documents

- `GOVERNANCE.md`, "Re-running a release run": the sentence on the shared step as
  above, the comparison of Behaviour 4, and the local check of Behaviour 5; the
  "Otherwise" item names the incident report.
- Spec T16: decision 4 and the runbook item "Re-running a release run" carry a revision
  note that points here; their wording stays readable as history.
- ADR 0022: the consequence on the tag step carries the same revision note.
- `docs/quality/security-checklist.md`, section 13: the re-run question also asks whether
  a missing or moved release tag counts as an incident (Behaviours 4 and 5).
- The threat model does not repeat the exception and stays as it is.

## Out of scope

`release.yml`, scripts, new checks in code, and rulesets (each would be a class C
decision). Reading the tag's presence from GitHub before a re-run is not added.

## Acceptance criteria

All are checked by reading the diff.

- AC-1 (manual): in `GOVERNANCE.md` the only exception on the shared tag step is a
  transport error as in Behaviour 1; a missing ref is a failed check (Behaviour 2).
- AC-2 (manual): `GOVERNANCE.md` makes a missing release tag a security incident that
  ends the release as abandoned and is reported (Behaviour 3), and has the starter
  compare the tag with the shared tag object, a moved tag being an incident too
  (Behaviour 4), and check the shared tag object locally after a tag-step failure, a pass
  there making the failure an incident (Behaviour 5).
- AC-3 (manual): spec T16 (decision 4 and the runbook item) and ADR 0022 carry a revision
  note pointing to this spec; checklist section 13 asks the question.
- AC-4 (manual): the diff changes only Markdown; `release.yml`, scripts, and rulesets are
  unchanged.

## Revisions

- Revision 1 (2026-12-04, Simon Kraus, relayed: "Ja, A"): a moved release tag is the same
  tampering signal as a missing one, but it fails only the tag check. Behaviour 4 has the
  starter compare the tag on GitHub with the shared tag object before the release ends,
  so a missing or moved tag is a security incident. The proposed runbook text above is
  kept as accepted; `GOVERNANCE.md` adds the comparison.
- Revision 2 (2026-12-04, Simon Kraus, relayed: "Ja, A"): a tag moved and restored
  between the starter's push and the comparison leaves no trace that the comparison or
  git's error shows, since the log does not name the tag object git fetched. Behaviour 5
  has the starter check the shared tag object locally after any tag-step failure that is
  not a transport error: if it passes, the failure came from a changed tag or `main`.
