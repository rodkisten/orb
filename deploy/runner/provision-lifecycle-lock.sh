#!/usr/bin/env bash
set -euo pipefail

[[ $EUID == 0 && $# == 0 ]] || exit 1

export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077

assert_protected_directory() {
  local directory=$1 mode

  [[ -d "$directory" && ! -L "$directory" ]] || exit 1
  [[ "$(stat -c %u "$directory")" == 0 ]] || exit 1

  mode=$(stat -c %a "$directory")
  (( (8#$mode & 022) == 0 )) || exit 1
}

assert_protected_directory /opt
assert_protected_directory /opt/orb

directory=/opt/orb/locks

if [[ ! -e "$directory" && ! -L "$directory" ]]; then
  mkdir -m 0755 "$directory"
fi

assert_protected_directory "$directory"

lock="$directory/runner.lifecycle.lock"

# Never replace the inode, including during an upgrade.
if [[ ! -e "$lock" && ! -L "$lock" ]]; then
  (set -o noclobber; : > "$lock")
fi

[[ -f "$lock" && ! -L "$lock" ]] || exit 1
[[ "$(stat -c %u "$lock")" == 0 ]] || exit 1
[[ "$(stat -c %h "$lock")" == 1 ]] || exit 1

chown root:orb-runner "$lock"
chmod 0660 "$lock"

echo "Protected lifecycle lock provisioned"
