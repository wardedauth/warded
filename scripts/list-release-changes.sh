#!/usr/bin/env bash
# Usage: scripts/list-release-changes.sh MAIN_REF
#
# Prints every commit in the full history of MAIN_REF that changed a release
# file, one per line: hash, committer date, author, subject, separated by tabs,
# with markup characters in author and subject written as character references
# and invisible or reordering characters removed.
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
# Subjects and author names are outside input shown on the run's summary page.
# git log -z hands each commit over as hash, date, author, and subject on their
# own lines, so a tab or anything else in a field cannot shift the columns.
# Each field is decoded as UTF-8 (invalid bytes become U+FFFD, so no removal
# below can join bytes into a new character) and tabs become spaces. Dropped:
# control, format, separator, private-use, and unassigned characters,
# enclosing marks, and the blank filler letters U+115F, U+1160, U+3164, U+FFA0,
# U+2800; runs of combining marks are cut to two. Every character Markdown or
# HTML reads as inline markup is written as a numeric
# character reference, so no entry can hide or disguise the ones around it.
changes="$(git log -z --full-history --format='%H%n%cs%n%an%n%s' "$commit" -- \
  .github/allowed_signers \
  .github/workflows/release.yml \
  'scripts/verify-release-*' \
  'scripts/list-release-changes.*' \
  | perl -MEncode -e '
    local $/ = "\0";
    while (my $record = <STDIN>) {
      chomp $record;
      $record =~ /\A([0-9a-f]{40}|[0-9a-f]{64})\n(\d{4}-\d\d-\d\d)\n([^\n]*)\n([^\n]*)\z/
        or die "unexpected git log record\n";
      my ($hash, $date, @text) = ($1, $2, $3, $4);
      for (@text) {
        $_ = decode("UTF-8", $_);
        s/\t/ /g;
        s/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Me}\x{115f}\x{1160}\x{3164}\x{ffa0}\x{2800}]//g;
        s/(\p{Mn}{2})\p{Mn}+/$1/g;
        s/([&<>`|\$\\!\[\]()*_~])/"&#" . ord($1) . ";"/ge;
        $_ = encode("UTF-8", $_);
      }
      print join("\t", $hash, $date, @text), "\n";
    }
  ')" || fail "cannot read the history of $main"
[ -n "$changes" ] || fail "no change to a release file on $main; the release files are always there"
printf '%s\n' "$changes"
