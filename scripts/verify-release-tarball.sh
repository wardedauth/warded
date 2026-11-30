#!/usr/bin/env bash
# Usage: scripts/verify-release-tarball.sh DIR TAG TARBALL SHA256
#
# Decides whether the tarball handed over by the build job may be published for
# the release TAG. TAG comes from the release event; TARBALL and SHA256 come from
# the build job, which runs development tools and is not trusted on its own.
# Exit 0 when every check passes; otherwise exit 1 with the reason on stderr.
#   - DIR holds exactly one file, TARBALL, named warded-<version of TAG>.tgz,
#   - its SHA-256 is SHA256 (the handover between the jobs),
#   - every entry lies under package/ without empty, "." or ".." segments, and
#     there is exactly one package/package.json (npm reads the manifest after
#     stripping the first path segment, and the last one would win),
#   - that manifest names warded at the version of TAG.
set -euo pipefail

fail() {
  echo "release tarball check: $*" >&2
  exit 1
}

[ $# -eq 4 ] || fail "usage: verify-release-tarball.sh DIR TAG TARBALL SHA256"
dir="$1"
tag="$2"
tarball="$3"
sha256="$4"

[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "not a release tag: $tag"
version="${tag#v}"
[ "$tarball" = "warded-$version.tgz" ] || fail "tarball $tarball does not belong to tag $tag"

files="$(find "$dir" -mindepth 1 -maxdepth 1)"
[ "$files" = "$dir/$tarball" ] && [ -f "$dir/$tarball" ] && [ ! -L "$dir/$tarball" ] \
  || fail "$dir must hold exactly the file $tarball"

[[ "$sha256" =~ ^[0-9a-f]{64}$ ]] || fail "not a SHA-256: $sha256"
if command -v sha256sum >/dev/null; then
  actual="$(sha256sum "$dir/$tarball" | cut -d' ' -f1)"
else
  actual="$(shasum -a 256 "$dir/$tarball" | cut -d' ' -f1)"
fi
[ "$actual" = "$sha256" ] || fail "the SHA-256 of $tarball does not match the build job"

entries="$(tar -tzf "$dir/$tarball")" || fail "$tarball is not a readable tar.gz"
while IFS= read -r entry; do
  case "$entry" in
    package/*) ;;
    *) fail "entry outside package/: $entry" ;;
  esac
  rest="${entry#package/}"
  rest="${rest%/}"
  [ -z "$rest" ] && continue
  case "/$rest/" in
    *//* | */./* | */../*) fail "entry with an empty, . or .. segment: $entry" ;;
  esac
done <<<"$entries"
[ "$(grep -cFx package/package.json <<<"$entries" || true)" -eq 1 ] \
  || fail "$tarball needs exactly one package/package.json"

manifest="$(tar -xzOf "$dir/$tarball" package/package.json)"
name="$(jq -r '.name // empty' <<<"$manifest" 2>/dev/null)" || fail "package/package.json is not valid JSON"
found="$(jq -r '.version // empty' <<<"$manifest")"
[ "$name" = warded ] && [ "$found" = "$version" ] \
  || fail "the tarball holds ${name:-?}@${found:-?}, the release is warded@$version"

echo "release tarball check: $tarball may be published as warded@$version"
