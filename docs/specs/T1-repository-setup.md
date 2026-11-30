# T1 — Repository setup

Status: accepted (2026-11-30)

## Goal

Turn the empty public repository into a working base for Warded: the placeholder
package, the checks that guard every change, the release path, and the documents a
contributor or security researcher needs, before any authentication code exists.

## Behaviour

- The workspace holds one package, `warded@0.0.1`, which exports only `VERSION` and
  `status` and states that it is pre-alpha. It reserves the name and proves the build
  and publishing pipeline.
- Every pull request and every push to `main` runs lint, typecheck, tests, build, and a
  check of the packed tarball on each supported Node.js line, a secret scan over the
  whole history, and, for pull requests, a dependency review.
- A release is published only from a GitHub release whose tag is annotated, signed by a
  key in `.github/allowed_signers` on `main`, points to a commit on `main`, and matches
  the package version. Publishing uses npm trusted publishing and waits for approval in
  the environment `npm-publish`.
- Installing dependencies refuses young releases, trust downgrades, dependencies from
  git URLs or tarballs, and unreviewed install scripts.
- The repository documents how to report vulnerabilities privately, how to contribute,
  how decisions and releases are made, and where to get help.

## Acceptance criteria

- AC-1: The package exports `VERSION` equal to the `version` in its `package.json`.
- AC-2: The package exports `status` with the value `pre-alpha`.
- AC-3: The packed tarball contains `package.json`, `README.md`, `LICENSE`, `NOTICE`, `dist/index.js`, and `dist/index.d.ts`. (manual)
- AC-4: CI runs lint, typecheck, test, build, and the pack check on Node.js 22, 24, and 26, the secret scan, and the dependency review; every workflow has read-only default permissions, checks out without persisted credentials, and pins every action to a full commit SHA. (manual)
- AC-5: The release workflow stops before building when the tag is lightweight, not signed by a key in `.github/allowed_signers` on `main`, not on `main`, or not equal to `v` plus the package version; it publishes without an npm token. (manual)
- AC-6: `pnpm-workspace.yaml` sets `minimumReleaseAge` to 3 days, `trustPolicy: no-downgrade`, `blockExoticSubdeps`, and `strictDepBuilds`. (manual)
- AC-7: README, SECURITY, CONTRIBUTING, GOVERNANCE, SUPPORT, CODE_OF_CONDUCT, LICENSE, NOTICE, CODEOWNERS, issue forms, and the pull request template exist; SECURITY names private vulnerability reporting and a fallback address; CONTRIBUTING requires the DCO sign-off and Conventional Commit titles. (manual)
- AC-8: ADRs 0001 to 0005, the threat model, and the security checklist are public under `docs/`. (manual)

## Permissions

The workflows get `contents: read`; only the release job gets `id-token: write` for
trusted publishing. No workflow writes to the repository.

## Data

None. The package stores and processes nothing.

## Edge cases

- A release whose tag was created without a signature, or as a lightweight tag, fails
  before anything is built.
- A change to `.github/allowed_signers` on a branch has no effect on a release: the
  workflow reads the file from `main`.
- Dependabot proposes updates only after a cooldown of 7 days (majors 30).

## Error handling

Every check fails the workflow with a message that names the cause; nothing is skipped
silently.

## Out of scope

Authentication code, the storage interface, publishing `warded@0.0.1` to npm, the
repository settings and rulesets on GitHub, and the project website.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `packages/warded/test/index.test.ts` "exports the version from package.json" |
| AC-2 | `packages/warded/test/index.test.ts` "is marked as pre-alpha" |
| AC-3 | manual: the pack check in CI and in the local checks |
| AC-4 | manual: the CI run on the pull request, and the workflow files |
| AC-5 | manual: review of `release.yml`; runs with the first release |
| AC-6 | manual: review of `pnpm-workspace.yaml` |
| AC-7 | manual: review of the files |
| AC-8 | manual: review of the files |
