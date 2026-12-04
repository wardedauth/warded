# T16 — Plan: bind the published-versions approval rule to the run's starter

Spec: [`docs/specs/T16-published-versions-starter.md`](../specs/T16-published-versions-starter.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Rule 4 binds the starter and pinned maintainers, with its runbook | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8 | `scripts/check-published-versions.mjs`, `scripts/published-versions.json`, `scripts/test/check-published-versions*`, `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0022-*`, `docs/DECISIONS/README.md`, `docs/specs/T10-*`, `docs/specs/T15-*`, `docs/specs/T16-*`, `docs/plans/T16-*` | deep | 110 | none |

## Notes per slice

**S1.** Test first: the new attack tests (AC-2 to AC-6) are red against today's rule 4,
then green. In the script, rule 3 also reads `actor.id` from the run attempt record and the
first attempt's record for the run's starter,
`readPins` accepts and checks `maintainers`, and rule 4 checks the three parts in the
spec's order, with the spec's reasons. The pin file gains the two maintainers, with their
IDs read from the GitHub API. The test fixtures pin maintainers. The recording
`scripts/test/check-published-versions.release.json` gains attempt 1 of run 46670960877,
read with `gh api repos/wardedauth/warded/actions/runs/46670960877/attempts/1` and trimmed
like the attempt-2 record; the test's expected request list gains its URL. One test reads
the real pin file against the recorded `0.0.2` data (AC-1).

The slice carries the spec, this plan, and ADR 0022 into `main`. Changing `GOVERNANCE.md`
is a significant change and needs the approval of all maintainers in this pull request
(ADR 0010, "Changes to this document"). The script and the pin file are code-owned (ADR
0007, ADR 0012). Before the merge, once all maintainers have approved, ADR 0022 and its
index row change from `proposed` to `accepted`. AC-8 runs after the merge. The pull
request closes [issue #33](https://github.com/wardedauth/warded/issues/33) (decision 2).

## Adapter

The script, the pin file, and their tests are in `paths.deep`, and so is `GOVERNANCE.md`.
The threat model is in `paths.security`. No new glob is needed.

## Budget

Budgets count production lines: the script, the pin file, `GOVERNANCE.md`, and the threat
model. Tests, specs, this plan, ADR 0022, and the checklist do not count. 110 lines:

- about 45 in the script (pins, `actor.id`, the first attempt's record, rule 4 and its
  reasons);
- 4 in the pin file;
- about 35 in `GOVERNANCE.md` (rule 4, the maintainer pins with joining and leaving, the
  two-person rule, the tag-step timeout, with reflow);
- about 25 in the threat model (rule 4, L1, L5, with reflow).

## Order and parallelism

One slice. No release starts while S1 is open. After its merge, the next check run needs
the maintainer pins that S1 adds.

## Decisions before delivery

None open. Decisions 1–4 of the spec are Simon's (2026-12-04, relayed: "Ja, alle A").
Decision 1 is recorded in ADR 0022, which lands with S1. The public issue is
[#33](https://github.com/wardedauth/warded/issues/33), opened by Simon.
