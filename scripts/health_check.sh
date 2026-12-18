#!/usr/bin/env bash
set -euo pipefail

# Activate virtual environment if present
if [[ -d ".venv/bin" ]]; then
    export PATH=".venv/bin:$PATH"
fi

echo "=== Running Orbit Health Check ==="

echo "1. Checking linter (ruff)..."
ruff check .

echo "2. Checking formatting (ruff format)..."
ruff format . --check

echo "3. Checking types (mypy)..."
mypy bot

echo "4. Running tests (pytest)..."
pytest -q

echo "5. Auditing dependencies (pip-audit)..."
pip-audit

echo "=== All Orbit health checks passed successfully! ==="
