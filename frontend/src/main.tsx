import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import PlayerRoot from "./player/PlayerRoot";
import "./player-readability.css";
import "./message-experience.css";
import "./player-critical-fixes.css";
import "./brand-logo-overrides.css";
import "./home-mobile-value-fix.css";

const rootElement = document.getElementById("root");
const PLAYER_HOSTS = new Set(["tv.pontoview.com.br"]);
const isDownloadsRoute = /^\/downloads?\/?$/.test(window.location.pathname);
const isDedicatedPlayer = PLAYER_HOSTS.has(window.location.hostname.toLowerCase()) && !isDownloadsRoute;

function render(node: React.ReactNode) {
  if (!rootElement) return;
  ReactDOM.createRoot(rootElement).render(node);
}

const PLAYER_BOOT_RETRY_MS = 60_000;
const PLAYER_BOOT_RECOVERY_KEY = "pv_player_boot_recovery_v2";
let bootRecoveryActive = false;

function playerHasMounted() {
  return Boolean(document.querySelector(".pv-player-runtime, .activation-screen, .player-boot, .player-standby"));
}

function recoverPlayerBoot() {
  if (bootRecoveryActive || playerHasMounted()) return;
  bootRecoveryActive = true;

  const now = Date.now();
  const url = new URL(window.location.href);
  let previous = Number(url.searchParams.get("pv_boot") || 0);
  try {
    previous = Math.max(previous || 0, Number(sessionStorage.getItem(PLAYER_BOOT_RECOVERY_KEY) || 0) || 0);
  } catch {
    // URL timestamp still enforces the cooldown when storage is unavailable.
  }
  if (!Number.isFinite(previous) || previous < 0 || previous > now) previous = 0;

  function reloadPlayer() {
    const timestamp = Date.now();
    try { sessionStorage.setItem(PLAYER_BOOT_RECOVERY_KEY, String(timestamp)); } catch { /* noop */ }
    const next = new URL(window.location.href);
    next.searchParams.set("pv_boot", String(timestamp));
    window.location.replace(next.toString());
  }

  if (!previous || now - previous >= PLAYER_BOOT_RETRY_MS) {
    reloadPlayer();
    return;
  }

  // Keep this outside React's root: late rendering can still recover normally.
  const overlay = document.createElement("div");
  overlay.id = "pv-player-boot-recovery";
  overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#071a2d;color:#fff;display:grid;place-items:center;font-family:Arial,sans-serif";
  overlay.innerHTML = '<div style="display:grid;gap:18px;place-items:center"><img src="/assets/icon.png" alt="" style="width:min(18vw,110px);height:min(18vw,110px);object-fit:contain"><div style="font-size:clamp(16px,2vw,28px);font-weight:700">Reiniciando PontoView…</div><small data-retry-status></small></div>';
  document.body.appendChild(overlay);

  const retry = () => {
    if (playerHasMounted()) {
      overlay.remove();
      bootRecoveryActive = false;
      return;
    }
    const remaining = previous + PLAYER_BOOT_RETRY_MS - Date.now();
    if (remaining <= 0) {
      reloadPlayer();
      return;
    }
    const status = overlay.querySelector("[data-retry-status]");
    if (status) status.textContent = "Nova tentativa em " + Math.ceil(remaining / 1000) + " s";
    window.setTimeout(retry, Math.min(1000, remaining));
  };
  retry();
}

if (isDedicatedPlayer) {
  try {
    render(
      <React.StrictMode>
        <BrowserRouter>
          <PlayerRoot />
        </BrowserRouter>
      </React.StrictMode>,
    );

    window.setTimeout(() => {
      if (!playerHasMounted()) {
        recoverPlayerBoot();
      }
    }, 15_000);

    window.setTimeout(() => {
      void import("./player/rotationController");
      void import("./player/orientationController");
      void import("./player/internalPanelSizing");
    }, 1_500);
  } catch {
    recoverPlayerBoot();
  }
} else if (PLAYER_HOSTS.has(window.location.hostname.toLowerCase()) && isDownloadsRoute) {
  import("./pages/Downloads").then(({ DownloadsPage }) => render(<BrowserRouter><DownloadsPage /></BrowserRouter>)).catch(() => {
    if (rootElement) rootElement.textContent = "Não foi possível abrir os downloads.";
  });
} else {
  import("./AdminRoot")
    .then(({ default: AdminRoot }) => render(<AdminRoot />))
    .catch(() => {
      if (rootElement) rootElement.textContent = "Não foi possível iniciar a PontoView.";
    });
}
