# Decisions

Architecture Decision Records, as described in [ADR 0001](0001-record-architecture-decisions.md).
New decisions go through the process for significant changes in [GOVERNANCE.md](../../GOVERNANCE.md).

| ADR | Title | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | accepted |
| [0002](0002-web-standards-runtime.md) | Build on web standards only | accepted |
| [0003](0003-database-sessions.md) | Database sessions with hashed tokens | superseded by [0016](0016-versioned-256-bit-tokens-hashed-with-sha-384.md) |
| [0004](0004-stability-policy.md) | Stability policy | accepted |
| [0005](0005-lint-with-oxlint.md) | Lint with oxlint | accepted |
| [0006](0006-core-package-name.md) | Publish the core package as @warded/core | accepted |
| [0007](0007-code-owner-review-for-critical-paths.md) | Require code-owner review for release- and security-critical paths | accepted |
| [0008](0008-signed-tags-and-approved-releases.md) | Release from SSH-signed tags with a second maintainer's approval | accepted |
| [0009](0009-npm-trusted-publisher.md) | Bind the npm trusted publisher to the protected environment | accepted |
| [0010](0010-decide-significant-changes-by-phase.md) | Decide significant changes by project phase | accepted |
| [0011](0011-code-own-the-build-configuration.md) | Code-own the build configuration | accepted |
| [0012](0012-check-published-versions-on-a-schedule.md) | Check published versions against signed release tags on a schedule | accepted |
| [0013](0013-stage-releases-for-approval-on-npm.md) | Stage releases on npm for a maintainer's approval | accepted |
| [0014](0014-end-an-abandoned-release-without-its-starter.md) | End an abandoned release without its starter | accepted |
| [0015](0015-check-release-provenance-in-the-sigstore-log.md) | Check the release provenance in the Sigstore log, not on npm | accepted |
| [0016](0016-versioned-256-bit-tokens-hashed-with-sha-384.md) | Database sessions with versioned 256-bit tokens hashed with SHA-384 | accepted |
| [0017](0017-algorithm-identifiers-in-stored-data.md) | Algorithm identifiers in stored data and token formats | accepted |
| [0018](0018-algorithm-policy-for-passkeys-and-jose.md) | Algorithm policy for passkeys and JOSE | accepted |
| [0019](0019-encrypt-secrets-at-rest-with-aes-256-gcm.md) | Encrypt secrets at rest with AES-256-GCM | accepted |
| [0020](0020-ml-dsa-through-web-crypto-only.md) | ML-DSA through Web Crypto only | accepted |
| [0021](0021-re-run-a-release-run-that-failed-before-staging.md) | Re-run a release run that failed before staging | accepted |
| [0022](0022-bind-the-approval-rule-to-the-runs-starter.md) | Bind the published-versions approval rule to the run's starter and the maintainers | accepted |
| [0023](0023-print-and-compare-the-fetched-release-tag-object.md) | Print the fetched release tag object and compare it with the shared one | proposed |
