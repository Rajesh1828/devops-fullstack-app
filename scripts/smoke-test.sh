#!/usr/bin/env bash
# Smoke test the running stack. Usage: ./scripts/smoke-test.sh [base_url]
set -euo pipefail
BASE="${1:-http://localhost:8080}"

echo "-> frontend";            curl -fsS "$BASE/" | grep -q "<div id=\"root\">"
echo "-> create task via API"; ID=$(curl -fsS -X POST "$BASE/api/tasks" -H 'Content-Type: application/json' \
                                  -d '{"title":"smoke test"}' | sed -E 's/.*"id":([0-9]+).*/\1/')
echo "-> list tasks";          curl -fsS "$BASE/api/tasks" | grep -q "smoke test"
echo "-> delete task $ID";     curl -fsS -X DELETE "$BASE/api/tasks/$ID" -o /dev/null
echo "Smoke test passed"
