#!/bin/bash
# Prepares Ubuntu (WSL or a machine of its own) for run.py: system packages,
# Docker, Claude Code, a Python environment and the task data. Safe to run
# again. Asks for your Linux password once, for the system packages.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
step() { printf '\n== %s\n' "$1"; }

step '1/5 system packages'
sudo apt-get update -qq
sudo apt-get install -y -qq git curl ca-certificates python3 python3-venv >/dev/null

step '2/5 Docker'
if ! command -v docker >/dev/null; then sudo apt-get install -y -qq docker.io >/dev/null; fi
if ! docker info >/dev/null 2>&1; then
  sudo service docker start >/dev/null 2>&1 || true
  sudo usermod -aG docker "$USER"
fi

step '3/5 Claude Code'
export PATH="$HOME/.local/bin:$PATH"
command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash
grep -q '.local/bin' ~/.bashrc 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
claude --version

step '4/5 Python environment'
python3 -m venv "$root/venv"
"$root/venv/bin/pip" install -q pandas tqdm

step '5/5 task data'
[ -d "$root/SWE-bench_Pro-os" ] || git clone -q --depth 1 https://github.com/scaleapi/SWE-bench_Pro-os "$root/SWE-bench_Pro-os"

printf '\nSETUP DONE\n'
