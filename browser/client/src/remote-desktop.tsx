import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import RFB from "@novnc/novnc";
import {
  Code2,
  CircleHelp,
  Expand,
  Keyboard,
  LockKeyhole,
  Maximize2,
  Move,
  MonitorPlay,
  RefreshCcw,
  Send,
  Settings2,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";

type ConnectionState = "disconnected" | "connecting" | "connected" | "error";
type ViewMode = "fit" | "pan";
const modifierKeys = [
  ["Ctrl", 0xffe3],
  ["Alt", 0xffe9],
  ["Shift", 0xffe1],
  ["Super", 0xffeb],
] as const;
const remoteKeys = [
  ["Esc", 0xff1b],
  ["Tab", 0xff09],
  ["Home", 0xff50],
  ["↑", 0xff52],
  ["End", 0xff57],
  ["←", 0xff51],
  ["↓", 0xff54],
  ["→", 0xff53],
  ["Del", 0xffff],
  ["⌫", 0xff08],
  ["Enter", 0xff0d],
  ["F12", 0xffc9],
] as const;

// Fit uses noVNC scaling. Pan preserves 1:1 pixels and drags the clipped view.
function configureViewport(rfb: RFB, mode: ViewMode) {
  if (mode === "fit") {
    rfb.dragViewport = false;
    rfb.clipViewport = false;
    rfb.scaleViewport = true;
  } else {
    rfb.scaleViewport = false;
    rfb.clipViewport = true;
    rfb.dragViewport = true;
  }
}

// X11 uses Latin-1 keysyms or UCS code points for non-Latin-1 text.
function keysymFor(codePoint: number) {
  return codePoint <= 0xff ? codePoint : 0x01000000 + codePoint;
}
type RemoteSession = {
  rfb: RFB;
  canvas: HTMLElement;
};

function websocketUrl() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return protocol + "//" + location.host + "/websockify";
}

