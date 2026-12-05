# Security checklist

This checklist is mandatory for every change that touches authentication, sessions, tokens,
permissions, cryptography, storage, plugins, or dependencies. It is used by every reviewer, human or
automated.

Each section has a category slug (used in review findings), the questions to answer, red flags to
look for in code, and the attack tests that must exist. A security check without an attack test
does not pass review, even if the code looks right.

Most items come from real advisories in comparable libraries (Better Auth, Auth.js) in 2025–2026.

---

## 1. Access control — `access-control`

The most common failure class: a check that is missing, not a check that is wrong.

**Questions**

- Does the endpoint check *who* may do this, not only *whether* someone is signed in?
- Is ownership of every resource checked in the same query that reads or changes it
  (user, organization, tenant)?
- Is the role checked against a fixed set of values, never free text?
- Can a user raise their own privileges, or grant someone else a role higher than their own?
- Can a member of one organization read or change data of another organization?
- Do admin and impersonation features check the admin's own scope?

**Red flags**

```ts
// Ownership not checked: any signed-in user can delete any passkey
await store.deletePasskey({ id: body.id })

// Role compared as free text: "owner " (trailing space) passes other checks
if (body.role !== "owner") { ... }
```

- A storage call that takes an ID from the request and no `userId` / `organizationId`.
- Role or permission strings built from input without normalization and an allowlist.
- A check in the client or in a hook that the endpoint itself does not repeat.

**Required attack tests**

- Another user gets 403 (or 404) for the same request.
- A member of another organization gets 403.
- A user cannot assign a role above their own.

---

## 2. Identity and account linking — `identity`

**Questions**

- Is only verified identity trusted? Is the provider's `email_verified` checked before linking?
- Is linking a social or SSO login to an existing account off by default, and does it require both
  sides to be verified?
- Pre-account hijacking: if an attacker registered the email first (unverified, with a password),
  does a later magic-link, OTP, or OAuth sign-in by the real owner remove or lock the attacker's
  credentials?
- Can a phone number or email be claimed before it is verified?
- For SSO domains: is domain ownership proven before users of that domain are routed or joined?

**Red flags**

- `if (profile.email) linkAccount(...)` without a verification check.
- Account lookup by email followed by sign-in, with no check of how that account was created.

**Required attack tests**

- OAuth profile with `email_verified: false` does not link to an existing account.
- Attacker-registered unverified account loses its password after the real owner verifies.

---

## 3. Tokens (reset links, magic links, OTP codes, state, codes) — `tokens`

**Questions**

- Generated with `crypto.getRandomValues`, at least 256 bits of entropy (OTP codes excepted, see
  rate limiting)?
- Stored only as a SHA-384 hash with its hash version, never in plain text (ADR 0016)?
- Does the token start with its version prefix, and does the lookup reject a missing or unknown
  version and a stored hash version that differs from it, without trying several hashes?
- Does every token carry a fixed purpose, and is it accepted only for that purpose?
- Is expiry checked on the server?
- Is it single-use, consumed atomically (see `concurrency`)?
- Is it bound to the account *and* to the state it was issued for (e.g. the email address at issue
  time)? Does changing that state invalidate it?
- Are OAuth `state`, PKCE verifier, and nonce bound to the browser session and checked?

**Red flags**

```ts
const token = Math.random().toString(36)          // predictable
await store.saveToken({ value: token })           // stored in plain text
const t = await store.findToken(input)            // no purpose check
crypto.getRandomValues(new Uint8Array(16))        // 128 bits, not 256
await crypto.subtle.digest("SHA-256", token)      // not the hash the version names
```

- One shared token table or helper used for several flows with no `purpose` field.
- An encrypted or signed payload accepted from the client without checking who issued it.

**Required attack tests**

- Token of purpose A is rejected for purpose B.
- Expired token is rejected.
- Second use of the same token is rejected.
- Token issued for an old email address is rejected after the address changes.
- Token with a missing, unknown, or altered version prefix is rejected.
- Token whose stored hash version is unknown or differs from its prefix (a downgrade) is
  rejected.

