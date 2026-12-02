# 0014 — End an abandoned release without its starter
Date: 2026-12-02 · Status: accepted

## Context

Releases are staged on npm and go live only when the maintainer who started the release
approves them on npm ([ADR 0013](0013-stage-releases-for-approval-on-npm.md)). One release
runs at a time: a release is in progress from its GitHub release until its staged version is
approved and proven, rejected, or its run fails without staging, and the next release starts
only after that (`GOVERNANCE.md`, Releases).

Only the starter can declare a release abandoned. A starter who goes silent or loses access
keeps the release in progress for good: no later release can start, and the monthly look at
staged versions rejects only stages that belong to no release in progress, so the stage is
never cleaned up ([issue #23](https://github.com/wardedauth/warded/issues/23)). Nothing goes
live without an approval on npm, so this blocks releases; it publishes nothing.

Two related gaps sit in the same rule. Abandoning rejects only the staged version: a run
whose publish job still waits in the environment `npm-publish` can be approved later and
stage the abandoned release's code, and the monthly look would reject that stage without
treating it as an incident. And a rejection because the release was abandoned is exempt
from the incident rule even when a check before or during the approval failed.

npm lets every maintainer with publish access reject a staged version; it knows no starter.
GitHub lets every required reviewer of `npm-publish` reject a waiting deployment, and
lets a maintainer with write access cancel a run.

## Problem

Who may end a release that its starter does not finish, after what, and how is the starter
told? What does ending a release stop, and when is the rejection of its stage not a security
incident?

## Options

- **Who and when.**
  - Any other maintainer, 14 days after the GitHub release without an approval on npm, and
    no earlier than 3 days after a notice to the starter. Objective: both dates are on
    record. Slow: about two and a half weeks before the next release can start.
  - Any other maintainer after the 14 days alone. Faster; the starter learns of it only
    afterwards and may be approving at the same moment.
  - After the 14 days, or earlier when the starter cannot be reached. Fastest, but whether
    someone cannot be reached is a judgement nobody can check.
- **Telling the starter.** A notice when the 14 days are up and a message when the release
  ends, with the reason; only the message afterwards; or a notice whose answer stops the
  period (kinder to a busy starter, but an answer alone blocks again).
- **What ending stops.** The staged version only (today); or also the waiting deployment in
  `npm-publish` or the run, recorded, with every later stage from that run an incident.
- **Incident exemption.** Keep it for every abandoned release; keep it only when the stage
  matches its release's run, no check failed (a check that cannot be done counts as
  failed), and the audit log shows no unagreed change; or drop it, so every abandoned
  release becomes an incident.
- **Monthly look.** Reject stages that "belong to" no release in progress (undefined); or
  reject every stage that does not match the run of a release in progress, as the runbook
  defines a match under "Rejecting on npm".

Every option lets one maintainer, or one compromised maintainer account, end another
maintainer's release. That is possible today, because npm lets any maintainer reject a
stage. It costs a patch version and makes nothing live.

## Recommendation

Any other maintainer ends a release 14 days after its GitHub release without an approval on
npm, no earlier than 3 days after a notice to the starter and all maintainers, which only the
starter's approval or own abandonment ends; the monthly look sends that notice. Ending a
release rejects its waiting deployment or cancels its run and rejects its stage as under
"Rejecting on npm", and the message that ends it gives the reason. The rejection is not an
incident only if the stage matches its release's run, no check failed (a check that cannot
be done counts as failed), and the audit log shows no unagreed change; every stage from the
run of a release staged after that run was cancelled and completed is an incident. The
monthly look rejects every stage that does not match the run of a release in progress.

## Decision

Proposed by Simon Kraus on 2026-12-02: the recommendation above, in full ("Ja, alle A",
relayed). Amended by Simon Kraus the same day ("Ja, (a)", relayed): a check that cannot be
done counts as failed, so the incident exemption fails closed.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- This extends ADR 0013; its decisions stay as they are. `GOVERNANCE.md` (Releases) gains
  the rules above, and section 13 of the security checklist asks for them. The runbook
  holds the details: the maintainer who ends a release cancels its run and waits until it
  completed before rejecting any stage, does the checks on npm that need no approval
  themselves, and reads unagreed changes from the audit log (settings) and the history on
  `main` (release files), as before an approval.
- Another maintainer can end a release that is never approved about 17 days after its
  GitHub release, or up to a month later if nobody sends the notice before the next monthly
  look.
- The rule for incidents gets stricter: a check failure found on the way to abandoning a
  release is an incident, as it is on the way to approving one.
- Revisit when the project has more than two maintainers (a quorum may then be wanted to
  end another maintainer's release), or when npm or GitHub offer an expiry for staged
  versions or waiting deployments.
