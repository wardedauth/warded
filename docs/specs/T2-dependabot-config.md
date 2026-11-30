# T2 — Valid Dependabot configuration

Status: accepted (2026-11-30)

## Goal

Make `.github/dependabot.yml` valid again, so that Dependabot proposes updates for npm
dependencies and for the pinned action SHAs.

## Behaviour

- Dependabot currently rejects the whole file: the ecosystem `github-actions` does not
  support `semver-major-days` in `cooldown`. No version update runs for either
  ecosystem.
- After the change, `npm` keeps a cooldown of 7 days and 30 days for new majors;
  `github-actions` keeps a cooldown of 7 days for every update.
- Schedule, grouping, and commit message prefixes stay as they are.

## Acceptance criteria

- AC-1: The Dependabot configuration check on the pull request passes. (manual)
- AC-2: The `github-actions` entry sets only `default-days: 7` in `cooldown`; the `npm` entry still sets `default-days: 7` and `semver-major-days: 30`. (manual)

## Permissions

None change. Dependabot opens pull requests that go through the same checks and review
as every other change.

## Data

None.

## Edge cases

- Majors of actions arrive after 7 days instead of 30. They are pinned to a commit SHA
  and reviewed in their pull request like any other change.

## Error handling

Dependabot reports an invalid configuration as a failing check on the commit.

## Out of scope

Other Dependabot settings, security updates (they ignore the cooldown), and the release
workflow (issue #2).

## AC → test

| AC | Test |
|---|---|
| AC-1 | manual: the Dependabot check on the pull request |
| AC-2 | manual: review of `.github/dependabot.yml` |
