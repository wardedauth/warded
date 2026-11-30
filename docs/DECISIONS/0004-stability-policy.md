# 0004 — Stability policy

Date: 2026-11-30 · Status: accepted

## Context

The most common complaint about existing auth libraries is that minor releases break
applications. Our core promise is "updates that don't break anything".

## Decision

After 1.0.0:

- Strict semantic versioning. Minor and patch releases never change public types,
  documented behavior, the database schema or plugin contracts in a breaking way.
- Schema changes in minors are additive only and ship with a migration.
- Deprecations are announced at least one minor release before removal, and removal
  happens only in a major.
- The previous major receives security fixes for at least 12 months after a new major.
- The public API surface is tracked with an API report in CI; unexpected changes fail
  the build.

Before 1.0.0, breaking changes are allowed but are always listed in the release notes.

## Consequences

Features land more slowly. Experimental APIs must be clearly marked and live outside
the stable surface (for example under an `unstable_` prefix or in a separate package).
