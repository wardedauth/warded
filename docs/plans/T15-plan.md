# T15 — Plan: re-run a release run that failed before staging

Spec: [`docs/specs/T15-release-rerun.md`](../specs/T15-release-rerun.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Re-run rule and version after a failed run in the release runbook | AC-1, AC-2 | `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0021-*`, `docs/DECISIONS/README.md`, `docs/specs/T15-*`, `docs/plans/T15-*` | deep | 60 | none |

## Notes per slice

**S1.** Carries the spec, this plan, and ADR 0021 into `main`. Changing `GOVERNANCE.md` is a
significant change and needs the approval of all maintainers in this pull request (ADR
0010, "Changes to this document"); ADR 0021 extends ADRs 0013 and 0014, which stay as they
are, as does ADR 0015. In `GOVERNANCE.md` (Releases), "Start one release at a time",
"Two-person rule", "Before approving", "Approving on npm", and "Rejecting on npm" change as the spec's Documents
require, and a new item after "Start one release at a time" holds the re-run rule and the
version after the end; "Ending an abandoned release" changes only where a word no longer
fits. The threat model (section 3) gains one sentence; checklist section 13 gains one
question. Before the merge, once all maintainers have approved, ADR 0021 and its index row
change from `proposed` to `accepted`. Runbook text only: AC-1 and AC-2 are manual, and no
test changes.

## Adapter

`GOVERNANCE.md` is in `paths.deep`, so S1 runs deep by the classification; the threat model
is in `paths.security`. No new glob is needed.

## Budget

Budgets count production lines: `GOVERNANCE.md` and the threat model. The spec, this plan,
ADR 0021, and the checklist do not count. 60 lines: the new runbook item, the changed
sentences in five existing items, and the reflow of their wrapped paragraphs.

## Order and parallelism

One slice. The next release starts only after S1's merge, so it runs under the new rule.

## Decisions before delivery

None open. Decisions 1–7 of the spec are Simon's (2026-12-04, relayed: "Ja, alle A") and
are recorded in ADR 0021, which lands with S1.
