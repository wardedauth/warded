# 0007 — Require code-owner review for release- and security-critical paths
Date: 2026-12-01 · Status: accepted

## Context

The release workflow ([issue #2](https://github.com/wardedauth/warded/issues/2)) trusts
`.github/allowed_signers` on `main` as the list of keys that may sign a release, and it
runs `release.yml` and the release scripts from the tagged commit on `main`. Today the
branch ruleset on `main` requires no approving review, so one maintainer account can
merge any change alone. The threat model lists required review on `main` as a
precondition for merging the release workflow.

## Problem

Which changes on `main` need the approval of a second maintainer?

## Options

- **A — Every pull request** needs one approving code-owner review, approved after the
  last push. Strongest; every change, docs included, waits for the second maintainer.
- **B — The same rule, with `CODEOWNERS` narrowed** to the release- and security-critical
  paths (`.github/`, `scripts/`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`,
  `package.json`, `packages/*/package.json`, `docs/security/`, `docs/quality/`,
  `packages/*/src/`, `GOVERNANCE.md`). Protects the paths that decide what is released
  and how, including the package manifests, whose lifecycle scripts run when a package
  is packed and published, and the rules in `GOVERNANCE.md` themselves; other changes
  stay fast. `CODEOWNERS` must be kept accurate.
- **C — Stay at 0 approvals** and rely on the release approver. One compromised account
  can add a key and change the workflow; only a careful approver stops it.

## Recommendation

B.

## Decision

Proposed by Simon Kraus on 2026-12-01: option B, as recommended.

Accepted on 2026-12-01 by consensus of both maintainers. Both maintainers
waived the 7-day comment period in pull request #7, because the project is
pre-alpha.

## Consequences

- Before the release workflow is merged, the branch ruleset on `main` requires an
  approving code-owner review, approved after the last push, with an empty bypass list,
  and `CODEOWNERS` lists only the paths above.
- A change to a package manifest, also one that only touches its `scripts`, and every
  change to `GOVERNANCE.md` waits for the other maintainer.
- Pull requests touching those paths wait for the other maintainer; merge tooling must
  handle a required approval.
- Revisit when a path becomes release- or security-relevant, or when the project has
  more maintainers.
