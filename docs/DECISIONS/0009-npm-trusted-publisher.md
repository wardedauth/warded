# 0009 — Bind the npm trusted publisher to the protected environment
Date: 2026-12-01 · Status: accepted

## Context

`@warded/core@0.0.1` was published once by hand to reserve the name; its publishing
access is "Require two-factor authentication and disallow tokens". The release workflow
([issue #2](https://github.com/wardedauth/warded/issues/2)) publishes through npm trusted
publishing, which needs a trusted publisher on npm. Until the workflow publishes,
nothing proves it end to end.

## Problem

How and when is the trusted publisher configured, and when does the first release from
the workflow happen?

## Options

- **Binding.** Repository `wardedauth/warded`, workflow `release.yml`, and environment
  `npm-publish`, so only an approved publish job can exchange its token; or the same
  without the environment, so any job of that workflow file could publish.
- **First release.** Right after the merge and the settings, release `0.0.2` with the
  placeholder content as an end-to-end test (finds setup errors while nothing depends on
  the package, gives the first provenance); or wait for the first prototype and release
  `0.1.0` (meets setup errors together with the first real code).

## Recommendation

Bind to the environment, set it right after the merge once the environment's protection
is checked, and keep refusing tokens; release `0.0.2` as the first release from the
workflow.

## Decision

Proposed by Simon Kraus on 2026-12-01: the recommendation above.

Accepted on 2026-12-01 by consensus of both maintainers. Both maintainers
waived the 7-day comment period in pull request #7, because the project is
pre-alpha.

## Consequences

- No trusted publisher exists before the workflow is merged and `npm-publish` is
  protected; until it is set, a release run fails at publish.
- Setting the publisher and signing the `v0.0.2` tag are Simon's steps after the merge.
- Whether trusted publishing works while the package refuses tokens is checked against
  npm's documentation before the merge; if it does not, this decision is revisited.