---

## 4. Sessions and cookies — `sessions`

**Questions**

- Is a new session ID issued after sign-in and after any privilege change?
- Does revocation take effect immediately, including with any cache or secondary storage?
- Are security decisions (2FA status, revocation, role) ever read from a cache or a cookie?
- After password change or 2FA enrolment, are other sessions handled as documented?
- Cookie attributes: `HttpOnly`, `Secure`, `SameSite=Lax` (or stricter), `__Host-` prefix,
  `Path=/`, no `Domain`?
- Does user deletion remove all sessions everywhere?

**Red flags**

- A cookie cache or session cache consulted before checking revocation or 2FA.
- A function that reports success when the cache eviction or delete failed.

**Required attack tests**

- Revoked session is rejected on the next request, with every cache option enabled.
- Session created before 2FA enrolment cannot skip the 2FA step.
- Deleted user's sessions stop working immediately.

---

## 5. Concurrency — `concurrency`

**Questions**

- Is there a read-check-write sequence in separate steps?
- Are attempt counters, single-use tokens, authorization codes, and refresh-token rotation updated
  atomically?
- Is uniqueness enforced by a database constraint, not only in code?
- Do multi-step changes run in a transaction where the database supports it?

**Red flags**

```ts
const otp = await store.findOtp(email)
if (otp.attempts < 5) await store.updateOtp(email, { attempts: otp.attempts + 1 })
// 20 parallel requests all read attempts = 0
```

**Fix pattern:** one conditional write (`UPDATE … SET attempts = attempts + 1 WHERE … AND
attempts < 5`), or delete-and-return in one statement for single-use values.

**Required attack tests**

- 20 parallel requests with the same token, code, or refresh token: exactly one succeeds.
- 20 parallel wrong OTP guesses: the attempt limit still holds.

---

## 6. Input handling — `input`

**Questions**

- Is every identifier normalized before comparison or lookup?
  - Email: trim, lowercase, Unicode NFKC; reject look-alike characters for `@`.
  - Paths: collapse repeated slashes and resolve `.`/`..` before route, disabled-path, and
    rate-limit checks.
  - IP addresses for rate limiting: canonical form; IPv6 grouped by /64.
- Redirect and callback URLs: exact match against an allowlist (scheme, host, port, path); never
  `startsWith`; reject `javascript:` and `data:`.
- URLs the server fetches (OIDC discovery, SSO metadata, webhooks): block private, loopback, and
  link-local addresses (SSRF), after DNS resolution and on every redirect.
- Is input validated at every trust boundary with a schema, including query strings?

**Required attack tests**

- `USER@Example.com` and a Unicode look-alike both map to the same or a rejected identity.
- `//sign-in` is rate-limited like `/sign-in`.
- Rotating IPv6 addresses within one /64 does not bypass rate limits.
- `javascript:` and look-alike hosts are rejected as redirect URIs.
- Server-side fetch to `127.0.0.1`, `169.254.169.254`, and private ranges is refused.

---

## 7. Fail closed — `fail-closed`

**Questions**

- Does every check deny access when it throws, times out, or returns something unexpected?
- Is every async check awaited?
- Does a function report success only when the effect actually happened?
- Is a veto from a hook honored and reported as failure?

**Red flags**

```ts
if (verifyPassword(input, hash)) { ... }   // missing await: a Promise is always truthy
try { await check2FA(user) } catch {}      // error swallowed, flow continues
return { success: true }                   // after a delete that may have been skipped
```

**Required attack tests**

- Storage error during a check results in denial, not success.
- Hook veto results in a failure response and no side effects.

---

## 8. Cryptography and comparisons — `crypto`

**Questions**

