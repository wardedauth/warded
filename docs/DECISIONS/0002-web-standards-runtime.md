# 0002 — Build on web standards only

Date: 2026-11-30 · Status: accepted

## Context

Applications run on Node.js, Bun, Deno and edge runtimes. Libraries that depend on
Node-specific APIs (`node:crypto`, `Buffer`, `http`) lock users in or need polyfills.

## Decision

The core uses only web-standard APIs: `Request`/`Response` (Fetch API), Web Crypto
(`crypto.subtle`, `crypto.getRandomValues`), `TextEncoder`/`TextDecoder`, `URL`.
Runtime-specific code lives in adapters (`@warded/node`, framework adapters).

## Consequences

- Core works on every modern runtime without polyfills.
- Some algorithms are unavailable in Web Crypto (e.g. Argon2, scrypt). Password hashing
  is therefore pluggable; the default and its parameters get their own ADR.
- CI must test on more than one runtime before 1.0.
