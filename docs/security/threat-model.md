# Threat model

Status: **draft**. This document is the reference for security reviews
(see [`docs/quality/security-checklist.md`](../quality/security-checklist.md)).
Update it whenever a feature adds an asset, an entry point or a trust boundary.

## 1. What we protect (assets)

| Asset | Why it matters |
|---|---|
| User credentials (passwords, passkeys, OAuth tokens) | Direct account takeover |
| Session tokens | Equivalent to being logged in |
| Password-reset, email-verification and magic-link tokens | Account takeover without the password |
| User identity data (email, profile) | Privacy, GDPR |
| Application secrets used by Warded (signing keys, OAuth client secrets) | Forging tokens for every user |
| Integrity of the published npm packages | Supply-chain compromise of every user |

## 2. Who attacks (adversaries)

- **Anonymous attacker on the internet:** credential stuffing, brute force,
  enumeration, CSRF, open redirects, token guessing.
- **Authenticated malicious user:** privilege escalation, accessing other users'
  sessions or data (IDOR), abusing account-linking.
- **Attacker with read access to the database** (backup leak, SQL injection in the app):
  must not be able to use stored tokens or recover passwords.
- **Malicious or compromised third-party plugin.**
- **Supply-chain attacker:** compromised dependency, compromised maintainer account,
  compromised CI.

Out of scope: attacker with code execution on the application server.

## 3. Trust boundaries

```
Browser / client  ──HTTP──▶  App + Warded core  ──▶  Database (via storage adapter)
                                   │
                                   ├──▶  OAuth / OIDC providers
                                   ├──▶  Email / SMS provider
                                   └──▶  Plugins (@warded/* and third-party)
```

Everything that crosses a boundary is untrusted until validated: request input,
provider responses (including ID tokens), database rows read back, plugin return values.

### Build and release

The release path is a trust boundary of its own: release tags, the CI runner, the npm
publishing credential, and the approval of a second maintainer. It is designed together
with the release workflow in [issue #2](https://github.com/wardedauth/warded/issues/2);
its diagram, the settings it depends on, and its invariants are added here with that
change. Until then no release is published from this repository.

Until then, and after it, the npm side holds these settings, checked by a maintainer
after every change to them and to the list of maintainers:

- the npm organization `warded` owns the scope `@warded` and its packages, starting with
  `@warded/core` (ADR 0006); its members, in every role and every team, are only the
  maintainers in `GOVERNANCE.md`, and the organization requires two-factor
  authentication for every member;
- any member can create a new package in the scope, and the publishing setting below
  exists only once a package does; so no maintainer holds an npm token that can write
  to `@warded` (no classic token, no granular token with write access), and a manual
  publish uses an interactive login with two-factor authentication that is logged out
  right after;
- every `@warded/*` package has publishing access "Require two-factor authentication and
  disallow tokens", set right after its first publish, so a leaked token cannot publish
  to an existing package;
- the only manual publish is `@warded/core` (`packages/warded`) at `0.0.1`, which exports
  only `VERSION` and `status`, built from a fresh clone of `main` and published once by a
  maintainer to reserve the name (`GOVERNANCE.md`, Releases); the publishing setting
  above can only be set after it;
- the unscoped name `warded` is not ours: npm refused it on 2026-11-30 as too similar
  to another package, a check the project does not control. Both READMEs name
  `@warded/core` as the only official name; a maintainer looks up `warded` on npm with
  every release and reports a package that pretends to be Warded to npm;
- no trusted publisher is configured for any `@warded` package until the release
  workflow (issue #2) is merged, so no workflow can publish with an OIDC token before
  its checks and the required code owner approval on `main` exist.

CI on pull requests runs untrusted code (dependencies, development tools, the change
itself) with read-only permissions and no secrets.

## 4. Core security invariants

These must hold in every release. Each needs at least one test that tries to break it.

1. Stored session, reset and verification tokens are only ever stored **hashed**.
2. Tokens are generated with Web Crypto (`crypto.getRandomValues`), at least 128 bits.
3. Secret comparisons are constant-time.
4. A failed check **denies** access (fail closed); errors never grant a session.
5. Sessions are rotated on login and privilege change, and fully invalidated on logout
   and password change.
6. Responses do not reveal whether an account exists (login, reset, sign-up).
7. Redirect targets are validated against an allowlist.
8. State-changing endpoints are protected against CSRF.
9. Rate limiting is on by default for credential and token endpoints.
10. Plugins cannot disable core invariants or read raw secrets.
11. Logs never contain passwords, tokens or full secrets.

## 5. Open questions

- [ ] Session storage defaults for edge runtimes without a database connection
- [ ] Key rotation strategy for signing keys
- [ ] Plugin permission model (capabilities vs. trust levels)
- [ ] Require an approving review from a code owner on `main` (at least for
      `.github/`) once both maintainers review regularly. This is a precondition for
      merging the release workflow (issue #2): its root of trust is a file on `main`.
