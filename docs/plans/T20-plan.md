# T20 — Plan: print the fetched tag object in each tag step

Spec: [`docs/specs/T20-tag-object-in-tag-steps.md`](../specs/T20-tag-object-in-tag-steps.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — The tag check prints the fetched tag object and main; the runbook compares it | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7 | `scripts/verify-release-tag.sh`, `scripts/test/verify-release-tag.test.ts`, `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0023-*`, `docs/DECISIONS/README.md`, `docs/specs/T20-*`, `docs/plans/T20-*` | deep | 70 | none |

## Notes per slice

**S1.** Test first: the extended and new tests in `verify-release-tag.test.ts` (AC-1 to
AC-4) read standard output, which `check()` does not return today, and are red against
today's script; then green. When `check()` also returns standard output, the
expectations that compare the whole result (`refusedAsNotSsh`, `verifyWithStubs`) add the
`stdout` field or compare with `toMatchObject`, so a test-helper change does not look
like a behaviour change (AC-5). In the script, `MAIN_REF` is resolved right after the tag
ref, the type lookup fails with today's reason (`|| fail`), the two lines are printed as
the spec says, and the header comment names the lines and the new order; no reason or
exit status changes (AC-5). `release.yml` is not touched; its attack tests must pass
unchanged.

The runbook text follows the spec's items (Starting a release, Before approving,
Approving on npm, Re-running a release run, Rejecting on npm, Ending an abandoned
release, Checks), with decisions 5 and 6 of the spec.
The slice carries the spec, this plan, and ADR 0023 into `main`. Changing `GOVERNANCE.md`
and a release script needs the agreement of all maintainers in this pull request (ADR
0010, "Changes to this document"; the runbook, "Before approving"). The script is
code-owned (ADR 0007). Before the merge, once all maintainers have approved, ADR 0023 and
its index row change from `proposed` to `accepted`. AC-7 runs at the next release. The
pull request closes [issue #36](https://github.com/wardedauth/warded/issues/36).

## Adapter

The script, its test, and `GOVERNANCE.md` are in `paths.deep`; the threat model is in
`paths.security`. No new glob is needed.

## Budget

Budgets count production lines: the script, `GOVERNANCE.md`, and the threat model.
Tests, specs, this plan, ADR 0023, and the checklist do not count. 70 lines:

- about 15 in the script (moving the `MAIN_REF` resolution, the type lookup, two lines,
  the header comment);
- about 45 in `GOVERNANCE.md` (the tag line, the comparisons in five items, the incident
  rule, the full ID, the pending-deployments call, with reflow of dense paragraphs);
- about 10 in the threat model (section 3, with reflow).

## Order and parallelism

One slice. No release starts while S1 is open.

## Decisions before delivery

None open. Decisions 1–4 of the spec are Simon's (2026-12-04, direct), decisions 5 and 6
(2026-12-05, direct, at H1); decisions 1–3 and 6 are recorded in ADR 0023, which lands
with S1. Plan frozen on acceptance (2026-12-05, Simon: "Angenommen").
