import { useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render: (element: HTMLElement, options: {
    sitekey: string;
    theme: "auto";
    size: "normal" | "compact";
    appearance: "always";
    retry: "auto";
    "refresh-expired": "auto";
    "refresh-timeout": "auto";
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": (code: string) => boolean;
    "timeout-callback": () => void;
  }) => string;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    pvTurnstileOnLoad?: () => void;
  }
}

export const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY || "").trim();
export const turnstileEnabled = Boolean(turnstileSiteKey);

let scriptPromise: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile?.render) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      window.clearInterval(poll);
      window.clearTimeout(timeout);
      delete window.pvTurnstileOnLoad;
      if (error || !window.turnstile?.render) {
        script.remove();
        reject(error || new Error("API indisponível"));
      } else {
        resolve(window.turnstile);
      }
    };
    const check = () => {
      if (window.turnstile?.render) finish();
    };
    const poll = window.setInterval(check, 150);
    const timeout = window.setTimeout(() => finish(new Error("Tempo de carregamento excedido")), 20000);
    // Register the official explicit-render callback before requesting the API.
    window.pvTurnstileOnLoad = check;
    script.id = "pv-turnstile-api";
    script.setAttribute("data-cfasync", "false");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=pvTurnstileOnLoad";
    script.async = true;
    script.onload = check;
    script.onerror = () => finish(new Error("Script de segurança indisponível"));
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
  const [diagnostic, setDiagnostic] = useState("");

  useEffect(() => {
    if (!turnstileEnabled) return;
    let disposed = false;
    let widgetId: string | undefined;
    let api: TurnstileApi | undefined;
    setStatus("loading");
    setDiagnostic("");
    onTokenRef.current(null);
    const refresh = () => {
      if (disposed) return;
      onTokenRef.current(null);
      setDiagnostic("");
      setStatus("verifying");
    };
    const fail = (code: string) => {
      if (disposed) return;
      onTokenRef.current(null);
      setDiagnostic(code);
      setStatus("error");
    };
    loadTurnstile().then((loaded) => {
      if (disposed || !containerRef.current) return;
      api = loaded;
      setStatus("verifying");
      widgetId = loaded.render(containerRef.current, {
        sitekey: turnstileSiteKey,
        theme: "auto",
        size: containerRef.current.clientWidth >= 300 ? "normal" : "compact",
        appearance: "always",
        retry: "auto",
        "refresh-expired": "auto",
        "refresh-timeout": "auto",
        callback: (token) => {
          if (disposed) return;
          onTokenRef.current(token);
          setDiagnostic("");
          setStatus("verified");
        },
        "expired-callback": refresh,
        "error-callback": (code) => {
          fail(String(code));
          return true;
        },
        "timeout-callback": refresh,
      });
    }).catch((error) => {
      fail(error instanceof Error ? error.message : "API indisponível");
    });
    return () => {
      disposed = true;
      if (widgetId) api?.remove(widgetId);
    };
  }, [resetKey, attempt]);

  if (!turnstileEnabled) return null;
  return (
    <div aria-label="Verificação de segurança" style={{ minWidth: 0, width: "100%", display: "grid", gap: 6 }}>
      <div ref={containerRef} style={{ minHeight: status === "loading" ? 0 : 65, width: "100%", minWidth: 0 }} />
      {status === "loading" && <small role="status">Carregando verificação de segurança…</small>}
      {status === "verifying" && <small role="status">Conclua a verificação de segurança.</small>}
      {status === "error" && (
        <div role="alert" style={{ fontSize: 13, lineHeight: 1.5 }}>
          Não foi possível concluir a verificação de segurança.
          <small style={{ display: "block" }}>Diagnóstico: {diagnostic}</small>
          <button type="button" onClick={() => setAttempt(value => value + 1)}
            style={{ display: "block", marginTop: 6, color: "#0757be", background: "transparent", border: 0, padding: 0, fontWeight: 700, cursor: "pointer" }}>
            Tentar verificação novamente
          </button>
        </div>
      )}
    </div>
  );
}
