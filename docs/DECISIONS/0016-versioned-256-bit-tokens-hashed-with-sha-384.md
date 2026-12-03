# 0016 — Database sessions with versioned 256-bit tokens hashed with SHA-384

Date: 2026-12-03 · Status: accepted

## Context

[ADR 0003](0003-database-sessions.md) chose server-side sessions with opaque random tokens
of at least 128 bits and stored only their SHA-256 hash. Reset, email-verification, and
magic-link tokens follow the same rules (threat model, invariants 1 and 2).

Two things weigh on that choice now:

- **Quantum search.** Grover's algorithm searches a space of size N in about √N steps. An
  attacker with a leaked table of token hashes and a cryptographically relevant quantum
  computer would need about 2^64 steps for a 128-bit token, whichever hash is used: the
  security of a hashed random token comes from its length, not from the hash.
- **CNSA.** The NSA's Commercial National Security Algorithm Suite 2.0 requires SHA-384
  or SHA-512 and a 256-bit symmetric level. Deployers in regulated sectors adopt it; an
  auth library that stores SHA-256 does not meet it.

After 1.0, the hash, the token length, and the token format are documented behaviour and
part of the database schema ([ADR 0004](0004-stability-policy.md)). Today they cost an
edit; later they cost a major version.

## Problem

Which hash and token length should Warded use, and how does a later change to either stay
additive?

## Options

- **Hash.** Keep SHA-256; SHA-384 by default; or SHA-256 by default with SHA-384
  selectable. SHA-384 alone buys compliance, not security; it costs 16 bytes per stored
  hash and no measurable time. A selectable hash is one more option for deployers to get
  right.
- **Length.** At least 128 bits (22 base64url characters), classically sound and far
  beyond online guessing; or 256 bits (43 characters), which keeps 128-bit security
  against quantum search on a leaked hash table and matches CNSA's symmetric level.
- **Format.** Unversioned, where every future change of hash or length is a breaking
  change; or a version prefix in the token plus a hash version stored with the hash, so
  lookup knows which hash to compute without trying several.

## Recommendation

SHA-384, 256-bit tokens, and a versioned token format.

## Decision

Proposed by Simon Kraus on 2026-12-03: the recommendation above. This supersedes
ADR 0003 and restates all of it:

- Sessions are stored server-side. The client receives an opaque random token in an
  `HttpOnly`, `Secure`, `SameSite=Lax` cookie.
- Session, reset, email-verification, and magic-link tokens carry 256 bits from
  `crypto.getRandomValues`. Short OTP codes are exempt and rate limited.
- A token starts with a short version prefix (for example `wd1_`) that names its format
  and, with it, the hash used for storage.
- The database stores only the SHA-384 hash of the token and the hash version, never the
  token itself.
- A lookup reads the prefix, rejects a missing or unknown version, hashes the token with
  that version's hash, and compares against the stored hash. A stored hash version that
  differs from the token's version is rejected. Every failure denies.
- Sessions have an absolute and an idle timeout and are rotated on login and on privilege
  change.
- Storage goes through a small typed adapter interface; the schema belongs to the
  application and is documented, not hidden.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- The consequences of ADR 0003 hold: logout, "log out everywhere", and password change
  revoke sessions at once, and a database leak yields no usable token.
- Each stored hash grows by 16 bytes and each token by about 21 characters in cookies and
  links.
- The prefix is visible to clients and becomes documented behaviour. Its spelling is fixed
  with the first token code, before any release contains it.
- A later change of hash or length adds a version; tokens of an older version keep
  working until they expire or the version is retired, which follows ADR 0004.
- Threat model invariant 2 and section 3 of the security checklist name 256 bits and
  SHA-384. Algorithm identifiers in other stored data follow
  [ADR 0017](0017-algorithm-identifiers-in-stored-data.md).