export function Monitor() {
  const screen = useRef<HTMLDivElement>(null);
  const keyboardInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const active = useRef<RemoteSession | null>(null);
  const [state, setState] = useState<ConnectionState>("disconnected");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("fit");
  const [hint, setHint] = useState("");
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [secureInput, setSecureInput] = useState(false);
  const [autoSend, setAutoSend] = useState(false);
  const [modifiers, setModifiers] = useState<number[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [control, setControl] = useState(true);

  const reconnectPassword = useRef("");
  const retry = useRef(0);
  const retryTimer = useRef<number | undefined>(undefined);
  const reconnect = useRef<() => void>(() => {});
  const disconnect = useCallback(() => {
    reconnectPassword.current = "";
    window.clearTimeout(retryTimer.current);
    const session = active.current;
    active.current = null;
    session?.rfb.disconnect();
    setState("disconnected");
  }, []);

  const connect = useCallback(() => {
    const credential = password || reconnectPassword.current;
    if (!screen.current || active.current || !credential) return;
    setState("connecting");
    setError("");
    const rfb = new RFB(screen.current, websocketUrl(), {
      credentials: { password: credential },
    });
    active.current = { rfb, canvas: screen.current };
    configureViewport(rfb, viewMode);
    rfb.resizeSession = false;
    rfb.viewOnly = !control;
    rfb.background = "#09090b";
    rfb.addEventListener("connect", () => {
      reconnectPassword.current = credential;
      retry.current = 0;
      setPassword("");
      setState("connected");
    });
    rfb.addEventListener("disconnect", (event) => {
      if (active.current?.rfb !== rfb) return;
      active.current = null;
      const clean =
        (event as CustomEvent<{ clean: boolean }>).detail?.clean === true;
      setState(clean ? "disconnected" : "error");
      if (reconnectPassword.current) {
        setState("connecting");
        const delay = Math.min(15000, 500 * 2 ** Math.min(retry.current++, 5));
        window.clearTimeout(retryTimer.current);
        retryTimer.current = window.setTimeout(() => {
          if (!document.hidden) reconnect.current();
        }, delay);
      } else if (!clean)
        setError("A sessão VNC foi encerrada inesperadamente.");
    });
    rfb.addEventListener("securityfailure", () => {
      reconnectPassword.current = "";
      setError("Autenticação VNC recusada.");
    });
    rfb.addEventListener("credentialsrequired", () =>
      setError("A sessão exige senha VNC."),
    );
  }, [password, viewMode, control]);

  useEffect(() => {
    reconnect.current = connect;
  }, [connect]);
  useEffect(() => {
    const resume = () => {
      if (!document.hidden && reconnectPassword.current && !active.current) {
        window.clearTimeout(retryTimer.current);
        reconnect.current();
      }
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      reconnectPassword.current = "";
      window.clearTimeout(retryTimer.current);
      const session = active.current;
      active.current = null;
      session?.rfb.disconnect();
    };
  }, []);
  useEffect(() => {
    if (active.current) configureViewport(active.current.rfb, viewMode);
  }, [viewMode]);
  useEffect(() => {
    if (showKeyboard) keyboardInput.current?.focus();
  }, [showKeyboard]);
  useEffect(() => {
    if (active.current) active.current.rfb.viewOnly = !control;
  }, [control]);

  const sendCombo = (keysym: number, ctrl = false, alt = false) => {
    const rfb = active.current?.rfb;
    if (!rfb || state !== "connected" || !control) return;
    const keys = [
      ...new Set([
        ...modifiers,
        ...(ctrl ? [0xffe3] : []),
        ...(alt ? [0xffe9] : []),
      ]),
    ];
    for (const key of keys) rfb.sendKey(key, undefined, true);
    try {
      rfb.sendKey(keysym);
    } finally {
      for (const key of keys.reverse()) rfb.sendKey(key, undefined, false);
      setModifiers([]);
    }
  };

  // Mobile input events also handle paste and composed characters (iOS/IME).
  const sendText = (value: string) => {
    const rfb = active.current?.rfb;
    if (!rfb || state !== "connected" || !control) return;
    for (const char of value) {
      const codePoint = char.codePointAt(0);
      if (codePoint !== undefined && codePoint >= 32) {
        sendCombo(keysymFor(codePoint));
      }
    }
  };

  const onMobileInput = (event: ChangeEvent<HTMLInputElement>) => {
    if (
      composing.current ||
      secureInput ||
      !autoSend ||
      state !== "connected" ||
      !control
    )
      return;
    const input = event.currentTarget;
    const native = event.nativeEvent as InputEvent;
    if (native.inputType?.startsWith("delete")) {
      sendCombo(0xff08);
    } else {
      sendText(input.value);
    }
    input.value = "";
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document
        .exitFullscreen?.()
        .catch(() => setHint("Não foi possível sair da tela cheia."));
      return;
    }
    if (!document.documentElement.requestFullscreen) {
      setHint(
        "Este Safari não permite tela cheia nesta página. Use a opção Adicionar à Tela de Início.",
      );
      return;
    }
    void document.documentElement.requestFullscreen().catch(() => {
      setHint("Tela cheia indisponível. Experimente girar o iPhone.");
    });
  };

  return (
    <div className="orb-shell">
      <header className="orb-header">
        <div className="orb-brand">
          <span className="orb-mark">
            <MonitorPlay size={18} />
          </span>
          <div>
            <strong>ORBrowser</strong>
            <small>REMOTE DESKTOP</small>
          </div>
        </div>
        <span className={"orb-status " + state}>
          <span className="orb-dot" />
          {state === "connected"
            ? "Conectado"
            : state === "connecting"
              ? "Conectando"
              : state === "error"
                ? "Erro"
                : "Desconectado"}
        </span>
        <button
          className="orb-icon"
          aria-label="Ajuda"
          onClick={() => setShowHelp(!showHelp)}
        >
          <CircleHelp size={19} />
        </button>
      </header>
      <main className="orb-main" data-view-mode={viewMode}>
        <div className="orb-canvas-wrap">
          <div
            ref={screen}
            className="orb-canvas"
            aria-label="Área de trabalho remota"
          />
          {state === "connected" && (
            <span className="orb-view-label">
              {viewMode === "pan"
                ? "Detalhe 1:1 · arraste para explorar"
                : "Tela inteira · sem recorte"}
            </span>
          )}
          {state !== "connected" && (
            <div className="orb-overlay">
              <div className="orb-connect-card">
                <div className="orb-connect-icon">
                  {state === "error" ? (
                    <WifiOff size={27} />
                  ) : (
                    <LockKeyhole size={27} />
                  )}
                </div>
                <h1>
                  {state === "error"
                    ? "Conexão interrompida"
                    : "Seu Chrome, em qualquer lugar"}
                </h1>
                <p>
                  Conecte-se ao desktop protegido pelo Cloudflare Access e por
                  sua senha VNC.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    connect();
                  }}
                  className="orb-form"
                >
                  <label htmlFor="vnc-password">Senha VNC</label>
                  <input
                    id="vnc-password"
                    type="password"
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Digite a senha do desktop"
                    required
                  />
                  {error && (
                    <p role="alert" className="orb-error">
                      {error}
                    </p>
                  )}
                  <button
                    className="orb-primary"
                    disabled={state === "connecting" || !password}
                  >
                    {state === "connecting"
                      ? "Conectando…"
                      : "Conectar ao Chrome"}{" "}
                    <Wifi size={17} />
                  </button>
                </form>
                <div className="orb-secure">
                  <ShieldCheck size={14} /> Senha VNC mantida em memória nesta
                  página para reconexão
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
      <footer className="orb-toolbar">
        <div className="orb-tool-group">
          <button
            onClick={() => setShowKeyboard(!showKeyboard)}
            className={"orb-tool " + (showKeyboard ? "active" : "")}
            aria-pressed={showKeyboard}
            title="Teclado"
          >
            <Keyboard size={19} />
            <span>Teclado</span>
          </button>
          <button
            onClick={() => sendCombo(0xff09)}
            className="orb-tool"
            disabled={state !== "connected"}
            title="Tab"
          >
            <Send size={17} />
            <span>Tab</span>
          </button>
          <button
            onClick={() => sendCombo(0xffc9)}
            className="orb-tool"
            disabled={state !== "connected" || !control}
            aria-label="Abrir ou fechar DevTools"
            title="DevTools (F12)"
          >
            <Code2 size={18} />
            <span>DevTools</span>
          </button>
          <button
            onClick={() => sendCombo(0xffc2, true)}
            className="orb-tool"
            disabled={state !== "connected"}
            title="Atualizar"
          >
            <RefreshCcw size={18} />
            <span>Ctrl+F5</span>
          </button>
        </div>
        <div className="orb-tool-group">
          <button
            className={"orb-tool " + (viewMode === "fit" ? "active" : "")}
            onClick={() => setViewMode("fit")}
            aria-pressed={viewMode === "fit"}
            aria-label="Ajustar desktop à tela"
            title="Ajustar à tela"
          >
            <Maximize2 size={18} />
            <span>Ajustar</span>
          </button>
          <button
            className={"orb-tool " + (viewMode === "pan" ? "active" : "")}
            onClick={() => setViewMode("pan")}
            aria-pressed={viewMode === "pan"}
            aria-label="Ver detalhes em resolução original e arrastar"
            title="Zoom 1:1 e arrastar"
          >
            <Move size={18} />
            <span>Explorar</span>
          </button>
          <button
            className="orb-tool"
            onClick={toggleFullscreen}
            title="Tela cheia"
          >
            <Expand size={18} />
            <span>Tela cheia</span>
          </button>
          <button className="orb-tool" onClick={() => setShowHelp(!showHelp)}>
            <Settings2 size={18} />
            <span>Opções</span>
          </button>
        </div>
      </footer>
      {showKeyboard && (
        <div className="orb-keyboard" style={{ flexWrap: "wrap" }}>
          <label>
            <input
              type="checkbox"
              checked={autoSend && !secureInput}
              disabled={secureInput}
              onChange={(e) => setAutoSend(e.target.checked)}
            />{" "}
            Envio automático
          </label>
          <button
            aria-pressed={secureInput}
            onClick={() => {
              if (keyboardInput.current) keyboardInput.current.value = "";
              setSecureInput(!secureInput);
            }}
          >
            {" "}
            {secureInput ? "Senha" : "Texto"}{" "}
          </button>
          <input
            ref={keyboardInput}
            style={{ flexBasis: "100%" }}
            type={secureInput ? "password" : "text"}
            aria-label="Digitar no desktop remoto"
            placeholder="Digite no Chrome remoto…"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={onMobileInput}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              if (autoSend && !secureInput) {
                sendText(event.currentTarget.value);
                event.currentTarget.value = "";
              }
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                if (event.currentTarget.value) {
                  sendText(event.currentTarget.value);
                  event.currentTarget.value = "";
                } else sendCombo(0xff0d);
              } else if (
                autoSend &&
                !secureInput &&
                event.key === "Backspace" &&
                !event.currentTarget.value
              ) {
                event.preventDefault();
                sendCombo(0xff08);
              }
            }}
          />
          <button
            disabled={state !== "connected" || !control}
            onClick={() => {
              const input = keyboardInput.current;
              if (input?.value) {
                sendText(input.value);
                input.value = "";
              }
            }}
          >
            Enviar
          </button>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
              gap: 4,
              width: "100%",
            }}
          >
            {modifierKeys.map(([label, symbol]) => (
              <button
                key={symbol}
                aria-pressed={modifiers.includes(symbol)}
                style={{
                  background: modifiers.includes(symbol)
                    ? "#2563eb"
                    : undefined,
                  minHeight: 36,
                }}
                onClick={() =>
                  setModifiers((previous) =>
                    previous.includes(symbol)
                      ? previous.filter((key) => key !== symbol)
                      : [...previous, symbol],
                  )
                }
              >
                {label}
              </button>
            ))}
            {remoteKeys.map(([label, symbol]) => (
              <button
                key={symbol}
                disabled={state !== "connected" || !control}
                style={{ minHeight: 36 }}
                onClick={() => sendCombo(symbol)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {hint && (
        <div className="orb-notice" role="status">
          <span>{hint}</span>
          <button onClick={() => setHint("")} aria-label="Fechar aviso">
            ×
          </button>
        </div>
      )}
      {showHelp && (
        <aside className="orb-help">
          <div>
            <strong>Controles</strong>
            <button onClick={() => setShowHelp(false)} aria-label="Fechar">
              ×
            </button>
          </div>
          <label>
            <input
              type="checkbox"
              checked={control}
              onChange={(e) => setControl(e.target.checked)}
            />{" "}
            Permitir controlar o desktop
          </label>
          <p>
            <strong>Ajustar:</strong> desktop completo em escala reduzida.{" "}
            <strong>Explorar:</strong> pixels em tamanho real. Arraste para
            mover a área visível; volte a Ajustar para clicar normalmente.
          </p>
          <p>
            O modo Ajustar preserva a resolução do servidor; esta opção não
            redimensiona o Chrome. A senha VNC não é gravada em disco pelo
            cliente e o perfil continua persistente.
          </p>
          <button onClick={disconnect}>Desconectar</button>
        </aside>
      )}
    </div>
  );
}
