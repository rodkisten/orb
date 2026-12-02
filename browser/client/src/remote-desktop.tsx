import { useCallback, useEffect, useRef, useState } from "react";
import RFB from "@novnc/novnc";
import {
  ArrowDownToLine,
  CircleHelp,
  Expand,
  Keyboard,
  LockKeyhole,
  Maximize2,
  MonitorPlay,
  RefreshCcw,
  Send,
  Settings2,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";

type ConnectionState = "disconnected" | "connecting" | "connected" | "error";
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
  const active = useRef<RemoteSession | null>(null);
  const [state, setState] = useState<ConnectionState>("disconnected");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [scaling, setScaling] = useState(true);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [control, setControl] = useState(true);

  const disconnect = useCallback(() => {
    active.current?.rfb.disconnect();
    active.current = null;
    setState("disconnected");
  }, []);

  const connect = useCallback(() => {
    if (!screen.current || active.current || !password) return;
    setState("connecting");
    setError("");
    const rfb = new RFB(screen.current, websocketUrl(), {
      credentials: { password },
    });
    active.current = { rfb, canvas: screen.current };
    rfb.scaleViewport = scaling;
    rfb.resizeSession = false;
    rfb.viewOnly = !control;
    rfb.background = "#09090b";
    rfb.addEventListener("connect", () => {
      setPassword("");
      setState("connected");
    });
    rfb.addEventListener("disconnect", (event) => {
      if (active.current?.rfb === rfb) active.current = null;
      const clean =
        (event as CustomEvent<{ clean: boolean }>).detail?.clean === true;
      setState(clean ? "disconnected" : "error");
      if (!clean) setError("A sessão VNC foi encerrada inesperadamente.");
    });
    rfb.addEventListener("securityfailure", () =>
      setError("Autenticação VNC recusada."),
    );
    rfb.addEventListener("credentialsrequired", () =>
      setError("A sessão exige senha VNC."),
    );
  }, [password, scaling, control]);

  useEffect(() => () => active.current?.rfb.disconnect(), []);
  useEffect(() => {
    if (active.current) active.current.rfb.scaleViewport = scaling;
  }, [scaling]);
  useEffect(() => {
    if (active.current) active.current.rfb.viewOnly = !control;
  }, [control]);

  const sendCombo = (keysym: number, ctrl = false, alt = false) => {
    const rfb = active.current?.rfb;
    if (!rfb || state !== "connected") return;
    if (ctrl) rfb.sendKey(0xffe3, "ControlLeft", true);
    if (alt) rfb.sendKey(0xffe9, "AltLeft", true);
    rfb.sendKey(keysym);
    if (alt) rfb.sendKey(0xffe9, "AltLeft", false);
    if (ctrl) rfb.sendKey(0xffe3, "ControlLeft", false);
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
      <main className="orb-main">
        <div className="orb-canvas-wrap">
          <div
            ref={screen}
            className="orb-canvas"
            aria-label="Área de trabalho remota"
          />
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
                  <ShieldCheck size={14} /> Senha mantida apenas durante a
                  conexão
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
            onClick={() => sendCombo(0xff1b)}
            className="orb-tool"
            disabled={state !== "connected"}
            title="Esc"
          >
            <ArrowDownToLine size={18} />
            <span>Esc</span>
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
            className={"orb-tool " + (scaling ? "active" : "")}
            onClick={() => setScaling((v) => !v)}
            title="Ajustar à tela"
          >
            <Maximize2 size={18} />
            <span>Ajustar</span>
          </button>
          <button
            className="orb-tool"
            onClick={() => document.documentElement.requestFullscreen?.()}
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
        <div className="orb-keyboard">
          <input
            aria-label="Digitar no desktop remoto"
            placeholder="Digite aqui e use as teclas especiais…"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                sendCombo(0xff0d);
              }
              if (e.key === "Backspace") {
                e.preventDefault();
                sendCombo(0xff08);
              }
              if (e.key.length === 1) {
                e.preventDefault();
                active.current?.rfb.sendKey(e.key.codePointAt(0)!);
              }
            }}
          />
          <button onClick={() => sendCombo(0xff0d)}>Enter</button>
          <button onClick={() => sendCombo(0xff09)}>Tab</button>
          <button onClick={() => sendCombo(0xff1b)}>Esc</button>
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
            A senha VNC não é salva. O navegador continua no perfil persistente
            do servidor.
          </p>
          <button onClick={disconnect}>Desconectar</button>
        </aside>
      )}
    </div>
  );
}
