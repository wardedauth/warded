# 0019 — Encrypt secrets at rest with AES-256-GCM

Date: 2026-12-03 · Status: accepted

## Context

Some secrets cannot be stored as a hash because Warded must read them back: TOTP secrets
and OAuth access and refresh tokens (phase 3). They are encrypted at rest so that an
attacker with read access to the database cannot use them. Section 8 of the security
checklist already asks for one key per use. Core uses only Web Crypto
([ADR 0002](0002-web-standards-runtime.md)).

The algorithm, the ciphertext format, and the key handling become part of the storage
contract, which after 1.0 changes only in a major
([ADR 0004](0004-stability-policy.md)).

## Problem

Which cipher does Warded use for secrets at rest, and how are keys and formats replaced
without a schema change?

## Options

- **AES-256-GCM.** In Web Crypto on every runtime ADR 0002 targets, approved by CNSA 1.0
  and 2.0, and with a 256-bit key it keeps a wide margin against quantum search.
- **AES-128-GCM.** Also in Web Crypto; quantum search leaves a 64-bit margin, and CNSA
  does not approve it.
- **ChaCha20-Poly1305.** Not in Web Crypto on Node 22 and experimental on later versions;
  not in CNSA.

## Recommendation

AES-256-GCM, one key per purpose, associated data, and a versioned envelope with a key ID.

## Decision

Proposed by Simon Kraus on 2026-12-03: the recommendation above.

- Secrets at rest are encrypted with AES-256-GCM through Web Crypto, with a fresh random
  96-bit IV for every encryption.
- Each purpose (TOTP secrets, OAuth tokens, and any later one) has its own key.
- The associated data binds a ciphertext to its purpose and to the row it belongs to, so a
  ciphertext copied to another row or purpose fails to decrypt.
- A ciphertext is stored as a versioned envelope that names the format version, the key
  ID, the IV, and the ciphertext with its tag, in the shape
  `v1.<keyId>.<iv>.<ciphertext>`.
- Decryption takes the key by the envelope's key ID. An unknown version, an unknown key
  ID, or a failed authentication denies; there is no fallback to plain text.
- New encryptions use the purpose's current key. Earlier keys stay available for
  decryption until their ciphertexts are re-encrypted.
- Keys stay with the deployer (environment or a key-management adapter); Warded never
  stores a key next to the data it protects.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- The envelope and its key ID are part of the storage contract
  ([ADR 0017](0017-algorithm-identifiers-in-stored-data.md)). Keys rotate, and a later
  cipher arrives as a new envelope version, without a schema change.
- Random 96-bit IVs limit one key to about 2^32 encryptions. Re-encrypting OAuth tokens
  on every refresh can reach that in a large deployment, so keys rotate before it; key
  rotation resets the count, and the documentation must say when to rotate.
- Deployers must provide and keep one key per purpose; the documentation must say how to
  generate, rotate, and retire them.
- Revisit if Web Crypto gains a cipher that CNSA approves and that removes the IV limit,
  or if a runtime ADR 0002 targets lacks AES-256-GCM.
