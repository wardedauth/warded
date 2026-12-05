# Governance

Warded is a community project under the Apache License 2.0. No company owns it, and it
takes no venture capital. This document says who decides what, and how.

## Maintainers

| Maintainer | GitHub |
|---|---|
| Simon Kraus | [@skraus2](https://github.com/skraus2) |
| Luca Gruillich | [@LucaGruillich](https://github.com/LucaGruillich) |

Maintainers review and merge pull requests, triage issues and security reports, and
publish releases. A contributor becomes a maintainer after sustained, high-quality
contributions, on the proposal of a maintainer and with the agreement of all current
maintainers. A maintainer who is inactive for six months, or who asks to step down,
becomes an emeritus maintainer.

The project aims for at least three maintainers who work for different employers, so
that no single person or company can stall or capture it.

## Decisions

- **Day-to-day changes** are decided in the pull request. A maintainer approves and
  merges.
- **Significant changes** are anything that changes the public API, the storage
  interface, the database schema, plugin contracts, security behavior, cryptography, or
  this document. Each one is a pull request that adds an ADR to
  [`docs/DECISIONS`](docs/DECISIONS). How it is accepted depends on the project phase
  ([ADR 0010](docs/DECISIONS/0010-decide-significant-changes-by-phase.md)):
  - **Before the first beta**, the change is accepted when all maintainers approve it in
    the pull request; a maintainer who opened the pull request approves by opening it.
    There is no minimum comment period, and the ADR is merged with status `accepted`.
    Without the approval of all maintainers, the change goes through the RFC process.
  - **From the first beta on**, the change goes through a request for comments (RFC):
    the ADR has status `proposed`, and the pull request stays open for comment for at
    least 7 days.
- **Project phase:** the project is before its first beta while the `status` that
  `@warded/core` exports on `main` (in `packages/warded/src/index.ts`) is `pre-alpha` or
  `alpha`. The first merge that sets another value starts the beta phase for good, even
  if the value changes back later. The phase at the time a pull request is merged
  decides which process applies to it.
- Maintainers decide by consensus. When consensus fails, a simple majority of maintainers
  decides; the reasoning goes into the ADR.
- An accepted ADR is never rewritten. A new ADR supersedes it.

## Releases

- Releases are staged on npm only by the release workflow
  [`.github/workflows/release.yml`](.github/workflows/release.yml) through npm trusted
  publishing, never from a laptop and never with an npm token, and a staged version goes
  live only when a maintainer approves it on npm with two-factor authentication
  ([ADR 0013](docs/DECISIONS/0013-stage-releases-for-approval-on-npm.md)). The one exception
  reserved the name: a maintainer published `@warded/core` (`packages/warded`) at
  version `0.0.1` once by hand, built from a fresh clone of a `main` commit whose CI
  passed, with two-factor authentication. That package exports only `VERSION` and
  `status` and contains no authentication code. Right after it, publishing access was
  set to "Require two-factor authentication and disallow tokens".
- **Starting a release.** A maintainer whose key is in
  [`.github/allowed_signers`](.github/allowed_signers) signs an annotated tag `vX.Y.Z`
  on a `main` commit whose `packages/warded/package.json` has version `X.Y.Z`
  (`git tag -s`), notes the full ID of the tag object that `git rev-parse
  refs/tags/vX.Y.Z` prints (not an abbreviation) and shares it with the other
  maintainers, pushes the tag, and publishes a GitHub release for it. Publishing the
  release starts the workflow; a tag alone starts nothing.
- **Start one release at a time.** GitHub keeps only one waiting run, and a further
  release cancels the queued one. A release is in progress from its GitHub release until
  its staged version is approved on npm and a run of the published-versions workflow
  lists it as `proven`, until its staged version is rejected, or until it is ended as
  abandoned (see "Ending an abandoned release"). The release run ends before the approval
  on npm, so the end of the run does not end the release, and neither does a run that
  failed before staging (see the next item). The next release starts only after that.
- **Re-running a release run.** A run failed before staging when an attempt concluded
  without success (failed, cancelled, or timed out) and no attempt started its staging
  step ("Stage on npm"); its release stays in progress ([ADR 0021](docs/DECISIONS/0021-re-run-a-release-run-that-failed-before-staging.md)).
  Only the maintainer who started the release re-runs its run, only with "Re-run all
  jobs" (never "Re-run failed jobs" or a single job), and only if every attempt so far
  was started by them and ended without success before its staging step for a cause
  outside the checks, as the attempt's log, or for a waiting deployment the message
  below, shows it: a network, registry, or artifact service error, a runner failure, a
  timeout outside a check step (in an action's setup, the artifact upload or download,
  or the runner), or a deployment waiting in `npm-publish` without a review request. A
  check fails when it reports what it checks as wrong: the tag check, the listing of
  release changes, the install, lint, typecheck, tests, build and pack, the tarball
  check, the npm version check, or a deployment rejected in `npm-publish`; a timeout
  during a check step is a failed check. The tag fetch and the tag check run together in
  one step of each job ("Verify the signed release tag" in `check` and `build`, "Verify
  the signed release tag after the approval" in `publish`): a timeout, a cancellation, a
  runner failure, or any other failure during such a step is a failed check, except a
  transport error: git's error in the log, before the tag check started, shows that git
  could not reach GitHub or read its answer (a network, DNS, TLS, or HTTP 5xx error; an
  answer such as "repository not found" or an access error is not one).
  Git reporting that the release tag or `main` does not exist is a failed check, and a
  missing release tag is also a security incident ([SECURITY.md](SECURITY.md)). After a
  failed check in such a step and before the release ends, the starter compares the tag
  on GitHub (`git ls-remote origin refs/tags/vX.Y.Z`) with the tag object they shared
  before the push: a tag that is missing or points to another object is an incident too.
  The starter also reads the tag line of every tag step of every attempt of the run (see
  "Checks"); one that does not show the shared tag object is an incident, whatever
  `ls-remote` shows. No `v*` tag is ever deleted or moved. A deployment waiting without a
  review request leaves no log: before cancelling the run, the starter tells all
  maintainers the run, the attempt, and that no review request appears, and that message
  records the cause; the approver confirms that none reached them. While the deployment
  still waits, the approver reads the run's pending deployments (`gh api
  repos/wardedauth/warded/actions/runs/<run>/pending_deployments`), and their
  confirmation records what the call returned for `npm-publish`: listed or not, its
  reviewers, and `current_user_can_approve`. The starter cancels for a re-run only after
  that confirmation; a call made after the cancel does not count. If the call lists
  `npm-publish` and says the approver can approve, the approver reviews the deployment as
  under "Before approving" instead, the starter tells all maintainers that the message no
  longer applies, and nothing is cancelled. The recorded result changes nothing else.
  - Otherwise (a failed check, a cause neither the log nor that message with the
    approver's confirmation shows, or GitHub refusing a re-run), the starter ends the
    release as abandoned (see "Ending an
    abandoned release") and tells all maintainers the release, its version, the run, the
    failed attempt, and its cause; the cutoff is when GitHub shows the run completed. For
    a missing or moved release tag they also report the incident with the run, the
    attempt, git's error, and the tag object they found. If
    an attempt started its staging step, no re-run follows: once the run has completed, a
    stage from a failed attempt is rejected as under "Rejecting on npm", which ends the
    release, and without a stage the starter ends the release as abandoned.
  - A run is never re-run after its release ended. Any maintainer who sees an attempt
    started after the end cancels it; the starter or the approver cancels one started by
    anyone but the starter, and the release is then ended as abandoned. Either way they
    tell all maintainers. A stage from such an attempt is never approved and is rejected
    as under "Rejecting on npm", with its rule for incidents; one from an attempt after
    the end is always an incident.
  - A version whose release ended without an approval on npm is never staged again: the
    next release uses the next patch version (version bump, signed tag, GitHub release).
    No `v*` tag is deleted, moved, or created again for the same version.
- **Checks.** Every job verifies the tag against `.github/allowed_signers` as it is on
  `main` before it installs anything, and the publish job verifies it again after the
  approval. The check and build jobs run without the publishing credential; the publish
  job installs nothing and accepts only a tarball that holds `@warded/core` at the
  version of the tag. Before any check of the tag object, each tag step prints a *tag
  line*, `release tag check: refs/tags/vX.Y.Z is TYPE ID` (the object git fetched for the
  tag and its type), and a *main line* with the `main` commit it checks against
  ([ADR 0023](docs/DECISIONS/0023-print-and-compare-the-fetched-release-tag-object.md)). A
  tag line *shows the shared tag object* when it names type `tag` and exactly the full ID
  the starter shared before the push. The approver compares the tag lines before
  approving, the starter before approving on npm and after a failed tag check, and
  whoever ends a release without an approval on npm, by a rejection or as abandoned,
  reads the tag line of every tag step of every attempt of its run before the release
  ends. A tag line that does not show the shared tag object means the check does not
  match: the approver rejects the deployment, the starter does not approve on npm, no
  stage matches the run, and it is a security incident ([SECURITY.md](SECURITY.md)),
  whatever `git ls-remote` shows later; the report names the run, the attempt, the step,
  and the tag line. A tag step whose log is missing (its logs or its run deleted) counts
  as a tag line that does not show the shared tag object. A tag step whose log exists but
  has no tag line failed before the check resolved the tag (a fetch error, a missing ref
  or object); the rules above for such a step stay.
  The main line is for the record: an incident report quotes it, and no check compares it.
- **Two-person rule:** every release needs two maintainers, each with their own
  approval. Staging waits in the protected environment `npm-publish` until a maintainer
  other than the one who started the run approves. Only the starter re-runs a release run
  (see "Re-running a release run"). GitHub blocks the person who started the run attempt
  or the one who started the initial run (which one is not documented); the starter
  starts both, so the approver is also never the person who signed the tag or published
  the release, also after a re-run. The published-versions check does not rely on that:
  it refuses a version whose publishing attempt was not started by the run's starter, or
  whose approver is not another pinned maintainer. The staged version then goes
  live only when the maintainer who started the release (signed the tag and published
  the GitHub release) approves it on npm. npm does not enforce who approves; this
  runbook does.
- **Before approving**, the approver checks on GitHub, not only on the run's summary
  page: the tag is on `main` and the run's commit is the tagged commit; the tag check
  passed; the tag lines of the tag steps in `check` and `build` of the attempt, and for
  an attempt after the first those of every earlier attempt of the run, show the shared
  tag object (see "Checks"); every change to `.github/allowed_signers`, `release.yml`,
  and the release scripts since the last release, as listed on the summary page and in
  the history of those files on `main`, was agreed by all maintainers; and the required
  settings below are unchanged (organization audit log). The listing runs from the
  tagged commit, so the history on GitHub is the reference. For an attempt after the first, the approver
  also checks that the starter started it and every earlier attempt, that the check and
  build jobs ran in it (each started after the attempt did), that the release has not
  ended, and that every earlier attempt ended without success before its staging step
  for a cause outside the checks, as its log, or the starter's message for a waiting
  deployment, shows it. If anything does not match, the approver rejects the deployment
  and tells the other maintainers.
- **Approving on npm.** The maintainer who started the release approves on npmjs.com
  (the package's staged versions). An approval with `npm stage approve` needs an
  interactive `npm login`, which is logged out right after and followed by `npm token
  list`, as for any manual login. While logged in, the starter checks that the trusted
  publisher of `@warded/core` still allows staging only. Before approving, the starter
  checks:
  - exactly one staged version of `@warded/core` exists, and it is the version of the
    tag;
  - its dist-tag is `latest`, and it was staged by the trusted publisher, not by a
    person;
  - the release run is identified on GitHub, not by its summary: it is a run of
    `.github/workflows/release.yml` started by the `release` event of the GitHub release
    the starter published; its head commit is the commit the starter signed; the tag
    `vX.Y.Z` on GitHub still points to the tag object the starter noted and shared before
    the push;
    the attempt whose summary holds the shasum is the one that staged the version and
    concluded `success`; and the deployment of that attempt was approved in `npm-publish`
    by the other maintainer. A run or attempt under the same tag name alone does not
    count;
  - the attempt that staged the version was started by the starter (its triggering actor
    on GitHub), its check, build, and publish jobs all ran in it (each started after the
    attempt did), and every earlier attempt of the run ended without success before its
    staging step started;
  - the tag lines of all three tag steps in the attempt that staged the version, and of
    every earlier attempt of the run, show the shared tag object (see "Checks");
  - the staged version's shasum equals the SHA-1 shasum in that attempt's job summary;
    npm does not show the stage ID on npmjs.com, so an approval with `npm stage approve`
    uses the ID that `npm stage list` shows for this stage, and where that attempt's
    staging step printed a stage ID, the two are equal;
  - the Sigstore signing certificate of the provenance that attempt signed, read in the
    public Sigstore log, never on npm: the log of the attempt's staging step names its
    transparency log entry (the log index), which the starter opens on
    search.sigstore.dev. Its issuer is `https://token.actions.githubusercontent.com`; its
    signer is
    `https://github.com/wardedauth/warded/.github/workflows/release.yml@refs/tags/vX.Y.Z`;
    its run invocation names that run and attempt; its source commit is the signed
    commit; its trigger is `release`; its deployment environment (the certificate
    extension with OID 1.3.6.1.4.1.57264.1.23) is `npm-publish`: where the search page
    shows it as hex, the bytes are exactly `0c:0b:6e:70:6d:2d:70:75:62:6c:69:73:68`, and
    any other bytes are a differing field; its runner environment
    (OID 1.3.6.1.4.1.57264.1.11) is `github-hosted`; and the entry was
    integrated while that staging step ran. If the log names no entry, the entry cannot be
    opened, or a field is missing or differs, the starter does not approve. The entry
    binds to the stage only through the attempt: the search does not show what it signed,
    and npm shows the provenance only after the approval (see "Checking published
    versions");
  - the checks under "Before approving" were done by the approver in `npm-publish`;
  - the release was not ended as abandoned (see "Ending an abandoned release").

  The starter approves one version at a time, never several at once.
- **Rejecting on npm.** A rejection removes a stage for good, so before every rejection
  the maintainer who rejects records the stage's ID (as `npm stage list` shows it), who
  staged it, its version, dist-tag, shasum, and provenance, keeps its tarball (`npm stage
  download`), checks the organization audit log, and tells the other maintainers. npm
  shows no provenance of a staged version, so the record holds the transparency log entry
  that the staging log of the attempt that staged it names, with what its certificate
  shows, or that no attempt's log names one. Listing and downloading need an interactive
  `npm login`, which is logged out right after and followed by `npm token list`. A stage
  matches a release run
  only if the trusted publisher staged it from an attempt of that release's run,
  identified on GitHub as under "Approving on npm" (its release event, signed head
  commit, unchanged tag object, every tag line of the run showing the shared tag object
  (a missing log of a tag step counts as one that does not), and the approval of the
  attempt in `npm-publish` by the other maintainer; the attempt need not have concluded
  `success`), its shasum equals
  that attempt's summary, the signing certificate in the transparency log entry that the
  attempt's staging log names passes every check under "Approving on npm" for that run
  and attempt, and, where the attempt's log has a stage ID, it equals the one `npm stage
  list` shows. A differing field means no match. The certificate cannot be read when the
  log names no entry, the entry cannot be opened, or a field is missing; such a stage
  matches no run either. While the Sigstore log is unavailable, the maintainer waits (a
  staged version is not live); a stage rejected before its entry could be read matches
  no run. If
  anything does not match, the maintainer who rejects first rejects every staged version
  that matches no release run. The release's own staged version is approved only after
  that, and only if it passes every check above; otherwise it is rejected too. Every
  rejected stage is a security incident ([SECURITY.md](SECURITY.md)), except a stage that
  matches its release's run and is rejected because its attempt failed after npm
  accepted it (a network error on the response, a cancelled job), because of a wrong
  dist-tag, or because its release was abandoned and no incident under "Ending an
  abandoned release" applies. A rejection ends the release, and a rejected version number,
  like the version of any release that ended without an approval on npm, is never staged
  again: the next release uses the next patch version (version bump, signed tag, GitHub
  release). A re-run of a run that already staged its
  version fails at staging; the starter approves only the stage whose shasum matches the
  summary of the attempt that staged it. npm signs the provenance before the upload, so a
  re-run still prints a transparency log entry of its own; the entry that counts is the
  one in the staging log of the attempt that staged the version (its staging step ran at
  the stage's date, its summary holds the shasum, and, for a rejection or an approval
  with the CLI, a stage ID it printed equals the one `npm stage list` shows), never a
  re-run's.
- **Ending an abandoned release.** The starter can end their release as abandoned at any
  time. Any other maintainer can end it once 14 days have passed since its GitHub release
  was published without an approval of its staged version on npm, and no earlier than 3
  days after the notice below. Whether the starter can be reached is no condition of its
  own.
  - Notice: when the 14 days have passed, a maintainer other than the starter tells the
    starter and all maintainers which release and version it is, and that it will be
    ended no earlier than 3 days later; the first such notice starts the 3 days. Until
    then only the starter ends the release as approved or abandoned, by approving its
    staged version after every check under "Approving on npm" or by abandoning it; a
    failed check still rejects the deployment in `npm-publish` or the stage as above. An
    answer alone does not stop the 3 days.
  - Ending: the maintainer who ends the release first cancels its run if it has not
    completed (cancelling also stops a deployment waiting in `npm-publish`) and waits
    until GitHub shows the run completed; that moment is the cutoff for stages from the
    run. They do the checks under "Approving on npm" that need no approval, as the
    starter would (the tag object is the one the starter shared before the push),
    including the tag line of every tag step of every attempt of the run, and
    reject, each as under "Rejecting on npm", the release's staged version, if any, and
    every other stage that does not match the run of a release in progress, each of those
    as an incident. The release ends when its staged version is rejected or, if the run
    staged none, at the cutoff. They then tell all maintainers the reason, the run they
    cancelled, and the record of each rejected stage. A staged version approved on npm
    before it is rejected ends the release as approved, not as abandoned; a stage from
    the run that is staged after the cutoff is never approved.
  - Incidents: rejecting the staged version of an abandoned release is not a security
    incident only if the stage matches the run of its release; no check under "Before
    approving" or "Approving on npm" failed, in the results of the maintainer who ends
    the release or as another maintainer reported it (a check they cannot do, for
    missing input or access, counts as failed), other than a failed attempt or a
    wrong dist-tag, which keep their exemption under "Rejecting on npm"; and since the
    GitHub release the organization audit log shows no change to the required settings,
    and the history on `main` no change to `.github/allowed_signers`, `release.yml`, or
    the release scripts, that all maintainers did not agree to. Otherwise it is an
    incident ([SECURITY.md](SECURITY.md)), and so is every stage from the run of a
    release ended as abandoned that is staged after the cutoff.
- **Checking published versions.** The workflow
  [`.github/workflows/published-versions.yml`](.github/workflows/published-versions.yml)
  checks every version of `@warded/core` on npm daily, after every run of the release
  workflow, and on demand ([ADR 0012](docs/DECISIONS/0012-check-published-versions-on-a-schedule.md)).
  A version passes when it is `proven` (a signed tag on `main`, matching provenance, a
  successful release run of this repository on the tag's commit, and rule 4: the run's
  starter, the user who started its first attempt, also started the attempt that
  published, as both its actor and its triggering actor; the starter is a pinned
  maintainer; and another pinned maintainer approved the run in `npm-publish`, users
  compared by their GitHub user ID) or `pinned`; a version released less than an hour ago whose run is still going is
  `pending` (a publish time up to five minutes ahead of the runner's clock counts as
  now). Any other result fails the run.
  - After the approval on npm, the maintainer who started the release confirms that a
    run of the workflow on `main` after the approval (scheduled, or started on `main`)
    lists the new version as `proven` in its job summary, and starts the workflow on
    `main` if none does yet. Before the approval the version does not exist on npm. The
    starter also checks on npmjs.com (the version's provenance) that its transparency log
    entry is the one checked before the approval (the same log index); if not, it is a
    security incident ([SECURITY.md](SECURITY.md)): the version is live, so this check
    detects and does not prevent.
  - Once a month, a maintainer confirms that the workflow is enabled (GitHub disables
    scheduled workflows after 60 days without activity) and that in its last scheduled run
    the job `check` ran and passed; a skipped job is not a pass. GitHub notifies only one
    user of a failed run, and that user can be the account under attack. At the same
    time, the maintainer checks on npm that the trusted publisher of `@warded/core` still
    allows staging only, and looks at its staged versions: every stage that does not
    match the run of a release in progress is rejected as under "Rejecting on npm", with
    its rule for incidents. For every release in progress whose GitHub release is more
    than 14 days old and whose staged version is not approved, the maintainer sends the
    notice under "Ending an abandoned release", or approves or abandons it if they started
    it. The published-versions check cannot see staged versions.
  - Every `not proven` result is a security incident ([SECURITY.md](SECURITY.md)), and so
    is every `could not check`, except one from a source error followed by a passing run.
    `pending` within the hour is not. Nor is an unknown removed version that is a stage
    the maintainers rejected themselves without an incident under "Rejecting on npm" (a
    failed attempt or a wrong dist-tag, each matching its release's run, or an abandoned
    release under the conditions of "Ending an abandoned release") and whose rejection
    they told each other at the time; the pull request that pins it names that
    rejection. A finding for any other rejected stage is an incident.
  - The pins in [`scripts/published-versions.json`](scripts/published-versions.json) (the
    versions the release path cannot prove, the versions removed from the registry, the
    IDs GitHub assigned to this repository and its owner, and the maintainers' GitHub user
    IDs) change only through a pull request agreed by all maintainers. A version that cannot be proven, such as one whose
    release run is no longer available, is pinned with the reason only after the
    maintainers have checked it, and only once every dist-tag points to a proven version.
  - The maintainers' pins (`maintainers`, an ID and a login each, at least two) follow the
    table under "Maintainers". The pull request that adds a maintainer there adds their
    ID, and its reviewer checks the ID against the login (`gh api users/<login> --jq .id`).
    A maintainer who becomes emeritus leaves the pins as a retired signing key leaves
    `.github/allowed_signers`: only once every dist-tag points to a version that remaining
    maintainers started and approved (otherwise a new release comes first), and the pull
    request that removes them pins every version they started or approved as unproven,
    with the reason. While fewer than two maintainers would remain, an emeritus maintainer
    stays pinned until a new maintainer is pinned. Until removed, the check accepts their
    account as starter or approver, also for a new release; the environment `npm-publish`
    no longer lists them as a reviewer, and the audit log remains the check.
  - If this repository is renamed or transferred, it keeps its ID, and every check fails
    until a pull request agreed by all maintainers changes the repository name in the
    script (and, after a transfer, the pinned owner ID) and pins every earlier version
    with the reason. A recreated repository has a new ID, so the workflow's guard, which
    names the pinned ID, skips the job there and nothing fails: maintainers who recreate
    the repository change the pinned IDs and the guard in one such pull request, and
    accept the new repository only once they have ruled out that an attacker recreated
    it. In both cases the check then fails on the dist-tags until a new release moves
    them, and that pull request says so.
- **Signing keys.** Only SSH signatures count. A key is added by a pull request to
  `.github/allowed_signers` with a code owner's approval; keys added from now on are
  hardware-backed (`sk-ssh-ed25519`, [ADR 0008](docs/DECISIONS/0008-signed-tags-and-approved-releases.md)).
  A key is retired by removing its line, never by `valid-before` or `valid-after`: git
  checks those against the tag's own date, which the signer chooses. A key is retired
  only once every dist-tag points to a version signed by a remaining key (otherwise a new
  release comes first), and the pull request that retires it pins the versions it signed
  as unproven, with the reason.
- **Withdrawing a release.** A staged version that is not approved yet is rejected on
  npm. Deleting the tag or the GitHub release does not remove a version from npm;
  `npm deprecate` and a new patch release are the way out.
- **Required settings**, listed in the [threat model](docs/security/threat-model.md)
  (section 3, Build and release): the tag ruleset for `v*`, the branch ruleset on `main`
  with code-owner review ([ADR 0007](docs/DECISIONS/0007-code-owner-review-for-critical-paths.md)),
  the rules of the environment `npm-publish`, and the npm trusted publisher
  ([ADR 0009](docs/DECISIONS/0009-npm-trusted-publisher.md)), whose only allowed action
  is staging ([ADR 0013](docs/DECISIONS/0013-stage-releases-for-approval-on-npm.md)). A change to any of them
  needs the agreement of all maintainers.
- **npm account:** the npm organization `warded` owns the scope `@warded` and every
  package in it, starting with `@warded/core` ([ADR 0006](docs/DECISIONS/0006-core-package-name.md)).
  Its members are only the maintainers listed above, every member uses two-factor
  authentication, no maintainer holds an npm token that can write to the scope, and
  every `@warded/*` package requires two-factor authentication and refuses tokens for
  publishing. Each maintainer checks their own tokens with `npm token list` after every
  login, and once a month a maintainer looks up the unscoped name `warded` and the
  scope `@warded` on npm (see the [threat model](docs/security/threat-model.md),
  section 3).
- Versions follow the [stability policy](docs/DECISIONS/0004-stability-policy.md).

## Security

Vulnerabilities are handled privately as described in [SECURITY.md](SECURITY.md). Until a
fix is released, they are discussed only in the private GitHub security advisory.

## Code of Conduct

Everyone in the project follows the [Code of Conduct](CODE_OF_CONDUCT.md). The maintainers
enforce it.

## Changes to this document

Changes to governance follow the process for significant changes above and need the
agreement of all maintainers, in both phases.
