# Threat model

Status: **draft**. This document is the reference for security reviews
(see [`docs/quality/security-checklist.md`](../quality/security-checklist.md)).
Update it whenever a feature adds an asset, an entry point or a trust boundary.

## 1. What we protect (assets)

| Asset | Why it matters |
|---|---|
| User credentials (passwords, passkeys, OAuth tokens, TOTP secrets) | Direct account takeover |
| Session tokens | Equivalent to being logged in |
| Password-reset, email-verification and magic-link tokens | Account takeover without the password |
| User identity data (email, profile) | Privacy, GDPR |
| Application secrets used by Warded (signing keys, encryption keys for secrets at rest, OAuth client secrets) | Forging tokens for every user |
| Integrity of the published npm packages | Supply-chain compromise of every user |

## 2. Who attacks (adversaries)

- **Anonymous attacker on the internet:** credential stuffing, brute force,
  enumeration, CSRF, open redirects, token guessing.
- **Authenticated malicious user:** privilege escalation, accessing other users'
  sessions or data (IDOR), abusing account-linking.
- **Attacker with read access to the database** (backup leak, SQL injection in the app):
  must not be able to use stored tokens, recover passwords, or decrypt stored TOTP secrets
  and OAuth tokens. Residual risk: stored passkey public keys become forgeable once a
  cryptographically relevant quantum computer exists; the answer is re-enrolment under
  the algorithm policy (ADR 0018).
- **Recording adversary ("harvest now, decrypt later"):** records encrypted traffic
  between users and the application today, for example passwords, session tokens, and
  reset links sent over TLS with a classical key exchange, and decrypts it once a
  cryptographically relevant quantum computer exists. Warded cannot protect traffic it
  does not terminate; passwords recorded this way stay valid until changed. Mitigations
  are TLS 1.3 with hybrid post-quantum key exchange (section 6) and short token
  lifetimes; passkeys send no reusable secret.
- **Malicious or compromised third-party plugin.**
- **Supply-chain attacker:** compromised dependency, compromised maintainer account,
  compromised CI.

Out of scope: attacker with code execution on the application server.

## 3. Trust boundaries

```
Browser / client  ──HTTP──▶  App + Warded core  ──▶  Database (via storage adapter)
                                   │
                                   ├──▶  Encryption keys (environment or key-management adapter)
                                   ├──▶  OAuth / OIDC providers
                                   ├──▶  Email / SMS provider
                                   └──▶  Plugins (@warded/* and third-party)
```

Everything that crosses a boundary is untrusted until validated: request input,
provider responses (including ID tokens), database rows read back, plugin return values.
The key source for secrets at rest (ADR 0019) is trusted to return the deployer's keys;
an unknown key ID it is asked for denies. Encryption keys stay in core: plugins never
receive them, and a key-management adapter is chosen by the deployer, not by a plugin.

### Build and release

The release path is a trust boundary of its own: release tags, the CI runner, the npm
publishing credential, the approval of a second maintainer in the environment
`npm-publish`, the approval of the staged version on npm by the maintainer who
started the release, and a maintainer other than the starter who ends a release that is
not approved (below). The runbook is in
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
                     tag check again, tarball check against the tag, summary
                     (version, dist-tag, SHA-1 of the tarball) ──▶ OIDC token
                     ──▶ npm trusted publishing, staging only (provenance)
                                   │
                                   ▼
                     staged version on npm (not installable)
                                   │
                                   ▼
Maintainer who started the release ──approval on npm, two-factor authentication──▶
                     version live on the npm registry
