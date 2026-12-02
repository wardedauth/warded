# 0013 — Stage releases on npm for a maintainer's approval
Date: 2026-12-02 · Status: accepted

## Context

The threat model (section 3, Build and release) keeps a residual risk: a repository
admin can change the settings the release path depends on, and one compromised admin
account is enough to publish `@warded/core` without a signing key and without a second
maintainer. The scheduled check of published versions
([ADR 0012](0012-check-published-versions-on-a-schedule.md)) finds such a version
afterwards; it does not stop it ([issue #17](https://github.com/wardedauth/warded/issues/17)).

npm staged publishing (npm CLI 11.15.0 or newer) splits a publish in two. `npm stage
publish` uploads the version, signed provenance included, into a state where it is not
available to anyone; it never asks for two-factor authentication. A person with publish
access then approves or rejects it on npmjs.com or with `npm stage approve` or `npm stage
reject`, both of which always ask for two-factor authentication. A trusted publisher can
be allowed to stage only; a direct `npm publish` through it is then refused. npm does not
know who started a release: a staged version names the trusted publisher, not a person,
so npm cannot enforce that the approver is not the person who started it.

## Problem

Should releases go live only after an approval on npm, and how does that approval relate
to the approval in the environment `npm-publish` ([ADR 0008](0008-signed-tags-and-approved-releases.md)),
to the trusted publisher ([ADR 0009](0009-npm-trusted-publisher.md)), and to the
published-versions check?

## Options

- **Relation to `npm-publish`.**
  - Keep both: the GitHub approval stays (GitHub enforces that the approver did not start
    the run, the tag is checked again after it, and the published-versions check proves
    it), and the release job only stages. One compromised GitHub admin account can still
    stage a version but cannot make it live. Every release needs one more step.
  - Replace the GitHub approval with the npm approval: one approval step, but no
    platform enforces that approver and starter differ, the tag check after the approval
    and the check's approval rule lose their basis, and ADRs 0008 and 0009 need revising.
- **Who approves on npm.** The maintainer who started the release (each maintainer
  confirms once, and the starter knows best which release they started); the maintainer
  who approved in `npm-publish` (one person, two steps); or any maintainer (most
  flexible, weakest rule).
- **Published-versions check.** Leave its rules as they are and let the first staged
  release show how a staged and an approved version look on the registry; or add a state
  for staged versions now, without knowing how the registry shows them.
- **Test.** The next real release, a placeholder `0.0.3`; `npm stage publish --dry-run`
  in CI (never reaches the registry or an approval); or a separate test package in the
  scope (creates a public placeholder, needs its own trusted publisher and settings, and
  cannot be removed completely).
- **Order with hardware-backed signing keys** ([issue #14](https://github.com/wardedauth/warded/issues/14)):
  separately and this first, or together in one change and one test release.

## Recommendation

Keep both approvals and restrict the trusted publisher to staging; the maintainer who
started the release approves on npm, after checking the staged version against the
release run; leave the published-versions check unchanged and observe the first staged
release; test with the next real release, `0.0.3`; land this before and separately from
the hardware-backed signing keys.

## Decision

Proposed by Simon Kraus on 2026-12-02: the recommendation above, in full ("Ja, alle A",
relayed).

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- The publish job of `release.yml` runs `npm stage publish` and never `npm publish`; it
  needs npm 11.15.0 or newer. The trusted publisher of `@warded/core` allows staging only.
- Every release needs both maintainers twice: one starts it and approves it on npm, the
  other approves it in `npm-publish`. A version goes live only with an approval on npm
  under two-factor authentication.
- One compromised GitHub admin account can still stage a version; making it live needs a
  maintainer's npm account and its second factor. A maintainer's npm account stays able
  to publish directly with two-factor authentication, as before; the published-versions
  check still detects such a version.
- npm cannot enforce who approves; the runbook does, and every staged version that does
  not match a release run is rejected and handled as a security incident.
- The release run now ends before the npm approval, so a release stays in progress until
  its staged version is approved and proven, or rejected; only then does the next start.
- Open until the first staged release: whether the provenance stays attached after the
  approval, whether a staged version shows in the registry document before it, and which
  publish time the registry records. If the published-versions check fails on any of
  these, it is revised by a new decision.
- Open beyond it, because the test release only approves: whether a rejected version
  number can be staged again (it never is: a rejection ends the release, and the next one
  uses the next patch version), and whether a rejected stage leaves an entry in the
  registry; if it does, the check reports a removed version until it is pinned.
- Revisit when npm offers a rule on who may approve, or when the hardware-backed keys of
  issue #14 change how maintainers authenticate on npm.
