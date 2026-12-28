#!/bin/bash
# One command for run.py with the folders setup.sh made. Extra arguments are
# passed on: `go.sh --check` tests the setup, `go.sh --budget 100` runs.
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
export PATH="$HOME/.local/bin:$PATH"
if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -f ~/.xray-key ]; then ANTHROPIC_API_KEY=$(tr -d '[:space:]' < ~/.xray-key); export ANTHROPIC_API_KEY; fi
case " $* " in *' --check '*) set -- --budget 1 "$@" ;; esac
exec "$root/venv/bin/python" "$here/run.py" --data "$root/SWE-bench_Pro-os" --out "$root/results" --ids "$here/tuning-ids.txt" --arms off,on "$@"