```

**Trusted:** `.github/allowed_signers` on `main`, the root of trust, changed only through
a pull request with a code owner's approval (ADR 0007); the signers' private keys;
GitHub (runners, rulesets, environments) and the npm registry; the GitHub-owned actions,
pinned to the commit their upstream tag names; the public Sigstore transparency log as its
search page shows an entry's signing certificate to the npm approver, whose signatures
nobody verifies.

**Untrusted:** the tag name (outside input, passed only through an environment variable,
quoted); dependencies, development tools, and the third-party action that sets up pnpm
(check and build jobs only); anything not on `main`; the build job's outputs, which the
publish job checks against the tag from the release event; npm's output in the publish
job's log (the stage ID and the transparency log index), which only points the npm
approver to an entry whose certificate they check against the run on GitHub, while the
shasum the job computes binds the stage to the run.

**Not checked:** the package contents. The tarball check proves name, version, and
archive form, not what `dist/` holds; the contents are trusted to the build job's frozen
lockfile, so a compromised development tool there could change them unnoticed.

`release.yml` runs from the tagged commit, so its own checks cannot stop a changed copy
on a tag outside `main`. The settings below carry that part: only the environment
`npm-publish` can reach npm, and its approver checks that the tag is on `main`. While
the trusted publisher allows staging only (below), it can only stage, and a staged
version goes live only when the maintainer who started the release approves it on npm
after checking it against the release run on GitHub (`GOVERNANCE.md`, Releases). Only
that maintainer re-runs a release run, with all its jobs, only one whose attempts all
failed before staging for a cause outside the checks, and never after its release ended;
the approver in `npm-publish` checks the earlier attempts, and the npm approval checks
that the starter started the attempt that staged. Only the runbook sets that limit: any
account with write access can re-run a run, and GitHub does not document which user
"Prevent self-reviews" blocks on a re-run; the published-versions check does not rely on
it (L5 below).

**The fetched tag object** (`GOVERNANCE.md`, Releases; ADR 0023): before any check of the
tag object, the tag check prints the object git fetched for `refs/tags/vX.Y.Z` with its
type, and the `main` commit, from git only and nothing from the tag object's content. The
runbook compares that tag line with the full ID the starter shared before the push at both
approvals, after a failed tag check, and when a release ends without an approval on npm;
another type or ID is an incident, also when the tag is restored later, so a tag moved or
re-signed during a run leaves a trace in the log. The printed IDs come from the script on
the run's commit, which the approver checks is the tagged commit on `main`, the same limit
as for the tag check itself; the comparison is done by people, from the log. Anyone with
write access can delete a run's logs or a completed run, and the organization audit log
documents only the deletion of a run, so the runbook counts a tag step whose log is
missing as a tag line that does not show the shared tag object, an incident.

**Ending an abandoned release** (`GOVERNANCE.md`, Releases): any maintainer other than
the starter can end a release 14 days after its GitHub release without an approval of its
staged version on npm, and no earlier than 3 days after a notice to the starter and all
maintainers. They cancel its run if it has not completed, wait until GitHub shows it
completed, and reject its staged version, if any, and every other stage that does not
match the run of a release in progress, each of those as an incident. Ending a release
makes nothing live. Rejecting the release's staged version is not a security incident
only if the stage matches the run; no check before or during an approval failed, in their
results or as another maintainer reported it (a check they cannot do counts as failed),
other than a failed attempt or a wrong dist-tag, which keep their exemption; and since
the GitHub release the audit log shows no change to the required settings, and the
history on `main` none to `.github/allowed_signers`, `release.yml`, or the release
scripts, that all maintainers did not agree to. A stage from the run staged after the
cancelled run completed is an incident.

Settings the release depends on, checked by a maintainer after every change to them, by
the approver of every release in `npm-publish` (the GitHub settings), and by the
maintainer who approves on npm (the trusted publisher):

- tag ruleset: only repository admins create, move, or delete `v*` tags;
- branch ruleset on `main`: changes only through pull requests with green checks, an
  approving code-owner review for the paths in `.github/CODEOWNERS`, given after the
  last push; no force pushes, no deletion, an empty bypass list;
- environment `npm-publish`: the maintainers are the required reviewers, the person who
  started the run attempt or the initial run (which one GitHub blocks is not documented)
  cannot approve it, administrators cannot bypass it, and only `v*` tags can deploy to it;
- npm: the trusted publisher of `@warded/core` is `wardedauth/warded`, workflow
  `release.yml`, environment `npm-publish`, set only after the environment is
  protected; no other trusted publisher exists for any `@warded` package. Its only
  allowed action is required to be staging (publish and dist-tag off), so that npm
  refuses a direct publish through it. That holds only once a maintainer has set it,
  right after the workflow that stages is merged and before the next release; the date
  and what the settings page shows are then added to the staged publishing spec
  ([`docs/specs/T12-staged-publishing.md`](../specs/T12-staged-publishing.md), AC-6).
  The maintainer who approves on npm and the monthly look (`GOVERNANCE.md`, Releases)
  check it. Nothing in the repository can read it: while publish is allowed, a changed
  workflow can publish directly.

Remaining risk: a repository admin can change the GitHub settings, and one compromised
admin account can still run a changed workflow and stage a version without a signing key
and without a second maintainer: it pushes a `v*` tag on a commit outside `main` whose
`release.yml` skips the checks, removes the protection of `npm-publish`, and publishes a
release. The trusted publisher still matches, because npm checks only the repository,
the workflow file name, and the environment name. While the trusted publisher allows
staging only (the setting above), it cannot make that version live.
Publishing needs a maintainer's npm account and its second factor, either to approve a
staged version or to publish directly (the package refuses tokens, not interactive
logins with two-factor authentication), or to change the trusted publisher back. npm
does not enforce who approves: a maintainer who approves a staged version without the
checks in `GOVERNANCE.md` (Releases) lets an attacker's version through. Each settings
change on GitHub is in the organization's audit log, and the scheduled check of
published versions below still fails on a version without a release run or without an
approval in `npm-publish`.

Remaining risk of the npm approval checks: npm shows a version's provenance only after
the approval, so before it nobody compares the transparency log entry's signed
subject with the staged tarball; the entry binds to the stage only through the release
run attempt, and the starter's check after the approval detects a different entry only
once the version is live. The certificate check trusts the Sigstore search page.

Remaining risk of ending a release:

- Denial of release: one maintainer, or one compromised maintainer account, can end
  another maintainer's release. npm already lets any maintainer reject a stage. It costs
  a patch version, because a rejected version number is never staged again, and it makes
  nothing live. The notice before and the message after, with the cancelled run and the
  record of each rejected stage, put it on record for the other maintainers.
- Self-judged exemption: with two maintainers, the one who ends a release is the one who
  approved its run in `npm-publish`, if anyone did, so they judge the incident exemption
  for checks around their own approval. The exemption fails closed: it holds only if every
  condition holds, a check they cannot do counts as failed, and a failure another
  maintainer reports counts too. A rejected version that the published-versions check
  reports as removed is pinned only through a pull request agreed by all maintainers that
  names the rejection; until then the check fails on it.

**Published-versions check.** The workflow
[`.github/workflows/published-versions.yml`](../../.github/workflows/published-versions.yml)
runs `scripts/check-published-versions.mjs` from `main` daily, after every run of
`release.yml`, and on demand, with a token that only reads (`contents`, `actions`). Every
version of `@warded/core` on npm must have a signed tag on `main`, which the script
fetches from the fixed repository URL into a temporary repository of its own; provenance
naming `release.yml` on that tag and its commit; GitHub's record of a successful run
attempt of that workflow in this repository; and rule 4, compared by GitHub user ID: the
run's starter (the first attempt's triggering actor) is both the actor and the triggering
actor of the attempt that published, the starter is a maintainer pinned in
`scripts/published-versions.json`, and another pinned maintainer approved the run in
`npm-publish`. What the release path cannot prove is pinned
in `scripts/published-versions.json` (`GOVERNANCE.md`, Releases); anything else, and any
source it cannot read, fails the run. The check binds each version to the IDs GitHub
assigned to this repository and its owner through GitHub's record of the release run, not
only to the name, so a run with the original pins refuses a version published from a
repository deleted and recreated under the same name. It detects; it does not prevent.

Its inputs come from outside: npm's package document and attestations, and GitHub's run
attempt record and review history, read over HTTPS with redirects refused. They are
trusted as npm and GitHub are above; the Sigstore signature of the attestation is not
verified. Names and reasons from them are escaped before they reach the report and the
job summary, and the script sends the token only to `api.github.com`. Its limits:

- L1: GitHub's review history is per run, not per attempt: an approval on an earlier
  attempt passes. A second account an attacker controls passes only if it is pinned, which
  takes a pull request agreed by all maintainers, and an emeritus maintainer's account
  passes until the pull request that unpins them. The audit log remains the check for
  both.
- L2: a repository admin can disable or change the workflow, delete runs, or rename the
  release workflow on a tag so that the run after a release does not start. That is in the
  audit log, a deleted run makes its version fail, and the daily run does not depend on
  the release workflow's name.
- L3: GitHub notifies one user of a failed run: for a scheduled run the user who last
  changed its schedule, otherwise the user the run is attributed to. That user can be the
  compromised account, so in the worst case a finding is seen at the next release or the
  next monthly look (`GOVERNANCE.md`, Releases), up to a month later.
- L4: the pinned IDs are read from the clone the check runs in. In a repository an
  attacker recreated, the workflow, the script, and its pins come from the attacker's
  `main` (as in L2), so the ID binding holds only in a run from a clone made before the
  recreation, such as a maintainer's machine, or from the original repository if it was
  only renamed. Even with the workflow unchanged, its guard names the pinned repository
  ID, so in a recreated repository the job is skipped and fails nothing. The audit log
  remains the check for a deleted repository.
- L5: only the runbook limits who re-runs a release run; GitHub lets any account with
  write access, a workflow token, or an app re-run it. The check refuses a version whose
  publishing attempt was not started by the run's starter, or whose run a bot, an app, or
  an unpinned account started. That detects such a version after it is live; it does not
  prevent it. The npm approval by the starter still stands before a version goes live.

**Signature algorithms of the release path.** Release tags are signed with Ed25519 SSH
keys; npm provenance uses an ephemeral ECDSA P-256 key certified by Sigstore's Fulcio
(ECDSA P-384) and logged in Rekor (ECDSA P-256 or Ed25519); npm trusted publishing trusts
GitHub's OIDC tokens (RS256). All of these are breakable by a cryptographically relevant
quantum computer. Forging a release would still need the approval of a second maintainer
in `npm-publish` and the starter's approval on npm, which do not rest on these
algorithms. Revisit when git, Sigstore, or GitHub offer post-quantum signatures.

Release invariants (attack tests in `scripts/test/`; `release-workflow.test.ts` reads
`release.yml` and covers 2, 3, and the order of the checks before staging in 4; the
first release shows the whole path):

1. Only a published release starts the workflow. Every job, and the publish job again
   after the approval, accepts only an annotated `vX.Y.Z` tag on `main`, SSH-signed by a
   key in `.github/allowed_signers` on `main`, whose commit is checked out and whose
   package version equals the tag, and prints the fetched tag object and the `main`
   commit before any check of the tag object (`verify-release-tag.test.ts`).
2. Nothing is installed or built before the tag check passes.
3. Only the publish job has an OIDC token. It installs nothing and runs only GitHub-owned
   actions pinned to a commit SHA; no job holds an npm token or another secret. It
   stages with `npm stage publish` and never runs `npm publish` or `npm dist-tag`, and it
   writes to its summary for the npm approver only the version, the dist-tag, and the
   SHA-1 shasum it computes from the checked tarball, nothing from npm's output.
4. The publish job stages only a tarball that holds `@warded/core` at the version of
   the tag, in the plain archive form `npm pack` writes, with the handed-over hash
   (`verify-release-tarball.test.ts`).
5. The approver sees every change to the release files in the full history of `main`
   (`list-release-changes.test.ts`) and is never the person who started the run or
   signed the tag.
6. The published-versions check only reads: contents and actions read, `main` checked out
   whatever the trigger, nothing taken from the triggering event, nothing installed, and
   no expression naming the token except in the script step's env; the GitHub-owned
   checkout and setup-node use it by default to download. Its job is guarded by the
   pinned repository ID, so a rename or a transfer makes it fail, not skip; a recreated
   repository skips it until the guard names its new ID (L4)
   (`published-versions-workflow.test.ts`). A version
   without all four proofs or a matching pin fails it (`check-published-versions.test.ts`).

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
  maintainers changes; an approval of a staged version with `npm stage approve` uses
  such a login too;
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
2. Tokens are generated with Web Crypto (`crypto.getRandomValues`), at least 256 bits;
   short OTP codes are exempt and rate limited.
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
- [ ] The path to ML-DSA for passkeys and ID tokens once authenticators and identity
      providers support it (ADR 0018, ADR 0020)
- [x] Require an approving review from a code owner on `main`: settled by ADR 0007.
      The branch ruleset requires it for the release- and security-critical paths in
      `.github/CODEOWNERS`, set before the release workflow was merged.

## 6. Deployment guidance

- **Transport.** Serve the application only over TLS 1.3. Enable hybrid post-quantum key
  exchange as specified in RFC 10024: `X25519MLKEM768` for general use, or
  `SecP384r1MLKEM1024` where a deployment follows CNSA 2.0. Warded does not terminate TLS
  and cannot check this; it is the deployer's responsibility.
