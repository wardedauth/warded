# 0006 — Publish the core package as @warded/core
Date: 2026-11-30 · Status: accepted

## Context

The core package was meant to be published as `warded`. npm refused the first publish
of `warded@0.0.1`: its protection against typosquatting considers the unscoped name too
similar to an existing package. Scoped names are not subject to that check. The npm
organization `warded` belongs to the project, and plugins were planned as `@warded/*`
from the start.

## Problem

Which name do users install the core under?

## Options

- **`@warded/core`.** Scoped under the project's organization, so owners and publishing
  rules are managed by the organization, not by one account. Matches the plugin names.
  Slightly longer to type.
- **`wardedauth`.** Matches the GitHub organization and the domain, unscoped. It may hit
  the same similarity check, which shows only at publish time, and it breaks the
  `@warded/*` pattern.
- **Ask npm support for `warded`.** The preferred name, but the outcome and the time are
  uncertain.

## Recommendation

`@warded/core`.

## Decision

Accepted by the maintainers: the core package is published as `@warded/core`. The source
stays in `packages/warded`.

## Consequences

- Users install `@warded/core`; plugins and adapters keep the `@warded/` prefix.
- The unscoped name `warded` is not ours. npm's similarity check refused it on
  2026-11-30, but the project does not control that check, so it may not keep others
  from registering the name later. The README and the package README say that
  `@warded/core` is the only official name; the threat model (section 3) says how the
  unscoped name is checked.
- Documents that name the package refer to `@warded/core` and the scope `@warded`.
