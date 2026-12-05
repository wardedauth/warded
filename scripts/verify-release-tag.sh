#!/usr/bin/env bash
# Usage: scripts/verify-release-tag.sh TAG MAIN_REF
#
# Decides whether TAG may be released. Run it in the repository with the tagged
# commit checked out and MAIN_REF fetched. MAIN_REF is a full ref name such as
# refs/remotes/origin/main, so no tag of the same short name can stand in for it. Exit 0 when every check passes;
# otherwise exit 1 with the reason on stderr. The checks, in order:
#   - TAG is vMAJOR.MINOR.PATCH,
#   - refs/tags/TAG exists; stdout gets "release tag check: refs/tags/TAG is
#     TYPE ID" (the object it points to and git's type for it),
#   - MAIN_REF is a full ref name of a commit; stdout gets "release tag check:
#     MAIN_REF is commit ID". Both lines come from git only, before any check
#     of the tag object, and never anything from the tag object's content,
#   - refs/tags/TAG is an annotated tag whose tag object carries the same name,
#   - its signature, as git detects the format, is SSH, by a key in
#     .github/allowed_signers as it is on MAIN_REF,
#   - it points to a commit on MAIN_REF, and that commit is checked out,
#   - the version in packages/warded/package.json of that commit is TAG
#     without the leading v.
set -euo pipefail
# Objects as stored: no refs/replace/* may swap the signer file or the history.
export GIT_NO_REPLACE_OBJECTS=1

fail() {
  echo "release tag check: $*" >&2
  exit 1
}

[ $# -eq 2 ] || fail "usage: verify-release-tag.sh TAG MAIN_REF"
tag="$1"
main="$2"
for tool in git ssh-keygen jq; do
  command -v "$tool" >/dev/null || fail "missing tool: $tool"
done

[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "not a release tag: $tag"

# Exact lookups: git would fall back to other refs of a similar name, so
# refs/tags/TAG is resolved once and only its object ID is used from here on.
not_annotated="$tag is not an annotated tag; a release needs a signed, annotated tag"
ref="$(git show-ref --verify --hash "refs/tags/$tag" 2>/dev/null)" || fail "no tag $tag"
ref_type="$(git cat-file -t "$ref")" || fail "$not_annotated"
echo "release tag check: refs/tags/$tag is $ref_type $ref"

[[ "$main" == refs/* ]] || fail "MAIN_REF must be a full ref name such as refs/remotes/origin/main: $main"
# An exact lookup: rev-parse would fall back to refs/tags/$main when $main is missing.
main_commit="$(git show-ref --verify --hash "$main" 2>/dev/null)" || fail "no commit $main"
main_commit="$(git rev-parse --verify --quiet "$main_commit^{commit}")" || fail "no commit $main"
echo "release tag check: $main is commit $main_commit"

[ "$ref_type" = tag ] || fail "$not_annotated"
[ "$(git cat-file tag "$ref" | sed -n -e '/^$/q' -e 's/^tag //p')" = "$tag" ] \
  || fail "the tag object behind $tag was created under another name"

# The signers come from MAIN_REF, never from the tagged commit.
signers="$(mktemp "${TMPDIR:-/tmp}/allowed-signers.XXXXXX")"
trap 'rm -f "$signers"' EXIT
git show "$main_commit:.github/allowed_signers" >"$signers" 2>/dev/null \
  || fail "no .github/allowed_signers on $main"

# Only SSH signatures count: OpenPGP and X.509 would be checked against the
# runner's keyrings instead of allowed_signers. Git verifies the block that
# starts at the last line beginning with any known signature header, and takes
# the format from that line's prefix; this check reads the tag the same way.
# Verification runs with the OpenPGP and X.509 programs disabled, so a tag git
# reads as one of those fails even where this rule and git's might differ.
verified=yes
out="$(git -c gpg.openpgp.program=false -c gpg.x509.program=false \
  -c gpg.ssh.allowedSignersFile="$signers" verify-tag "$ref" 2>&1)" || verified=no
last_header="$(git cat-file tag "$ref" \
  | grep -a -E '^-----BEGIN (PGP SIGNATURE|PGP MESSAGE|SIGNED MESSAGE|SSH SIGNATURE)-----' \
  | tail -n 1 || true)"
[[ "$last_header" == '-----BEGIN SSH SIGNATURE-----'* ]] \
  || fail "$tag is not signed by a key in .github/allowed_signers on $main (no SSH signature)"
if [ "$verified" != yes ]; then
  printf '%s\n' "$out" >&2
  fail "$tag is not signed by a key in .github/allowed_signers on $main"
fi

commit="$(git rev-parse "$ref^{commit}")"
git merge-base --is-ancestor "$commit" "$main_commit" \
  || fail "$tag points to $commit, which is not on $main"
[ "$(git rev-parse HEAD)" = "$commit" ] || fail "the checkout is not the tagged commit"

version="$(git show "$commit:packages/warded/package.json" | jq -r .version)" \
  || fail "no readable packages/warded/package.json at $tag"
[ "v$version" = "$tag" ] || fail "$tag does not match the package version $version"

echo "release tag check: $tag may be released"
