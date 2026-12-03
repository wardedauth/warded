# 0020 — ML-DSA through Web Crypto only

Date: 2026-12-03 · Status: accepted

## Context

A CNSA 2.0 policy ([ADR 0018](0018-algorithm-policy-for-passkeys-and-jose.md)) needs
ML-DSA-87 to verify passkey assertions and ID tokens. Warded verifies these signatures;
it creates none. It does no key exchange either: post-quantum key exchange (ML-KEM)
belongs to TLS, which the deployer runs.

Core uses only Web Crypto ([ADR 0002](0002-web-standards-runtime.md)), and a new runtime
dependency of a published package needs its own decision. Runtime support today:

- Node.js has ML-DSA-44, -65, and -87 and ML-KEM in `crypto.subtle` since 24.7.0, in a
  section marked as active development, with OpenSSL 3.5 or later. Node 22 does not
  have them, and CI runs Node 22, 24, and 26.
- Cloudflare Workers added both to Web Crypto. Other runtimes are not checked yet.
- The Web Crypto algorithms come from a community draft, not a W3C Recommendation, so
  names and methods may still change.

## Problem

How does Warded verify ML-DSA signatures on runtimes that have it, and what happens on
runtimes that do not?

## Options

- **Web Crypto only, feature-detected.** Costs nothing now and covers Node 24.7 and
  later; Node 22 and unchecked runtimes have no ML-DSA.
- **A pure-JavaScript fallback** for runtimes without it. A new runtime dependency with
  its own audit question, against the intent of ADR 0002.
- **An optional adapter package** that brings the fallback only to those who install it.
  Closes the gap for them, with the same dependency risk, for a feature nobody can use
  until authenticators and identity providers ship ML-DSA.

## Recommendation

Web Crypto only, feature-detected, failing closed.

## Decision

Proposed by Simon Kraus on 2026-12-03: the recommendation above.

- Warded verifies ML-DSA signatures only through the runtime's Web Crypto. It adds no
  runtime dependency for post-quantum algorithms and implements no ML-KEM.
- At startup, Warded checks that the runtime's Web Crypto can verify every algorithm the
  configured policy accepts. If it cannot, Warded refuses to start; it never drops an
  algorithm from the policy silently.
- CI tests ML-DSA verification on Node 24 and 26 and the refusal to start on Node 22.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- Deployers who need ML-DSA run Node 24.7 or later, or another runtime whose Web Crypto
  has it.
- Changes to the draft's names or methods show up as failing CI tests, not as silent
  behaviour changes.
- Node 22 tests only the refusal path, until Node 22 leaves CI at its end of life.
- Revisit the fallback or the adapter package when a deployer needs ML-DSA on a runtime
  that lacks it.
