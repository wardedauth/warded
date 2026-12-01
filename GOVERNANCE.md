# Governance

Warded is a community project under the Apache License 2.0. No company owns it, and it
takes no venture capital. This document says who decides what, and how.

## Maintainers

| Maintainer | GitHub |
|---|---|
| Simon Kraus | [@skraus2](https://github.com/skraus2) |
| Luca Gruillich | [@LucaGruillich](https://github.com/LucaGruillich) |

Maintainers review and merge pull requests, triage issues and security reports, and
publish releases. A contributor becomes a maintainer after sustained, high-quality
contributions, on the proposal of a maintainer and with the agreement of all current
maintainers. A maintainer who is inactive for six months, or who asks to step down,
becomes an emeritus maintainer.

The project aims for at least three maintainers who work for different employers, so
that no single person or company can stall or capture it.

## Decisions

- **Day-to-day changes** are decided in the pull request. A maintainer approves and
  merges.
- **Significant changes** are anything that changes the public API, the storage
  interface, the database schema, plugin contracts, security behavior, cryptography, or
  this document. Each one is a pull request that adds an ADR to
  [`docs/DECISIONS`](docs/DECISIONS). How it is accepted depends on the project phase
  ([ADR 0010](docs/DECISIONS/0010-decide-significant-changes-by-phase.md)):
  - **Before the first beta**, the change is accepted when all maintainers approve it in
    the pull request; a maintainer who opened the pull request approves by opening it.
    There is no minimum comment period, and the ADR is merged with status `accepted`.
    Without the approval of all maintainers, the change goes through the RFC process.
  - **From the first beta on**, the change goes through a request for comments (RFC):
    the ADR has status `proposed`, and the pull request stays open for comment for at
    least 7 days.
- **Project phase:** the project is before its first beta while the `status` that
  `@warded/core` exports on `main` (in `packages/warded/src/index.ts`) is `pre-alpha` or
  `alpha`. The first merge that sets another value starts the beta phase for good, even
  if the value changes back later. The phase at the time a pull request is merged
  decides which process applies to it.
- Maintainers decide by consensus. When consensus fails, a simple majority of maintainers
  decides; the reasoning goes into the ADR.
- An accepted ADR is never rewritten. A new ADR supersedes it.

## Releases

- Releases will be published only by a release workflow in GitHub Actions through npm
  trusted publishing, never from a laptop and never with an npm token. The workflow, its
  checks, and the repository settings it depends on are planned in
  [issue #2](https://github.com/wardedauth/warded/issues/2). Until it is merged, no
  release is published from this repository. The one exception reserves the name: a
  maintainer publishes `@warded/core` (`packages/warded`) at version `0.0.1` once by hand, built from a
  fresh clone of a `main` commit whose CI passed, with two-factor authentication. That
  package exports only `VERSION` and `status` and contains no authentication code.
  Right after this publish, publishing access is set to "Require two-factor
  authentication and disallow tokens"; npm offers that setting only once the package
  exists.
- A release will start from a tag `vX.Y.Z` on `main` that a maintainer signs with their
  own key.
- **Two-person rule:** once the release workflow from issue #2 is merged, publishing will
  wait until a second maintainer approves; the person who started the release will not
  be able to approve it.
- **npm account:** the npm organization `warded` owns the scope `@warded` and every
  package in it, starting with `@warded/core` ([ADR 0006](docs/DECISIONS/0006-core-package-name.md)).
  Its members are only the maintainers listed above, every member uses two-factor
  authentication, no maintainer holds an npm token that can write to the scope, and
  every `@warded/*` package requires two-factor authentication and refuses tokens for
  publishing
  (see the [threat model](docs/security/threat-model.md), section 3).
- Versions follow the [stability policy](docs/DECISIONS/0004-stability-policy.md).

## Security

Vulnerabilities are handled privately as described in [SECURITY.md](SECURITY.md). Until a
fix is released, they are discussed only in the private GitHub security advisory.

## Code of Conduct

Everyone in the project follows the [Code of Conduct](CODE_OF_CONDUCT.md). The maintainers
enforce it.

## Changes to this document

Changes to governance follow the process for significant changes above and need the
agreement of all maintainers, in both phases.
