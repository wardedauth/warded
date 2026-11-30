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
- **Significant changes** go through a request for comments (RFC): anything that changes
  the public API, the storage interface, the database schema, plugin contracts, security
  behavior, cryptography, or this document. The RFC is a pull request that adds an ADR to
  [`docs/DECISIONS`](docs/DECISIONS) with status `proposed`. It stays open for comment for
  at least 7 days.
- Maintainers decide by consensus. When consensus fails, a simple majority of maintainers
  decides; the reasoning goes into the ADR.
- An accepted ADR is never rewritten. A new ADR supersedes it.

## Releases

- Releases are published only by the release workflow through npm trusted publishing,
  never from a laptop and never with an npm token.
- A release starts from a tag `vX.Y.Z` on `main` that a maintainer signs with their own
  key. The workflow verifies the signature against
  [`.github/allowed_signers`](.github/allowed_signers) on `main` before it installs
  anything, and builds without the publishing credential. The publish job accepts only
  a tarball that holds `warded` at the version of the tag.
- **Two-person rule:** publishing waits in the protected environment `npm-publish` until
  a second maintainer approves; the person who started the release cannot approve it.
- **Before approving**, the second maintainer checks that the release tag is on `main`,
  that the run's commit is the tagged commit, that the tag check passed, and that every
  change to `.github/allowed_signers` since the last release (listed on the run's
  summary page) was agreed by all maintainers. The workflow runs from the tagged commit,
  and `main` does not require an approving review yet, so this check and the settings
  below are what stop a changed copy of the workflow or a key added by one account.
- **Required settings**, listed in the [threat model](docs/security/threat-model.md)
  (section 3, Build and release): the tag ruleset for `v*`, the branch ruleset on `main`,
  the rules of the environment `npm-publish`, and the npm trusted publisher. A change to
  any of them needs the agreement of all maintainers.
- Versions follow the [stability policy](docs/DECISIONS/0004-stability-policy.md).

## Security

Vulnerabilities are handled privately as described in [SECURITY.md](SECURITY.md). Until a
fix is released, they are discussed only in the private GitHub security advisory.

## Code of Conduct

Everyone in the project follows the [Code of Conduct](CODE_OF_CONDUCT.md). The maintainers
enforce it.

## Changes to this document

Changes to governance follow the RFC process above and need the agreement of all
maintainers.
