#!/usr/bin/env bash
# Checks package-lock.json against the OSV database, which also lists known malicious
# packages (OpenSSF), with the official OSV-Scanner image. The lockfile is copied in;
# nothing is mounted. Exit code 1 means vulnerabilities were found.
#   scripts/osv-scan.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
winpath() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }
DIR="$(cd "$(dirname "$0")/.." && pwd)"
# v2.7.1, released 2026-11-09. Update on purpose, with a release at least 7 days old.
IMAGE="ghcr.io/google/osv-scanner:v2.7.1@sha256:a70ffffc2bfd33482953e5d6b64c6fcdb30239717a07b0f0d3ab2859ce3e4cde"
NET="${DEPS_NET:-lunar-resources-insight_proxy-out}"

if ! docker network inspect "$NET" >/dev/null 2>&1; then
  echo "osv-scan.sh: network $NET not found; run docker compose up once to create it" >&2
  exit 1
fi

id=$(docker create --user 65534:65534 --cap-drop ALL --security-opt no-new-privileges \
  --network "$NET" "$IMAGE" scan source --lockfile /package-lock.json)
trap 'docker rm -f "$id" >/dev/null' EXIT
docker cp "$(winpath "$DIR/package-lock.json")" "$id:/package-lock.json" >/dev/null
docker start -a "$id"