- Only Web Crypto and audited libraries; no custom cryptography?
- Secrets (tokens, MACs, hashes) compared in constant time, never with `===`?
- Passwords hashed with Argon2id (≥ 19 MiB, t=2, p=1) or scrypt (N=2^17, r=8, p=1) and stored as
  PHC strings; legacy hashes and hashes with outdated parameters re-hashed on next successful
  sign-in?
- Does every stored value an algorithm produced carry its identifier (COSE `alg`, token version
  and hash version, PHC string, envelope version and key ID), and does the check take the
  algorithm from it, never from the request (ADR 0017)?
- Passkeys and JOSE: is the algorithm policy enforced at registration and at every assertion or
  token check, on the algorithm and on the key's type, curve, or RSA modulus, failing closed? Does
  the grace setting admit only the algorithms and keys it names, until its end date, and only
  credentials whose registration time, set by core, precedes its cut-off date (ADR 0018)?
- JWTs: algorithm taken from the policy and bound to the key, a different header `alg` or `none`
  rejected, `exp`, `nbf`, `iss`, `aud` checked; key rotation by `kid`?
- PKCE: `S256` only; `plain` rejected?
- OIDC: `nonce` checked; ID token signature verified with the provider's keys?
- Encryption keys separated by purpose (one key per use)?
- Secrets at rest: AES-256-GCM with a fresh random 96-bit IV per encryption, associated data
  binding purpose and row, a versioned envelope with a key ID, and no fallback to plain text
  (ADR 0019)?
- Does a policy that names an algorithm the runtime's Web Crypto cannot verify (such as ML-DSA)
  refuse to start, with no fallback library (ADR 0020)?

**Red flags**

```ts
const alg = header.alg                             // algorithm chosen by the token
const iv = new Uint8Array(12)                      // fixed IV: every encryption reuses it
await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data)  // no associated data
```

- A credential row without an algorithm identifier, or a field whose algorithm lives only in code.
- A policy check at registration but not at assertion, or the other way round.

**Required attack tests**

- JWT with `alg: none`, a different algorithm, an algorithm outside the policy, or a header `alg`
  that differs from the key's is rejected.
- Passkey with an `alg` outside the policy is rejected at registration and at assertion.
- Under a CNSA 1.0 policy, a P-256 key under ES384 (−35) and an RSA key below 3072 bits are
  rejected, as passkeys at registration and assertion and as JOSE keys.
- With the grace setting on, a credential registered after the cut-off date, one with an
  algorithm or key the setting does not name, one without a registration time, and any
  credential after the end date are refused.
- A PHC string with an unknown algorithm, or with a parameter, salt length, or output length
  outside the bounds in code (one named test value beyond each bound), is rejected and never
  verified with a default algorithm.
- Ciphertext with an unknown version or key ID is rejected; a ciphertext moved to another row or
  purpose (associated data mismatch) fails to decrypt; neither returns plain text.
- A policy that needs ML-DSA refuses to start on a runtime without it.
- PKCE `plain` is rejected.
- Token signed for another audience is rejected.

---

## 9. Logging and error messages — `logging`

**Questions**

- Do logs, errors, and telemetry exclude passwords, tokens, cookies, codes, and full request
  bodies?
- Do sign-in and reset responses avoid revealing whether an account exists?
- Are security events (sign-in, failure, password change, role change, revocation) recorded as
  audit events without unnecessary personal data?

---

## 10. Defaults and configuration — `defaults`

**Questions**

- Is the default the secure option? Do insecure options exist at all, or are they behind an
  explicit, loudly named flag?
- Does a missing or misconfigured value (base URL, trusted origins, secret) fail at startup rather
  than at runtime?
- Is CSRF protection (origin check) applied to every state-changing endpoint, including
  anonymous ones?
- Are CORS rules for auth endpoints limited to configured origins?

---

## 11. Plugins and boundaries — `plugins`

**Questions**

- Does the plugin use only its own namespaced tables and the typed hooks?
- Can the plugin bypass core access-control or tenant checks?
- Does a plugin endpoint repeat the session and permission checks itself?
- Does the plugin declare the core version range it supports?

