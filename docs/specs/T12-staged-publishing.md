# T12 — Stage releases on npm for a maintainer's approval

Status: accepted (2026-12-02, Simon Kraus, relayed: "angenommen"); revision 1
accepted (2026-12-02, Simon Kraus, relayed: "Angenommen, beides ja"; see Revisions);
revision 2 accepted (2026-12-03, Simon Kraus: "Angenommen"); revision 3 (2026-12-04,
Simon Kraus, relayed: "Ja, A") orders the Ending bullet as the runbook does

## Goal

The release workflow only stages each version of `@warded/core` on npm, and a version
goes live only when the maintainer who started the release approves it on npm with
two-factor authentication, so one compromised GitHub admin account can no longer publish.

## Context

The threat model (section 3, Build and release) keeps a residual risk: a repository admin
can change the settings the release path depends on, and one compromised admin account is
enough to publish without a signing key and without a second maintainer. The scheduled
published-versions check (ADR 0012) detects such a version; it does not prevent it
(issue #17).

Facts about npm staged publishing, from the npm CLI source at 11.20.0, its documentation at
11.19.1 (the version CI used in the last published-versions run, on Node 24), and npm's
documentation on staged publishing and trusted publishers, read on 2026-12-02:

- F1: `npm stage publish` is `npm publish` with one difference: it sends the package to a
  staging endpoint instead of publishing it. It takes the same arguments (a tarball path,
  `--tag`, `--access`, `--provenance`, `--ignore-scripts`, `--registry`), exchanges the
  OIDC token the same way, and creates and signs the provenance in the job before the
  upload. It prints the stage ID npm returns. It needs npm 11.15.0 or newer and Node
  22.14.0 or newer.
- F2: Staging never asks for two-factor authentication, with any kind of token. Approving
  and rejecting always do, on npmjs.com (the package's staged packages) or with `npm stage
  approve <stage-id>` and `npm stage reject <stage-id>`. An OIDC token cannot list, view,
  approve, or reject staged versions. Rejecting removes a staged version for good.
- F3: A trusted publisher has allowed actions, set separately: publish and stage publish
  (npm's documentation also names dist-tag). With only staging allowed, a direct `npm
  publish` through it is refused. Trusted publishers created after 2026-09-03 allow staging
  by default.
- F4: A staged version names who staged it (for the release workflow: the trusted
  publisher, not a person), its version, its dist-tag (fixed at staging), the date, and the
  tarball's SHA-1 shasum; its tarball can be downloaded (`npm stage download`). npm has no
  rule on who may approve beyond publish access and two-factor authentication.
- F5: A version that is staged cannot be published or staged again while the stage exists.
  A staged version is not installable before its approval.
- F6: Staging a package that does not exist yet creates a public placeholder version
  `0.0.0-stage`; that is the `0.0.0-stage` the registry keeps for `@warded/core` (its
  publish time equals the package's creation time).

- F7 (revision 2, npm CLI source at 11.20.0): `npm stage list` and `npm stage view
  <stage-id>` print each stage's ID with its version, dist-tag, date, who staged it, and
  shasum; they need an interactive `npm login`, as `npm stage download <stage-id>` does.

Not documented, and observed in the test release `0.0.3` (AC-7, 2026-12-03; see Test
release):

- O1: After the approval, the version carries its attestations (npm's publish attestation
  and SLSA provenance v1). The provenance's subject digest (sha512) equals the version's
  `dist.integrity`; it names the release run attempt that staged the version, the workflow
  `release.yml` at the tag, and the signed commit. Its Sigstore bundle names the same
  transparency log entry that the staging step printed before the approval, and its signing
  certificate names that workflow at the tag, the run attempt, the commit, the runner
  environment `github-hosted` (OID 1.3.6.1.4.1.57264.1.11), and the deployment environment
  `npm-publish` (OID 1.3.6.1.4.1.57264.1.23).
- O2: Before the approval, the registry's package document is unchanged: no new key in
  `versions` or `time`, `dist-tags` and `modified` as before.
- O3: The publish time (`time` of the version) is the approval time, not the staging time.
- O4: Before the approval, npmjs.com (the package's staged packages) shows the package,
  version, access, dist-tag, date, shasum, "Trusted Publisher" with the OIDC provider, and
  the buttons Approve, Reject, and Inspect. It shows no stage ID, no provenance or signing
  certificate, and no workflow, run, attempt, or commit. Whether Inspect shows more was not
  looked at; the runbook does not rely on it.

O4 means the checks that relied on npm showing the stage ID and the signing certificate
cannot be done on npm. The staging step's log names both: npm prints the stage ID and the
transparency log entry of the provenance it signed. Revision 2 moves those checks there.

Not documented and not observed, because the test release only approves (limit L4):
whether a rejected version can be staged again (irrelevant: a rejected version number is
never staged again, see Approval on npm), and whether a rejected stage leaves a key in the
registry's `time`.

## Behaviour

### Release workflow

`.github/workflows/release.yml` changes only in the publish job:

- The job keeps the environment `npm-publish`, its permissions (`contents: read`,
  `id-token: write`), the tag check after the approval, and the tarball check.
- The npm version check requires 11.15.0 or newer, the version that has `npm stage`, and
  says so when it fails.
- The last step stages the checked tarball instead of publishing it: `npm stage publish`
  with the tarball path, `--tag latest --access public --provenance --ignore-scripts
  --registry https://registry.npmjs.org/`, run from the artifact directory as today. The
  job never runs `npm publish` or `npm dist-tag`.
- Before staging, the job writes to its job summary, for the npm approver: the version,
  the dist-tag `latest`, and the tarball's SHA-1 shasum (the hash a staged version shows,
  F4), computed from the checked tarball in the job. Nothing from npm's output goes into the
  summary; the stage ID is in the step's log as npm prints it.
- No other job changes. The check and build jobs keep running without an OIDC token.

### npm settings

The trusted publisher of `@warded/core` (repository `wardedauth/warded`, workflow
`release.yml`, environment `npm-publish`) allows staging only; every other allowed action
(publish, and dist-tag where npm offers it) is off. A maintainer changes it right after the
merge of the workflow change and before the next release, with the agreement of all
maintainers (`GOVERNANCE.md`, Required settings); after the change, the npm settings page
shows staging as the only allowed action. The package keeps "Require two-factor
authentication and disallow tokens".

### Approval on npm

Decision 2: the maintainer who started the release (signed the tag and published the
GitHub release) approves the staged version on npm. The other maintainer approves the
deployment in `npm-publish` as today. The starter approves on npmjs.com; an approval with
`npm stage approve` needs an interactive `npm login`, which is logged out right after and
followed by `npm token list`, as for any manual login (threat model, section 3). Before
approving on npm, the starter checks:

- exactly one staged version of `@warded/core` exists, and it is the version of the tag;
- its dist-tag is `latest`, and it was staged by the trusted publisher, not by a person;
- the release run is identified on GitHub, not by its summary: it is a run of
  `.github/workflows/release.yml` started by the `release` event of the GitHub release the
  starter published; its head commit is the commit the starter signed; the tag `vX.Y.Z`
  on GitHub still points to the tag object the starter pushed (the starter notes `git
  rev-parse vX.Y.Z` before the push and compares it with the tag ref on GitHub); the
  attempt whose summary holds the shasum is the one that staged the version and concluded
  `success`; and the deployment of that attempt was approved in `npm-publish` by the other
  maintainer, not a run or attempt under the same tag name;
- the staged version's shasum equals the SHA-1 shasum in that attempt's job summary;
- the signing certificate of the provenance that attempt signed, read from the public
  Sigstore log as under Provenance and stage ID (revision 2), names that attempt;
- the release checks that apply today (`GOVERNANCE.md`, Before approving) were done by the
  approver in `npm-publish`.

If anything does not match, the starter rejects every staged version that matches no
release run, and tells the other maintainers; each of them is a security incident
(`SECURITY.md`). The release's own staged version is approved only after that, one version
at a time, and only if it passes every check above; otherwise it is rejected too.

A rejection ends the release. A rejected version number is never staged again: the next
release uses the next patch version (version bump, signed tag, GitHub release). Once a
month, with the look at the published-versions check, a maintainer looks at the staged
versions of `@warded/core` on npm and rejects every stage that does not match the run of a
release in progress, as under "Rejecting on npm" in `GOVERNANCE.md` (decision 10); at the
same time, the maintainer sends the notice under "Ending an abandoned release" for every
release that is overdue there.

A release is in progress from its GitHub release until its staged version is approved and a
published-versions run lists it as `proven`, until its staged version is rejected or its
run fails without a stage, or until it is ended as abandoned (below). The
next release starts only after that (`GOVERNANCE.md`, "Start one release at a time"): with
staging, the release run ends before the npm approval, so the end of the run no longer ends
the release.

After the approval, the starter confirms that a run of the published-versions workflow on
`main` after the approval lists the new version as `proven`, and starts the workflow on
`main` if none does yet (today the approver in `npm-publish` does this; with staging the
version exists only after the npm approval).

### Provenance and stage ID

Revision 2. `GOVERNANCE.md` (Releases) asked for the stage ID "where npm shows" it and for
the signing certificate of the provenance "as npm shows it". npm shows neither before the
approval (O4), so the first check was empty and the second could not be done; and the
rejection rule, under which a stage whose certificate cannot be read matches no run, made
every rejection a security incident.

- **Certificate (decision 11).** The log of the attempt's staging step names the Sigstore
  transparency log entry of the provenance the job signed (its log index, as npm prints
  it). The starter opens that entry in the public Sigstore log (search.sigstore.dev) and
  checks its signing certificate: the issuer is `https://token.actions.githubusercontent.com`;
  the signer is `https://github.com/wardedauth/warded/.github/workflows/release.yml@refs/tags/vX.Y.Z`;
  the run invocation names that run and attempt; the source commit is the signed commit;
  the trigger is `release`; the deployment environment (the certificate extension with OID
  1.3.6.1.4.1.57264.1.23, shown in the test release) is `npm-publish`, which the search
  page shows as the hex bytes `0c:0b:6e:70:6d:2d:70:75:62:6c:69:73:68` (any other bytes
  differ); the runner
  environment (OID 1.3.6.1.4.1.57264.1.11) is `github-hosted`; and the entry was
  integrated while that staging step ran. The certificate is never taken from npm. If the step's log
  names no entry, the entry cannot be opened, or a field is missing or differs, the starter
  does not approve.
- **Binding before the approval (decision 12).** The entry binds to the stage through the
  attempt: the stage's shasum equals the attempt's summary, the entry is the one the same
  staging step printed, its certificate names that attempt, and no second stage of the
  version can exist while one does (F5). That the entry is the stage's own provenance (its
  signed subject) shows only after the approval: the Sigstore search shows no subject, and
  npm shows the provenance only of a published version (O1, O4).
