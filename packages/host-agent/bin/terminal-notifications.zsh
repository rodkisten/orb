# Inicializa o consumidor apenas em sessões Zsh interativas via SSH.
if [[ -o interactive && -n ${SSH_CONNECTION:-} && -t 1 ]]; then
  # Evita iniciar duas instâncias no mesmo shell.
  if [[ -z ${_ORB_NOTIFY_PID:-} ]] || ! kill -0 "$_ORB_NOTIFY_PID" 2>/dev/null; then
    # Permite personalizar a localização do checkout do Orb.
    typeset _orb_notify_script="${ORB_CHECKOUT:-$HOME/code/orb}/packages/host-agent/bin/terminal-notifications.mjs"
    if [[ -r "$_orb_notify_script" ]] && (( $+commands[node] )); then
      # Envia o protocolo OSC ao terminal desta sessão, não ao stdout do serviço.
      command node "$_orb_notify_script" </dev/null >/dev/tty 2>/dev/null &
      typeset -g _ORB_NOTIFY_PID=$!
    fi
  fi

  # Encerra o consumidor quando o shell termina normalmente.
  _orb_notify_cleanup() {
    if [[ -n ${_ORB_NOTIFY_PID:-} ]]; then
      kill "$_ORB_NOTIFY_PID" 2>/dev/null || true
      unset _ORB_NOTIFY_PID
    fi
  }
  autoload -Uz add-zsh-hook
  add-zsh-hook zshexit _orb_notify_cleanup
fi
