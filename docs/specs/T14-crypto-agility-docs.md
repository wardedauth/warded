# T14 — Record the crypto-agility decisions

Status: accepted (2026-12-03)

## Goal

Before 1.0, every algorithm that is implicit in the storage schema, a token format, or a
plugin contract becomes a major-version change later
([ADR 0004](../DECISIONS/0004-stability-policy.md)). Simon Kraus decided on 2026-12-03
how Warded makes its algorithms replaceable and which defaults it uses. This task writes
those decisions down in the public documents. It changes no code.

## Scope

- ADRs in `docs/DECISIONS/`:
  - a new ADR that supersedes ADR 0003: SHA-384 as the token hash, 256-bit session,
    reset, verification, and magic-link tokens (OTP codes exempt), and a versioned token
    format; ADR 0003 is marked `superseded`;
  - algorithm identifiers in stored data and token formats;
  - an algorithm policy for passkeys and JOSE with named profiles, CNSA profiles carrying
    a version in their name or the `unstable_` prefix;
  - encryption at rest with AES-256-GCM, one key per purpose, associated data, and a
    versioned envelope with a key ID;
  - ML-DSA through Web Crypto only, feature-detected, failing closed.
- `docs/security/threat-model.md`: the recording ("harvest now, decrypt later")
  adversary, transport guidance for deployers, the signature algorithms of the release
  path as a residual risk, and invariant 2 at 256 bits.
- `docs/quality/security-checklist.md`, sections 3 and 8: questions, red flags, and attack
  tests that match the ADRs.
- `README.md`: the design principle on database sessions links the new token ADR.

Out of scope: code, the password-hashing ADR that ADR 0002 announces, and any change to
the release signing keys.

## Acceptance criteria

All are checked by reading the diff.

- AC-1 (manual): a new ADR supersedes ADR 0003 with SHA-384, 256-bit tokens (OTP
  codes exempt), and a versioned token format; ADR 0003's status reads
  `superseded by` it, and the index lists both statuses.
- AC-2 (manual): ADRs record algorithm identifiers in stored data and token
  formats, and the algorithm policy for passkeys and JOSE, enforced at
  registration and at every verification, failing closed.
- AC-3 (manual): an ADR records AES-256-GCM encryption at rest with one key per
  purpose, associated data, and a versioned envelope carrying a key ID.
- AC-4 (manual): an ADR records ML-DSA through Web Crypto only, feature-detected,
  with a refusal to start when a policy needs it and the runtime lacks it; no new
  runtime dependency.
- AC-5 (manual): the threat model names the recording adversary, the transport
  guidance, the release-path signature algorithms as a residual risk, and
  invariant 2 at 256 bits.
- AC-6 (manual): checklist sections 3 and 8 match the ADRs and list their attack
  tests.
- AC-7 (manual): the diff changes only Markdown (under `docs/`, plus the link to
  the token ADR in `README.md`), and its public text names no private planning
  material.
