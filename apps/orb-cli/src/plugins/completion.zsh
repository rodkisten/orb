# Contextual completion for native commands and installed Orb plugins.
zmodload zsh/datetime

typeset -g _orb_cache_key=''
typeset -g _orb_cache_values=''
typeset -g _orb_static_script=''
typeset -gF _orb_cache_at=0
typeset -gF _orb_static_at=0

_orb_contextual() {
  local -a candidates descriptions plugin_args lines
  local plugin key script line value description kind rest

  if (( CURRENT > 2 )); then
    plugin="${words[2]}"
    plugin_args=("${words[@]:2}")

    key="${(qqq)PWD}:${CURRENT}:${(qqq)PREFIX}:${(qqq)words}"

    if [[ "$key" != "$_orb_cache_key" ]] ||
       (( EPOCHREALTIME - _orb_cache_at > 1.0 )); then

      _orb_cache_values="$(
        command orb complete-plugin "$plugin" \
          --format tsv \
          --cursor "$((CURRENT - 3))" \
          --prefix="$PREFIX" \
          -- "${plugin_args[@]}" 2>/dev/null
      )"

      _orb_cache_key="$key"
      _orb_cache_at=$EPOCHREALTIME
    fi

    lines=("${(@f)_orb_cache_values}")

    for line in "${lines[@]}"; do
      [[ -n "$line" ]] || continue

      value="${line%%$'\t'*}"
      rest="${line#*$'\t'}"
      description="${rest%%$'\t'*}"
      kind="${rest#*$'\t'}"

      [[ -n "$value" ]] || continue

      candidates+=("$value")

      if [[ -n "$description" ]]; then
        descriptions+=("$value  ·  $description")
      else
        descriptions+=("$value")
      fi
    done

    if (( ${#candidates} )); then
      compadd -d descriptions -- "${candidates[@]}" &&
        return 0
    fi
  fi

  if [[ -z "$_orb_static_script" ]] ||
     (( EPOCHREALTIME - _orb_static_at > 2.0 )); then

    script="$(command orb completion zsh --static-script)" ||
      return 1

    _orb_static_script="$script"
    _orb_static_at=$EPOCHREALTIME
  fi

  eval "$_orb_static_script"

  compdef _orb_contextual orb
  _orb "$@"
}

compdef _orb_contextual orb
