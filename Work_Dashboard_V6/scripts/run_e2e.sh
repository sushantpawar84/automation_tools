#!/usr/bin/env bash
# Today Work Dashboard - runs the automated E2E tests (Linux / macOS).
# Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE)
#
#   ./scripts/run_e2e.sh sanity            # quick: every feature works
#   ./scripts/run_e2e.sh full              # full regression, every test
#   ./scripts/run_e2e.sh full --headed     # extra arguments go to pytest (e.g. -k planner, --browser-channel=chromium)
# The tests use their own temporary workbook and settings; your tracker is never touched.
set -e
SUITE="${1:-sanity}"; shift || true
case "$SUITE" in sanity|full) ;; *) echo "Usage: $0 [sanity|full] [pytest args]"; exit 2;; esac
cd "$(dirname "$0")/.."
PY=python3; command -v python3 >/dev/null 2>&1 || PY=python
"$PY" -c "import pytest, playwright" 2>/dev/null || "$PY" -m pip install --user -r requirements-dev.txt
mkdir -p test-results
ARGS=(-m pytest tests "--junitxml=test-results/e2e-$SUITE.xml")
[ "$SUITE" = "sanity" ] && ARGS+=(-m sanity)
set +e
"$PY" "${ARGS[@]}" "$@"
CODE=$?
[ $CODE -eq 0 ] && echo "$SUITE E2E suite PASSED" || echo "$SUITE E2E suite FAILED"
exit $CODE
