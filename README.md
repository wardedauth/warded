<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/wardedauth/warded/main/.github/assets/warded-lockup-dark.svg"><img src="https://raw.githubusercontent.com/wardedauth/warded/main/.github/assets/warded-lockup-light.svg" alt="Warded" height="56"></picture></p>

<p align="center">Secure, stable authentication for TypeScript</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@warded/core"><img src="https://img.shields.io/npm/v/@warded/core" alt="npm version"></a>
  <a href="https://github.com/wardedauth/warded/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/wardedauth/warded/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/wardedauth/warded/blob/main/LICENSE"><img src="https://img.shields.io/github/license/wardedauth/warded" alt="License"></a>
</p>

> [!WARNING]
> Warded is in early development. There is no usable release yet, and nothing here is
> ready for production. The `@warded/core` package on npm only reserves the name.
>
> The only official npm name is `@warded/core`, with plugins under `@warded/*`. The
> unscoped `warded` on npm is not part of this project.

## Why Warded

Authentication is the part of an application that must never break and never leak.
Warded is built around three promises:

- **Stable.** Semantic versioning is a contract. After 1.0, minor and patch releases do
  not break your app, your database schema, or your plugins. Breaking changes ship only
  in a new major, with a migration guide and security fixes for the previous major for
  at least 12 months ([ADR 0004](docs/DECISIONS/0004-stability-policy.md)).
- **Secure by default.** Every feature is checked against
  [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/)
  and our [security checklist](docs/quality/security-checklist.md). Every
  security-relevant change comes with a test that attacks it. Releases will be built and
  published only by CI, with npm provenance.
- **Independent.** Community-governed under the Apache License 2.0, with no single
  vendor behind it ([GOVERNANCE.md](GOVERNANCE.md)).

## Design principles

- **Web standards only.** The core uses the Fetch API and Web Crypto, so it runs on
  Node.js, Bun, Deno, and edge runtimes
  ([ADR 0002](docs/DECISIONS/0002-web-standards-runtime.md)).
- **Database sessions with hashed tokens.** No long-lived JWTs by default; sessions can
  be revoked at once, and a database leak yields no usable tokens
  ([ADR 0016](docs/DECISIONS/0016-versioned-256-bit-tokens-hashed-with-sha-384.md)).
- **Your schema stays yours.** A small, typed storage interface, documented instead of
  hidden.
- **Plugins cannot weaken the core.** Plugins are namespaced (`@warded/*`) and versioned
  on their own.

All decisions are recorded in [`docs/DECISIONS`](docs/DECISIONS). The
[threat model](docs/security/threat-model.md) lists what Warded protects and the
invariants every release must keep.

## Roadmap

| Phase | Scope | Exit criterion |
|---|---|---|
| 1. Foundations | license, governance, decision process, threat model | public threat model and review process |
| 2. Prototype | sessions, email and password, passkeys, one database adapter, conformance tests for the storage interface, an extension point that lets a plugin turn a sign-in from another auth library into a warded session (switching without signing users out) | public architecture review |
| 3. Beta | OAuth and OIDC sign-in, TOTP, organizations, more adapters and framework integrations | external security audit without critical findings; OpenID conformance tests pass |
| 4. 1.0 | stable API under the stability policy | — |

## Security

Please do **not** open public issues for vulnerabilities. See [SECURITY.md](SECURITY.md)
for how to report them privately.

## Contributing

Contributions are welcome once the core API settles. Read
[CONTRIBUTING.md](CONTRIBUTING.md) first: every commit needs a DCO sign-off. Questions go
to [SUPPORT.md](SUPPORT.md). Everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md).

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE).

The Warded name and logo are trademarks and are not covered by the license.
