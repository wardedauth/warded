# 0018 — Algorithm policy for passkeys and JOSE

Date: 2026-12-03 · Status: accepted

## Context

Warded will verify signatures it does not create: passkey assertions (phase 2) and OIDC
ID tokens (phase 3). Warded offers the algorithms; the authenticator or the identity
provider picks one it supports.

- **Passkeys.** Authenticators commonly create ES256 (COSE −7), EdDSA (−8), or RS256
  (−257) credentials. The IANA COSE registry now marks the polymorphic −7, −35, −36, and
  −8 as deprecated in favour of fully specified identifiers such as ESP256 (−9), ESP384
  (−51), and Ed25519 (−19) (RFC 9864), while WebAuthn Level 3 still requires user agents
  to handle −7, −257, and −8. ML-DSA-44, -65, and -87 are registered for COSE (−48, −49,
  −50) and JOSE; we know of no authenticator that creates ML-DSA credentials yet.
- **JOSE.** Identity providers choose their signing algorithm; RS256 is the common
  default.
- **CNSA.** The NSA's suites name what some deployers must accept. CNSA 1.0: ECDSA P-384,
  RSA of at least 3072 bits, SHA-384. CNSA 2.0: ML-DSA-87. CNSA 1.0 only sets sizes; a
  cryptographically relevant quantum computer breaks it like every classical signature.

A fixed list in core could change only in a major after 1.0
([ADR 0004](0004-stability-policy.md)).

## Problem

How do deployers choose the signature algorithms Warded accepts, and how does that choice
stay stable while the CNSA suites and authenticator support still move?

## Options

- **Policy with named profiles.** One option, with profiles for the default and for the
  CNSA suites, and custom lists. Deployers need not read CNSA themselves; a profile name
  becomes a public promise.
- **Allow-lists only.** Same enforcement, no profiles; every deployer writes and keeps up
  their own list.
- **Fixed list in core.** No configuration; every later change is breaking.

## Recommendation

A policy with named profiles, with the CNSA profiles under names that can be revised
without breaking.

## Decision

Proposed by Simon Kraus on 2026-12-03: the recommendation above.

- One policy option sets the signature algorithms Warded accepts for WebAuthn (offered in
  `pubKeyCredParams`, in preference order) and for every JOSE signature it verifies.
- Profiles (JOSE uses the same algorithms under their JOSE names):
  - `default`: ES256 (−7), EdDSA (−8), and RS256 (−257), and the fully specified ESP256
    (−9) and Ed25519 (−19);
  - a CNSA 1.0 profile: ECDSA P-384 (ES384 −35, ESP384 −51) and RSA of at least 3072 bits
    with SHA-384;
  - a CNSA 2.0 profile: ML-DSA-87 (−50) only;
  - a custom list.
  An entry names the algorithm and the key it needs: key type, curve, or minimum RSA
  modulus. ES384 (−35), for example, admits only a P-384 key.
- A profile's name never changes its meaning. A CNSA profile carries a version in its
  name (for example `cnsa2-2026`) or the `unstable_` prefix that ADR 0004 reserves for
  experimental surface.
- The policy is enforced at registration and at every assertion or token check, on the
  algorithm and on the key's parameters. A credential whose stored `alg` or key the policy
  does not accept is refused, unless an explicit grace setting admits it. The grace
  setting names its entries in the same form as profile entries, the cut-off date of the
  policy change, and the date it ends. Until that end, it admits only a credential that
  matches one of its entries and whose stored registration time
  ([ADR 0017](0017-algorithm-identifiers-in-stored-data.md)) precedes the cut-off; a
  credential without a registration time is refused, and nothing else is admitted.
- A JOSE signature is verified with an algorithm the policy accepts and the key is bound
  to; a header `alg` that differs, or `none`, is rejected. Every failure denies.
- A policy that names an algorithm the runtime cannot verify refuses to start
  ([ADR 0020](0020-ml-dsa-through-web-crypto-only.md)).

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- The policy option, the profile names, and the grace setting are public API. Which
  profiles take a version and which the `unstable_` prefix is fixed with that API.
- The default keeps today's authenticators working. The CNSA 2.0 profile lets nobody
  register until authenticators and identity providers ship ML-DSA.
- The policy does not make Warded post-quantum: passkey public keys stored today become
  forgeable once a cryptographically relevant quantum computer exists. The answer then
  is re-enrolment, which the grace setting lets a deployer schedule.
- Password hashing is not part of this policy; its algorithm is recorded in the PHC
  string ([ADR 0017](0017-algorithm-identifiers-in-stored-data.md)).
- Revisit when authenticators or identity providers ship ML-DSA, or when a CNSA suite
  changes.