- **After the approval (decision 12).** Besides the published-versions run that lists the
  version as `proven`, the starter checks on npmjs.com (the version's provenance) that its
  transparency log entry is the one checked before the approval (the same log index). If
  not, it is a security incident (`SECURITY.md`); the version is already live, so this
  detects and does not prevent. This check belongs to the confirmation under "Checking
  published versions", not to "Approving on npm": it needs the approval, so it is no check
  that the maintainer who ends an abandoned release could do or fail.
- **Stage ID (decision 13).** No check of the stage ID on npmjs.com. A maintainer who
  approves or rejects with the CLI uses the ID that `npm stage list` shows for the stage
  checked (F7), and where the attempt's staging log has a stage ID, the two are equal.
  Every rejection uses an interactive `npm login`, because the record needs the stage ID and
  `npm stage download` needs it; the login is logged out right after and followed by `npm
  token list`, as for any manual login. npm shows no provenance of a staged version (O4,
  F7), so the record's provenance is the transparency log entry that the staging log of the
  attempt that staged it (as under the edge case "Re-run after staging") names, with what
  its certificate shows, or that no attempt's log names one.
- **Match and "cannot be read" (decision 14).** Under "Rejecting on npm", a stage matches a
  release run only if, besides the identification of the run and the shasum, its
  certificate, read from the entry the attempt's staging log names, passes every check of
  decision 11 for that run and attempt (issuer, signer, run invocation, commit, trigger,
  deployment and runner environment, and time), and its stage ID equals the one in the attempt's log where the
  log has one. A differing field means no match. The certificate cannot be read when the log
  names no entry, the entry cannot be opened, or a field is missing; such a stage matches no
  run either. If the Sigstore log is unavailable, the maintainer
  waits (a staged version is not live); a stage rejected before its entry could be read
  matches no run.

### Ending an abandoned release

Revision 1 ([issue #23](https://github.com/wardedauth/warded/issues/23)). Without it, only
the starter can end a release that is never approved, so a starter who goes silent or loses
access blocks every later release, and the monthly look never rejects its stage.

- **Who and when (decision 6).** The starter can end their release as abandoned at any
  time. Any other maintainer can end it once 14 days have passed since its GitHub release
  was published without an approval of its staged version on npm, and no earlier than 3
  days after the notice below. Whether the starter can be reached is no condition of its
  own: the deadline and the notice cover a starter who is silent or has lost access.
- **Notice (decision 7).** When the 14 days have passed, a maintainer other than the starter
  tells the starter and all maintainers which release and version it is, and that it will be
  ended no earlier than 3 days later; the first such notice starts the 3 days. Until then
  only the starter ends the release as approved or abandoned, by approving its staged
  version after every check under Approval on npm, or by abandoning it (the approver in
  `npm-publish` still rejects the deployment when a check fails); an answer alone does not
  stop the 3 days. The monthly look sends this notice for every release in progress whose
  GitHub release is more than 14 days old and whose staged version is not approved; if the
  maintainer doing the monthly look started that release, they approve or abandon it
  instead.
- **Ending (decision 8).** The maintainer who ends the release first cancels its run if it
  has not completed (cancelling also stops a deployment waiting in `npm-publish`) and waits
  until GitHub shows the run completed; that moment is the cutoff for stages from the run.
  Then they do the checks under Approval on npm that need no approval, as the starter
  would (the tag object is the one the starter shared before the push), and reject, each
  as under "Rejecting on npm" (the record, the tarball, the audit log, the run match): the
  release's staged version, if any, and every other stage that does not match the run of
  a release in progress, each of those as an incident. The release ends when its staged
  version is rejected or, if the run staged none, at the cutoff. They then tell all
  maintainers the reason for abandoning, the run they cancelled, and the record of each
  rejected stage. A staged version approved on npm before it is rejected ends the release
  as approved, not as abandoned.
- **Incidents (decisions 8 and 9).** Rejecting the staged version of an abandoned release is
  not a security incident only if the stage matches the run of its release (as under
  "Rejecting on npm"); no check under "Before approving" or "Approving on npm" failed, in
  the results of the maintainer who ends the release or as any other maintainer reported
  it (a check that cannot be done, for missing input or access, counts as failed), other
  than the two that keep their own exemption under "Rejecting on npm" (an attempt
  that failed after npm accepted the stage, a wrong dist-tag); and, since the release's
  GitHub release, the organization audit log shows no change to the required settings, and
  the history on `main` no change to `.github/allowed_signers`, `release.yml`, or the
  release scripts, that all maintainers did not agree to (as under "Before approving").
  Otherwise it is an incident (`SECURITY.md`), and so is every stage from the run of a
  release ended as abandoned that is staged after the cutoff.

### Published-versions check

Decision 3: its rules do not change. Expected with staging, to be confirmed by the test
release: before the approval the registry shows nothing new (O2), so the check passes
without the staged version; after the approval the version has provenance signed in the
publish job, naming the release run attempt that staged it (O1); that attempt completed
successfully before the approval, so the version is `proven`, not `pending`; the approval
in `npm-publish` stays the check's rule 4. The npm approval is not part of the check: it is
not readable without an npm login (F2). If the test release shows that the check fails on a
staged or approved version, the check is revised by a new decision and a plan revision.
The test release confirmed the expectation (O1, O2, and the two published-versions runs
under Test release); the check does not change. It does not compare the transparency log
entry (threat model, section 3: the Sigstore signature is not verified); the starter does
after the approval (decision 12).

### Documents

- `GOVERNANCE.md` (Releases): the two-person rule with staging (one maintainer starts and
  approves on npm, the other approves in `npm-publish`); the starter's checks and rejection
  above, with the approval on npmjs.com or by a CLI login that is logged out right after; the
  end of a release in progress, before which no next release starts; a rejection ends the
  release and its version number is never staged again; the removed-version finding for a
  stage the maintainers rejected themselves is pinned without an incident; the monthly look at
  staged versions; the confirmation of the published-versions run by the starter; the
  trusted publisher's allowed action among the required settings.
- Threat model (section 3): the diagram ends with the staged version and the approval on
  npm; the trusted publisher setting allows staging only; the paragraph that says only the
  environment `npm-publish` can publish says it can only stage, and a version goes live only
  with the approval on npm; the residual risk is rewritten (below); release invariant 3 says
  the publish job stages and never publishes, and invariant 4 says it stages only the
  checked tarball.
- `docs/quality/security-checklist.md` (section 13, release path): the questions and the
  attack test for staging.
- ADR 0013 records decisions 1–5.
- Revision 1: `GOVERNANCE.md` (Releases) says what the section Ending an abandoned release
  requires, in "Start one release at a time", "Rejecting on npm" (where "the starter first
  rejects every staged version that matches no release run" becomes "the maintainer who
  rejects"), the monthly look, and the removed-version exemption under "Checking published
  versions";
  checklist section 13 asks whether the release runbook lets the other maintainers end an
  abandoned release and keeps its incident rule; ADR 0014 records decisions 6–10 and
  extends ADR 0013, which stays unchanged. The threat model does not change.
- Revision 2: `GOVERNANCE.md` (Releases) says what the section Provenance and stage ID
  requires, in "Approving on npm" (the certificate from the Sigstore log, no stage ID on
  npm), "Rejecting on npm" (the CLI login for the record, the stage ID and the provenance
  in the record from `npm stage list` and the attempt's log entry, the match through that
  entry, what "cannot be read" means), and "Checking published versions" (the check of the
  log entry after the approval, with the starter's confirmation of the published-versions
  run);
  checklist section 13 asks whether the approver reads the certificate from the
  transparency log entry the staging attempt names, never from npm; ADR 0015 records
  decisions 11–14 and extends ADR 0013, which stays unchanged, as does ADR 0014. The threat
  model (section 3) names the public Sigstore log, as its search page shows a certificate,
  among the trusted inputs, and npm's output in the publish job's log (stage ID, log index)
  among the untrusted ones, used only to find the entry, with the shasum as the binding;
  its remaining risk gains L5 and L6. (Amended with Simon's H1, 2026-12-03, relayed: "Ja,
  beide A"; the draft kept the threat model unchanged.)

Residual risk after this change, for the threat model: one compromised GitHub admin
account can still run a changed workflow and stage a version, but it cannot make it live.
Publishing needs a maintainer's npm account and its second factor, either to approve a
staged version or to publish directly (the package refuses tokens, not interactive logins
with two-factor authentication), or to change the trusted publisher back. A maintainer who
approves a staged version without the checks above lets an attacker's version through; the
published-versions check still detects a version without a release run or without an
approval in `npm-publish`.

## Permissions

The workflow's permissions do not change: only the publish job has `id-token: write`. On
npm, the trusted publisher may only stage; approving needs a maintainer's npm account with
publish access and two-factor authentication. npm enforces no rule on who approves; the
runbook does (decision 2).

## Data

None stored. The job summary shows version, dist-tag, and SHA-1 shasum of the tarball.

## Edge cases

- **Re-run after staging.** npm signs and logs the provenance before the upload (F1), so a
  re-run whose staging fails still prints a transparency log entry of its own, naming the
  re-run. The entry checked, and matched for a rejection, is the one in the staging log of
  the attempt that staged the version: the attempt whose staging step ran at the stage's
  date, whose summary holds the stage's shasum, and, for a rejection or an approval with
  the CLI, where it printed one, whose stage ID equals the one `npm stage list` shows. A
  re-run's entry is never that entry. A re-run of a release run whose attempt staged the version
  fails at staging (F5). The starter approves only a staged version whose shasum matches
  the summary of the attempt that staged it and concluded `success`.
- **Staging accepted, attempt failed.** If npm accepted the stage but the attempt failed
  (a network error on the response, a job cancelled after the upload), the starter rejects
  the stage; the release ends, and the next release uses the next patch version.
- **Rejected stage in the registry.** If a rejected stage leaves a key in the registry's
  `time` (L4), the published-versions check reports an unknown removed version and fails
  until the version is pinned as removed, through the usual pull request agreed by all
  maintainers (`GOVERNANCE.md`, Checking published versions). For a stage the maintainers
  rejected themselves (a failed attempt, a wrong dist-tag, an abandoned release under the
  conditions of Ending an abandoned release), whose rejection they told each other at the
  time, the finding is not an incident; the pin pull request names that rejection. A finding for any other rejected stage is an incident.
- **Attacker stages first.** A version staged by someone else under the version of a
  coming release makes the release's staging fail (F5). The stage matches no successful
  run; the starter rejects it, and it is a security incident.
- **Recreated tag or release.** An admin account can delete the GitHub release, move or
  recreate the tag under the same name, and publish a new release whose run stages its own
  tarball with a matching summary. The starter's identification of the run (head commit
  equal to the signed commit, the tag object unchanged on GitHub, the approval on that run)
  refuses it; the shasum alone would not.
- **Never approved.** A staged version that nobody approves stays staged (whether npm
  removes it after a time is not documented); nothing goes live and no dist-tag moves.
  After 14 days, the notice, and 3 more days, any other maintainer ends the release as
  abandoned and rejects the stage, also if its starter is silent or has lost access; the
  monthly look sends the notice if nobody has.
- **Abandoned before staging.** A run that still waits in `npm-publish`, or has not reached
  it, when its release is ended is cancelled. The cutoff is when GitHub shows the run
  completed, so a stage that its own staging step was still uploading is seen and rejected
  before the release ends. A stage from that run that appears after the cutoff (a re-run,
  say) is a security incident.
- **Approved during the notice.** If the starter approves the staged version, after every
  check, before the other maintainer rejects it, the release ends as approved and the
  starter confirms the published-versions run as for any release.
- **Wrong tag.** The dist-tag is fixed at staging (F4). A stage with another dist-tag than
  `latest` is rejected, and the release moves to the next patch version.
- **Trusted publisher not restricted.** If the allowed actions still include publish, a
  changed workflow can publish directly. The settings list in the threat model includes the
  allowed actions; the starter checks them on npm while logged in to approve, and the
  approver in `npm-publish` checks the GitHub settings as today.
- **npm unavailable at approval.** The approval waits; nothing is live in the meantime.
- **Batch approval.** npmjs.com can approve several staged versions at once; the starter
  approves one version at a time, after the checks above.
- **Sigstore log unavailable.** The starter does not approve and the maintainer who rejects
  waits until the entry can be read; nothing is live in the meantime. A stage rejected
  before its entry could be read matches no run (decision 14).
- **No log entry in the staging log.** If the attempt's staging log names no transparency
  log entry, a stage of the version is not approved and matches no run (decisions 11 and
  14); npm signs the provenance before the upload (F1), so a stage the attempt uploaded
  has an entry in its log.
- **Another log entry after the approval.** If the published version's provenance names
  another transparency log entry than the one checked before the approval, the version is
  live and it is a security incident (decision 12); the published-versions check alone
  would not notice, because it does not compare the entry.

## Error handling

Fail closed. A too old npm, a failing tag or tarball check, or a failing `npm stage publish`
fails the publish job, and nothing is staged or published. A failed or missing approval on
npm leaves the version staged, not live. The published-versions check keeps failing closed
on anything it cannot prove.

## Decisions (Simon, 2026-12-02, relayed: "Ja, alle A")

1. Keep both approvals: the deployment approval in `npm-publish` stays, the publish job
   only stages, and the trusted publisher allows staging only.
2. The maintainer who started the release approves the staged version on npm.
3. The published-versions check does not change now; the test release observes O1–O4, and
   a failing check leads to a revision.
4. The next real release, `0.0.3` with the placeholder content, is the test.
5. This lands separately from, and before, the hardware-backed signing keys (issue #14).

Revision 1 (Simon, 2026-12-02, relayed: "Ja, alle A"):

6. Any other maintainer can end a release as abandoned 14 days after its GitHub release
   without an approval on npm, and no earlier than 3 days after a notice; whether the
   starter can be reached is no condition of its own; the monthly look sends the notice.
7. The starter is told twice: by the notice, which only the starter's approval or own
   abandonment ends, and by the message that ends the release, with the reason.
8. Ending a release rejects its waiting deployment or cancels its run, and this is
   recorded; a stage from the run of a release ended as abandoned that is staged after the
   run was cancelled and completed is an incident.
9. Rejecting the stage of an abandoned release is no incident only if the stage matches its
   release's run, no check failed (a check that cannot be done counts as failed), and the
   audit log shows no unagreed change.
10. The monthly look rejects every stage that does not match the run of a release in
    progress, as under "Rejecting on npm".

Revision 2 (Simon, 2026-12-03, relayed: "Ja, alle A"):

11. Before approving, the starter reads the provenance's signing certificate from the
    Sigstore transparency log entry that the attempt's staging step names, never from npm,
    and checks its issuer, signer, run attempt, commit, trigger, deployment environment,
    runner environment, and time; no entry, or a missing or differing field, means no
    approval. Amended (Simon, 2026-12-03, relayed: "Ja, beide A"): the runner environment
    `github-hosted` is one of the fields.
12. The entry binds to the stage through the attempt before the approval; after the
    approval, the starter checks that the published provenance names the same entry, and a
    different one is a security incident.
13. No stage ID check on npmjs.com. A CLI approval or rejection uses the ID `npm stage list`
    shows, equal to the attempt's log where it has one; every rejection uses the CLI login.
14. A stage matches a run only if its certificate, read as in decision 11, passes every
    check of decision 11 for that run; an entry that is missing, cannot be opened, lacks a
    field, or has a differing field means no match. While the
    Sigstore log is unavailable, the maintainer waits.

## Assumptions and limits

- A1: The npm CLI used in CI (11.19.1 at the last run) behaves as the 11.20.0 source and the
  11.19.1 documentation describe staging (F1–F5). The test release confirmed it for staging
  and approval (O1–O3).
- L1: npm does not enforce who approves (F4); the runbook does. A maintainer who approves
  without the checks lets a staged version through.
- L2: A maintainer's npm account with its second factor can still publish directly or
  change the trusted publisher; the published-versions check detects a version published
  outside the release path afterwards.
- L3: Whether a direct `npm publish` through the trusted publisher is refused after the
  setting change rests on npm's documentation (F3); the test release does not try it.
- L4: Whether a rejected version can be staged again, and whether a rejected stage leaves a
  key in the registry's `time`, is neither documented nor observed: the test release only
  approves. A rejected version number is never staged again, so the first does not matter;
  the edge case "Rejected stage in the registry" covers the second.
- L5 (revision 2): Before the approval, nobody compares the transparency log entry's signed
  subject with the staged tarball: the Sigstore search does not show it, and npm shows no
  provenance of a staged version (O4). The entry binds to the stage only through the
  attempt (decision 12); the check after the approval detects a different entry once the
  version is live.
- L6 (revision 2): The certificate check rests on the Sigstore log as the public search
  shows it; neither the starter nor the published-versions check verifies the entry's
  signatures themselves.

## Out of scope

Hardware-backed signing keys and security keys for npm two-factor authentication (issue
#14); changes to the published-versions check (unless the test release requires them, by a
new decision); automating the npm approval; reading staged versions with an npm login in
any workflow; packages other than `@warded/core`; prerelease tags.

## Acceptance criteria

- AC-1: The publish job of `release.yml` stages the checked tarball with `npm stage
  publish`, from the artifact directory, with `--tag latest --access public --provenance
  --ignore-scripts --registry https://registry.npmjs.org/`, after the tag check and the
  tarball check; it runs no `npm publish`, no `npm dist-tag`, and no other npm command
  besides the version check. A `release.yml` whose publish job runs `npm publish` is refused.
- AC-2: The npm version check in the publish job requires 11.15.0 or newer and fails the
  job for an older npm; a lower threshold is refused.
- AC-3: Before staging, the publish job writes the version, the dist-tag, and the SHA-1
  shasum of the checked tarball, computed in the job, to its job summary; no output of npm reaches the summary, and the tag name reaches the step only
  through `TAG`, quoted.
- AC-4: The rest of `release.yml` is unchanged: every existing invariant of the release
  path still holds (`release-workflow.test.ts`).
- AC-5 (manual): `GOVERNANCE.md`, the threat model, the security checklist, and ADR 0013 say
  what the sections Approval on npm, Documents, and the residual risk above require.
- AC-6 (manual): after the merge of AC-1 to AC-5 and before the release of AC-7, a maintainer
  restricts the trusted publisher of `@warded/core` to staging, with the agreement of all
  maintainers, and notes the date and what the settings page shows. Done on 2026-12-03 (see
  Test release).
- AC-7 (manual): the release `0.0.3` runs through staging: signed tag, GitHub release,
  approval in `npm-publish` by the other maintainer, a successful run that staged `0.0.3`.
  Before the npm approval, the maintainers record O2 (the registry's package document) and
  O4 (what npmjs.com shows), and a published-versions run on `main` passes. The starter
  approves after the checks above; then `0.0.3` has provenance naming the release run
  attempt (O1), `latest` is `0.0.3`, the maintainers record O3, and a published-versions
  run on `main` lists `0.0.3` as `proven`. The observations are added to this spec; a
  failing check leads to a revision. Done on 2026-12-03 (see Test release); the
  certificate check could not be done on npm (O4) and led to revision 2.
- AC-8: The package version is `0.0.3`, `VERSION` equals it, and the package content is
  otherwise that of `0.0.2`.
- AC-9: For this tree, the release checks accept the tag `v0.0.3` and a tarball
  `warded-core-0.0.3.tgz` that `npm pack` writes, and refuse `v0.0.2`.
- AC-10 (manual): `GOVERNANCE.md` (Releases), the security checklist (section 13), and ADR
  0014 say what the section Ending an abandoned release requires; ADR 0013 and the threat
  model are unchanged.
- AC-11 (manual): `GOVERNANCE.md` (Releases), the security checklist (section 13), and ADR
  0015 say what the section Provenance and stage ID requires, and the threat model
  (section 3) what its Documents entry for revision 2 requires; no check in the release
  runbook relies on npm showing a stage ID or a signing certificate; ADRs 0013 and 0014 are
  unchanged.

## AC → test

| AC | Test |
|---|---|
| AC-1 | `scripts/test/release-workflow.test.ts` "keeps every invariant of the release path", "refuses npm publish in the publish job" |
| AC-2 | `scripts/test/release-workflow.test.ts` "refuses an npm older than 11.15.0" |
| AC-3 | `scripts/test/release-workflow.test.ts` "writes the tarball's shasum to the summary before staging" |
| AC-4 | `scripts/test/release-workflow.test.ts` (the existing tests) |
| AC-5 | manual (Simon) |
| AC-6 | manual (a maintainer, after the merge) |
| AC-7 | manual (both maintainers, release `0.0.3`) |
| AC-8 | `packages/warded/test/index.test.ts` "is version 0.0.3", "keeps the placeholder content of 0.0.1" |
| AC-9 | `scripts/test/release-version.test.ts` "accepts v0.0.3 for this package", "packs a tarball the tarball check accepts for v0.0.3" |
| AC-10 | manual (Simon) |
| AC-11 | manual (Simon) |

## Test release

AC-6 (2026-12-03): a maintainer edited the trusted publisher of `@warded/core` in place
(repository `wardedauth/warded`, workflow `release.yml`, environment `npm-publish`). Before,
it allowed `npm publish` and `npm stage publish`; after, only `npm stage publish`. npm
answered "Successfully edited Trusted Publisher connection.", status Valid. All maintainers
agreed.

AC-7, release `0.0.3` (2026-12-03):

- The starter signed the tag `v0.0.3` on `12de4ce` (tag object `b336ec1`) and published the
  GitHub release at 11:57:04Z. Release run 47100826174, attempt 1, concluded `success`;
  the other maintainer approved its deployment in `npm-publish`. The attempt staged `0.0.3`
  with dist-tag `latest` and shasum `8ca217552a5ddcde9bf5d350352fbe4d5f398397` (equal to
  its job summary); its staging step printed the stage ID and the transparency log entry
  4229084118.
- Before the approval: the registry's package document was unchanged (O2); npmjs.com showed
  one stage with that shasum, but no stage ID and no certificate (O4). A published-versions
  run on `main` (47108389532) passed and did not list `0.0.3`.
- The certificate could not be checked on npm. By the starter's decision ("Ja, A",
  2026-12-03), it was checked in the public Sigstore log under entry 4229084118 instead:
  issuer, signer `release.yml@refs/tags/v0.0.3`, run invocation of run 47100826174 attempt
  1, commit `12de4ce`, trigger `release`, runner environment `github-hosted`, deployment
  environment `npm-publish` (the extension with OID 1.3.6.1.4.1.57264.1.23), and the
  integration time 12:31:34Z, within the staging step, all matched, as the starter read
  them on the search page before the approval and reported them the same day; the entry
  was not read again. The search page did not show the
  signed subject; the entry was bound to the stage through
  the attempt's log and the time.
- The starter approved on npm at 12:57:02Z. Then `latest` was `0.0.3`, its publish time
  the approval time (O3), and its provenance named the same entry 4229084118 and a subject
  equal to `dist.integrity` (O1). A published-versions run on `main` (47116557128) listed
  `0.0.3` as `proven` and `latest` pointing to it.

Negative case for the certificate check (revision 2, 2026-12-03): the entry of another
release's provenance must fail it. The provenance of `0.0.2`, read from the registry's
attestations, names transparency log entry 4203134460; its signing certificate, decoded
from the bundle, holds the same fields as the entry checked for `0.0.3`, including the
deployment environment `npm-publish` (OID 1.3.6.1.4.1.57264.1.23) and the runner
environment `github-hosted`. Checked against the attempt that staged `0.0.3`, four fields
differ: the signer names `refs/tags/v0.0.2`, the run invocation names run 46670960877
attempt 2 (a re-run attempt), the source commit is `1c5e5d2`, and the entry was integrated
on 2026-12-01 at 15:12:35Z, outside the staging step. So the check refuses it, and a stage
with that entry matches no run. The starter then read entry 4203134460 on
search.sigstore.dev, as the runbook has the check done: the page showed the signer
`release.yml@refs/tags/v0.0.2`, the run invocation of run 46670960877 attempt 2, the
source commit `1c5e5d2`, the integration time 15:12:35Z, the runner environment
`github-hosted`, and the extension with OID 1.3.6.1.4.1.57264.1.23 as the hex bytes
`0c:0b:6e:70:6d:2d:70:75:62:6c:69:73:68` (a UTF-8 string of 11 bytes, `npm-publish`). Against the `0.0.3` entry, only the tag, the commit, the run and
attempt, and the time differed; the issuer, the repository, the trigger `release`, and both
environments were equal. So the page shows every field in which an entry of another
attempt of the same run differs (the attempt and the time). No such entry exists yet: the first attempt of the `0.0.2` run was cancelled before its
publish job ran a step, and the `0.0.3` run had one attempt.

## Revisions

- Revision 1 (2026-12-02, accepted the same day, Simon Kraus, relayed: "Angenommen, beides
  ja"): [issue #23](https://github.com/wardedauth/warded/issues/23).
  Only the starter could end an abandoned release, so a silent starter blocked every later
  release and the edge case "Never approved" was not met. Added: the section Ending an
  abandoned release, decisions 6–10, AC-10, and the edge cases "Abandoned before staging"
  and "Approved during the notice"; changed: the end of a release in progress, the monthly
  look, the edge cases "Never approved" and "Rejected stage in the registry", and
  Documents. AC-7 waits for the merge of AC-10's change.
  Amended the same day (Simon Kraus, relayed: "Ja, (a)"): decision 9 and the Incidents
  bullet fail closed; a check that cannot be done counts as failed, where decision 9 said
  "no check that was done failed".
- Revision 2 (2026-12-03, accepted the same day, Simon Kraus: "Angenommen"): the test release (AC-7) showed that npm shows neither the
  stage ID nor the signing certificate before the approval (O4), so the runbook's
  certificate check could not be done on npm and, read literally, every rejection was a
  security incident ([issue #17](https://github.com/wardedauth/warded/issues/17)). Added:
  F7, O1–O4 as observed, the section Provenance and stage ID, decisions 11–14, the edge
  cases "Sigstore log unavailable", "No log entry in the staging log", and "Another log
  entry after the approval", L5, L6, AC-11, and the section Test release; changed: Approval
  on npm, Published-versions check, A1, AC-6, AC-7, and Documents. Amended the same day
  (Simon Kraus, relayed: "Ja, beide A"), from the security review of the runbook change:
  the threat model names the new inputs and L5, L6 (Documents, AC-11), and the runner
  environment joins the certificate fields (decision 11).
- Revision 3 (2026-12-04, Simon Kraus, relayed: "Ja, A"): in the Ending bullet of Ending
  an abandoned release, the sentence on when the release ends follows the checks and
  rejections, as in `GOVERNANCE.md` (Releases), so it no longer reads as if they came
  after the end. No rule changes.
