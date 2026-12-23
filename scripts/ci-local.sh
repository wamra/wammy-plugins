#!/usr/bin/env bash
# Runs the install job of .github/workflows/ci.yml with no GitHub Actions:
#   mac    on this Mac, under a throwaway HOME and CLAUDE_CONFIG_DIR, so the real ~/.claude is untouched (macos-latest)
#   linux  in Docker (node 22, arm64 native)                                                         (ubuntu-latest)
# Windows is not covered by these two: the local Windows VM has no internet, and the job clones plugins from GitHub.
# Opt-in upgrade tests of index-status under real `claude -p` sessions against a local Ollama (scripts/e2e-upgrade.sh,
# which lists their settings): e2e-mac, e2e-linux, e2e-windows (the winci VM; needs E2E_WIN_CLAUDE). Slow: minutes each.
# Like CI, it installs the marketplace from this checkout, and the index plugins from the "plugin"
# branches on GitHub, so it tests what users get today, not unpublished builds.
# Usage: scripts/ci-local.sh [mac] [linux] [e2e-mac] [e2e-linux] [e2e-windows]   default: mac linux. Exit 0 only when every job passed.
# Logs: .git/ci-local/<job>.log
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
LOGS="$(git rev-parse --absolute-git-dir)/ci-local"; mkdir -p "$LOGS"
JOBS=("$@"); [ ${#JOBS[@]} -gt 0 ] || JOBS=(mac linux)
TMPROOT="$(mktemp -d)"; trap 'chmod -R u+w "$TMPROOT" 2>/dev/null; rm -rf "$TMPROOT"' EXIT

# The steps of the CI job, run inside the target environment from a copy of the checkout.
read -r -d '' STEPS <<'SH'
set -euo pipefail
claude plugin validate .
claude plugin marketplace add "$PWD"
plugins=$(node -p 'require("./.claude-plugin/marketplace.json").plugins.map(p => p.name).join(" ")')
test -n "$plugins"
for p in $plugins; do claude plugin install "$p@wammy-plugins"; done
claude plugin list
cache="${CLAUDE_CODE_PLUGIN_CACHE_DIR:-${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins}/cache/wammy-plugins"
echo "== powershell-lsp scripts parse"
start=$(find "$cache/powershell-lsp" -maxdepth 3 -path '*/scripts/start-pses.ps1' | head -1)
test -n "$start" || { echo "missing powershell-lsp scripts"; exit 1; }
if command -v pwsh >/dev/null; then
  (cd "$(dirname "$start")" && pwsh -NoProfile -Command '
    $ErrorActionPreference = "Stop"
    foreach ($name in "start-pses.ps1", "ensure-pses.ps1", "pses-common.ps1") {
      $errors = $null
      $file = (Resolve-Path $name).ProviderPath
      [void][System.Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$errors)
      if ($errors) { $errors; exit 1 }
      "parsed $name"
    }')
else echo "SKIP: no pwsh here (the mac job parses them)"; fi
echo "== bash-lsp runs"
wb=$(find "$cache/bash-lsp" -maxdepth 3 -path '*/bin/bash-lsp' | head -1)
test -n "$wb" || { echo "missing bash-lsp launcher"; exit 1; }
test -x "$wb" && echo "launcher is executable"
sh "$wb" version
echo "== rattle-lsp runs"
rl=$(find "$cache/rattle-lsp" -maxdepth 3 -path '*/bin/rattle-lsp' | head -1)
test -n "$rl" || { echo "missing rattle-lsp launcher"; exit 1; }
test -x "$rl" && echo "launcher is executable"
sh "$rl" version
echo "== mermaid-view encoders agree"
js=$(find "$cache/mermaid-view" -maxdepth 6 -name mmlink.mjs | head -1)
py=$(find "$cache/mermaid-view" -maxdepth 6 -name mmlink.py | head -1)
test -n "$js" && test -n "$py" || { echo "missing mermaid-view encoder"; exit 1; }
python=$(command -v python3 || command -v python)
a=$(printf 'graph TD; A-->B' | node "$js" --theme dark)
b=$(printf 'graph TD; A-->B' | "$python" "$py" --theme dark)
echo "$a"
test "$a" = "https://mermaid-view.pages.dev/#d=b1.Z3JhcGggVEQ7IEEtLT5C&theme=dark"
test "$a" = "$b"
src=$(for i in $(seq 1 60); do echo "  N$i --> N$((i + 1))"; done)
printf 'flowchart TD\n%s\n' "$src" > long.mmd
for cmd in "node $js" "$python $py"; do
  link=$($cmd long.mmd)
  case "$link" in https://mermaid-view.pages.dev/#d=z1.*) ;; *) echo "unexpected link: $link"; exit 1 ;; esac
  node -e '
    const zlib = require("node:zlib"), fs = require("node:fs");
    const body = process.argv[1].split("#d=z1.")[1].split("&")[0];
    const text = zlib.inflateRawSync(Buffer.from(body, "base64url")).toString("utf8");
    if (text !== fs.readFileSync("long.mmd", "utf8").trim()) { console.error("round trip differs"); process.exit(1); }
  ' "$link"
done
echo "== index binaries run"
for name in session-index code-index specs-index; do
  bin=$(find "$cache/$name" -maxdepth 3 -path "*/bin/$name" | head -1)
  test -n "$bin" || { echo "missing $name launcher"; exit 1; }
  test -x "$bin" || { echo "$name launcher is not executable"; exit 1; }
  sh "$bin" version
done
echo "== index-status plugin tests"
st=$(find "$cache/index-status" -maxdepth 4 -name index-status.mjs | head -1)
test -n "$st" || { echo "missing index-status script"; exit 1; }
test -f "$(dirname "$st")/../assets/page.html" && test -f "$(dirname "$st")/../assets/d3.min.js"
node --test "$(dirname "$st")/index-status.test.mjs"
SH

tree_tar() { git ls-files -z -co --exclude-standard | while IFS= read -r -d '' f; do [ -e "$f" ] && printf '%s\0' "$f"; done | COPYFILE_DISABLE=1 tar --null -T - -cf -; }

job_mac() {
  local h="$TMPROOT/home" w="$TMPROOT/work"
  mkdir -p "$h" "$w" && tree_tar | tar -xf - -C "$w" || return 1
  (cd "$w" && env HOME="$h" CLAUDE_CONFIG_DIR="$h/.claude" XDG_CONFIG_HOME="$h/.config" bash -c "$STEPS")
}

job_linux() {
  tree_tar | docker run --rm -i -e STEPS="$STEPS" node:22-trixie-slim bash -c '
    set -e
    apt-get update -qq >/dev/null && apt-get install -y -qq git python3 ca-certificates >/dev/null
    npm install -g --silent @anthropic-ai/claude-code >/dev/null
    mkdir /w && cd /w && tar -xf - && bash -c "$STEPS"'
}

job_e2e-mac() { "$ROOT/scripts/e2e-upgrade.sh" mac; }
job_e2e-linux() { "$ROOT/scripts/e2e-upgrade.sh" linux; }
job_e2e-windows() { "$ROOT/scripts/e2e-upgrade.sh" windows; }

failed=0; declare -a RESULTS=()
for j in "${JOBS[@]}"; do
  declare -F "job_$j" >/dev/null || { echo "unknown job: $j (jobs: mac linux e2e-mac e2e-linux e2e-windows)" >&2; exit 2; }
  start=$SECONDS; printf '== %s ... ' "$j"
  if "job_$j" >"$LOGS/$j.log" 2>&1; then s=PASS; else s=FAIL; failed=1; fi
  echo "$s ($((SECONDS - start))s, log $LOGS/$j.log)"
  RESULTS+=("$(printf '%-11s %s %5ss' "$j" "$s" "$((SECONDS - start))")")
done
echo; echo "ci-local wammy-plugins @ $(git rev-parse --short HEAD)"; printf '  %s\n' "${RESULTS[@]}"
exit $failed
