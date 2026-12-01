# 0008 — Release from SSH-signed tags with a second maintainer's approval
Date: 2026-12-01 · Status: accepted

## Context

Releases of `@warded/core` are to be published only by a GitHub Actions workflow
([issue #2](https://github.com/wardedauth/warded/issues/2)). The workflow needs a rule
for who may start a release, how that is proven, who approves it, and what the approver
sees. The workflow file runs from the tagged commit, so the settings around it and the
approver carry part of the protection.

## Problem

How is a release started, authorized, and approved?

## Options

- **Signature format.** SSH only, checked against `.github/allowed_signers` on `main`;
  or also OpenPGP, which adds a second keyring and the format confusion the tag check is
  built to avoid. Hardware-backed SSH keys (`sk-ssh-ed25519`) resist a stolen laptop key
  but need a security key per maintainer.
- **Trigger.** A published GitHub release (two deliberate steps: signed tag, release); or
  a tag push (one step, cannot be held back); either with or without a wait timer.
- **Approver's view.** The full history on `main` of the signer file, `release.yml`, and
  the release scripts (cannot be shortened by any ref); changes since the last published
  release (shorter, needs a registry lookup and more logic to trust); or the signer file
  only (simplest, hides workflow changes).

## Recommendation

SSH only, starting with Simon's key, with hardware-backed keys required for keys added
later; trigger on a published release with tags `vX.Y.Z` only; publishing waits in the
environment `npm-publish` for a maintainer other than the one who started the run, with
no administrator bypass and deployments only from `v*` tags; the approver sees the full
history of the release files.

## Decision

Proposed by Simon Kraus on 2026-12-01: the recommendation above, for signature
format, signers, trigger, approval, and the approver's view.

Accepted on 2026-12-01 by consensus of both maintainers. Both maintainers
waived the 7-day comment period in pull request #7, because the project is
pre-alpha.

## Consequences

- `.github/allowed_signers` starts with Simon's SSH key, once he confirms the key is
  current; every further key is hardware-backed and added through a reviewed pull
  request (ADR 0007).
- With two maintainers, every release needs both: one signs and starts it, the other
  approves; the approver is never the person who signed the tag.
- Pre-release versions need a later change to the tag rule.
- The release-change listing grows with the history; revisit if it becomes hard to read.
