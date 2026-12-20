#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
case "${1:-}" in lab|full) ;; *) echo 'Usage: bash db/evidence/t05/run.sh lab|full' >&2; exit 2;; esac
cd "$root/backend"
exec node --import tsx scripts/t05-deadlocks.ts "$1"
