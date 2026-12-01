# T5 — Release workflow with signed tags and npm trusted publishing

Status: accepted (2026-12-01, Simon Kraus, relayed: accepted, with the recommended option
for each open question)

## Goal

Publish `@warded/core` only from a signed `v*` tag on `main`, through a GitHub Actions
workflow that uses npm trusted publishing and waits for a second maintainer, so that no
laptop, no npm token, and no single account can publish a release
([issue #2](https://github.com/wardedauth/warded/issues/2)).

## Behaviour

A release runs in this order. Every step fails closed: a failed check stops the run with
the reason in the log, and nothing after it runs.

1. A maintainer signs an annotated tag `vX.Y.Z` on a `main` commit with their own SSH key,
   pushes it, and publishes a GitHub release for it. Publishing the release starts the
   workflow `.github/workflows/release.yml`; nothing else starts it.
2. **Check job** (no OIDC token): verifies the release tag (below) before anything is
   installed, writes the release-change listing (below) to the run's summary page, then
   installs with the frozen lockfile and runs lint, typecheck, and tests.
3. **Build job** (no OIDC token): verifies the release tag again, installs with the
   frozen lockfile, builds, and packs `packages/warded` into one tarball. It hands over
   the tarball and its SHA-256.
4. **Publish job**: waits in the environment `npm-publish` until a maintainer other than
   the one who started the run approves. After the approval, which may come hours later,
   it verifies the release tag again against a freshly fetched `main` (git and
   `ssh-keygen` only), so a key removed or a tag moved during the wait stops the run. It
   installs nothing from the repository, runs only GitHub-owned actions pinned to a
   commit SHA, checks the tarball against the tag from the release event (below), checks
   that npm is at least 11.5.1, and publishes that tarball with `--ignore-scripts`
   through npm trusted publishing. No npm token exists in the run; npm adds provenance.

**Checkout.** Every job checks out the commit of the release event (`github.sha`), never
the tag by name, and fetches `refs/tags/TAG` and `main` fresh, with enough history for
the ancestry test; the tag check then compares the freshly fetched tag against that
checked-out commit. A tag moved after the release was published therefore fails the
check in whichever job runs after the move.

**Outside input in the workflow.** The tag name comes from whoever published the release
and may be any ref name git allows. It reaches steps only through an environment
variable and is always quoted; no `${{ }}` expression appears inside a `run:` block. The
workflow uses no actions cache, so nothing one run or job writes can reach the build of
another.

**Tag check** (`scripts/verify-release-tag.sh TAG MAIN_REF`). The tag may be released
only when all hold:

- the name is `vMAJOR.MINOR.PATCH` (no pre-release, no build metadata);
- `refs/tags/TAG` is an annotated tag whose tag object carries the same name;
- its only accepted signature type is SSH: the last signature block, as git itself
  detects it (by prefix), is an SSH signature, and verification runs with the OpenPGP
  and X.509 programs disabled;
- the signing key is in `.github/allowed_signers` as it is on `MAIN_REF`, never as it is
  on the tagged commit;
- the tagged commit is on `MAIN_REF` and is the commit checked out;
- the version in `packages/warded/package.json` of that commit equals TAG without `v`.

**Tarball check** (`scripts/verify-release-tarball.sh DIR TAG TARBALL SHA256`). TAG comes
from the release event; TARBALL and SHA256 come from the build job, which ran
development tools, so its name, shape, and manifest are not taken on trust. The tarball
may be published only when:

- DIR holds exactly one regular file, TARBALL, named `warded-core-<version of TAG>.tgz`;
- its SHA-256 equals SHA256 (this protects only the handover between the jobs);
- the archive uses only the plain form that `npm pack` writes for this package: every
  entry is a regular file or a directory with a ustar header, its path built from the
  `prefix` and `name` fields; any extension header (pax `x` or `g`, GNU `L` or `K`), link
  entry (symbolic or hard), other entry type, bad header checksum, or non-zero byte after
  the end-of-archive marker is refused, so no entry can be hidden from the check or
  renamed after it (stricter than npm's own parser, and independent of the host's tar);
- every entry lies under `package/` and has no empty, `.`, or `..` segment, and there is
  exactly one `package/package.json`;
- that manifest names `@warded/core` at the version of TAG.

The check reads the archive with Node.js built-ins (`zlib` and its own header parser) or
tools that are already on the runner; it adds no dependency, because the publish job
installs nothing. A parser in Node.js lives inline in the script or in a plain
JavaScript file named `scripts/verify-release-tarball.*` that runs without a build step
(no TypeScript), so it is one of the release files. It does not judge the package contents: a compromised development
tool in the build job could change `dist/` without being caught here. The contents are
trusted to the frozen lockfile of the build job, and the threat model says so.

**Release-change listing** (`scripts/list-release-changes.sh MAIN_REF`). The check job
writes to the run's summary page every commit in the full history of `MAIN_REF` that
changed one of the release files, with hash, date, author, and subject, so the approver
can confirm that all maintainers agreed to each. The release files are
`.github/allowed_signers`, `.github/workflows/release.yml`, and every file the release
scripts run: `scripts/verify-release-*` and `scripts/list-release-changes.*` (Q6, ADR 0008). No tag, release, or other ref decides
where the list starts. The script fails closed: it exits 1 when the repository is a
shallow clone or `MAIN_REF` does not exist, so the check job fetches the full history of
`main`. It is a script with attack tests, not inline shell.

**Approver.** The approver is never the person who signed the tag. Before approving, the
second maintainer checks, on GitHub and not only on
the run's summary page: the tag is on `main`, the run's commit is the tagged commit, the
tag check passed, every change to `.github/allowed_signers` and to the release files
(`release.yml`, the release scripts) since the last release was agreed by all
maintainers. `GOVERNANCE.md` holds this as a runbook.

## Changes against the earlier draft

A draft of this workflow was written during the repository setup and left out of it
because its checks needed their own review. It predates the scoped package name
(ADR 0006) and the manual publish of `@warded/core@0.0.1`. This task ports it with these
changes:

- **Package name.** The tarball is `warded-core-<version>.tgz` (checked with
  `npm pack --dry-run`); the manifest check expects `@warded/core`, not `warded`. Test
  fixtures follow.
- **Tar parsing.** The draft read the tarball with GNU tar, which stops at a lone zero
  block, while npm's parser skips it and reads on; a build job could hide a second
  manifest behind it. The check now accepts only the plain archive form `npm pack`
  writes and refuses everything else (see Tarball check), with attack tests for a lone
  zero block, trailing data, pax and GNU extension headers, link entries, and empty and
  `.` segments.
- **Tag check after approval.** The draft checked the tag only before the approval. The
  publish job now checks it again after the approval.
- **Signature header.** The draft required an exact SSH header line; git detects the
  format by prefix, so a header such as an OpenPGP header with trailing characters after
  an SSH line passed the script and reached git's OpenPGP path. The check now follows
  git's prefix rule, with a test for that case and a test that reaches the disabled
  OpenPGP and X.509 programs.
- **Release-change listing.** The draft listed changes to the signer file since the
  highest `v*` tag merged into the release commit. Anyone who can create a `v*` tag could
  push an unsigned tag after adding a key and empty the list. The listing now covers the
  full history and the workflow and scripts too (Q6), fails on a shallow clone, and is a
  tested script.
- **Approver runbook.** The approver also checks the history of the signer file and the
  release files on GitHub itself, because the listing runs from the tagged commit and a
  changed workflow could change the listing.
- **Placeholder and npm settings.** `@warded/core@0.0.1` is on npm, published by hand,
  with publishing access "Require two-factor authentication and disallow tokens". The
  first release from the workflow has a higher version (Q5). The trusted publisher is
  configured only after this workflow is merged (Q4). `GOVERNANCE.md` and the threat
  model move from "will" to the present tense for the release path, and the threat
  model's open question on required review on `main` is settled (Q1).
- **Code owners.** `/scripts/`, the package manifests (`/package.json`,
  `/packages/*/package.json`), and `/GOVERNANCE.md` become security-critical paths in
  `.github/CODEOWNERS`: the manifests hold the lifecycle scripts that run when the
  package is packed and published, and `GOVERNANCE.md` holds the rules themselves.
- **Security checklist.** Section 13 of `docs/quality/security-checklist.md` gains the
  release path's review questions and required attack tests (committed with this
  specification).

## Acceptance criteria

- AC-1: The tag check accepts an annotated `vX.Y.Z` tag on `main`, SSH-signed by a key in `.github/allowed_signers` on `main`, whose tag object carries the same name, checked out, and equal to `v` plus the package version.
- AC-2: The tag check refuses, with exit 1 and a reason: a name that is not `vX.Y.Z`; a lightweight tag; an unsigned annotated tag; a key not allowed on `main`, also one that only the tagged branch adds; a commit not on `main`; a checkout that is not the tagged commit; a version mismatch; a `main` without `.github/allowed_signers` or a missing `main` ref; a ref pointing to a tag object of another name.
- AC-3: The tag check refuses every signature that is not SSH: an OpenPGP signature, an X.509 signature, an SSH header line followed by another signature block, and a non-SSH header that git recognises only by prefix.
- AC-4: The tarball check accepts a directory holding only `warded-core-<version>.tgz` with the handed-over SHA-256 and a single manifest naming `@warded/core` at the version of the tag.
- AC-5: The tarball check refuses, with exit 1 and a reason: another version or name in the file name or the manifest; an entry outside `package/`, also one whose path comes from the ustar `prefix` field; a second manifest, also one behind a lone zero block; any non-zero byte after the end-of-archive marker; a pax (`x`, `g`) or GNU (`L`, `K`) extension header; a symbolic or hard link entry; an empty, `.`, or `..` segment; a missing or invalid manifest; any further file or a symbolic link in the directory; a hash mismatch; a tag that is not `vX.Y.Z`.
- AC-6: `scripts/list-release-changes.sh MAIN_REF` prints every commit in the history of `MAIN_REF` that changed a release file; an extra `v*` tag, signed or not, on any commit does not remove an entry; it exits 1 in a shallow clone and when `MAIN_REF` does not exist.
- AC-7: `release.yml` starts only on a published release; the tag name reaches steps only through an environment variable, quoted, with no `${{ }}` inside a `run:` block, and no actions cache is used; every job checks out `github.sha` and fetches the tag and `main` fresh with enough history for the tag check; the check and build jobs run the tag check before any install and have no `id-token` permission; the check job fetches the full history of `main` for the listing; only the publish job has `id-token: write`, runs in the environment `npm-publish`, installs nothing, uses only GitHub-owned actions pinned to commit SHAs, runs the tag check again after the approval and then the tarball check, and publishes the checked tarball with `--ignore-scripts` and no npm token. (manual)
- AC-8: `.github/allowed_signers` lists exactly the keys Simon approves (Q2: only his current key, `SHA256:ideauQxS7KcXPXavyeoYfLtCCe+8YMxYQ0GQaZUwV3U`, not the key of the earlier draft) in the format of ssh-keygen ALLOWED SIGNERS with `namespaces="git"`. (manual)
- AC-9: `GOVERNANCE.md` (Releases) describes in the present tense how a release is started and approved, the approver's checks including the history on GitHub, the two-person rule, and the settings a release depends on; `.github/CODEOWNERS` lists `/scripts/`, `/package.json`, `/packages/*/package.json`, and `/GOVERNANCE.md`. (manual)
- AC-10: The threat model (section 3, Build and release) has the release diagram, the trust assumptions (including that the package contents are trusted to the build job's frozen lockfile), the settings the release depends on, the remaining risk that a repository admin can change those settings (the change is in the audit log, and the approver's runbook checks them), and the invariants for the release path; its open question on required review on `main` reflects Q1; nothing in it still says the release path is only planned. (manual)
- AC-11: `pnpm test`, `pnpm typecheck`, and `pnpm lint` cover the release scripts' tests, and CI runs them on every supported Node.js line. (manual)
- AC-12: Before the workflow is merged, a maintainer has set and recorded the branch ruleset per Q1 with an empty bypass list, and created the environment `npm-publish` with the maintainers as required reviewers, self-review prevented, administrators not allowed to bypass the protection rules, and deployments only from `v*` tags (GitHub would otherwise create the environment without protection when a job first names it). (manual)
- AC-13: After the merge, and only after AC-12 was checked, Simon sets the trusted publisher of `@warded/core` (repository `wardedauth/warded`, workflow `release.yml`, environment `npm-publish`) and records it. (manual)

## Permissions

- All workflow jobs get `contents: read`. Only the publish job gets `id-token: write`.
  No job writes to the repository, and no job holds a secret.
- Who may push `v*` tags: the repository admins (tag ruleset, unchanged).
- Who may approve a publish: the maintainers, except the one who started the run. GitHub
  enforces only that: the person who started the current run attempt (who published the
  release, or who re-ran the run) cannot approve it, and administrators cannot bypass it
  (environment `npm-publish`). The runbook adds that the approver is never the person
  who signed the tag or published the release, also after a re-run.
- Who may publish to `@warded/core` on npm: only the trusted publisher above; publishing
  with a token stays refused.

## Data

No user data. The only credential is the short-lived OIDC token of the publish job,
exchanged by npm for a publish right on `@warded/core`. The root of trust is
`.github/allowed_signers` on `main` (public keys only).

## Edge cases

- A tag without a published release starts nothing. A release marked as pre-release
  still starts the workflow; its tag fails the name check unless it is `vX.Y.Z`.
- A version that is already on npm (such as `0.0.1`) is refused by the registry at
  publish time; the run fails, nothing changes on npm.
- Re-running a failed run uses the same tag and commit and needs a new approval.
- Two releases at once run one after the other (`concurrency: release`, not cancelled).
  GitHub keeps at most one pending run per group: a third release started while one
  run waits for approval cancels the second, queued one, which then has to be re-run.
  The runbook says to start one release at a time.
- The workflow file that runs is the one on the tagged commit. A later change on `main`
  does not affect a tag already pushed; a changed workflow on the tagged commit is what
  the approver's checks and the settings guard against.
- The checks run on the `ubuntu-24.04` runner and in local tests on macOS and Linux; the
  tarball check gives the same answer on all of them (no reliance on the tar
  implementation of the host).
- A release that npm accepted cannot be withdrawn by deleting the GitHub release or the
  tag; `npm deprecate` and a new patch release are the way out.

## Error handling

Every check exits 1 with a one-line reason on stderr that names the failed rule; the job
fails and the jobs after it do not run. A missing tool (git with SSH signing, `jq`,
`ssh-keygen`) is a failure, never a skip. Nothing is retried automatically.

## Out of scope

- Performing the first release from the workflow (a signed tag is a production step for
  Simon; Q5 says when).
- Plugins and further `@warded/*` packages, a changelog, release notes, dist-tags other
  than `latest`, pre-release versions.
- Requiring signed commits, and the scheduled check of the unscoped npm name.

## Assumptions

- npm trusted publishing keeps working when the package's publishing access is "Require
  two-factor authentication and disallow tokens" (to be checked against npm's
  documentation before the workflow merges).
