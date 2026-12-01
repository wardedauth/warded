# Contributing to Warded

Thanks for your interest. Warded is early and the core API is still moving, so please
open an issue or a discussion before you write code for a larger change.

## Ground rules

1. **Security problems go to [SECURITY.md](SECURITY.md)**, never into issues, discussions,
   pull requests, or commit messages.
2. **Every commit is signed off** under the
   [Developer Certificate of Origin](https://developercertificate.org/) (DCO): use
   `git commit -s`. The sign-off certifies that you wrote the change or have the right to
   submit it under the project's license (Apache-2.0). We use no CLA.
3. **No breaking changes outside a major release.** If your change alters public types,
   documented behavior, the database schema, or plugin contracts, it is breaking (see
   [ADR 0004](docs/DECISIONS/0004-stability-policy.md)).
4. **Security-relevant changes need an attack test**: a test that tries the attack the
   code prevents and fails without your change. The
   [security checklist](docs/quality/security-checklist.md) lists the tests each area
   needs.
5. **New dependencies need a reason** in the pull request. Prefer none.

## Development

Requirements: Node.js 24 (see `.nvmrc`; CI also tests 22 and 26) and pnpm in the version
pinned in `package.json` (pnpm switches to it on its own).

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Dependency safety: pnpm refuses versions published less than three days ago, versions
whose publishing trust is weaker than before, dependencies from git URLs or tarballs, and
install scripts that nobody reviewed. Do not loosen these settings in
`pnpm-workspace.yaml` without a written reason.

## Commits and pull requests

Pull requests are merged by squashing. The **title and description of the pull request
become the commit on `main`**, so they matter more than the commits on your branch.

- **Title:** a [Conventional Commit](https://www.conventionalcommits.org/) subject, at
  most 72 characters including the ` (#123)` GitHub appends, lower case after the type,
  no full stop. Types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`,
  `chore`, `revert`. Example: `fix(session): rotate the id after a role change`.
- **Breaking change:** `!` after the type or scope (`feat(storage)!: …`) and a paragraph
  `BREAKING CHANGE: …` in the description. Only accepted for a new major.
- **Description:** what changed and why, in English, wrapped at 72 characters. End with
  `Closes #N` or `Part of #N` where it applies.
- Commits on your branch can be small and informal, but each needs the sign-off.
- Keep pull requests small and about one thing.
- CI must be green: lint, typecheck, tests and build on Node 22, 24 and 26, the secret
  scan, and the dependency review.
- A maintainer reviews pull requests from contributors. A pull request that changes a
  path in [`.github/CODEOWNERS`](.github/CODEOWNERS) (the release- and security-critical
  paths) needs an approving review from a code owner, given after the last push; the
  branch rules on `main` require it.

## Issues

Use the issue forms: bug reports and feature requests. Questions go to
[Discussions](https://github.com/wardedauth/warded/discussions) (see
[SUPPORT.md](SUPPORT.md)).

## Decisions

Significant decisions are recorded as ADRs in [`docs/DECISIONS`](docs/DECISIONS). If your
change reverses or extends one, propose a new ADR in your pull request; the process is in
[GOVERNANCE.md](GOVERNANCE.md).

## Code of Conduct

By taking part you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).
