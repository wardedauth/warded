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

```
Maintainer ──signed tag v*──▶  GitHub (main, tag ruleset, release)
                                   │
                                   ▼
                     release.yml, job "check" (no OIDC token)
                     tag check, signer changes, lint, typecheck, tests
                                   │
                                   ▼
                     job "build" (no OIDC token)
                     tag check, build, pack ──▶ tarball + SHA-256
                                   │
                                   ▼
                     job "publish" (environment npm-publish, second maintainer)
                     tarball check against the tag ──▶ OIDC token
                     ──▶ npm trusted publishing ──▶ npm registry
```

The root of trust for a release is `.github/allowed_signers` on `main`, changed only
through a pull request. The branch ruleset does not require an approving review yet, so
a maintainer account can merge a new key on its own; the merge is public, and the second
maintainer's approval of every release (invariant 15) is the check that remains: the
release run lists every change to the file since the last release, and the approver
confirms that all maintainers agreed to each.

Dependencies, development tools, third-party actions, and anything on a branch other
than `main` are untrusted. `release.yml` runs from the tagged commit, so its own checks
cannot stop a changed copy of the file; the repository and npm settings below carry
that part.

Settings the release depends on (checked by a maintainer after every change to them):

- tag ruleset: only repository admins create, move, or delete `v*` tags;
- branch ruleset on `main`: changes only through pull requests with green checks, no
  force pushes, no deletion;
- environment `npm-publish`: deployments only from `v*` tags, required reviewers are the
  maintainers, the person who started the run cannot approve it;
- npm: the trusted publisher of `warded` is `wardedauth/warded`, workflow `release.yml`,
  environment `npm-publish`; publishing requires two-factor authentication and refuses
  tokens.

## 4. Core security invariants

These must hold in every release. Each needs at least one test that tries to break it;
for 13 to 15 the evidence is the workflow file and the settings in section 3.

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
12. Only an annotated tag on `main`, signed by a key in `.github/allowed_signers` on
    `main` and equal to `v` plus the package version, starts a build for publishing
    (`scripts/verify-release-tag.sh`, attack tests in `scripts/test/`).
13. Code from dependencies and development tools never runs with the publishing
    credential: only the publish job holds the OIDC token, and it installs nothing from
    the repository. It runs only GitHub-owned actions pinned to a commit SHA
    (`actions/checkout`, `actions/download-artifact`, `actions/setup-node`) and the
    tarball check from the tagged commit.
14. The publish job publishes only a tarball named `warded-<version>.tgz` whose only
    manifest, `package/package.json`, says `warded` at the version of the release tag,
    read from the release event, and whose entries all lie under `package/`
    (`scripts/verify-release-tarball.sh`, attack tests in `scripts/test/`). The SHA-256
    protects only the handover between the jobs; tests and the build run in separate
    jobs, so less tooling touches the tarball.
15. No release is published without the approval of a maintainer other than the person
    who started it.

## 5. Open questions

- [ ] Session storage defaults for edge runtimes without a database connection
- [ ] Key rotation strategy for signing keys
- [ ] Plugin permission model (capabilities vs. trust levels)
- [ ] Require an approving review from a code owner on `main` (at least for
      `.github/` and `scripts/`) once both maintainers review regularly
