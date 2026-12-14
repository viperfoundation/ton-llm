#!/bin/sh
# Builds the unmodified tonnet-messenger core (client + server) into bin/. Tested with core commit ef4d881, Go 1.26.
set -e
OUT="$(cd "$(dirname "$0")" && pwd)/bin/"
CORE=${CORE:?set CORE to a tonnet-messenger checkout (github.com/TONresistor/tonnet-messenger)}
cd "$CORE" && PATH=$HOME/sdk/go/bin:$PATH GOFLAGS=-buildvcs=false go build -o "$OUT" ./cmd/tonnet-messenger ./cmd/tonnet-messenger-server