---

## 12. Stability (security-relevant part) — `stability`

**Questions**

- Does the change alter a public export, type, return value, error code, or option default?
  If yes, it is a breaking change and needs a major version.
- Does it change the database schema? Only allowed in a major version, with a migration and an
  upgrade test against existing data.
- Can users roll back safely if the update fails?

---

## 13. Dependencies and supply chain — `supply-chain`

**Questions**

- Is a new dependency needed at all? Who maintains it, how active is it, does it have install
  scripts?
- Is the lockfile diff reviewed, not skipped?
- Are versions pinned? Does any new code run at install time?
- Do CI and release workflows keep minimal permissions and a narrow OIDC publishing scope?

**Release path** (`release.yml`, `.github/allowed_signers`, `scripts/verify-release-*`,
`scripts/list-release-changes.*`)

- Does every check read its trusted input from `main` or the release event, never from the
  tagged commit or from an earlier job's output alone?
- Does the tag check accept only SSH signatures, detected the way git detects the format?
- Does the tag check print the fetched tag object (its full ID and type) and the `main` commit
  before any check of the tag object, from git only, never from the tag object's content? Does
  the runbook compare that tag object with the full ID the starter shared before the push at
  both approvals, after a failed tag check, and when a release ends without an approval on npm,
  and does it count a tag step whose log is missing (logs or run deleted) as a mismatch?
- Does the tarball check refuse every archive form beyond plain ustar files and directories (zero
  blocks, data after the end, pax and GNU headers, links), the same on every host?
- Does every job check out the event's commit, not the tag by name, and does the publish job check
  the tag again after the approval? Does the listing fail on a shallow clone, and the tag check
  fail closed on missing history?
- Does outside input (the tag name) reach `run:` steps only through quoted environment variables?
- Can any ref an attacker can create (an extra tag, a branch) shorten what the approver sees?
- Can an administrator bypass the environment's required reviewers?
- Does anything but the publish job get `id-token: write`, and does the publish job install or
  run anything beyond GitHub-owned actions pinned to a SHA and the checks?
- Does the publish job only stage (`npm stage publish`), never `npm publish` or `npm dist-tag`,
  and does the trusted publisher allow staging only, so a version goes live only after a
  maintainer's approval on npm with two-factor authentication?
- Does everything the npm approver compares (version, dist-tag, shasum) come from the checked
  tarball and the tag, never from npm's output? Does the approver identify the release run on
  GitHub (release event, head commit equal to the signed commit, tag object unchanged, the
  staging attempt concluded `success`, its deployment approved in `npm-publish` by the other
  maintainer), not by its summary or tag name alone?
- Can a release whose starter goes silent be ended by another maintainer after a set time and a
  notice, so it does not block every later release? Does ending it also cancel its run, with a
  waiting deployment in `npm-publish`, and is every stage from that run staged after the cutoff
  (the run cancelled and completed) an incident that is never approved, refused by the starter's
  check that the release was not ended as abandoned? Is rejecting its stage exempt from the
  incident rule only when the stage matches its release's run, no check failed (a check that
  cannot be done counts as failed), and the audit log shows no unagreed change? Does the monthly
  look reject every stage that does not match the run of a release in progress?
- Does only the starter re-run a release run, with "Re-run all jobs", only when every attempt
  so far failed before its staging step for a cause outside the checks and never after the
  release ended? Do the approver in `npm-publish` (the earlier attempts) and the npm approver
  (who started the staging attempt) check it, is an attempt by anyone else or after the end
  cancelled and its stage never approved, and does the next release after one that ended
  without an approval use the next patch version? In the step that fetches and checks the
  tag, is only a transport error a cause outside the checks, is a release tag that git reports
  as missing a security incident, and after a failed check there, does the starter compare the
  tag on GitHub with the tag object shared before the push, a missing or moved tag being an
  incident too?
