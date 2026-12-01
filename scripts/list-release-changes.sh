#!/usr/bin/env bash
# Usage: scripts/list-release-changes.sh MAIN_REF
#
# Prints every commit in the full history of MAIN_REF that changed a release
# file, one per line: hash, committer date, author, subject, separated by tabs.
# The release files are .github/allowed_signers, the release workflow, and the
# scripts it runs. No tag or other ref decides where the list starts, and
# --full-history keeps changes that a merged branch made and undid again.
# MAIN_REF is a full ref name such as refs/remotes/origin/main, so no tag of the
# same short name can stand in for it. Exit 1 with the reason on stderr in a
# shallow clone, when MAIN_REF does not name a commit, or when nothing is
# listed, so a partial history never yields a short list.
set -euo pipefail

fail() {
  echo "release-change listing: $*" >&2
  exit 1
}

[ $# -eq 1 ] || fail "usage: list-release-changes.sh MAIN_REF"
main="$1"

[[ "$main" == refs/* ]] || fail "MAIN_REF must be a full ref name such as refs/remotes/origin/main: $main"
[ "$(git rev-parse --is-shallow-repository)" = false ] \
  || fail "shallow clone; fetch the full history of $main"
commit="$(git rev-parse --verify --quiet "$main^{commit}")" || fail "no commit $main"

# Pathspecs as written: globs on, no case folding, whatever the environment says.
unset GIT_LITERAL_PATHSPECS GIT_GLOB_PATHSPECS GIT_NOGLOB_PATHSPECS GIT_ICASE_PATHSPECS
changes="$(git log --full-history --format='%H%x09%cs%x09%an%x09%s' "$commit" -- \
  .github/allowed_signers \
  .github/workflows/release.yml \
  'scripts/verify-release-*' \
  'scripts/list-release-changes.*')"
[ -n "$changes" ] || fail "no change to a release file on $main; the release files are always there"
printf '%s\n' "$changes"
