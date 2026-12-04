# 0017 — Algorithm identifiers in stored data and token formats

Date: 2026-12-03 · Status: accepted

## Context

Warded stores values that an algorithm produced and that a later check must verify:
token hashes, password hashes, passkey public keys, and, from phase 3, encrypted TOTP
secrets and OAuth tokens. Algorithms age: the NSA's CNSA 2.0 suite asks to move signatures
to ML-DSA and hashes to SHA-384 or SHA-512, and a cryptographically relevant quantum
computer would break every classical signature algorithm in use for passkeys today.

When a field holds only the output and the algorithm is fixed in code, changing the
algorithm is a schema migration. After 1.0 that is allowed only in a major
([ADR 0004](0004-stability-policy.md)).

## Problem

How does Warded record which algorithm produced a stored value, so that a new algorithm
can arrive in a minor release as an additive change?

## Options

- **Explicit everywhere.** Passkeys store the COSE `alg` next to the public key, tokens
  carry a version prefix and a stored hash version, password hashes are PHC strings, and
  ciphertexts carry a versioned envelope. Costs a few bytes per row and one dispatch per
  verification; it is the only option that keeps every later algorithm change additive.
- **Implicit.** One algorithm per field, fixed in code. Simplest; every later algorithm
  change is a breaking change.
- **Mixed.** PHC strings and COSE `alg` only, which are nearly free; token hashes stay
  the one place that needs a major to change.

## Recommendation

Explicit everywhere.

## Decision

Proposed by Simon Kraus on 2026-12-03: the recommendation above.

- Every stored value that an algorithm produced carries an identifier of that algorithm
  and its parameters:
  - passkeys: the COSE `alg` integer, stored next to the COSE public key at registration;
  - tokens: the version prefix and the stored hash version of
    [ADR 0016](0016-versioned-256-bit-tokens-hashed-with-sha-384.md);
  - password hashes: PHC strings (`$argon2id$v=19$m=…,t=…,p=…$<salt>$<hash>`); when the
    configured algorithm or parameters differ from the stored string, the password is
    re-hashed after the next successful sign-in. The accepted PHC algorithms and the
    bounds of their parameters, salt length, and output length are constants in code,
    not configuration; the password-hashing ADR sets their values, and Warded verifies
    no password hash before it does. A string with another algorithm or outside those
    bounds is rejected, and the attack test for it uses a named value outside each
    bound;
  - ciphertexts: the versioned envelope with a key ID of
    [ADR 0019](0019-encrypt-secrets-at-rest-with-aes-256-gcm.md).
- Every stored credential also carries its registration time, which core sets when it
  stores the credential (for an imported one, the time of the import); neither a plugin
  nor an importer sets it. The grace setting of ADR 0018 depends on it.
- A check takes the algorithm from the stored identifier, never from the request, and
  maps it to an implementation through a fixed list in code. An identifier that is
  unknown, or not accepted by the active policy
  ([ADR 0018](0018-algorithm-policy-for-passkeys-and-jose.md)), is rejected; it is never
  verified with a default algorithm instead.
- The storage interface and the plugin contract carry these fields. A plugin that stores
  credentials or secrets stores their algorithm identifiers the same way.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- A new algorithm is a new identifier: old rows keep working, new rows use the new one,
  and no schema change is needed. Retiring an identifier changes documented behaviour
  and follows ADR 0004.
- PHC strings let password hashes imported from another library live next to Warded's
  own, and leave room for a FIPS-oriented password-hashing plug-in without a contract
  change. The password-hashing default itself stays with the ADR that
  [ADR 0002](0002-web-standards-runtime.md) announces.
- Each row grows by a few bytes, and each verification dispatches once on the identifier.
- An identifier is data read back from storage: it is validated like any other row and
  never widens what the policy accepts.
