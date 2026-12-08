# Orb Zsh completion: short-lived, single-entry caches scoped to this shell.
zmodload zsh/datetime
typeset -g _orb_cache_key='' _orb_cache_values='' _orb_static_script=''
typeset -gF _orb_cache_at=0 _orb_static_at=0
_orb_contextual() {
  local -a candidates plugin_args
  local plugin key script
  if (( CURRENT > 2 )); then
    plugin="${words[2]}"
    plugin_args=("${words[@]:2}")
    key="${(qqq)PWD}:${CURRENT}:${(qqq)PREFIX}:${(qqq)words}"
    if [[ "$key" != "$_orb_cache_key" ]] || (( EPOCHREALTIME - _orb_cache_at > 1.0 )); then
      _orb_cache_values="$(command orb complete-plugin "$plugin" --cursor "$((CURRENT - 3))" --prefix="$PREFIX" -- "${plugin_args[@]}" 2>/dev/null)"
      _orb_cache_key="$key"
      _orb_cache_at=$EPOCHREALTIME
    fi
    candidates=("${(@f)_orb_cache_values}")
    candidates=("${(@)candidates:#}")
    if (( ${#candidates} )); then
      compadd -- "${candidates[@]}" && return 0
    fi
  fi
  if [[ -z "$_orb_static_script" ]] || (( EPOCHREALTIME - _orb_static_at > 2.0 )); then
    script="$(command orb completion zsh --static-script)" || return 1
    _orb_static_script="$script"
    _orb_static_at=$EPOCHREALTIME
  fi
  eval "$_orb_static_script"
  # Generated scripts may register their own completion function.
  compdef _orb_contextual orb
  _orb "$@"
}
compdef _orb_contextual orb
