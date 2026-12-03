#!/bin/sh
# Installs the runtimes the code editor offers into Piston. Safe to re-run: installed ones are skipped.
set -u
PISTON="${PISTON_URL:-http://piston:2000}"

until curl -sf "$PISTON/api/v2/runtimes" >/dev/null; do sleep 1; done

install() {
  echo "installing $1 $2"
  curl -s -X POST -H 'Content-Type: application/json' \
    -d "{\"language\":\"$1\",\"version\":\"$2\"}" "$PISTON/api/v2/packages"
  echo
}

install python 3.12.0
install node 20.11.1
install deno 1.32.3  # runs TypeScript (see pistonRuntimes in internal/sandbox/run.go)
install java 15.0.2
install go 1.16.2

curl -s "$PISTON/api/v2/runtimes"
echo