- Does the npm approver read the provenance's signing certificate from the Sigstore transparency
  log entry that the staging attempt's log names, never from npm, and refuse the approval when
  the entry is missing or a field is missing or differs? After the approval, is the published
  provenance's log entry compared with the one checked? Does a stage match a run only when its
  entry passes every one of those checks, so a missing, unreadable, or differing entry matches
  no run, and does no check rely on npm showing a stage ID, a certificate, or provenance?

**Published-versions check** (`published-versions.yml`, `scripts/check-published-versions.*`,
`scripts/published-versions.json`)

- Does every version on npm need all four proofs (signed tag on `main`, matching provenance,
  successful release run attempt on the tag's commit, and rule 4), and does a missing or
  unreadable one fail the run?
- Does rule 4 compare GitHub user IDs, never logins, and require all three parts: the run's
  starter (the first attempt's triggering actor) is both the actor and the triggering actor of
  the publishing attempt, the starter is a pinned maintainer, and another pinned maintainer
  approved `npm-publish`? Do the maintainer pins need at least two distinct IDs, and does a
  missing first attempt or actor ID make the version "could not check"?
- Are pinned exceptions bound to the registry's integrity or publish time, so a changed version
  under a pinned name fails?
- Are removed versions and dist-tags checked, not only the current `versions`, and may a
  dist-tag point only to a proven version?
- Does the check fetch tags and `main` from the fixed repository URL into its own temporary
  repository, ignoring the clone it runs in, and never write a tagged tree to disk?
- Is each version bound to the repository's pinned IDs through GitHub's record of its release
  run attempt (`repository.id`, `repository.owner.id`), not only through the name or the
  provenance's IDs, which the publishing job writes itself, so a run with the original pins
  refuses a version from a repository deleted and recreated under the same name?
- Does the workflow stay read-only (`contents: read`, `actions: read`), take nothing from the
  triggering event, install nothing, and send its token only to `api.github.com`?

**Required attack tests**

- Tags that are lightweight, unsigned, signed with OpenPGP or X.509, signed by a key that only a
  branch adds, not on `main`, or not equal to the package version are refused.
- The tag check prints the fetched tag object and `main` before refusing a tag whose ref
  resolves, and a tag message holding a workflow command or a fake tag line reaches no output.
- A tarball with a second manifest (outside `package/`, duplicated, behind a lone zero block,
  hidden by a pax or GNU header), a link entry, another name or version, or an extra file in the
  handover is refused.
- An extra `v*` tag does not remove an entry from the release-change listing; a shallow clone
  makes it fail.
- A `release.yml` whose publish job runs `npm publish`, accepts an npm older than 11.15.0, or
  writes npm's output to the approver's summary is refused.
- A version on npm without a valid tag, with provenance naming another repository, workflow,
  ref, commit, or digest, with another repository ID or owner ID under the same name (in the
  provenance or in the run attempt's record), with a failed or missing release run, or without
  a second person's approval is reported; so are an unknown removed version, a dist-tag on an
  unproven version, and a pinned version whose integrity changed. An unreadable source fails the check.
- A version whose publishing attempt was re-run by another maintainer, an unpinned user, or a
  bot, or whose attempt's actor or triggering actor differs from the first attempt's triggering
  actor, is not proven whoever approved; so is one whose run a bot, an app, or an unpinned user
  started, and one approved only by the starter or by unpinned users, also under a maintainer's
  login. A version still running within the hour that fails rule 4 is not pending. A broken
  maintainers pin (missing, empty, a single entry, other keys, an ID that is a number, not
  digits, or has a leading zero, an empty login, an ID pinned twice) fails the run; a run
  attempt without an actor ID, or a first attempt that cannot be read, lacks its triggering
  actor, or is another record, makes the version "could not check".

---

## 14. Tests — `tests`

For every check in sections 1–8, at least one test reproduces the attack, not only the success
case. Missing attack tests are a finding of at least `important`.
