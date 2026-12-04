# 0003 — Database sessions with hashed tokens

Date: 2026-11-30 · Status: superseded by [0016](0016-versioned-256-bit-tokens-hashed-with-sha-384.md)

## Context

Stateless JWT sessions cannot be revoked before they expire, and leaked signing keys
compromise every user. Most applications already have a database.

## Decision

- Sessions are stored server-side. The client receives an opaque random token
  (at least 128 bits, Web Crypto) in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie.
- The database stores only a hash (SHA-256) of the token, never the token itself.
- Lookups hash the presented token and compare against the stored hash.
- Sessions have an absolute and an idle timeout and are rotated on login and on
  privilege change.
- Storage goes through a small typed adapter interface; the schema belongs to the
  application and is documented, not hidden.

## Consequences

- Logout, "log out everywhere" and password change revoke sessions immediately.
- A database leak does not yield usable session tokens.
- Edge deployments without a database need a compatible key-value adapter.
