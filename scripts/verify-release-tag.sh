#!/usr/bin/env bash
# Usage: scripts/verify-release-tag.sh TAG MAIN_REF
#
# Decides whether TAG may be released. Run it in the repository with the tagged
# commit checked out and MAIN_REF fetched. Exit 0 when every check passes;
# otherwise exit 1 with the reason on stderr. The checks, in order:
#   - TAG is vMAJOR.MINOR.PATCH,
#   - refs/tags/TAG is an annotated tag whose tag object carries the same name,
#   - it carries an SSH signature by a key in .github/allowed_signers as it is
#     on MAIN_REF,
#   - it points to a commit on MAIN_REF, and that commit is checked out,
#   - the version in packages/warded/package.json of that commit is TAG
#     without the leading v.
set -euo pipefail

fail() {
  echo "release tag check: $*" >&2
  exit 1
}

[ $# -eq 2 ] || fail "usage: verify-release-tag.sh TAG MAIN_REF"
tag="$1"
main="$2"

[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "not a release tag: $tag"
ref="refs/tags/$tag"

[ "$(git cat-file -t "$ref" 2>/dev/null || true)" = tag ] \
  || fail "$tag is not an annotated tag; a release needs a signed, annotated tag"
[ "$(git for-each-ref --format='%(tag)' "$ref")" = "$tag" ] \
  || fail "the tag object behind $tag was created under another name"

# The signers come from MAIN_REF, never from the tagged commit.
signers="$(mktemp "${TMPDIR:-/tmp}/allowed-signers.XXXXXX")"
trap 'rm -f "$signers"' EXIT
git show "$main:.github/allowed_signers" >"$signers" 2>/dev/null \
  || fail "no .github/allowed_signers on $main"
# Only SSH signatures count: OpenPGP and X.509 would be checked against the
# runner's keyrings instead of allowed_signers.
# git takes the format from the last signature header, so that one must be SSH.
last_header="$(git cat-file tag "$ref" | grep -E '^-----BEGIN [A-Z0-9 ]+-----$' | tail -n 1 || true)"
[ "$last_header" = '-----BEGIN SSH SIGNATURE-----' ] \
  || fail "$tag is not signed by a key in .github/allowed_signers on $main (no SSH signature)"
if ! out="$(git -c gpg.openpgp.program=false -c gpg.x509.program=false \
  -c gpg.ssh.allowedSignersFile="$signers" verify-tag "$ref" 2>&1)"; then
  printf '%s\n' "$out" >&2
  fail "$tag is not signed by a key in .github/allowed_signers on $main"
fi

commit="$(git rev-parse "$ref^{commit}")"
git merge-base --is-ancestor "$commit" "$main" \
  || fail "$tag points to $commit, which is not on $main"
[ "$(git rev-parse HEAD)" = "$commit" ] || fail "the checkout is not the tagged commit"

version="$(git show "$commit:packages/warded/package.json" | jq -r .version)"
[ "v$version" = "$tag" ] || fail "$tag does not match the package version $version"

echo "release tag check: $tag may be released"
