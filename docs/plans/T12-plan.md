# T12 — Plan: stage releases on npm for a maintainer's approval

Spec: [`docs/specs/T12-staged-publishing.md`](../specs/T12-staged-publishing.md)

## Slices

| Slice | ACs | Areas | Path | Budget | Depends on |
|---|---|---|---|---|---|
| S1 — Stage instead of publish, runbook, threat model | AC-1, AC-2, AC-3, AC-4, AC-5 | `.github/workflows/release.yml`, `scripts/test/release-workflow.test.ts`, `GOVERNANCE.md`, `docs/security/threat-model.md`, `docs/quality/security-checklist.md`, `docs/DECISIONS/0013-*`, `docs/DECISIONS/README.md`, `docs/specs/T12-*`, `docs/plans/T12-*` | deep | 150 | none |
| S2 — Version 0.0.3 for the staged test release | AC-8, AC-9 | `packages/warded/package.json`, `packages/warded/src/index.ts`, `packages/warded/test/index.test.ts`, `scripts/test/release-version.test.ts` | standard | 10 | S1 merged; AC-6 done |

AC-6 (the trusted publisher setting) is a maintainer's step after S1's merge. AC-7 (the
release `0.0.3`) follows S2's merge; its observations are added to the spec in a later
pull request, or lead to a revision of this plan.

## Notes per slice

**S1.** Carries the spec, this plan, ADR 0013, and the checklist change into `main`; the
ADR needs the approval of all maintainers in this pull request (ADR 0010). In
`release.yml`, only the publish job changes: the npm version check moves to 11.15.0, a
summary step before staging writes version, dist-tag, and the tarball's SHA-1 and SHA-512
(computed with the runner's `sha1sum`, `openssl`, and `base64`, from the tarball the
tarball check accepted), and `npm publish` becomes `npm stage publish` with the same
arguments. `release-workflow.test.ts` gets the new allowed npm lines and three attack
tests: `npm publish` in the publish job, a version threshold below 11.15.0, and a summary
that takes anything from npm's output or uses the tag outside `TAG`. The existing tests
stay. The `GOVERNANCE.md` and threat model changes follow the spec's Approval on npm,
Documents, and residual risk; the release header comment in `release.yml` names staging.

**S2.** The version bump as in the release of `0.0.2`: `package.json` and `VERSION` to
`0.0.3`, the version tests and `release-version.test.ts` to `v0.0.3`. Starts only after
AC-6, so the first release from S2's tree stages under the restricted publisher.

## Adapter

No new globs: `release.yml` is already in `paths.deep`, and S2 is a version bump.

## Order and parallelism

S2 builds on S1 and on the setting change, so they run one after the other. S1 touches the
release trust boundary and runs deep with the security reviewer.

## Decisions before delivery

None open. Decisions 1–5 of the spec are Simon's (2026-12-02, relayed) and recorded in ADR
0013, which lands with S1.
