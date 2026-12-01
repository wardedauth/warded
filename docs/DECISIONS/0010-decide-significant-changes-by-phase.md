# 0010 — Decide significant changes by project phase
Date: 2026-12-01 · Status: proposed

## Context

[GOVERNANCE.md](../../GOVERNANCE.md) sends every significant change (public API, storage
interface, database schema, plugin contracts, security behavior, cryptography, the
governance itself) through a request for comments: a pull request with an ADR in status
`proposed` that stays open for comment for at least 7 days.

The comment period protects people who depend on the project: users and contributors
get a guaranteed window to object before a decision binds them. Warded is pre-alpha
today. No release contains authentication code, nobody depends on its API, and the two
maintainers are the only people taking part in decisions. In this phase almost every
change is significant, because the public API, the storage interface, and the schema are
being designed for the first time. A week of waiting per decision slows that design down
without protecting anyone. Before 1.0, breaking changes are allowed anyway
([ADR 0004](0004-stability-policy.md)), so an early decision can be revised by a later one.

## Problem

How are significant changes accepted while the project is still being shaped, and how
does that change once people start to rely on it?

## Options

- **A. Process by project phase.** Before the first beta, a significant change is
  accepted when all maintainers approve it in the pull request, with no minimum comment
  period; the ADR is merged as `accepted`. From the first beta on, the current RFC
  process applies unchanged (ADR `proposed`, at least 7 days, consensus).
  Pros: fast decisions while the design changes most and nobody outside depends on it;
  the full process exactly when users start to rely on the project. Cons: before the
  first beta, people outside the maintainers have no guaranteed window to comment before
  a merge; the phase boundary has to be defined so that nobody can argue about it.
- **B. A shorter fixed period for every phase, for example 48 hours.** Pros: one rule,
  and still a guaranteed window. Cons: every early decision still waits; once users
  depend on the project, 48 hours is short for a change to security behavior or
  cryptography, so the period would need to change again later.
- **C. Keep 7 days.** Pros: no change; the widest window for comments. Cons: every
  pre-alpha decision waits a week while the maintainers who agree wait for comments
  that rarely come in this phase.

The phase boundary needs a definition that anyone can check in the repository:

- **The exported `status` (recommended).** The project is before its first beta while
  the `status` that `@warded/core` exports on `main` (in `packages/warded/src/index.ts`)
  is `pre-alpha` or `alpha`. It lives in the repository, a test covers it, and the
  README files describe the same status. Anyone can check it at any commit with git.
- **A version threshold.** For example, the first published version with a `beta`
  prerelease tag, or `1.0.0`. Versions are published outside the repository, no release
  workflow exists yet, and the prerelease naming is not decided, so the boundary would
  depend on choices that are still open.

## Recommendation

Option A, with the boundary defined by the exported `status`:

- Before the first beta, a significant change is accepted when all maintainers approve
  it in the pull request; a maintainer who opened the pull request approves by opening
  it. There is no minimum comment period, and the ADR is merged with status `accepted`.
  Without the approval of all maintainers, the change goes through the RFC process.
- From the first beta on, the RFC process applies: ADR `proposed`, open for comment for
  at least 7 days, decided by consensus or, when consensus fails, by a simple majority
  of maintainers.
- The first merge to `main` that sets `status` to a value other than `pre-alpha` or
  `alpha` starts the beta phase for good, even if the value changes back later. The
  phase at the time a pull request is merged decides which process applies to it.
- Changes to the governance keep needing the agreement of all maintainers, in both
  phases.

## Decision

Proposed by Simon Kraus on 2026-12-01: the recommendation above.

This ADR changes the governance, so it is open for comment for at least 7 days and
needs the agreement of all maintainers, as [GOVERNANCE.md](../../GOVERNANCE.md) requires
today.

## Consequences

- Before the first beta, a significant change can be merged as soon as all maintainers
  approve it. Others may see it only after the merge; they can still propose a new ADR
  that supersedes it.
- An ADR merged before the first beta says in its Decision section that all maintainers
  approved it in the pull request, without a comment period.
- [ADR 0001](0001-record-architecture-decisions.md) says that a new ADR starts as
  `proposed`. Before the first beta, an ADR is merged as `accepted` directly. ADR 0001
  is not rewritten; this ADR refines it for that phase.
- With two maintainers, "all maintainers" means both; the bar rises with every new
  maintainer.
- The merge that moves `status` past `alpha` ends the fast path for good. From then on,
  every significant change waits at least 7 days.
- Revisit when the project reaches its first beta, or if the fast path lets a decision
  through that outside contributors would have stopped.
