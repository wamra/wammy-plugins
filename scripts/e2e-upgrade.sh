#!/usr/bin/env bash
# Upgrade test of index-status under real `claude plugin` and `claude -p` (see e2e-upgrade.mjs).
# Usage: scripts/e2e-upgrade.sh mac|linux|windows
# The model behind `claude -p` is a local Ollama, so there is no API key and no token cost.
#   E2E_MODEL        Ollama model (default qwen3-4b-ct32k: qwen3:4b with num_ctx 32768)
#   E2E_OUT          results folder (default .git/ci-local/e2e-<os>)
#   mac:     E2E_PORTS (default 17391,17392; a real dashboard on 7391 is never asked), E2E_OLLAMA_URL
#   linux:   E2E_DOCKER_IMAGE (default node:22-trixie-slim), E2E_OLLAMA_URL (default the Docker host)
#   windows: the winci VM; E2E_WIN_CLAUDE is a Windows claude.exe on this
#            machine (copied into the guest once), E2E_OLLAMA_URL defaults to winci's host_ip
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OS="${1:?usage: scripts/e2e-upgrade.sh mac|linux|windows}"
OUT="${E2E_OUT:-$(git -C "$ROOT" rev-parse --absolute-git-dir)/ci-local/e2e-$OS}"
WORK="$(mktemp -d)"
KIT="$WORK/kit"
# winci syncs the working tree, so for Windows the kit has to be inside it (untracked, removed afterwards).
if [ "$OS" = windows ]; then
  KIT="$ROOT/.e2e-kit"
  [ ! -e "$KIT" ] || { echo "$KIT exists: another run is active, or remove it" >&2; exit 2; }
fi
trap 'rm -rf "$KIT" "$WORK"' EXIT
rm -rf "$OUT"; mkdir -p "$OUT" "$KIT/new"

# The kit: each old release as it was committed, and the plugin of this working tree as new/.
# old version -> the commit that released it
for v in 1.1.0:e158f05 1.7.0:596886d; do
  mkdir -p "$KIT/${v%%:*}"
  git -C "$ROOT" archive "${v##*:}:plugins/index-status" | tar -xf - -C "$KIT/${v%%:*}"
done
cp -R "$ROOT/plugins/index-status/." "$KIT/new/"
cp "$ROOT/scripts/e2e-upgrade.mjs" "$KIT/"

case "$OS" in
mac)
  ANTHROPIC_BASE_URL="${E2E_OLLAMA_URL:-http://127.0.0.1:11434}" \
    node "$KIT/e2e-upgrade.mjs" --kit "$KIT" --out "$OUT" --ports "${E2E_PORTS:-17391,17392}" --guard
  ;;
linux)
  name="e2e-upgrade-$$"
  trap 'docker rm -f "$name" >/dev/null 2>&1; rm -rf "$KIT" "$WORK"' EXIT
  rc=0
  COPYFILE_DISABLE=1 tar -C "$KIT" -cf - . | docker run -i --name "$name" --add-host=host.docker.internal:host-gateway \
    -e ANTHROPIC_BASE_URL="${E2E_OLLAMA_URL:-http://host.docker.internal:11434}" -e E2E_MODEL="${E2E_MODEL:-}" \
    "${E2E_DOCKER_IMAGE:-node:22-trixie-slim}" bash -c '
      set -e
      mkdir /kit /out && tar -xf - -C /kit
      command -v git >/dev/null && command -v ps >/dev/null || { apt-get update -qq >/dev/null && apt-get install -y -qq git procps ca-certificates >/dev/null; }
      command -v claude >/dev/null || npm install -g --silent @anthropic-ai/claude-code >/dev/null
      node /kit/e2e-upgrade.mjs --kit /kit --out /out' || rc=$?
  docker cp "$name:/out/." "$OUT/"
  exit $rc
  ;;
windows)
  winci="${WINCI:-$(command -v winci || echo "$HOME/.local/bin/winci")}"
  exe="${E2E_WIN_CLAUDE:?set E2E_WIN_CLAUDE to a Windows claude.exe (win32-arm64 on an ARM guest)}"
  cfg="${XDG_CONFIG_HOME:-$HOME/.config}/winci/config.json"
  conf() { node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] || ""' "$cfg" "$1"; }
  "$winci" up
  guest="$("$winci" status | sed -n 's/^ssh \([^ ]*@[^ ]*\): ok$/\1/p')"
  [ -n "$guest" ] || { echo "winci status reports no ssh connection" >&2; exit 1; }
  state="$(conf state_dir)"; state="${state:-$HOME/.local/state/winci}"
  key="$(conf ssh_key)"
  sshopts=(-o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new -o "UserKnownHostsFile=$state/known_hosts" -o HostKeyAlias=winci-guest)
  [ -z "$key" ] || sshopts+=(-i "$key")
  sum="$(shasum -a 256 "$exe" | cut -c1-12)"
  dir="$(conf guest_dir)"; dir="${dir:-C:/winci}/e2e"
  have="$(ssh "${sshopts[@]}" "$guest" "if exist ${dir//\//\\}\\claude-$sum.exe echo yes" | tr -d '\r')"
  if [ "$have" != yes ]; then
    ssh "${sshopts[@]}" "$guest" "if not exist ${dir//\//\\} mkdir ${dir//\//\\}"
    scp "${sshopts[@]}" "$exe" "$guest:$dir/claude-$sum.exe"
  fi
  url="${E2E_OLLAMA_URL:-http://$(conf host_ip):11434}"
  rc=0
  "$winci" run --repo "$ROOT" -- "
\$env:ANTHROPIC_BASE_URL = '$url'
\$env:E2E_MODEL = '${E2E_MODEL:-}'
\$env:CLAUDE_CODE_GIT_BASH_PATH = Join-Path \$env:ProgramFiles 'Git\\bin\\bash.exe'
\$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not \$node) { \$node = '$(conf guest_dir)/tools/node/node.exe'; \$env:Path = (Split-Path \$node) + ';' + \$env:Path }
& \$node --test --test-name-pattern='^processes:' .e2e-kit/new/scripts/index-status.test.mjs
if (\$LASTEXITCODE -ne 0) { exit \$LASTEXITCODE }
& \$node .e2e-kit/e2e-upgrade.mjs --kit .e2e-kit --out (Join-Path \$env:RUNNER_TEMP 'out') --claude '$dir/claude-$sum.exe'
" 2>&1 | tee "$OUT/winci.log" || rc=$?
  sed -n 's/^E2E-EVIDENCE //p' "$OUT/winci.log" | tr -d '\r' > "$OUT/evidence.json"
  exit $rc
  ;;
*) echo "unknown target: $OS (mac, linux, windows)" >&2; exit 2 ;;
esac
