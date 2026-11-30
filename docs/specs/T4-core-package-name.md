# T4 — Core package name @warded/core

Status: accepted (2026-11-30)

## Goal

Publish the core package under the scoped name `@warded/core` (ADR 0006), because npm
refuses the unscoped name `warded`.

## Behaviour

- `packages/warded/package.json` names the package `@warded/core`; it stays at version
  `0.0.1`, public, with the same exports and files.
- Every document that names the npm package refers to `@warded/core` and the scope
  `@warded`: README, the package README, SECURITY (scope of reports), GOVERNANCE
  (placeholder and npm account), and the threat model (npm settings).
- The source folder stays `packages/warded`; CI and the local checks are unchanged.

## Acceptance criteria

- AC-1: The package's `package.json` has the name `@warded/core` and public publish access.
- AC-2: README, the package README, SECURITY, GOVERNANCE, and the threat model name `@warded/core` (or the scope `@warded`) wherever they meant the npm package. (manual)
- AC-3: ADR 0006 records the decision and is listed in the ADR index. (manual)

## Permissions

None change.

## Data

None.

## Edge cases

- The unscoped `warded` stays unused; nothing in the repository installs or links to it.
- Accepted specifications from earlier tasks keep the old name as a record.

## Error handling

Not applicable.

## Out of scope

Publishing `@warded/core@0.0.1` (a maintainer does it by hand after the merge), renaming
the source folder, and the release workflow (issue #2).

## AC → test

| AC | Test |
|---|---|
| AC-1 | `packages/warded/test/index.test.ts` "is published as @warded/core with public access" |
| AC-2 | manual: review of the documents |
| AC-3 | manual: review of the ADR and the index |
