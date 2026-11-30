#!/usr/bin/env bash
# Usage: scripts/list-release-changes.sh MAIN_REF
#
# Prints every commit in the full history of MAIN_REF that changed a release
# file, one per line: hash, committer date, author, subject, separated by tabs.
# The release files are .github/allowed_signers, the release workflow, and the
# scripts it runs. No tag or other ref decides where the list starts, and
# --full-history keeps changes that a merged branch made and undid again.
# Exit 1 with the reason on stderr in a shallow clone or when MAIN_REF does not
# name a commit, so a partial history never yields a short list.
set -euo pipefail

fail() {
  echo "release-change listing: $*" >&2
  exit 1
}

[ $# -eq 1 ] || fail "usage: list-release-changes.sh MAIN_REF"
main="$1"

[ "$(git rev-parse --is-shallow-repository)" = false ] \
  || fail "shallow clone; fetch the full history of $main"
commit="$(git rev-parse --verify --quiet "$main^{commit}")" || fail "no commit $main"

git log --full-history --format='%H%x09%cs%x09%an%x09%s' "$commit" -- \
  .github/allowed_signers \
  .github/workflows/release.yml \
  'scripts/verify-release-*' \
  'scripts/list-release-changes.*'
