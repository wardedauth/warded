# T8 — Version 0.0.2 for the first release through the workflow

Status: accepted (2026-12-01, Simon Kraus, relayed: "Yes, accepted")

## Goal

Raise `@warded/core` from `0.0.1` to `0.0.2`, so that the release workflow
(`.github/workflows/release.yml`) can publish its first release as an end-to-end test
with the placeholder content, as ADR 0009 decided.

## Behaviour

- `packages/warded/package.json` has the version `0.0.2`.
- `VERSION` in `packages/warded/src/index.ts` is `"0.0.2"`, equal to the package version.
- Nothing else in the package changes: the same name, files, exports, publish access,
  and the status `pre-alpha`.
- For this tree, the release checks accept the tag `v0.0.2`: the tag check requires the
  tag to be `v` plus the package version, and the tarball check requires a tarball
  `warded-core-0.0.2.tgz` whose manifest names `@warded/core` at `0.0.2`.

## Acceptance criteria

- AC-1: The package version is `0.0.2`, and `VERSION` equals it.
- AC-2: The package content is otherwise unchanged: the module exports exactly `VERSION`
  and `status`, `status` is `pre-alpha`, and `files`, `exports`, and `publishConfig` in
  `package.json` keep their values from `0.0.1`.
- AC-3: The tarball that `npm pack` writes for the package is accepted by
  `scripts/verify-release-tarball.sh` for the tag `v0.0.2`, and the tag `v0.0.2` meets
  the version rule of `scripts/verify-release-tag.sh` for this package version.

## Permissions

None change.

## Data

None.

## Edge cases

- `0.0.1` stays on npm as published by hand; it is not changed or deprecated here.
- The lockfile records no version for the workspace package, so it does not change.
- The project status stays pre-alpha; the README and the package README do not change.

## Error handling

Not applicable. A tag that does not match the package version is refused by the
existing release checks.

## Out of scope

Signing and pushing the tag `v0.0.2`, publishing the GitHub release, the npm publish,
and any setting on npm. A maintainer does these after the merge. Changes to the release
workflow or its scripts.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `packages/warded/test/index.test.ts` "is version 0.0.2" |
| AC-2 | `packages/warded/test/index.test.ts` "keeps the placeholder content of 0.0.1" |
| AC-3 | `scripts/test/release-version.test.ts` "accepts v0.0.2 for this package" and "packs a tarball the tarball check accepts for v0.0.2" |
