#!/usr/bin/env bash
# Usage: scripts/verify-release-tarball.sh DIR TAG TARBALL SHA256
#
# Decides whether the tarball handed over by the build job may be published for
# the release TAG. TAG comes from the release event; TARBALL and SHA256 come from
# the build job, which runs development tools and is not trusted on its own.
# Exit 0 when every check passes; otherwise exit 1 with the reason on stderr.
#   - DIR holds exactly one regular file, TARBALL, named
#     warded-core-<version of TAG>.tgz,
#   - the archive itself is checked by verify-release-tarball.mjs (Node.js
#     built-ins only, independent of the host's tar): its SHA-256, its form,
#     its paths, and its single manifest.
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
command -v node >/dev/null || fail "missing tool: node"

[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || fail "not a release tag: $tag"
version="${tag#v}"
[ "$tarball" = "warded-core-$version.tgz" ] || fail "tarball $tarball does not belong to tag $tag"

files="$(find "$dir" -mindepth 1 -maxdepth 1)" || fail "cannot read $dir"
[ "$files" = "$dir/$tarball" ] && [ -f "$dir/$tarball" ] && [ ! -L "$dir/$tarball" ] \
  || fail "$dir must hold exactly the file $tarball"
[[ "$sha256" =~ ^[0-9a-f]{64}$ ]] || fail "not a SHA-256: $sha256"

exec node "$(dirname "$0")/verify-release-tarball.mjs" "$dir/$tarball" "$version" "$sha256"