- The npm that ships with the Node.js line in `.nvmrc` is at least 11.5.1; the publish
  job checks it anyway.

## Decisions (class C)

Simon decided every question on 2026-12-01 (relayed) by taking the recommendation:
Q1 B (ADR 0007); Q2 A now and B for keys added later, Q3 A, Q6 A (ADR 0008); Q4 A, Q5 A
(ADR 0009). For Q2 Simon chose on 2026-12-01 (relayed) only his current key,
`SHA256:ideauQxS7KcXPXavyeoYfLtCCe+8YMxYQ0GQaZUwV3U`, instead of the key of the earlier
draft. The briefs below are kept as the record of the options.

**Q1 — Required review on `main` for the release root of trust.**
Decision: does the branch ruleset require an approving review before release-critical
files on `main` change? Context: the root of trust is `.github/allowed_signers` on
`main`; today one maintainer account can merge any change alone (0 approvals), and the
threat model calls required review a precondition for merging this workflow. Options:
(A) require one approving code-owner review, last-push approval, for every pull request;
(B) the same rule, but `CODEOWNERS` narrowed so that only release- and security-critical
paths (`.github/`, `scripts/`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package.json`,
`packages/*/package.json`, `docs/security/`, `docs/quality/`, `packages/*/src/`,
`GOVERNANCE.md`) need a code owner; (C) stay at 0 approvals and rely on
the approver's checks. Trade-offs: A is the strongest and slows every pull request,
including docs, to the second maintainer's pace; B protects the paths that matter and
leaves the rest fast, at the cost of keeping `CODEOWNERS` accurate; C keeps today's speed
but one compromised account can add a key and change the workflow, and only a careful
approver stops it. Recommendation: **B**. Consequences: pull requests touching those
paths wait for the other maintainer; the merge tooling must handle a required approval.

**Q2 — Release signers and signature format.**
Decision: which keys go into `.github/allowed_signers`, and is SSH the only accepted
format? Context: the draft lists one ed25519 key of Simon's with the GitHub noreply
address as principal; Simon signs `v*` tags himself. Options: (A) SSH only, Simon's key
from the draft after he confirms it is current, further maintainers added by pull
request later; (B) as A, but require hardware-backed keys (`sk-ssh-ed25519`) for every
signer; (C) also accept OpenPGP. Trade-offs: A works today; B resists a stolen laptop key
but needs a security key per maintainer; C adds a second keyring and the format
confusion the tag check is built to avoid. Recommendation: **A now, B as the rule for
keys added later**. Consequences: every release tag is signed by Simon until another key
is added through a reviewed pull request.

**Q3 — Trigger, tag format, and approval.**
Decision: start on a published GitHub release; accept only `vX.Y.Z`; publish job in
environment `npm-publish` with the maintainers as required reviewers, self-review
prevented, no bypass for administrators, deployments only from `v*` tags. Context: the
maintainers who push `v*` tags are repository admins, and GitHub lets admins bypass
environment rules unless that is switched off. The release event carries the tag;
a tag push alone would start runs for any `v*` tag. Options: (A) as stated; (B) start on
tag push; (C) as A, plus a wait timer. Trade-offs: A needs two deliberate steps (tag,
release) and a second person; B is one step but cannot be held back; C gives time to
cancel but slows every release. Recommendation: **A**. Consequences: with two
maintainers, every release needs the other one; pre-release versions need a later
change to the name rule.

**Q4 — npm trusted publisher.**
Decision: when and how the trusted publisher of `@warded/core` is set. Context: the
threat model forbids a trusted publisher before this workflow is merged; the package
refuses tokens. Options: (A) Simon sets it right after the merge, bound to
`wardedauth/warded`, `release.yml`, environment `npm-publish`; (B) the same without the
environment binding. Trade-offs: A means only an approved publish job can exchange its
token; B lets any job of that workflow file publish. Recommendation: **A**, publishing
access stays "Require two-factor authentication and disallow tokens". Consequences: one
browser step for Simon after the merge (AC-13), after the environment is protected (AC-12); until then a release run fails at
publish.

**Q5 — First release from the workflow.**
Decision: whether and when to run the first release, and its version. Context: `0.0.1`
is on npm without provenance; nothing proves the workflow end to end until it publishes.
Options: (A) right after the merge and the settings, release `0.0.2` with the same
placeholder content as an end-to-end test; (B) wait for the first prototype and release
`0.1.0`. Trade-offs: A finds setup errors while nothing depends on the package and
gives the first provenance; B saves a release but meets setup errors together with the
first real code. Recommendation: **A**. Consequences: a version bump pull request and a
signed tag by Simon (production step) follow this task.

**Q6 — Scope of the release-change listing.**
Decision: what the approver sees on the run's summary page. Context: the draft's
baseline could be emptied with an extra tag. Options: (A) the full history on `main` of
`.github/allowed_signers`, the release workflow, and the release scripts; (B) only
changes since the last release that was published to npm, with that release's tag
verified by the tag check; (C) option A for the signer file only. Trade-offs: A cannot
be shortened and stays small for years, but grows; B is shorter to read but adds a
registry lookup and more logic to trust; C is simplest but hides workflow changes.
Recommendation: **A**. Consequences: the approver reads the list against the previous
release on GitHub.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/verify-release-tag.test.ts` success case |
| AC-2 | `scripts/test/verify-release-tag.test.ts` one attack test per refusal |
| AC-3 | `scripts/test/verify-release-tag.test.ts` OpenPGP, X.509, mixed, and prefix-header tags |
| AC-4 | `scripts/test/verify-release-tarball.test.ts` success case |
| AC-5 | `scripts/test/verify-release-tarball.test.ts` one attack test per refusal |
| AC-6 | `scripts/test/list-release-changes.test.ts` full history, extra tag, shallow clone, missing ref |
| AC-7 | manual: review of `release.yml` (the first release, Q5, is later evidence) |
| AC-8 | manual: review of `.github/allowed_signers` against Simon's approval |
| AC-9 | manual: review of `GOVERNANCE.md` and `.github/CODEOWNERS` |
| AC-10 | manual: review of the threat model |
| AC-11 | manual: CI log shows the release script tests on every Node.js line |
| AC-12 | manual: Simon checks the ruleset and the environment before the merge |
| AC-13 | manual: Simon checks the trusted publisher after the merge |
