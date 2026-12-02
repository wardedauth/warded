# T10 — Plan: check published versions against signed release tags

Spec: [`docs/specs/T10-published-versions-check.md`](../specs/T10-published-versions-check.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Tag and provenance proof with pins | AC-2, AC-3, AC-6, AC-7 | `scripts/check-published-versions.mjs`, `scripts/published-versions.json`, `scripts/test/check-published-versions*`, `docs/specs/T10-*`, `docs/plans/T10-*`, `docs/DECISIONS/0012-*`, `docs/DECISIONS/README.md`, `docs/quality/security-checklist.md` | deep | 250 | the `paths.deep` globs below, in the adapter before S1 starts |
| S2 — Run and approval proof, repository IDs, report, command line | AC-1, AC-4, AC-5, AC-8, AC-9, AC-13 | `scripts/check-published-versions.mjs`, `scripts/published-versions.json`, `scripts/test/check-published-versions*`, `docs/specs/T10-*`, `docs/plans/T10-*`, `docs/quality/security-checklist.md` | deep | 250 | S1 merged |
| S3 — Scheduled workflow and runbook | AC-10, AC-11, AC-12 | `.github/workflows/published-versions.yml`, `scripts/test/published-versions-workflow*`, `GOVERNANCE.md`, `docs/security/threat-model.md` | deep | 150 | S2 merged; AC-12 after the merge |

## Notes per slice

**S1.** Carries the spec, this plan, ADR 0012, and the checklist change into `main`. The
script exports a check function that takes its sources as parameters (the repository URL
to fetch from, a `fetch` for the registry, and later the GitHub API), so the tests run
offline: they build throwaway source repositories with SSH-signed tags (as
`verify-release-tag.test.ts` does), fetch from them by file URL into the script's own
temporary repository, and hand in recorded registry responses; no test opens a port or
reaches the network. The tag check runs `scripts/verify-release-tag.sh` unchanged with the
tagged commit set as a detached `HEAD`, never checked out. This slice covers the registry
document, rules 1 and 2, the pins, removed versions, and dist-tags; until S2, rules 3
and 4 are not wired, so no version can be proven yet, and S1 ships no command line.
Every S1 test asserts the reported reason, which names the rule that failed, and one
positive control passes rules 1 and 2 with the reason that the run is not checked yet;
without that, a refusal test would pass with a rule missing.

**S2.** Adds rules 3 and 4 (run attempt and review history through an injected `fetch`),
the pending state, fail-closed handling for every source, the report, and the command
line (fixed source URL, `fetch` with redirects refused, the token only for
`api.github.com`, the job summary). The recorded data of `0.0.2` (package document,
attestation, run attempt, review history) is the AC-1 fixture, with the tag check
injected to report the recorded commit. Each refusal test for AC-2 to AC-5 starts from
a fixture that is proven and changes one property. No dependency is added; the tests join
the existing `vitest run --dir scripts`.

S2 also carries revision 1 of the spec, this plan's revision, and the checklist change into
`main`, and adds the repository IDs to rules 2 and 3: the pins get the two IDs of
`wardedauth/warded`, the pin reader (which today accepts exactly the keys `removed` and
`unproven`) requires the `repository` entry, the provenance check compares
`internalParameters.github.repository_id` and `repository_owner_id` with them as strings,
and the run check compares the run attempt's `repository.id` and `repository.owner.id`,
numbers that must be safe integers, by their decimal strings.
The `0.0.2` fixture carries the real IDs, and a test proves it against the committed
`scripts/published-versions.json`, as the S1 test of the pinned versions reads that file,
so a wrong pinned ID fails CI and not only the first scheduled run. The AC-13 test changes
one ID at a time, removes each, and turns each into a number (a string, for the run
record), in the provenance, in the run record, and in the pins; one case keeps the pinned
IDs in the provenance and changes only the run record. The S1 fixtures gain the IDs, so their asserted reasons stay the same.

**S3.** Adds the workflow and its invariant test, read with the YAML parser as
`release-workflow.test.ts` does, and rewrites the runbook parts of `GOVERNANCE.md` (pins
include the repository IDs) and the residual risk in the threat model (the binding to the
repository's IDs, L1–L4). Pins for `actions/checkout` and `actions/setup-node` are the ones
`release.yml` uses. AC-11 is checked by Simon in review;
AC-12 is a maintainer's dispatch run after the merge.

## Adapter

`paths.deep` in `.claude/workflow.json` covers the existing release files but not the
new ones. Proposed for Simon, to be in the adapter before S1 starts (no S1 work before):
`scripts/check-published-versions.*`, `scripts/published-versions.json`,
`scripts/test/check-published-versions*`, `scripts/test/published-versions-workflow*`,
`.github/workflows/published-versions.yml`.

## Order and parallelism

Each slice builds on the one before, so they run one after the other. All three touch the
release trust boundary and run on the deep path with the security reviewer.

## Decisions before delivery

None open. Decisions 1–4 of the spec are Simon's (2026-12-02) and recorded in ADR 0012,
which lands with S1 and needs the approval of all maintainers in that pull request
(ADR 0010). Decision 5 (revision 1, Simon, 2026-12-02) refines decision 2 and is recorded
in the spec.

## Revisions

- Revision 1 (2026-12-02, with revision 1 of the spec): the repository-ID check of rules 2
  and 3 goes into S2 (AC-13; the pin file, spec, plan, and checklist join its areas; budget
  220 to 250). S1 is unchanged; S3 changes only in what its documents name. One pull request per
  slice stays, as Simon decided.
