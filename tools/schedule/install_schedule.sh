#!/usr/bin/env bash
set -euo pipefail
umask 077

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target_home="$HOME"
dry_run=false
load=false
out_set=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry_run=true; shift ;;
    --load) load=true; shift ;;
    --out)
      if [[ $# -lt 2 || -z "$2" || "$2" != /* ]]; then
        printf '%s\n' '--out requires an absolute directory' >&2; exit 2
      fi
      target_home="${2%/}"; [[ -n "$target_home" ]] || target_home=/
      out_set=true; shift 2 ;;
    *) printf 'Unknown argument: %s\n' "$1" >&2; exit 2 ;;
  esac
done
if $load && $out_set; then
  printf '%s\n' '--load cannot be combined with --out' >&2; exit 2
fi

install_dir="$target_home/Library/Application Support/stock-intel"
agent_dir="$target_home/Library/LaunchAgents"
log_dir="$target_home/Library/Logs/stock-intel"
printf 'Create directories: %s (700), %s, %s (700)\n' "$install_dir" "$agent_dir" "$log_dir"
printf 'Copy schedule files and prompts to %s (files 600; runner scripts 700)\n' "$install_dir"
printf 'Generate three plist files in %s (644); working directory /tmp\n' "$agent_dir"
if $load; then
  printf '%s\n' 'Replace existing agents with launchctl bootout and bootstrap.'
else
  printf '%s\n' 'Do not load or change active agents.'
fi
if $dry_run; then exit 0; fi

mkdir -p "$install_dir/prompts" "$agent_dir" "$log_dir"
chmod 700 "$install_dir" "$install_dir/prompts" "$log_dir"
for file in run_intel_schedule.js run_intel_schedule.sh verify_agy_isolation.js; do
  install -m 600 "$script_dir/$file" "$install_dir/$file"
done
chmod 700 "$install_dir/run_intel_schedule.js" "$install_dir/run_intel_schedule.sh"
for file in "$script_dir"/prompts/*.md; do
  install -m 600 "$file" "$install_dir/prompts/$(basename "$file")"
done
for mode in morning evening weekly; do
  label="com.ziiyuliao.stock.intel-$mode"
  template="$script_dir/$label.plist.template"
  dest="$agent_dir/$label.plist"
  tmp_file="$(mktemp "$agent_dir/.stock-intel.XXXXXX")"
  if ! node -e '
    const fs = require("fs");
    const [template, home] = process.argv.slice(1);
    const escaped = home.replace(/[&<>"\x27]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","\x27":"&apos;"})[c]);
    process.stdout.write(fs.readFileSync(template, "utf8").replace(/__HOME__/g, () => escaped));
  ' "$template" "$target_home" > "$tmp_file"; then
    rm -f "$tmp_file"; exit 1
  fi
  chmod 644 "$tmp_file"
  mv -f "$tmp_file" "$dest"
done
if $load; then
  domain="gui/$(id -u)"
  for mode in morning evening weekly; do
    label="com.ziiyuliao.stock.intel-$mode"
    if launchctl print "$domain/$label" >/dev/null 2>&1; then
      launchctl bootout "$domain/$label"
    fi
  done
  for mode in morning evening weekly; do
    label="com.ziiyuliao.stock.intel-$mode"
    launchctl bootstrap "$domain" "$agent_dir/$label.plist"
  done
fi
