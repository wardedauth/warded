#!/usr/bin/env bash
# Usage: scripts/list-release-changes.sh MAIN_REF
#
# Prints every commit in the full history of MAIN_REF that changed a release
# file, one per line: hash, committer date, author, subject, separated by tabs,
# with markup characters in author and subject written as character references.
# The release files are .github/allowed_signers, the release workflow, and the
# scripts it runs. No tag or other ref decides where the list starts, and
# --full-history keeps changes that a merged branch made and undid again.
# MAIN_REF is a full ref name such as refs/remotes/origin/main, so no tag of the
# same short name can stand in for it. Exit 1 with the reason on stderr in a
# shallow clone, when MAIN_REF does not name a commit, or when nothing is
# listed, so a partial history never yields a short list.
set -euo pipefail
# Objects as stored: no refs/replace/* may swap the signer file or the history.
export GIT_NO_REPLACE_OBJECTS=1

fail() {
  echo "release-change listing: $*" >&2
  exit 1
}

[ $# -eq 1 ] || fail "usage: list-release-changes.sh MAIN_REF"
main="$1"
for tool in git perl; do
  command -v "$tool" >/dev/null || fail "missing tool: $tool"
done

[[ "$main" == refs/* ]] || fail "MAIN_REF must be a full ref name such as refs/remotes/origin/main: $main"
[ "$(git rev-parse --is-shallow-repository)" = false ] \
  || fail "shallow clone; fetch the full history of $main"
# An exact lookup: rev-parse would fall back to refs/tags/$main when $main is missing.
commit="$(git show-ref --verify --hash "$main" 2>/dev/null)" || fail "no commit $main"
commit="$(git rev-parse --verify --quiet "$commit^{commit}")" || fail "no commit $main"

# Pathspecs as written: globs on, no case folding, whatever the environment says.
unset GIT_LITERAL_PATHSPECS GIT_GLOB_PATHSPECS GIT_NOGLOB_PATHSPECS GIT_ICASE_PATHSPECS
changes="$(git log --full-history --format='%H%x09%cs%x09%an%x09%s' "$commit" -- \
  .github/allowed_signers \
  .github/workflows/release.yml \
  'scripts/verify-release-*' \
  'scripts/list-release-changes.*')"
[ -n "$changes" ] || fail "no change to a release file on $main; the release files are always there"
# Subjects and author names are outside input shown on the run's summary page.
# Drop control characters, C1 controls, and the invisible or reordering Unicode
# characters (zero-width, bidi, line and paragraph separators, BOM), and write
# every character Markdown or HTML reads as inline markup as a numeric
# character reference, so no entry can hide or disguise the ones around it.
printf '%s\n' "$changes" | LC_ALL=C perl -pe '
  s/[\x00-\x08\x0b-\x1f\x7f]//g;
  s/\xc2[\x80-\x9f]|\xd8\x9c|\xe2\x80[\x8b-\x8f\xa8-\xae]|\xe2\x81[\xa6-\xa9]|\xef\xbb\xbf//g;
  s/([&<>`|\$\\!\[\]()*_~])/"&#" . ord($1) . ";"/ge;
'
