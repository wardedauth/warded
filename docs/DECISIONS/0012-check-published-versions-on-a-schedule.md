# 0012 — Check published versions against signed release tags on a schedule
Date: 2026-12-02 · Status: accepted

## Context

The threat model (section 3, Build and release) keeps a residual risk: a repository
admin can change the settings the release path depends on, and one compromised admin
account is enough to publish `@warded/core` without a signing key and without a second
maintainer. Such a version is found only afterwards. Until now a maintainer compares the
versions on npm with the signed tags on `main` and their release runs after every release
and once a month (`GOVERNANCE.md`, Releases); that depends on a person remembering it
([issue #11](https://github.com/wardedauth/warded/issues/11)).

## Problem

How is a published version proven, how often, and how is a version that cannot be
proven reported?

## Options

- **Reporting.** A failing workflow run (read-only token; GitHub mails the failure, for
  scheduled runs only to the user who last changed the schedule); or an automatically
  opened issue (needs `issues: write`, and a public issue could make an unfixed problem
  public, while unfixed vulnerabilities belong only in private advisories).
- **Proof per version.** The signed tag only (simplest, but a version built from another
  commit under a real tag name goes unnoticed); tag, npm provenance, and a successful
  release run; or all of these plus an approval in `npm-publish` by someone other than
  the person who started the run (finds the documented attack directly, where the
  environment's protection was removed).
- **Prevention instead of detection.** npm staged publishing, where a maintainer approves
  every staged version on npm with two-factor authentication; it changes `release.yml`
  and the trusted publisher.

## Recommendation

A failing run; proof by tag, provenance, run, and approval, with pinned exceptions for
what the release path cannot prove (`0.0.1`, published by hand, and versions removed from
the registry); a daily run, a run after every release run, and runs on demand, with a
read-only token; staged publishing as a separate question.

## Decision

Proposed by Simon Kraus on 2026-12-02: the recommendation above, in full; staged
publishing is tracked in [issue #17](https://github.com/wardedauth/warded/issues/17).

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- The workflow `published-versions.yml` checks every version of `@warded/core` daily,
  after every release run, and on demand, with `contents: read` and `actions: read` only.
- The monthly manual comparison ends. Instead, after every release the approver confirms
  that a check run after it lists the new version as proven, and once a month a
  maintainer confirms that the workflow is enabled and its last scheduled run passed:
  GitHub disables scheduled workflows in public repositories after 60 days without
  activity and notifies one user of a failed run, who can be the compromised account. In
  the worst case a finding is seen up to a month later.
- Every version the check cannot prove is a security incident; dist-tags may point only
  to proven versions, or to a version still pending right after its release.
- Pinned exceptions live in `scripts/published-versions.json`, code-owned, and change only
  with the agreement of all maintainers; retiring a signing key pins the versions it
  signed in the same pull request.
- The check fetches the repository itself from its fixed URL, so a maintainer's local
  clone cannot change its result.
- npm and GitHub responses are trusted as in the threat model; the Sigstore signature of
  the provenance is not verified.
- The approval rule cannot tell a maintainer from a second account an attacker controls,
  and GitHub's review history is per run, not per attempt; the audit log stays the check
  for both.
- A write permission for this workflow, or prevention through staged publishing, needs a
  new decision.
