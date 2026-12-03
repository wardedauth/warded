# 0015 — Check the release provenance in the Sigstore log, not on npm
Date: 2026-12-03 · Status: accepted

## Context

Releases are staged on npm and go live only when the maintainer who started the release
approves them on npm ([ADR 0013](0013-stage-releases-for-approval-on-npm.md)). Before
approving, the runbook (`GOVERNANCE.md`, Releases) had the starter compare the stage ID
"where npm shows" it with the staging step's log, and check that the Sigstore signing
certificate of the stage's provenance, "as npm shows it", names the release run attempt,
the workflow, and the signed commit. Before rejecting, a stage matched a release run only
if that certificate named the run, and a stage whose certificate was missing or could not
be read matched no run.

The first release through staging, `0.0.3`, showed that npmjs.com shows neither before the
approval: the staged packages page shows the version, dist-tag, date, shasum, and that a
trusted publisher staged it, but no stage ID, no provenance, and no run or commit. So the
stage ID check was empty, the certificate check could not be done, and, read literally,
every stage matched no run, which made every rejection a security incident.

The staging step's log names both: npm prints the stage ID and the Sigstore transparency
log entry of the provenance it signed in the job. The public Sigstore log shows that
entry's certificate (issuer, signer workflow and ref, run invocation with attempt, commit,
trigger, deployment environment, runner environment), but not the signed subject. After the approval, the published
version's provenance names the same entry and a subject equal to the version's
`dist.integrity`. The npm CLI shows a stage's ID (`npm stage list`) with an interactive
login, which the runbook already needed to keep a rejected stage's tarball (`npm stage
download`).

## Problem

Where does the starter read the certificate before an approval, how does it bind to the
stage when the signed subject cannot be seen, what replaces the stage ID check, and when
does a certificate "not read" make a rejection an incident?

## Options

- **Certificate.** Read it from the transparency log entry the attempt's staging step
  names, with fixed fields and the entry's time within the step; or drop the check before
  the approval and rely on the shasum, the identification of the run, and the
  published-versions check afterwards.
- **Binding.** Through the attempt only (the stage's shasum equals the attempt's summary,
  the entry comes from the same step, its certificate names the attempt, and npm allows one
  stage per version), with the starter checking after the approval that the published
  provenance names the same entry; the same without that check after the approval; or a
  sha512 digest in the job summary, which changes the workflow and helps only after the
  approval, because npm shows only the SHA-1 shasum of a stage.
- **Stage ID.** No check on npmjs.com, with a CLI approval or rejection using the ID
  `npm stage list` shows and every rejection using the CLI login; or a CLI login before
  every approval to compare the ID, which adds a CLI session to every release.
- **Match for a rejection.** The certificate read from the entry the attempt's log names,
  passing every certificate check of an approval, with no entry, an entry that cannot be
  opened, a missing field, or a differing field meaning no match, and
  waiting while the Sigstore log is unavailable; or no certificate in the match rule, so
  the shasum and the run's identification decide alone.

## Recommendation

The starter reads the certificate from the transparency log entry the attempt's staging
step names, never from npm, and checks issuer, signer, run attempt, commit, trigger,
deployment and runner environment, and time; without an entry or with a missing or differing field, there is no
approval. The entry binds to the stage through the attempt; after the approval, with the
confirmation of the published-versions run, the starter checks that the published
provenance names the same entry, and a different one is a security incident. No stage ID
check on npmjs.com: a CLI approval or rejection uses the ID `npm stage list` shows, equal
to the attempt's log where it has one, and every rejection uses the CLI login; the record
of a rejected stage takes its provenance from the attempt's log entry. A stage matches a
run only if its certificate, read the same way, passes every one of these checks for that
run; an entry that is missing, cannot be opened, lacks a field, or has a differing field
means no match, and while the Sigstore log is unavailable the maintainer waits.

## Decision

Proposed by Simon Kraus on 2026-12-03: the recommendation above, in full ("Ja, alle A",
relayed). For the release `0.0.3`, Simon had already decided the same day to check the
certificate in the Sigstore log instead of on npm ("Ja, A"). Amended the same day ("Ja,
beide A", relayed): the runner environment is one of the fields, and the threat model names
the new inputs.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- This extends ADR 0013; its decisions stay as they are, and so do those of
  [ADR 0014](0014-end-an-abandoned-release-without-its-starter.md). `GOVERNANCE.md`
  (Releases) gains the rules above in "Approving on npm", "Rejecting on npm", and
  "Checking published versions", and section 13 of the security checklist asks for them.
- No check in the release runbook relies on npm showing a stage ID or a certificate.
- The threat model names the Sigstore log, as its search page shows a certificate, as a
  trusted input, and npm's output in the publish job's log as an untrusted pointer.
- Before the approval, nobody compares the entry's signed subject with the staged tarball;
  the binding rests on the attempt, and a different entry is found only after the version
  is live. The certificate check trusts the Sigstore log as its public search shows it.
- Every rejection needs an npm CLI login, logged out right after and followed by
  `npm token list`.
- Revisit when npm shows the stage ID or the provenance of a staged version, or when the
  Sigstore search shows the signed subject.
