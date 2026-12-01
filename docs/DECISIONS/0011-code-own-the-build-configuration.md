# 0011 — Code-own the build configuration
Date: 2026-12-01 · Status: accepted

## Context

[ADR 0007](0007-code-owner-review-for-critical-paths.md) requires an approving
code-owner review for the release- and security-critical paths, among them
`packages/*/src/` and the package manifests. The release workflow
([issue #2](https://github.com/wardedauth/warded/issues/2)) builds and packs the
package from the tagged commit; its tarball check proves name, version, and archive
form, not what the build put into `dist/`. Some files outside those paths decide that
too: the TypeScript configurations (`rootDir` and `include` choose the sources that
are compiled), an `.npmrc` (npm and pnpm honour settings such as `node-options` during
install, build, and pack), a pnpmfile (`.pnpmfile.cjs` or `.mjs`, whose code pnpm runs
during install), `.nvmrc` (the Node.js line of the release jobs, the publish job
included), and `LICENSE`, `NOTICE`, and the package README, which ship in the tarball
and the README also on the npm page.
Without code-owner review, one account could change what is published without a second
maintainer seeing it.

## Problem

Which build configuration needs a code owner's approval?

## Options

- **A — Add the build configuration** to `CODEOWNERS`: `/tsconfig*.json`,
  `/packages/*/tsconfig*.json`, `/.nvmrc`, `/.npmrc`, `/packages/*/.npmrc`,
  `/.pnpmfile.*`, `/packages/*/.pnpmfile.*`, `/LICENSE`, `/NOTICE`, and
  `/packages/*/README.md`. Covers the files known to steer the build and the release
  jobs or to ship in the package; the list must be kept accurate.
- **B — Code-own all of `packages/`.** Broader and simpler to keep, but every change to
  a package, its docs included, waits for the other maintainer.
- **C — Keep the list of ADR 0007** and have the release approver read the whole diff
  since the last release. Puts the check on one person at release time, when the
  changes are already merged.

## Recommendation

A. `SECURITY.md` stays code-owned as before, and the approver does not diff the whole
tree; code-owner review covers these files when they change.

## Decision

Proposed by Simon Kraus on 2026-12-01: option A, as recommended.

Accepted on 2026-12-01 with the approval of all maintainers in the pull request that
adds this ADR, without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- A change to a TypeScript configuration, an `.npmrc`, a pnpmfile, `.nvmrc`, `LICENSE`,
  `NOTICE`, or a package README waits for the other maintainer.
- This extends the path list of ADR 0007; its other rules stay as they are.
- Revisit when a new file starts to steer the build, the package contents, or the
  release jobs.
