import { useEffect, useRef, useState } from "react";

type TurnstileApi = {
  ready: (callback: () => void) => void;
  render: (element: HTMLElement, options: {
    sitekey: string;
    theme: "auto";
    size: "flexible" | "compact";
    appearance: "always";
    retry: "auto";
    "refresh-expired": "auto";
    "refresh-timeout": "auto";
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": (code: string) => void;
    "timeout-callback": () => void;
  }) => string;
  remove: (id: string) => void;
};

declare global {
  interface Window { turnstile?: TurnstileApi }
}

export const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY || "").trim();
export const turnstileEnabled = Boolean(turnstileSiteKey);

let scriptPromise: Promise<void> | null = null;
function loadTurnstile(): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    let script: HTMLScriptElement | undefined;
    const timeout = window.setTimeout(() => fail(), 12000);
    function fail() {
      window.clearTimeout(timeout);
      script?.remove();
      reject(new Error("Falha ao carregar a verificação"));
    }
    function ready() {
      if (!window.turnstile) { fail(); return; }
      window.turnstile.ready(() => {
        window.clearTimeout(timeout);
        resolve();
      });
    }
    if (window.turnstile) { ready(); return; }
    script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = ready;
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = null;
    throw error;
  });
  return scriptPromise;
}

export function AuthTurnstile({ onToken, resetKey }: {
  onToken: (token: string | null) => void;
  resetKey: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "verifying" | "verified" | "error">("loading");

  useEffect(() => {
    if (!turnstileEnabled) return;
    let disposed = false;
    let widgetId: string | undefined;
    setStatus("loading");
    onTokenRef.current(null);
    const fail = () => {
      if (disposed) return;
      onTokenRef.current(null);
      setStatus("error");
    };
    const refresh = () => {
      if (disposed) return;
      onTokenRef.current(null);
      setStatus("verifying");
    };
    loadTurnstile().then(() => {
      if (disposed || !containerRef.current || !window.turnstile) return;
      setStatus("verifying");
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: turnstileSiteKey,
        theme: "auto",
        size: containerRef.current.clientWidth < 300 ? "compact" : "flexible",
        appearance: "always",
        retry: "auto",
        "refresh-expired": "auto",
        "refresh-timeout": "auto",
        callback: (token) => {
          if (disposed) return;
              onTokenRef.current(token);
          setStatus("verified");
        },
        "expired-callback": refresh,
        "error-callback": (code) => { console.warn("Turnstile verification:", code); fail(); },
        "timeout-callback": refresh,
      });
    }).catch(fail);
    return () => {
      disposed = true;
      if (widgetId) window.turnstile?.remove(widgetId);
    };
  }, [resetKey, attempt]);

  if (!turnstileEnabled) return null;
  return (
    <div aria-label="Verificação de segurança" style={{ minWidth: 0, width: "100%", display: "grid", gap: 6 }}>
      <div ref={containerRef} style={{ minHeight: 65, width: "100%" }} />
      {status === "loading" && <small role="status">Carregando verificação de segurança…</small>}
      {status === "verifying" && <small role="status">Conclua a verificação de segurança.</small>}
      {status === "error" && (
        <div role="alert" style={{ fontSize: 13, lineHeight: 1.5 }}>
          Não foi possível concluir a verificação de segurança.
          <button type="button" onClick={() => setAttempt(value => value + 1)}
            style={{ display: "block", marginTop: 6, color: "#0757be", background: "transparent", border: 0, padding: 0, fontWeight: 700, cursor: "pointer" }}>
            Tentar verificação novamente
          </button>
        </div>
      )}
    </div>
  );
}
