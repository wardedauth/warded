# Security policy

Warded is an authentication library. Security reports come first, before any other work.

## Reporting a vulnerability

**Do not open a public issue, discussion, or pull request.**

Report privately through GitHub:
**[Report a vulnerability](https://github.com/wardedauth/warded/security/advisories/new)**

If you cannot use GitHub, email **security@wardedauth.dev**. The address reaches the
maintainers only. We move the report into a private GitHub advisory and invite you to it
if you have an account.

Please include:

- the affected version or commit,
- what you found and what an attacker could do with it,
- steps to reproduce or a proof of concept,
- a suggested fix, if you have one.

## What to expect

| Step | Target |
|---|---|
| Acknowledgement of your report | within 3 working days |
| First assessment (valid, severity) | within 7 working days |
| Fix or mitigation for critical and high severity | as fast as possible, aiming for 30 days |

Warded is maintained by volunteers. If we cannot meet a target, we tell you.

We keep you informed, credit you in the advisory unless you prefer not to be named, and
agree on the disclosure date with you. Please give us reasonable time to release a fix
before you publish details. Until then, the vulnerability is discussed only in the
private advisory.

## Supported versions

There is no stable release yet. Until `1.0.0`, only the latest published version
receives security fixes.

From `1.0.0`, the current major and the previous major receive security fixes; the
previous major for at least 12 months after the next major is released.

## Scope

In scope: the code in this repository and the packages published under the `@warded`
scope on npm, starting with `@warded/core`.

Out of scope: vulnerabilities in your own application code, in third-party dependencies
(report those upstream, and tell us if Warded is affected), and issues that need a
compromised host or developer machine.

## How we work

Every security-relevant change is reviewed against
[`docs/quality/security-checklist.md`](docs/quality/security-checklist.md) and the
[threat model](docs/security/threat-model.md), and includes a test that attempts the
attack it prevents. Releases are published only from GitHub Actions through npm
trusted publishing with provenance, from a release tag signed by a maintainer and
approved by a second maintainer (see [GOVERNANCE.md](GOVERNANCE.md), Releases).
