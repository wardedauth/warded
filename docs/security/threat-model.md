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
publishing credential, and the approval of a second maintainer. The runbook is in
`GOVERNANCE.md` (Releases); the workflow is
[`.github/workflows/release.yml`](../../.github/workflows/release.yml).

```
Maintainer ──signed tag vX.Y.Z on main, GitHub release──▶  GitHub (tag ruleset)
                                   │
                                   ▼
                     job "check" (no OIDC token)
                     tag check, release-change listing, lint, typecheck, tests
                                   │
                                   ▼
                     job "build" (no OIDC token)
                     tag check, frozen install, build, pack ──▶ tarball + SHA-256
                                   │
                                   ▼
                     job "publish" (environment npm-publish, waits for a second
                     maintainer; installs nothing; GitHub-owned actions only)
                     tag check again, tarball check against the tag ──▶ OIDC token
                     ──▶ npm trusted publishing (provenance) ──▶ npm registry
```

**Trusted:** `.github/allowed_signers` on `main`, the root of trust, changed only through
a pull request with a code owner's approval (ADR 0007); the signers' private keys;
GitHub (runners, rulesets, environments) and the npm registry; the GitHub-owned actions,
pinned to the commit their upstream tag names.

**Untrusted:** the tag name (outside input, passed only through an environment variable,
quoted); dependencies, development tools, and the third-party action that sets up pnpm
(check and build jobs only); anything not on `main`; the build job's outputs, which the
publish job checks against the tag from the release event.

**Not checked:** the package contents. The tarball check proves name, version, and
archive form, not what `dist/` holds; the contents are trusted to the build job's frozen
lockfile, so a compromised development tool there could change them unnoticed.

`release.yml` runs from the tagged commit, so its own checks cannot stop a changed copy
on a tag outside `main`. The settings below carry that part: only the environment
`npm-publish` can publish, and its approver checks that the tag is on `main`.

Settings the release depends on, checked by a maintainer after every change to them and
by the approver of every release:

- tag ruleset: only repository admins create, move, or delete `v*` tags;
- branch ruleset on `main`: changes only through pull requests with green checks, an
  approving code-owner review for the paths in `.github/CODEOWNERS`, given after the
  last push; no force pushes, no deletion, an empty bypass list;
- environment `npm-publish`: the maintainers are the required reviewers, the person who
  started the run cannot approve it, administrators cannot bypass it, and only `v*` tags
  can deploy to it;
- npm: the trusted publisher of `@warded/core` is `wardedauth/warded`, workflow
  `release.yml`, environment `npm-publish`, set only after the environment is
  protected; no other trusted publisher exists for any `@warded` package.

Remaining risk: a repository admin can change these settings, and one compromised admin
account is enough to publish without a signing key and without a second maintainer: it
pushes a `v*` tag on a commit outside `main` whose `release.yml` skips the checks,
removes the protection of `npm-publish`, and publishes a release. The trusted publisher
still matches, because npm checks only the repository, the workflow file name, and the
environment name. No approver sees that run, so nothing stops it; it is found
afterwards: each settings change is in the organization's audit log, and after every
release and once a month a maintainer compares the versions of `@warded/core` on npm
with the signed tags on `main` and their release runs (the provenance names the run).

Release invariants (attack tests in `scripts/test/`; `release-workflow.test.ts` reads
`release.yml` and covers 2 and 3; the first release shows the whole path):

1. Only a published release starts the workflow. Every job, and the publish job again
   after the approval, accepts only an annotated `vX.Y.Z` tag on `main`, SSH-signed by a
   key in `.github/allowed_signers` on `main`, whose commit is checked out and whose
   package version equals the tag (`verify-release-tag.test.ts`).
2. Nothing is installed or built before the tag check passes.
3. Only the publish job has an OIDC token. It installs nothing and runs only GitHub-owned
   actions pinned to a commit SHA; no job holds an npm token or another secret.
4. The publish job publishes only a tarball that holds `@warded/core` at the version of
   the tag, in the plain archive form `npm pack` writes, with the handed-over hash
   (`verify-release-tarball.test.ts`).
5. The approver sees every change to the release files in the full history of `main`
   (`list-release-changes.test.ts`) and is never the person who started the run or
   signed the tag.

The npm side holds these settings, checked by a maintainer after every change to them
and to the list of maintainers:

- the npm organization `warded` owns the scope `@warded` and its packages, starting with
  `@warded/core` (ADR 0006); its members, in every role and every team, are only the
  maintainers in `GOVERNANCE.md`, and the organization requires two-factor
  authentication for every member;
- any member can create a new package in the scope, and the publishing setting below
  exists only once a package does; so no maintainer holds an npm token that can write
  to `@warded` (no classic token, no granular token with write access), and a manual
  publish uses an interactive login with two-factor authentication that is logged out
  right after; npm shows a member's tokens only to that member, so each maintainer
  checks their own with `npm token list` after every login and when the list of
  maintainers changes;
- every `@warded/*` package has publishing access "Require two-factor authentication and
  disallow tokens", set right after its first publish, so a leaked token cannot publish
  to an existing package;
- the only manual publish is `@warded/core` (`packages/warded`) at `0.0.1`, which exports
  only `VERSION` and `status`, built from a fresh clone of `main` and published once by a
  maintainer to reserve the name (`GOVERNANCE.md`, Releases); the publishing setting
  above can only be set after it;
- the unscoped name `warded` is not ours: npm refused it on 2026-11-30 as too similar
  to another package, a check the project does not control. Both READMEs name
  `@warded/core` as the only official name; once a month and with every release, a
  maintainer looks up `warded` and the packages in the scope `@warded` on npm and
  reports a package that pretends to be Warded to npm.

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
- [x] Require an approving review from a code owner on `main`: settled by ADR 0007.
      The branch ruleset requires it for the release- and security-critical paths in
      `.github/CODEOWNERS`, set before the release workflow was merged.
