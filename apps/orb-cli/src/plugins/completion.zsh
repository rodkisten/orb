# Orb Zsh completion: contextual candidates first, declarative fallback.
_orb_contextual() {
  local -a candidates plugin_args
  local plugin
  if (( CURRENT > 2 )); then
    plugin="${words[2]}"
    plugin_args=("${words[@]:2}")
    candidates=("${(@f)$(command orb complete-plugin "$plugin" --cursor "$((CURRENT - 3))" --prefix="$PREFIX" -- "${plugin_args[@]}" 2>/dev/null)}")
    candidates=("${(@)candidates:#}")
    if (( ${#candidates} )); then
      compadd -Q -- "${candidates[@]}" && return 0
    fi
  fi
  # Load a fresh declarative tree so newly linked plugins are visible.
  local script
  script="$(command orb completion zsh --static-script)" || return 1
  eval "$script"
  _orb "$@"
}
compdef _orb_contextual orb
