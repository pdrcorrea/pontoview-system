import { QrWidget, defaultQrSettings, validQrUrl } from "../components/QrWidget";
import { AMBIENT_DOCUMENT, ambientSlugFromUrl } from "../ambientCatalog";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  CheckCircle2,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Info,
  Loader2,
  MessageSquareText,
  Newspaper,
  RefreshCw,
  Snowflake,
  Sun,
  WifiOff,
  Wind,
} from "lucide-react";
import { isWithinOperatingHours } from "../lib/operatingHours";
import { CURRENT_PLAYER_VERSION } from "../lib/playerVersion";
import { normalizeVideoMode, parseDeviceVideoCapabilities, videoPolicyBlock, videoPreflightBlock, videoTechnical, type DeviceVideoCapabilities, type VideoMode, type VideoPreflight, type VideoBlockReason } from "../lib/videoCompatibility";
import { functionsUrl, supabase, supabasePublishableKey } from "../lib/supabase";
import { isSeasonalCampaignActive, resolveSeasonalCampaign, seasonalCampaignRoute } from "../seasonalCampaigns";
import type { PlayerManifest } from "../types";

const PLAYER_VERSION = CURRENT_PLAYER_VERSION;
const DEVICE_KEY = "pontoview_player_device_v1";
const NEWS_REFRESH_MS = 30 * 60_000;
const NEWS_WORKER_URL = "https://pontoview-noticias.pedrhc258.workers.dev/api/noticias";
function newsApiUrl(categories: string) { const endpoint = new URL(NEWS_WORKER_URL); endpoint.searchParams.set("categories", categories || "general"); endpoint.searchParams.set("limit", "16"); return endpoint.toString(); }
const PLAYER_STATE_CHECK_MS = 60_000;
const BUILD_CHECK_MS = 24 * 60 * 60_000; // Lightweight daily version check, never force playback reload.
const PLAYER_RUNTIME_STYLE = `
  .pv-orientation-canvas { position: fixed; left: 50%; top: 50%; overflow: hidden; background: #000; transform-origin: center center; }
  .pv-orientation-canvas .player-fullscreen, .pv-orientation-canvas .player-lframe { width: 100% !important; height: 100% !important; min-width: 0; min-height: 0; }
  .pv-orientation-canvas .player-fullscreen { min-height: 100% !important; }
  .pv-stage-transition { width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; background: #000; animation: pv-stage-in 560ms cubic-bezier(.22,.61,.36,1) both; will-change: opacity, transform; }
  .pv-stage-transition.cut { animation: none; }
  .player-main, .pv-stage-transition, .timed-stage, .drive-stage, .youtube-stage { width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
  .player-main video, .player-main > video, .timed-stage > img {
    display: block;
    width: 100% !important;
    height: 100% !important;
    max-width: 100% !important;
    max-height: 100% !important;
    object-fit: contain !important;
    object-position: center center !important;
    background: #000;
  }
  .player-main iframe, .timed-stage > iframe, .youtube-stage iframe {
    display: block;
    width: 100% !important;
    height: 100% !important;
    max-width: 100% !important;
    max-height: 100% !important;
    border: 0 !important;
  }
  @keyframes pv-stage-in { from { opacity: 0; transform: scale(1.006); } to { opacity: 1; transform: scale(1); } }
  @keyframes pv-side-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  .pv-player-power-off { position: fixed; inset: 0; z-index: 99999; width: 100vw; height: 100vh; background: #000; cursor: none; }
  .pv-brand-official { width: 100%; height: 100%; object-fit: contain; display: block; }
  .pv-brand-fallback { width: 100%; height: 100%; display: grid; place-items: center; font-weight: 800; font-size: .7em; letter-spacing: -.04em; }
  .side-rotation-slot { min-height: 0; width: 100%; flex: 1 1 auto; display: flex; align-items: stretch; }
  .side-panel-slide { width: 100%; min-height: 0; animation: pv-side-in 420ms ease both; }
  .side-panel-slide[hidden] { display: none !important; }
  .side-message { height: 100%; min-height: 0; display: flex; flex-direction: column; justify-content: center; gap: 1.5vh; border-radius: 1.2vw; padding: .3vw; }
  .side-message-label { display: inline-flex; width: fit-content; align-items: center; gap: .55em; padding: .52em .72em; border-radius: .55em; background: #52697e; font-size: clamp(9px,.75vw,13px); font-weight: 800; letter-spacing: .1em; color: #fff; }
  .side-message-label svg { width: 1.2em; height: 1.2em; }
  .side-message h2 { margin: 0; font-size: clamp(20px,2vw,38px); line-height: 1.08; color: #17344f; overflow-wrap: anywhere; }
  .side-message p { margin: 0; font-size: clamp(14px,1.28vw,24px); line-height: 1.34; color: #40586d; overflow-wrap: anywhere; }
  .side-message.variant-attention .side-message-label { background: #b87824; color: #fff; }
  .side-message.variant-info .side-message-label { background: #2f6f96; color: #fff; }
  .side-message.variant-success .side-message-label { background: #34785e; color: #fff; }
  .side-message.priority-urgent .side-message-label { background: #a54535; color: #fff; }
  .side-message.priority-urgent { border-left: .35vw solid #9a4f20; padding-left: 1vw; }
  .side-message.priority-important { border-left: .25vw solid #d39a3a; padding-left: .9vw; }
  .side-message.exclusive { background: rgba(255,255,255,.46); }
  .live-weather { display: block; width: 100%; min-width: 0; }
  .weather-current { display: grid; grid-template-columns: clamp(30px,3vw,58px) minmax(0,1fr); align-items: center; gap: clamp(8px,1vw,18px); min-width: 0; }
  .weather-current > svg { width: 100%; max-width: 58px; height: auto; min-width: 0; }
  .weather-current > span { min-width: 0; }
  .weather-current > span > small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .live-weather small.condition { opacity: .8; }
  .live-weather .weather-detail { display: flex; flex-wrap: wrap; align-items: center; gap: .2em .7em; margin-top: .25em; font-size: clamp(8px,.72vw,13px); color: #61768a; white-space: normal; }
  .live-weather .weather-detail svg { width: 1em; height: 1em; flex: 0 0 auto; }
  .weather-forecast { width: 100%; min-width: 0; box-sizing: border-box; margin-top: 2.2vh; border-top: 1px solid #d6e0e7; padding-top: 1.7vh; display: grid; gap: 1.15vh; }
  .weather-day { width: 100%; min-width: 0; box-sizing: border-box; display: grid !important; grid-template-columns: minmax(34px,.68fr) clamp(20px,1.45vw,28px) minmax(0,1.45fr); align-items: center; column-gap: clamp(6px,.55vw,11px); color: #40586d; }
  .weather-day > small { min-width: 0; font-size: clamp(8px,.74vw,13px); font-weight: 700; color: #40586d; text-transform: uppercase; letter-spacing: .04em; }
  .weather-day > svg { width: clamp(17px,1.45vw,28px); max-width: 100%; height: auto; color: #244f7e; justify-self: center; }
  .weather-day > span { min-width: 0; display: grid !important; grid-template-columns: minmax(0,1fr) auto; align-items: baseline; justify-items: end; column-gap: clamp(4px,.35vw,8px); font-size: clamp(9px,.82vw,15px); white-space: nowrap; padding-right: 1px; }
  .weather-day > span > b { display: block; min-width: 0; font-size: clamp(24px,2.15vw,40px); line-height: .95; letter-spacing: -.045em; font-variant-numeric: tabular-nums; }
  .weather-day .min { display: block; color: #6a8295; font-size: clamp(11px,.92vw,17px); line-height: 1; align-self: start; padding-top: .1em; font-variant-numeric: tabular-nums; }
  .player-lframe > footer .news-source { display: inline-flex; align-items: center; gap: .55em; flex: 0 0 auto; animation: none; }
  .news-source-icon { position: relative; width: 1.7em; height: 1.7em; border-radius: .38em; background: #edf3f7; display: grid !important; place-items: center; overflow: hidden; }
  .news-source-icon svg { width: 56%; height: 56%; color: #244f7e; }
  .news-source-icon img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #fff; }
  .news-source strong { font-size: .72em; color: #244f7e; max-width: 14em; overflow: hidden; text-overflow: ellipsis; }
  .footer-headline { overflow: hidden; text-overflow: ellipsis; }
  .player-lframe > footer { display: grid !important; grid-template-rows: minmax(0, 1fr) minmax(0, 1fr); align-content: stretch; }
  .player-lframe > footer.news-only { grid-template-rows: 1fr; }
  .player-lframe > footer.has-service-info.content-long { grid-template-rows: minmax(0, .72fr) minmax(0, 1.28fr); }
  .player-lframe > footer.has-service-info.content-very-long { grid-template-rows: minmax(0, .52fr) minmax(0, 1.48fr); }
  .footer-news-row, .footer-service-row { min-width: 0; min-height: 0; box-sizing: border-box; border-radius: .62em; }
  .footer-news-row {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: .72em;
    margin: .12em 0;
    padding: .44em .58em .44em .92em;
    border: 1px solid rgba(45,76,103,.10);
    border-radius: .62em;
    background: #ffffff;
    overflow: hidden;
  }
  .footer-news-row::before {
    content: "";
    position: absolute;
    left: .34em;
    top: 20%;
    bottom: 20%;
    width: .12em;
    border-radius: 99px;
    background: #315f86;
    opacity: .9;
  }
  .footer-news-row.headline-only { align-content: center; }
  .footer-news-row.has-details { align-content: center; }
  .footer-news-row.expanded { height: 100%; }
  .footer-news-content { min-width: 0; display: grid; grid-template-columns: auto minmax(0,1fr); grid-template-areas: "source headline" "source details"; column-gap: .85em; row-gap: .28em; align-items: center; align-content: center; overflow: hidden; }
  .footer-news-main { display: contents; }
  .footer-news-meta { grid-area: source; min-width: 0; display: flex; align-items: center; align-self: center; }
  .footer-news-meta .news-source { flex-direction: column; align-items: center; gap: .3em; max-width: 7.5em; text-align: center; }
  .footer-news-meta .news-source strong { max-width: 7.5em; font-size: .68em; }
  .footer-news-details {
    min-width: 0;
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    grid-area: details;
    padding-left: 0;
    color: #65798b;
    font-size: .72em;
    font-weight: 480;
    line-height: 1.18;
  }
  .footer-news-row.headline-only .footer-news-details,
  .player-lframe > footer.has-service-info .footer-news-details { display: none !important; }
  .footer-news-qr {
    width: clamp(42px, 3.5vw, 66px);
    height: clamp(42px, 3.5vw, 66px);
    display: grid;
    place-items: center;
    padding: .18em;
    box-sizing: border-box;
    border-radius: .45em;
    background: rgba(49,95,134,.06);
    overflow: hidden;
    flex: 0 0 auto;
  }
  .footer-news-qr img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .player-lframe > footer.has-service-info .footer-news-qr {
    width: clamp(36px, 2.9vw, 54px);
    height: clamp(36px, 2.9vw, 54px);
    opacity: .92;
  }
  .player-lframe > footer.news-only .footer-news-row {
    font-size: 1.04em;
  }
  .player-lframe > footer.news-only .footer-news-details {
    -webkit-line-clamp: 3;
    font-size: .78em;
  }
  .footer-service-row { display: flex; align-items: center; gap: .8em; margin: .12em 0; padding: .45em .65em; border: 1px solid rgba(45,76,103,.10); background: #f6f4ef; font-size: .92em; color: #314b62; overflow: visible; }
  .footer-service-label { flex: 0 0 auto; min-width: 0; display: inline-flex; align-items: center; justify-content: center; gap: .38em; padding: .44em .68em; border-radius: .5em; background: #52697e; color: #fff; font-size: .70em; font-weight: 900; letter-spacing: .06em; line-height: 1; }
  .footer-service-label svg { width: 1.02em; height: 1.02em; flex: 0 0 auto; color: currentColor !important; }
  .footer-service-label > span { display: inline !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; background: transparent !important; color: inherit !important; font: inherit !important; letter-spacing: inherit !important; line-height: inherit !important; box-shadow: none !important; }
  .footer-service-row.variant-info .footer-service-label { background: #2f6f96; color: #fff; }
  .footer-service-row.variant-attention .footer-service-label { background: #b87824; color: #fff; }
  .footer-service-row.variant-success .footer-service-label { background: #34785e; color: #fff; }
  .footer-service-row.priority-important .footer-service-label { box-shadow: inset 0 0 0 2px rgba(255,211,122,.65); }
  .footer-service-row.priority-urgent .footer-service-label { background: #a54535; color: #fff; box-shadow: 0 0 0 2px rgba(165,69,53,.18); }
  .footer-event-date { flex: 0 0 auto; display: inline-flex; align-items: center; gap: .35em; padding: .28em .55em; border-radius: .5em; background: #eef3f7; font-size: .78em; font-weight: 850; color: #315f86; }
  .footer-event-date svg { width: 1em; height: 1em; }
  .footer-service-copy { min-width: 0; flex: 1 1 auto; display: grid; gap: .12em; align-content: center; }
  .footer-service-title { display: block; color: #203b53; font-size: 1em; font-weight: 850; line-height: 1.08; }
  .footer-service-text { min-width: 0; display: block; overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; line-height: 1.18; font-weight: 480; }
  .footer-service-row.content-long { font-size: .80em; }
  .footer-service-row.content-very-long { font-size: .68em; line-height: 1.12; }
  .footer-service-row.content-very-long .footer-service-label { font-size: .82em; }
  .footer-news-row .news-source { font-size: .68em; opacity: .86; }
  .footer-news-row .footer-headline { grid-area: headline; min-width: 0; font-size: clamp(.78em, 1em, 1.06em); font-weight: 760; line-height: 1.16 !important; white-space: normal !important; overflow-wrap: break-word; word-break: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
  .footer-news-row.has-details .footer-headline { -webkit-line-clamp: 2; }
  .player-lframe > footer.news-only .footer-headline { -webkit-line-clamp: 3; }
  .footer-news-details { overflow-wrap: break-word; word-break: normal; white-space: normal; }
  .pv-orientation-canvas.logical-portrait .footer-news-content { grid-template-columns: auto minmax(0,1fr); column-gap: .55em; }
  .pv-orientation-canvas.logical-portrait .footer-news-meta .news-source strong { display: none; }
  .pv-orientation-canvas.logical-portrait .footer-news-row .footer-headline { -webkit-line-clamp: 3; }
  .pv-orientation-canvas.logical-portrait .footer-news-details { -webkit-line-clamp: 3; }
  .player-lframe.news-preset-compact .footer-news-row { font-size: .82em; }
  .player-lframe.news-preset-compact .footer-news-details { display: none; }
  .player-lframe.news-preset-compact .footer-news-qr { width: clamp(34px, 2.6vw, 48px); height: clamp(34px, 2.6vw, 48px); }
  .player-lframe.news-preset-compact .footer-headline { -webkit-line-clamp: 2 !important; white-space: normal !important; }
  .player-lframe.news-preset-highlight .footer-news-row { font-size: 1.08em; }
  .player-lframe.news-preset-highlight .footer-news-row .news-source { opacity: .68; font-size: .66em; }
  .player-lframe.news-preset-highlight .footer-headline { font-weight: 800; }
  .player-lframe.messages-preset-balanced .footer-service-row { font-size: .82em; }
  .player-lframe.messages-preset-compact .footer-service-row { font-size: .72em; }
  .player-lframe.messages-preset-compact .footer-service-label { min-width: auto; }
  .player-lframe > footer.has-bar-brand { position: relative; }
  .footer-brand-slot { position: absolute; top: 8%; bottom: 8%; z-index: 3; width: min(18%, 260px); display: flex; align-items: center; overflow: hidden; box-sizing: border-box; }
  .footer-brand-slot.bar_left { left: var(--pv-footer-x); justify-content: flex-start; }
  .footer-brand-slot.bar_right { right: var(--pv-footer-x); justify-content: flex-end; }
  .player-lframe > footer.has-bar-brand.bar_left .footer-news-row,
  .player-lframe > footer.has-bar-brand.bar_left .footer-service-row { padding-left: min(20%, 285px); }
  .player-lframe > footer.has-bar-brand.bar_right .footer-news-row,
  .player-lframe > footer.has-bar-brand.bar_right .footer-service-row { padding-right: min(20%, 285px); }
  .player-lframe > footer.has-client-qr { position: relative; }
  .pv-qr-bar-slot { position: absolute; top: 8%; bottom: 8%; z-index: 3; display: flex; align-items: center; justify-content: center; min-width: 0; overflow: hidden; }
  .player-lframe > footer.qr-bar_left .footer-news-row, .player-lframe > footer.qr-bar_left .footer-service-row { padding-left: var(--pv-client-qr-space) !important; }
  .player-lframe > footer.qr-bar_right .footer-news-row, .player-lframe > footer.qr-bar_right .footer-service-row { padding-right: var(--pv-client-qr-space) !important; }
  .player-lframe > footer.qr-bar_left.qr-with-brand .footer-news-row, .player-lframe > footer.qr-bar_left.qr-with-brand .footer-service-row { padding-left: calc(var(--pv-client-qr-space) + min(20%, 285px)) !important; }
  .player-lframe > footer.qr-bar_right.qr-with-brand .footer-news-row, .player-lframe > footer.qr-bar_right.qr-with-brand .footer-service-row { padding-right: calc(var(--pv-client-qr-space) + min(20%, 285px)) !important; }
  .footer-brand-slot .footer-company { width: 100%; justify-content: inherit; }
  .footer-company.business-discreet, .live-business.business-discreet { opacity: .82; transform: scale(.82); transform-origin: center; }
  .player-lframe > aside .live-business.position-header,
  .player-lframe > aside .live-business.position-footer {
    position: relative !important;
    inset: auto !important;
    width: 100% !important;
    height: auto !important;
    min-height: clamp(42px, 6vh, 76px);
    flex: 0 0 auto;
    justify-content: flex-start !important;
    padding: 0 !important;
  }
  .player-lframe > aside .live-business.position-header { order: -2; }
  .player-lframe > aside .live-business.position-footer { order: 5; margin-top: auto !important; }
  .player-lframe > aside .live-business.position-header.business-logo img,
  .player-lframe > aside .live-business.position-footer.business-logo img {
    display: block !important;
    width: auto !important;
    height: auto !important;
    max-width: 100% !important;
    max-height: clamp(34px, 6vh, 70px) !important;
    object-fit: contain !important;
    object-position: left center !important;
    flex: 0 1 auto;
  }
  .player-lframe > aside .live-business.business-logo.business-logo_name { gap: .65em; }
  .weather-alerts { display: grid; gap: .55vh; margin-top: 1.2vh; }
  .weather-alert { display: grid; grid-template-columns: 1.1em minmax(0,1fr); align-items: start; gap: .55em; padding: .65em .7em; border-radius: .65em; background: #fff4df; color: #76531d; }
  .weather-alert.level-2, .weather-alert.level-3 { background: #fff0ea; color: #8b3f2b; }
  .weather-alert > svg { width: 1.05em; height: 1.05em; margin-top: .08em; }
  .weather-alert span { min-width: 0; display: grid; gap: .18em; }
  .weather-alert b { font-size: clamp(8px,.66vw,12px); text-transform: uppercase; letter-spacing: .06em; }
  .weather-alert small { font-size: clamp(9px,.7vw,13px); line-height: 1.2; white-space: normal; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
  .footer-message-label.urgent { background:#8d3d24; }
  .footer-message-label.important { background:#9a6b23; }
  .footer-company { display: flex !important; align-items: center; justify-content: center; width: 100%; height: 100%; min-width: 0; min-height: 0; gap: .7em; animation: none !important; overflow: hidden; }
  .footer-company img { display: block; width: auto !important; height: auto !important; max-width: 100% !important; max-height: 82% !important; object-fit: contain !important; object-position: center !important; flex: 0 1 auto; }
  .footer-company svg { width: 1.25em; height: 1.25em; color: #244f7e; }
  .footer-company strong { font-size: .85em; color: #244f7e; }
  .player-lframe.theme-dark > aside, .player-lframe.theme-dark > footer { background: #0c1b28 !important; color: #edf5fb !important; }
  .player-lframe.theme-dark .live-clock b, .player-lframe.theme-dark .live-clock small,
  .player-lframe.theme-dark .footer-headline, .player-lframe.theme-dark .footer-service-text,
  .player-lframe.theme-dark .footer-service-title, .player-lframe.theme-dark .footer-company strong { color: #edf5fb !important; }
  .player-lframe.theme-dark .news-source strong, .player-lframe.theme-dark .footer-service-label,
  .player-lframe.theme-dark .footer-event-date, .player-lframe.theme-dark .weather-day,
  .player-lframe.theme-dark .weather-day > small, .player-lframe.theme-dark .live-weather,
  .player-lframe.theme-dark .side-message p, .player-lframe.theme-dark .side-message h2 { color: #c8d8e5 !important; }
  .player-lframe.theme-dark .news-source-icon, .player-lframe.theme-dark .footer-event-date { background: #172b3b !important; }
  .player-lframe.theme-dark .weather-forecast, .player-lframe.theme-dark .footer-service-row { border-color: rgba(218,234,246,.16) !important; }
  .player-lframe.theme-dark .weather-alert { background: #382f1f; color: #ffe0a4; }
  .player-lframe.theme-dark .weather-alert.level-2, .player-lframe.theme-dark .weather-alert.level-3 { background: #3a2524; color: #ffc0b5; }
  .player-lframe.theme-dark .footer-news-row { background: #14232f !important; border-color: rgba(218,234,246,.13) !important; }
  .player-lframe.theme-dark .footer-news-row::before { background: #70a8d0; }
  .player-lframe.theme-dark .footer-news-details { color: #b7c9d7 !important; }
  .player-lframe.theme-dark .footer-news-qr { background: rgba(255,255,255,.07); }
  .player-lframe.theme-dark .footer-service-row { background: #1b2b37 !important; color: #eef5fa !important; }
  .player-lframe.theme-dark .footer-service-label { color: #fff !important; }
  .player-lframe.theme-dark .footer-event-date { color: #dceaf4 !important; }
  .player-lframe.theme-dark .news-source-icon svg,
  .player-lframe.theme-dark .weather-current > svg,
  .player-lframe.theme-dark .weather-day > svg,
  .player-lframe.theme-dark .weather-detail svg,
  .player-lframe.theme-dark .footer-company svg,
  .player-lframe.theme-dark .live-business svg { color: #8fc4e8 !important; }
  .player-lframe.theme-dark .weather-day .min,
  .player-lframe.theme-dark .weather-detail,
  .player-lframe.theme-dark .live-weather small,
  .player-lframe.theme-dark .live-business span { color: #d5e3ed; }
  .player-lframe.theme-dark .news-source-icon img { background: #fff; border-radius: inherit; }
  /* Em retrato, a coluna informativa tem largura mínima legível e o restante fica livre para a mídia. */
  .pv-orientation-canvas.logical-portrait .player-lframe.side-right { grid-template-columns: minmax(0, 1fr) clamp(220px, 23%, 320px); }
  .pv-orientation-canvas.logical-portrait .player-lframe.side-left { grid-template-columns: clamp(220px, 23%, 320px) minmax(0, 1fr); }
  .pv-orientation-canvas.logical-portrait .player-lframe > aside { min-width: 220px; padding: 3vh clamp(12px, 1.2vw, 20px); gap: 2vh; }
  .pv-orientation-canvas.logical-portrait .side-message h2 { font-size: clamp(18px,2.6vw,34px); }
  .pv-orientation-canvas.logical-portrait .side-message p { font-size: clamp(13px,1.8vw,21px); }
  .pv-orientation-canvas.logical-portrait .weather-forecast { gap: .75vh; }
  .pv-orientation-canvas.logical-portrait .weather-day { grid-template-columns: minmax(34px,.66fr) clamp(20px,1.35vw,26px) minmax(0,1.5fr); }
  @media (orientation: portrait) { .news-source strong { max-width: 8em; } }
  @media (prefers-reduced-motion: reduce) { .pv-stage-transition, .side-panel-slide { animation-duration: 1ms; } }
`;

type Device = { screenId: string; token: string };
type ManifestItem = PlayerManifest["items"][number];
type PlayerMessage = PlayerManifest["messages"][number];

type ScreenWakeLockStatus = "active" | "requesting" | "retrying" | "hidden" | "standby" | "unsupported";

function useScreenWakeLock(enabled: boolean) {
  const status = useRef<ScreenWakeLockStatus>("requesting");
  useEffect(() => {
    if (!enabled) {
      status.current = "standby";
      return;
    }
    if (!window.isSecureContext || !navigator.wakeLock || typeof navigator.wakeLock.request !== "function") {
      status.current = "unsupported";
      return;
    }

    let disposed = false;
    let pageActive = true;
    let requesting = false;
    let lock: WakeLockSentinel | null = null;
    let retry: number | undefined;
    let delay = 5_000;
    const visible = () => !disposed && pageActive && document.visibilityState === "visible";
    const cancelRetry = () => {
      if (retry !== undefined) window.clearTimeout(retry);
      retry = undefined;
    };
    const release = () => {
      const previous = lock;
      lock = null;
      if (previous && !previous.released) void previous.release().catch(() => {});
    };
    const scheduleRetry = () => {
      if (!visible() || retry !== undefined) return;
      status.current = "retrying";
      retry = window.setTimeout(() => {
        retry = undefined;
        void acquire();
      }, delay);
      delay = Math.min(delay * 2, 60_000);
    };
    async function acquire() {
      if (!visible() || requesting || (lock && !lock.released)) return;
      cancelRetry();
      requesting = true;
      status.current = "requesting";
      try {
        const next = await navigator.wakeLock.request("screen");
        if (!visible()) {
          if (!next.released) await next.release().catch(() => {});
          return;
        }
        if (next.released) {
          scheduleRetry();
          return;
        }
        lock = next;
        status.current = "active";
        delay = 5_000;
        next.addEventListener("release", () => {
          if (lock !== next) return;
          lock = null;
          if (visible()) scheduleRetry();
          else status.current = "hidden";
        }, { once: true });
      } catch {
        // Power-saving policies and some embedded browsers can deny the lock.
        // Never interrupt playback; retry locally with bounded backoff.
        if (visible()) scheduleRetry();
      } finally {
        requesting = false;
        // Visibility may have changed while a previous request was pending.
        if (visible() && (!lock || lock.released) && retry === undefined) scheduleRetry();
      }
    }
    const onVisibility = () => {
      if (!visible()) {
        cancelRetry();
        release();
        status.current = "hidden";
        return;
      }
      delay = 5_000;
      void acquire();
    };
    const onPageHide = () => {
      pageActive = false;
      onVisibility();
    };
    const onPageShow = () => {
      pageActive = true;
      onVisibility();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    onVisibility();
    return () => {
      disposed = true;
      cancelRetry();
      release();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [enabled]);
  return status;
}

export function PlayerPage() {
  const params = useParams();
  const [device, setDevice] = useState<Device | null>(() => readDevice());
  const [activation, setActivation] = useState<{ id: string; code: string; expiresAt: string } | null>(null);
  const [manifest, setManifest] = useState<PlayerManifest | null>(null);
  const [index, setIndex] = useState(0);
  const [playbackCycle, setPlaybackCycle] = useState(0);
  const [allMediaFailed, setAllMediaFailed] = useState(false);
  const failedMediaRef = useRef<Map<string, number>>(new Map());
  const [connected, setConnected] = useState(navigator.onLine);
  const [error, setError] = useState<string | null>(null);
  const [runtimeNow, setRuntimeNow] = useState(new Date());
  const [standbyReady, setStandbyReady] = useState(true);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const activationStarted = useRef(false);
  const syncInFlight = useRef(false);
  const stateCheckInFlight = useRef(false);
  const buildCheckInFlight = useRef(false);
  const stateKeyRef = useRef<string | null>(null);
  const newsFetch = useRef<{ key: string; at: number; items: PlayerManifest["news"] }>({ key: "", at: 0, items: [] });
  const routeScreenId = params.screenId;
  const activeDevice = device && (!routeScreenId || routeScreenId === device.screenId) ? device : null;

  useEffect(() => { const timer = window.setInterval(() => setRuntimeNow(new Date()), 15000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (!manifest) return;
    const native = nativeBridgeContext();
    if (!native) return;
    try {
      native.bridge.setAutoStart(native.session, manifest.settings?.auto_start !== false);
    } catch {}
  }, [manifest?.settings?.auto_start, manifest?.screen?.id]);
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", resize); window.addEventListener("orientationchange", resize);
    return () => { window.removeEventListener("resize", resize); window.removeEventListener("orientationchange", resize); };
  }, []);
  useEffect(() => {
    let active = true;
    const pulse = () => {
      if (!active) return;
      const native = nativeBridgeContext();
      if (!native) return;
      try { native.bridge.runtimePulse(native.session); } catch {}
    };
    pulse();
    const timer = window.setInterval(pulse, 8_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    const checkBuild = async () => {
      if (!active || buildCheckInFlight.current) return;
      buildCheckInFlight.current = true;
      try {
        const response = await fetch(`/build-version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json() as { version?: string };
        const remoteVersion = String(payload?.version || "");
        if (!remoteVersion || remoteVersion === __APP_VERSION__ || !active) return;
        // Keep playing. The new build is picked up on the next normal player start.
        // Administrative reload requests remain handled by reloadRevision.
      } catch {
        // Falha silenciosa: o Player continua operando e tenta novamente no próximo ciclo.
      } finally {
        buildCheckInFlight.current = false;
      }
    };
    const startup = window.setTimeout(() => void checkBuild(), 10_000);
    const timer = window.setInterval(() => void checkBuild(), BUILD_CHECK_MS);
    return () => { active = false; window.clearTimeout(startup); window.clearInterval(timer); };
  }, []);

  const startActivation = useCallback(async () => {
    if (activationStarted.current) return;
    activationStarted.current = true;
    const result = await supabase.rpc("create_screen_activation");
    if (result.error) { setError(result.error.message); activationStarted.current = false; return; }
    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    setActivation({ id: row.activation_id, code: row.activation_code, expiresAt: row.expires_at });
  }, []);
  useEffect(() => { if (!activeDevice) void startActivation(); }, [activeDevice, startActivation]);

  useEffect(() => {
    if (!activation) return;
    const poll = window.setInterval(async () => {
      const result = await supabase.rpc("check_screen_activation", { p_activation_id: activation.id });
      if (result.error) return;
      const state = result.data as { status: string; screenId?: string; deviceToken?: string };
      if (state.status === "claimed" && state.screenId && state.deviceToken) {
        const next = { screenId: state.screenId, token: state.deviceToken };
        localStorage.setItem(DEVICE_KEY, JSON.stringify(next)); setDevice(next); setActivation(null); window.clearInterval(poll);
      }
      if (state.status === "expired") { setActivation(null); activationStarted.current = false; void startActivation(); }
    }, 2000);
    return () => window.clearInterval(poll);
  }, [activation, startActivation]);

  const sync = useCallback(async (silent = false) => {
    if (!activeDevice || syncInFlight.current) return;
    syncInFlight.current = true;
    try {
      const result = await supabase.rpc("get_player_manifest", { p_screen_id: activeDevice.screenId, p_token: activeDevice.token });
      if (result.error) {
        const cached = readManifest(activeDevice.screenId);
        if (cached) { setManifest(cached); setConnected(false); } else if (!silent) setError("Não foi possível sincronizar este Player.");
        if (result.error.message.includes("INVALID_DEVICE_TOKEN")) { localStorage.removeItem(DEVICE_KEY); setDevice(null); activationStarted.current = false; }
        return;
      }

      const next = result.data as PlayerManifest;
      const reloadRevision = Number(next.screen.reloadRevision || 0);
      const reloadKey = `pv_reload_revision_${activeDevice.screenId}`;
      const previousReload = localStorage.getItem(reloadKey);
      if (previousReload === null) localStorage.setItem(reloadKey, String(reloadRevision));
      else if (reloadRevision > Number(previousReload || 0)) {
        localStorage.setItem(reloadKey, String(reloadRevision)); await clearPlayerCache(activeDevice.screenId);
        const reloadUrl = new URL(window.location.href); reloadUrl.searchParams.set("pv_reload", String(reloadRevision)); window.location.replace(reloadUrl.toString()); return;
      }

      if (next.settings?.widgets?.news) {
        const categories = (next.settings.news_categories || ["general"]).join(",");
        const shouldRefresh = newsFetch.current.key !== categories || Date.now() - newsFetch.current.at >= NEWS_REFRESH_MS;
        if (shouldRefresh) {
          try {
            const news = await fetch(newsApiUrl(categories), { headers: { Accept: "application/json" } }).then((response) => response.ok ? response.json() : null);
            if (Array.isArray(news?.items) && news.items.length) newsFetch.current = { key: categories, at: Date.now(), items: news.items };
            else newsFetch.current = { ...newsFetch.current, key: categories, at: Date.now() };
          } catch { newsFetch.current = { ...newsFetch.current, key: categories, at: Date.now() }; }
        }
        next.news = newsFetch.current.items;
      } else next.news = [];

      localStorage.setItem(`pv_manifest_${activeDevice.screenId}`, JSON.stringify(next));
      const native = nativeBridgeContext();
      if (native) {
        try {
          const mode = normalizeVideoMode(next.settings.widget_settings?.video?.mode);
          const nativeManifest = { ...next, items: next.items.filter(entry => entry.media.type !== "drive_video" || !videoPolicyBlock(videoTechnical(entry.media.metadata), mode)) };
          native.bridge.syncManifest(native.session, activeDevice.screenId, activeDevice.token, JSON.stringify(nativeManifest));
        } catch {}
      }
      setManifest(next); setConnected(true); setError(null); setIndex((current) => Math.min(current, Math.max(0, next.items.length - 1)));
      const stateResult = await supabase.rpc("get_player_state_v2", { p_screen_id: activeDevice.screenId, p_token: activeDevice.token, p_player_version: CURRENT_PLAYER_VERSION });
      if (!stateResult.error && stateResult.data && typeof (stateResult.data as { stateKey?: unknown }).stateKey === "string") {
        stateKeyRef.current = String((stateResult.data as { stateKey: string }).stateKey);
      }
    } finally {
      syncInFlight.current = false;
    }
  }, [activeDevice]);

  useEffect(() => {
    void sync();

    const checkState = async () => {
      if (!activeDevice || syncInFlight.current || stateCheckInFlight.current) return;
      stateCheckInFlight.current = true;
      try {
        const result = await supabase.rpc("get_player_state", { p_screen_id: activeDevice.screenId, p_token: activeDevice.token });
        if (result.error) {
          if (result.error.message.includes("INVALID_DEVICE_TOKEN")) {
            localStorage.removeItem(DEVICE_KEY);
            setDevice(null);
            activationStarted.current = false;
          }
          return;
        }

        const nextKey = String((result.data as { stateKey?: string } | null)?.stateKey || "");
        if (!nextKey) return;
        if (stateKeyRef.current === null) {
          stateKeyRef.current = nextKey;
          return;
        }
        if (nextKey !== stateKeyRef.current) await sync(true);
      } finally {
        stateCheckInFlight.current = false;
      }
    };

    const timer = window.setInterval(() => void checkState(), PLAYER_STATE_CHECK_MS);
    const online = () => { setConnected(true); void sync(true); };
    const offline = () => setConnected(false);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [activeDevice, sync]);

  const operating = manifest ? isWithinOperatingHours(manifest.settings?.operating_hours, manifest.organization.timezone, runtimeNow) : true;
  const wakeLockStatus = useScreenWakeLock(!activeDevice || operating);
  const newsCategoriesKey = (manifest?.settings?.news_categories || ["general"]).join(",");

  useEffect(() => {
    if (operating) {
      setStandbyReady(false);
      return;
    }
    // Paint black immediately, then release active media after the browser has
    // had time to commit the blackout frame. Do not reload the entire page.
    const timer = window.setTimeout(() => setStandbyReady(true), 1800);
    return () => window.clearTimeout(timer);
  }, [operating]);

  useEffect(() => {
    if (!manifest || !activeDevice) return;
    const key = "pv_player_operating_transition_v1";
    const state = operating ? "on" : "off";
    try {
      const previous = localStorage.getItem(key);
      const parsed = previous ? JSON.parse(previous) as { screenId?: string; state?: string } : null;
      if (parsed?.screenId === activeDevice.screenId && parsed?.state === state) return;
      localStorage.setItem(key, JSON.stringify({ screenId: activeDevice.screenId, state, at: new Date().toISOString() }));
    } catch { /* Diagnostics must never interrupt playback. */ }
  }, [activeDevice, manifest?.screen?.id, operating]);

  useEffect(() => {
    if (!operating || !activeDevice || !manifest?.settings?.widgets?.news) return;
    let active = true;

    const refreshNews = async () => {
      try {
        const response = await fetch(newsApiUrl(newsCategoriesKey), { headers: { Accept: "application/json" } });
        if (!response.ok) return;
        const result = await response.json();
        if (!active || !Array.isArray(result?.items) || !result.items.length) return;

        newsFetch.current = {
          key: newsCategoriesKey,
          at: Date.now(),
          items: result.items as PlayerManifest["news"],
        };

        setManifest((current) => {
          if (!current) return current;
          const next = { ...current, news: result.items as PlayerManifest["news"] };
          try { localStorage.setItem(`pv_manifest_${activeDevice.screenId}`, JSON.stringify(next)); } catch {}
          return next;
        });
      } catch {
        // Mantém as últimas notícias válidas sem afetar a reprodução.
      }
    };

    const elapsed = Math.max(0, Date.now() - newsFetch.current.at);
    const firstDelay = Math.max(5_000, NEWS_REFRESH_MS - elapsed);
    const first = window.setTimeout(() => {
      void refreshNews();
    }, firstDelay);
    const timer = window.setInterval(() => void refreshNews(), NEWS_REFRESH_MS);

    return () => {
      active = false;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [operating, activeDevice, manifest?.settings?.widgets?.news, newsCategoriesKey]);

  useEffect(() => {
    if (!manifest) return;
    const onPanelMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; requestId?: string } | null;
      if (!data || data.type !== "pv-news-request" || !data.requestId) return;
      const target = event.source as WindowProxy | null;
      if (!target) return;
      target.postMessage({
        type: "pv-news-response",
        requestId: data.requestId,
        items: Array.isArray(manifest.news) ? manifest.news : [],
      }, event.origin);
    };
    window.addEventListener("message", onPanelMessage);
    return () => window.removeEventListener("message", onPanelMessage);
  }, [manifest?.news]);

  // Keep decoder failures isolated, but allow transient Drive failures to recover.
  const playlistRevision = manifest
    ? JSON.stringify([manifest.playlist?.id, normalizeVideoMode(manifest.settings.widget_settings?.video?.mode), manifest.items.map((entry) => [
        entry.itemId, entry.media.id, entry.media.driveChecksum, entry.media.driveModifiedTime, entry.media.type === "drive_video" ? videoTechnical(entry.media.metadata) : null,
      ])])
    : "";
  useEffect(() => {
    failedMediaRef.current.clear();
    setAllMediaFailed(false);
  }, [activeDevice?.screenId, playlistRevision]);

  useEffect(() => {
    if (!allMediaFailed) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      for (const [id, retryAt] of failedMediaRef.current) {
        if (retryAt <= now) failedMediaRef.current.delete(id);
      }
      const next = manifest?.items.findIndex((entry) => !failedMediaRef.current.has(entry.itemId)) ?? -1;
      if (next >= 0) {
        setIndex(next);
        setPlaybackCycle((cycle) => cycle + 1);
        setAllMediaFailed(false);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [allMediaFailed, manifest]);

  const item = allMediaFailed ? null : (manifest?.items[index] || null);
  const playbackRef = useRef<{ manifest: PlayerManifest | null; item: ManifestItem | null; index: number }>({ manifest: null, item: null, index: 0 });
  useEffect(() => { playbackRef.current = { manifest, item: operating ? item : null, index }; }, [manifest, item, index, operating]);

  useEffect(() => {
    if (!activeDevice) return;
    const heartbeat = () => {
      const current = playbackRef.current;
      if (!current.manifest) return;
      const currentOperating = isWithinOperatingHours(
        current.manifest.settings?.operating_hours,
        current.manifest.organization.timezone,
        new Date(),
      );
      const currentItem = currentOperating ? current.item : null;
      void supabase.rpc("player_heartbeat", {
        p_screen_id: activeDevice.screenId,
        p_token: activeDevice.token,
        p_media_id: currentItem?.media.id || null,
        p_playlist_id: currentOperating ? current.manifest.playlist?.id || null : null,
        p_player_version: PLAYER_VERSION,
        p_client_info: {
          userAgent: navigator.userAgent,
          viewport: `${innerWidth}x${innerHeight}`,
          online: navigator.onLine,
          orientation: current.manifest.screen.orientation,
          operating: currentOperating,
          nativeAppVersion: window.__PV_NATIVE_APP_VERSION || null,
          nativeDiagnostics: window.__PV_NATIVE_DIAGNOSTICS || null,
          videoCapabilities: readNativeVideoCapabilities(),
          screenWakeLock: wakeLockStatus.current,
        },
      });
    };
    heartbeat();
    const timer = window.setInterval(heartbeat, 60_000);
    return () => window.clearInterval(timer);
  }, [activeDevice]);

  useEffect(() => {
    if (!operating || !activeDevice || !manifest || !item) return;
    void supabase.rpc("player_event", { p_screen_id: activeDevice.screenId, p_token: activeDevice.token, p_event_type: "content_started", p_media_id: item.media.id, p_playlist_id: manifest.playlist?.id || null, p_payload: { position: index } });
  }, [operating, activeDevice, manifest?.playlist?.id, item?.itemId, index]);

  const advance = useCallback((failed = false, detail?: string) => {
    const current = playbackRef.current; if (!current.manifest || !activeDevice || !current.item) return;
    void supabase.rpc("player_event", { p_screen_id: activeDevice.screenId, p_token: activeDevice.token, p_event_type: failed ? "media_error" : "content_ended", p_media_id: current.item.media.id, p_playlist_id: current.manifest.playlist?.id || null, p_payload: failed ? { detail: detail || "playback_error" } : { position: current.index } });
    const items = current.manifest.items;
    if (!items.length) return;
    const now = Date.now();
    for (const [id, retryAt] of failedMediaRef.current) {
      if (retryAt <= now) failedMediaRef.current.delete(id);
    }
    if (failed) {
      const isDrive = current.item.media.type === "drive_video" || current.item.media.type === "drive_image";
      failedMediaRef.current.set(current.item.itemId, detail?.startsWith("video_incompatible_") ? now + 30 * 60_000 : isDrive ? now + 120_000 : Infinity);
    }
    // Skip media already known to fail, without restarting the same bad decoder.
    const nextOffset = Array.from({ length: items.length }, (_, step) => step + 1)
      .find((offset) => !failedMediaRef.current.has(items[(current.index + offset) % items.length].itemId));
    if (nextOffset === undefined) {
      setAllMediaFailed(true);
      return;
    }
    setPlaybackCycle((cycle) => cycle + 1);
    setIndex((current.index + nextOffset) % items.length);
  }, [activeDevice]);
  const handleEnd = useCallback(() => advance(false), [advance]);
  const handleError = useCallback((detail: string) => advance(true, detail), [advance]);
  useEffect(() => {
    if (!operating || !item || item.media.type !== "app") return;
    const campaign = resolveSeasonalCampaign(item.media.appKey, item.media.name);
    if (!campaign || isSeasonalCampaignActive(campaign, runtimeNow, manifest?.organization.timezone)) return;
    const timer = window.setTimeout(() => advance(false, "seasonal_content_out_of_period"), 80);
    return () => window.clearTimeout(timer);
  }, [operating, item?.itemId, item?.media.appKey, item?.media.name, runtimeNow, manifest?.organization.timezone, advance]);
  useEffect(() => { if (!operating) return; if (item?.media.onlineRequired && !navigator.onLine) { const timer = window.setTimeout(() => advance(true, "offline_content_skipped"), 500); return () => window.clearTimeout(timer); } }, [operating, item?.itemId, advance]);

  if (!activeDevice) return <ActivationView activation={activation} error={error} onRetry={() => { setError(null); activationStarted.current = false; void startActivation(); }} />;
  if (!manifest) return <div className="player-boot"><span className="player-mark"><BrandMark /></span><Loader2 className="spin" /><p>Sincronizando conteúdo…</p>{error && <small>{error}</small>}</div>;
  if (!operating && standbyReady) return <><style>{PLAYER_RUNTIME_STYLE}</style><div className="pv-player-power-off" aria-label="Tela fora do horário de funcionamento" /></>;
  if (allMediaFailed) return <><style>{PLAYER_RUNTIME_STYLE}</style><div className="pv-player-power-off" aria-label="Aguardando atualização da playlist após falha de mídia" /></>;

  const configuredPortrait = manifest.screen.orientation === "portrait";
  const viewportPortrait = viewport.height >= viewport.width;
  const shouldRotateCanvas = configuredPortrait !== viewportPortrait;
  const logicalAspect = configuredPortrait ? 9 / 16 : 16 / 9;
  const fitWidth = shouldRotateCanvas ? viewport.height : viewport.width;
  const fitHeight = shouldRotateCanvas ? viewport.width : viewport.height;
  let canvasWidth = fitWidth;
  let canvasHeight = canvasWidth / logicalAspect;
  if (canvasHeight > fitHeight) {
    canvasHeight = fitHeight;
    canvasWidth = canvasHeight * logicalAspect;
  }
  const canvasStyle = {
    width: `${Math.round(canvasWidth)}px`,
    height: `${Math.round(canvasHeight)}px`,
    maxWidth: shouldRotateCanvas ? "none" : "100%",
    maxHeight: shouldRotateCanvas ? "none" : "100%",
    transform: shouldRotateCanvas
      ? "translate(-50%, -50%) rotate(90deg)"
      : "translate(-50%, -50%)",
  };
  return <div className={`pv-player-runtime ${configuredPortrait ? "portrait" : "landscape"}`}><style>{PLAYER_RUNTIME_STYLE}</style><div className={`pv-orientation-canvas ${configuredPortrait ? "logical-portrait" : "logical-landscape"} ${shouldRotateCanvas ? "rotated" : ""}`} style={canvasStyle}><PlayerLayout manifest={manifest} item={item} device={activeDevice} playbackCycle={playbackCycle} canvasWidth={canvasWidth} canvasHeight={canvasHeight} onEnd={handleEnd} onError={handleError} /></div>{!operating && <div className="pv-player-power-off" aria-label="Tela fora do horário de funcionamento" />}</div>;
}

function ActivationView({ activation, error, onRetry }: { activation: { code: string; expiresAt: string } | null; error: string | null; onRetry: () => void }) {
  return <div className="activation-screen"><section><span className="activation-mark" aria-hidden="true"><BrandMark /></span><small>CONECTAR ESTA TELA</small><h1>{activation?.code || "••••••"}</h1><p>No painel PontoView, acesse <b>Telas → Conectar tela</b> e informe este código.</p>{activation && <em>O código é temporário e será renovado automaticamente.</em>}{error && <div className="activation-error">{error}<button onClick={onRetry}><RefreshCw />Tentar novamente</button></div>}</section><footer>pontoview.com.br</footer></div>;
}

function PlayerLayout({ manifest, item, device, playbackCycle, canvasWidth, canvasHeight, onEnd, onError }: { manifest: PlayerManifest; item: ManifestItem | null; device: Device; playbackCycle: number; canvasWidth: number; canvasHeight: number; onEnd: () => void; onError: (detail: string) => void; }) {
  const settings = manifest.settings;
  const widgetSettings = settings.widget_settings || {};
  const clockPreset = widgetSettings.clock?.preset || "classic";
  const weatherPreset = widgetSettings.weather?.preset || "complete";
  const newsPreset = widgetSettings.news?.preset || "editorial";
  const messagesPreset = widgetSettings.messages?.preset || "highlight";
  const brandPreset = widgetSettings.business?.preset || "logo";
  const brandPosition = widgetSettings.business?.position || "side_footer";
  const playerTheme = settings.theme === "dark" ? "dark" : "light";
  const qr = useMemo(() => settings.widgets?.qr && validQrUrl(widgetSettings.qr?.url) ? { ...defaultQrSettings, ...widgetSettings.qr } : null, [settings.widgets?.qr, widgetSettings.qr]);
  const qrOnBar = qr?.position === "bar_left" || qr?.position === "bar_right";
  const qrRotate = Boolean(qr && !qrOnBar && qr.mode === "rotate");
  const sideWidthPercent = clampPlayerPercent(settings.side_width_percent, 24, 16, 38);
  const configuredBarHeightPercent = clampPlayerPercent(settings.bar_height_percent, 15, 8, 24);

  // In the L-frame, the media must keep the same canonical aspect ratio as the
  // logical canvas (16:9 landscape or 9:16 portrait). Removing the same
  // percentage from the canvas width (side rail) and height (information bar)
  // preserves that ratio exactly and prevents the media host from creating
  // internal black letterbox bands.
  const barHeightPercent = settings.layout_mode === "lframe"
    ? sideWidthPercent
    : configuredBarHeightPercent;

  const layoutStyle = {
    "--pv-side-size": `${sideWidthPercent}%`,
    "--pv-bar-size": `${barHeightPercent}%`,
  } as CSSProperties;
  const [clock, setClock] = useState(new Date());
  const [newsIndex, setNewsIndex] = useState(0);
  const [infoIndex, setInfoIndex] = useState(0);
  const [sideIndex, setSideIndex] = useState(0);
  useEffect(() => { const timer = window.setInterval(() => setClock(new Date()), 1000); return () => window.clearInterval(timer); }, []);

  const footerMessages = useMemo(() => manifest.messages.filter((message) => (message.displayLocation || "footer") === "footer"), [manifest.messages]);
  const sideMessages = useMemo(() => manifest.messages.filter((message) => message.displayLocation === "sidebar" && (!message.contentType || message.contentType === "message")), [manifest.messages]);
  const exclusiveSideMessages = useMemo(() => sideMessages.filter((message) => message.isExclusive), [sideMessages]);
  const effectiveSideMessages = exclusiveSideMessages.length ? [exclusiveSideMessages[0]] : sideMessages;
  const weightedSideMessages = useMemo(() => effectiveSideMessages.flatMap((message) => message.priority === "urgent" ? [message, message] : [message]), [effectiveSideMessages]);

  const newsEntries = useMemo(() => settings.widgets?.news
    ? manifest.news
        .map((news) => ({ text: news.title, details: newsDetails(news.title, news.summary), source: news.source || sourceName(news.url), url: news.url, publicUrl: news.public_url }))
        .filter((entry) => entry.text)
    : [], [settings.widgets?.news, manifest.news]);

  const footerInfo = useMemo(() => settings.widgets?.messages
    ? footerMessages.filter((message) => Boolean(message.body))
    : [], [settings.widgets?.messages, footerMessages]);

  const sideSlides = useMemo(() => [
    ...(qrRotate && !exclusiveSideMessages.length ? [{ kind: "qr" as const, key: "client-qr" }] : []),
    ...(!exclusiveSideMessages.length && settings.widgets?.weather ? [{ kind: "weather" as const, key: "weather" }] : []),
    ...(settings.widgets?.messages ? weightedSideMessages.map((message, position) => ({ kind: "message" as const, key: `${message.id}-${position}`, message })) : []),
  ], [settings.widgets?.weather, settings.widgets?.messages, weightedSideMessages, exclusiveSideMessages.length, qrRotate]);

  useEffect(() => { setNewsIndex(0); }, [newsEntries.length]);
  useEffect(() => {
    if (newsEntries.length <= 1) return;
    const timer = window.setTimeout(() => setNewsIndex((current) => (current + 1) % newsEntries.length), 12_000);
    return () => window.clearTimeout(timer);
  }, [newsIndex, newsEntries]);

  useEffect(() => { setInfoIndex(0); }, [footerInfo.length]);
  useEffect(() => {
    if (footerInfo.length <= 1) return;
    const current = footerInfo[infoIndex % footerInfo.length];
    const timer = window.setTimeout(() => setInfoIndex((i) => (i + 1) % footerInfo.length), messageDisplayMs(current));
    return () => window.clearTimeout(timer);
  }, [infoIndex, footerInfo]);

  useEffect(() => { setSideIndex(0); }, [sideSlides.length]);
  useEffect(() => {
    if (sideSlides.length <= 1) return;
    const slide = sideSlides[sideIndex % sideSlides.length];
    const delay = slide.kind === "message" ? messageDisplayMs(slide.message) : 10_000;
    const timer = window.setTimeout(() => setSideIndex((current) => (current + 1) % sideSlides.length), delay);
    return () => window.clearTimeout(timer);
  }, [sideIndex, sideSlides]);

  const nextDriveMedia = useMemo(() => {
    if (!item || manifest.items.length < 2) return null;
    const currentPosition = manifest.items.findIndex((candidate) => candidate.itemId === item.itemId);
    if (currentPosition < 0) return null;
    const next = manifest.items[(currentPosition + 1) % manifest.items.length];
    return next && (next.media.type === "drive_image" || next.media.type === "drive_video") ? next.media : null;
  }, [manifest.items, item?.itemId]);
  const videoMode = normalizeVideoMode(widgetSettings.video?.mode);
  const preloader = nextDriveMedia && !(nextDriveMedia.type === "drive_video" && videoPolicyBlock(videoTechnical(nextDriveMedia.metadata), videoMode)) ? <DrivePreloader media={nextDriveMedia} device={device} /> : null;
  const mediaAspect = manifest.screen.orientation === "portrait" ? 9 / 16 : 16 / 9;
  const availableMediaWidth = settings.layout_mode === "lframe" ? canvasWidth * (1 - sideWidthPercent / 100) : canvasWidth;
  const availableMediaHeight = settings.layout_mode === "lframe" ? canvasHeight * (1 - barHeightPercent / 100) : canvasHeight;
  let mediaWidth = Math.max(1, availableMediaWidth);
  let mediaHeight = mediaWidth / mediaAspect;
  if (mediaHeight > availableMediaHeight) {
    mediaHeight = Math.max(1, availableMediaHeight);
    mediaWidth = mediaHeight * mediaAspect;
  }
  const mediaFrameStyle = {
    width: `${Math.round(mediaWidth)}px`,
    height: `${Math.round(mediaHeight)}px`,
  };
  const stage = <div className="player-media-frame" style={mediaFrameStyle}><div className={`pv-stage-transition ${settings.transition === "cut" ? "cut" : ""}`} key={`${item?.itemId || "standby"}-${playbackCycle}`}><MediaStage item={item} device={device} organization={manifest.organization} cacheRevision={Number(manifest.screen.reloadRevision || 0)} videoMode={videoMode} onEnd={onEnd} onError={onError} /></div></div>;
  if (settings.layout_mode !== "lframe") return <>{preloader}<main className="player-fullscreen player-media-host">{stage}</main></>;
  const currentNews = newsEntries.length ? newsEntries[newsIndex % newsEntries.length] : null;
  const currentInfo = footerInfo.length ? footerInfo[infoIndex % footerInfo.length] : null;
  const showNewsDetails = Boolean(currentNews?.details) && !currentInfo;
  const newsPublicUrl = currentNews ? (currentNews.publicUrl || `https://conteudo.pontoview.com.br/`) : "";
  const showNewsQr = Boolean(currentNews) && !qrOnBar;
  const currentSide = sideSlides.length ? sideSlides[sideIndex % sideSlides.length] : null;
  const logoUrl = String(manifest.organization.settings?.logoUrl || "");
  const qrScale = qr?.size === "large" ? 1 : qr?.size === "small" ? .58 : .8;
  const sideQrPixels = Math.max(20, Math.min(canvasWidth * sideWidthPercent / 100 * .74, canvasHeight * (1 - barHeightPercent / 100) * .30) * qrScale);
  const barQrPixels = Math.max(20, Math.min(canvasHeight * barHeightPercent / 100 * .72, canvasWidth * .14) * qrScale);
  const sameBarBrand = qrOnBar && settings.widgets?.business && brandPosition === qr?.position;
  const barQrWidth = qrOnBar ? Math.min(canvasWidth * .29, Math.max(barQrPixels + 20, barQrPixels * 1.8)) : 0;
  const qrSlot = qr && qrOnBar ? <div className={`pv-qr-bar-slot ${qr.position}`} style={{ width: barQrWidth, [qr.position === "bar_left" ? "left" : "right"]: sameBarBrand ? "calc(var(--pv-footer-x) + min(18%, 260px))" : "var(--pv-footer-x)" }}><QrWidget config={qr} compact pixels={barQrPixels} /></div> : null;

  return <>{preloader}<main style={layoutStyle} className={`player-lframe side-${settings.side_position} bar-${settings.bar_position} theme-${playerTheme} news-preset-${newsPreset} messages-preset-${messagesPreset} brand-${brandPosition}`}>
    <div className="player-main player-media-host">{stage}</div>
    <aside>
      {qr && !qrRotate && qr.position === "side_header" && <QrWidget config={qr} pixels={sideQrPixels} />}
      {settings.widgets?.business && brandPosition === "side_header" && <CompanySide logoUrl={logoUrl} name={manifest.organization.displayName} preset={brandPreset} position="header" />}
      {settings.widgets?.clock && <div className={`live-clock preset-${clockPreset}`}>
        <b>{clock.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", ...(clockPreset === "editorial" ? { second: "2-digit" as const } : {}) })}</b>
        {settings.widgets?.date && clockPreset !== "minimal" && <small>{clock.toLocaleDateString("pt-BR", clockPreset === "editorial" ? { weekday: "long", day: "2-digit", month: "long" } : { weekday: "short", day: "2-digit", month: "short" }).toUpperCase()}</small>}
      </div>}
      {sideSlides.length > 0 && <div className="side-rotation-slot">
        {!exclusiveSideMessages.length && settings.widgets?.weather && <div className="side-panel-slide" hidden={currentSide?.kind !== "weather"}><WeatherWidget screenId={device.screenId} token={device.token} location={settings.weather_location} preset={weatherPreset} /></div>}
        {currentSide?.kind === "qr" && qr && <div className="side-panel-slide" style={{ display: "grid", placeItems: "center" }}><QrWidget config={qr} pixels={sideQrPixels} /></div>}
        {currentSide?.kind === "message" && <div className="side-panel-slide" key={`side-message-${currentSide.key}`}><SideMessage message={currentSide.message} /></div>}
      </div>}
      {qr && !qrRotate && qr.position === "side_footer" && <QrWidget config={qr} pixels={sideQrPixels} />}
      {settings.widgets?.business && brandPosition === "side_footer" && <CompanySide logoUrl={logoUrl} name={manifest.organization.displayName} preset={brandPreset} position="footer" />}
    </aside>
    <footer style={qrOnBar ? { "--pv-client-qr-space": `${barQrWidth + 8}px` } as CSSProperties : undefined} className={`${qrOnBar ? `has-client-qr qr-${qr?.position} ${sameBarBrand ? "qr-with-brand" : ""}` : ""} ${currentInfo ? `has-service-info ${footerLengthClass(currentInfo)}` : "news-only"} ${settings.widgets?.business && (brandPosition === "bar_left" || brandPosition === "bar_right") ? `has-bar-brand ${brandPosition}` : ""}`}>
      {settings.widgets?.business && (brandPosition === "bar_left" || brandPosition === "bar_right") && <div className={`footer-brand-slot ${brandPosition}`}><CompanyFooter logoUrl={logoUrl} name={manifest.organization.displayName} preset={brandPreset} /></div>}
      {qrSlot}
      <div className={`footer-news-row ${showNewsDetails ? "has-details" : "headline-only"} ${!currentInfo ? "expanded" : ""}`}>
        {currentNews ? <>
          <div className="footer-news-content">
            <div className="footer-news-main">
              <div className="footer-news-meta"><SourceBadge source={currentNews.source} url={currentNews.url} /></div>
              <span className="footer-headline" key={`news-${newsIndex}`}>{currentNews.text}</span>
            </div>
            {showNewsDetails && <span className="footer-news-details">{currentNews.details}</span>}
          </div>
          {showNewsQr && <span className="footer-news-qr" aria-hidden="true"><img src={newsQrUrl(newsPublicUrl)} alt="" /></span>}
        </> : <span />}
      </div>
      {currentInfo && (
        <div className={`footer-service-row priority-${currentInfo.priority || "normal"} type-${currentInfo.contentType || "message"} variant-${currentInfo.styleVariant || "standard"} ${footerLengthClass(currentInfo)}`} key={`info-${infoIndex}`}>
          <span className="footer-service-label">{footerInfoIcon(currentInfo)}<span>{footerInfoLabel(currentInfo)}</span></span>
          {currentInfo.contentType === "event" && currentInfo.eventAt && <span className="footer-event-date"><CalendarDays /> {formatEventDate(currentInfo.eventAt)}</span>}
          <span className="footer-service-copy">
            {currentInfo.title && <strong className="footer-service-title">{currentInfo.title}</strong>}
            <span className="footer-service-text">{currentInfo.body}</span>
          </span>
        </div>
      )}
    </footer>
  </main></>;
}

function clampPlayerPercent(value: unknown, fallback: number, min: number, max: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function SideMessage({ message }: { message: PlayerMessage }) {
  const variant = message.styleVariant || "standard";
  const priority = message.priority || "normal";
  const Icon = variant === "attention" ? AlertTriangle : variant === "info" ? Info : variant === "success" ? CheckCircle2 : MessageSquareText;
  return <div className={`side-message variant-${variant} priority-${priority} ${message.isExclusive ? "exclusive" : ""}`}>
    <span className="side-message-label"><Icon /> {message.isExclusive ? "DESTAQUE" : messageStyleLabel(message)}</span>
    {message.title && <h2>{message.title}</h2>}<p>{message.body}</p>
  </div>;
}

function newsQrUrl(url: string) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=120x120&margin=0&data=${encodeURIComponent(url)}`;
}

function newsDetails(title: string, summary: string | null | undefined) {
  const value = String(summary || "").replace(/\s+/g, " ").trim();
  if (!value) return "";
  const normalizedTitle = title.replace(/\s+/g, " ").trim().toLowerCase();
  const normalizedSummary = value.toLowerCase();
  if (normalizedSummary === normalizedTitle) return "";
  if (normalizedSummary.startsWith(normalizedTitle) && normalizedSummary.length <= normalizedTitle.length + 20) return "";
  return value;
}

function footerInfoIcon(message: PlayerMessage) {
  const variant = message.styleVariant || "standard";
  const Icon = variant === "attention" ? AlertTriangle : variant === "info" ? Info : variant === "success" ? CheckCircle2 : MessageSquareText;
  return <Icon aria-hidden="true" />;
}

function footerLengthClass(message: PlayerMessage) {
  const length = `${message.title || ""} ${message.body || ""}`.trim().length;
  if (length > 300) return "content-very-long";
  if (length > 180) return "content-long";
  return "content-normal";
}

function messageStyleLabel(message: PlayerMessage) {
  if (message.priority === "urgent") return "URGENTE";
  if (message.styleVariant === "attention") return "ATENÇÃO";
  if (message.styleVariant === "info") return "INFORMATIVO";
  if (message.styleVariant === "success") return "POSITIVO";
  if (message.priority === "important") return "IMPORTANTE";
  return "MENSAGEM";
}

function footerInfoLabel(message: PlayerMessage) {
  if (message.contentType === "event") return "AGENDA";
  if (message.contentType === "local_info" && (!message.styleVariant || message.styleVariant === "standard")) return "INFORMAÇÃO";
  if (message.contentType === "message") return messageStyleLabel(message);
  if (message.styleVariant && message.styleVariant !== "standard") return messageStyleLabel(message);
  return "INFORMAÇÃO";
}

function formatEventDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "");
}

function messageDisplayMs(message: PlayerMessage) {
  if (message.durationMode === "manual" && Number(message.durationSeconds) >= 5) return Math.min(120, Number(message.durationSeconds)) * 1000;
  const text = `${message.title || ""} ${message.body}`.trim();
  const words = text ? text.split(/\s+/).length : 0;
  const readingSeconds = 4 + words / 3;
  return Math.round(Math.min(24, Math.max(8, readingSeconds)) * 1000);
}

function MediaStage({ item, device, organization, cacheRevision, videoMode, onEnd, onError }: { item: ManifestItem | null; device: Device; organization: PlayerManifest["organization"]; cacheRevision: number; videoMode: VideoMode; onEnd: () => void; onError: (detail: string) => void; }) {
  if (!item) return <div className="player-standby"><span className="player-mark"><BrandMark /></span><h1>{organization.displayName}</h1><p>Aguardando conteúdo na playlist.</p></div>;
  const media = item.media; const duration = item.durationSeconds || media.durationSeconds || 15;
  if (media.type === "youtube" && media.youtubeVideoId) return <YouTubeStage videoId={media.youtubeVideoId} options={media.youtubeOptions} duration={duration} onEnd={onEnd} onError={onError} />;
  if (media.type === "drive_video") return <CompatibilityDriveStage key={`${media.id}:${media.driveChecksum || media.driveModifiedTime || ""}:${videoMode}:${JSON.stringify(videoTechnical(media.metadata))}`} media={media} mode={videoMode} duration={duration} device={device} onEnd={onEnd} onError={onError} />;
  if (media.type === "drive_image") return <DriveStage media={media} duration={duration} device={device} onEnd={onEnd} onError={onError} />;
  const ambientSlug = media.type === "webpage" ? ambientSlugFromUrl(media.pageUrl) : null;
  if (ambientSlug) return <AmbientStage slug={ambientSlug} title={media.name} seconds={duration} onEnd={onEnd} onError={onError} />;
  if (media.type === "webpage" && media.pageUrl) return <WebpageStage url={cacheBustedUrl(media.pageUrl, cacheRevision)} title={media.name} seconds={duration} onEnd={onEnd} onError={onError} />;
  if (media.type === "message") return <TimedStage seconds={duration} onEnd={onEnd}><div className="message-stage"><small>COMUNICADO</small><h1>{String(media.messageContent?.title || media.name)}</h1><p>{String(media.messageContent?.body || "")}</p></div></TimedStage>;
  if (media.type === "app") return <TimedStage seconds={duration} onEnd={onEnd}><AppStage appKey={media.appKey} name={media.name} organization={organization} /></TimedStage>;
  return <TimedStage seconds={duration} onEnd={onEnd}><div className="player-standby"><h1>{media.name}</h1></div></TimedStage>;
}

function TimedStage({ seconds, onEnd, children }: { seconds: number; onEnd: () => void; children: React.ReactNode }) { useEffect(() => { const timer = window.setTimeout(onEnd, Math.max(1, seconds) * 1000); return () => window.clearTimeout(timer); }, [seconds, onEnd]); return <div className="timed-stage">{children}</div>; }

// A única cena em execução usa o documento versionado, isolado do contexto do player.
let ambientDocumentPromise: Promise<string> | null = null;
function loadAmbientDocument() {
  if (!ambientDocumentPromise) {
    ambientDocumentPromise = (async () => {
      const url = new URL(AMBIENT_DOCUMENT, window.location.origin).toString();
      let cache: Cache | undefined;
      try { if ("caches" in window) cache = await caches.open("pontoview-ambientes-v1"); } catch { /* cache opcional */ }
      let response: Response | undefined;
      try { response = await cache?.match(url); } catch { /* cache opcional */ }
      if (response?.ok) {
        const html = await response.text();
        if (html.includes('data-scene=""') && html.includes("ambientScenes=Object.freeze")) return html;
      }
      const fresh = await fetch(url, { cache: "force-cache" });
      if (!fresh.ok) throw new Error("ambient_document_unavailable");
      const html = await fresh.clone().text();
      if (!html.includes('data-scene=""') || !html.includes("ambientScenes=Object.freeze")) throw new Error("ambient_document_invalid");
      try { await cache?.put(url, fresh); } catch { /* reprodução não depende do cache */ }
      return html;
    })().catch(error => { ambientDocumentPromise = null; throw error; });
  }
  return ambientDocumentPromise;
}
function AmbientStage({ slug, title, seconds, onEnd, onError }: { slug: string; title: string; seconds: number; onEnd: () => void; onError: (detail: string) => void }) {
  const [doc, setDoc] = useState<string | null>(null);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    let active = true;
    setDoc(null);
    void loadAmbientDocument().then(html => {
      if (active) setDoc(html.replace('data-scene=""', 'data-scene="' + slug + '"'));
    }).catch(() => { if (active) errorRef.current("ambient_load_error"); });
    return () => { active = false; };
  }, [slug]);
  return <TimedStage seconds={seconds} onEnd={onEnd}>{doc && <iframe key={slug} srcDoc={doc} title={title} sandbox="allow-scripts" style={{width:"100%",height:"100%",border:0,display:"block",background:"#000"}}/>}</TimedStage>;
}

function WebpageStage({ url, title, seconds, onEnd, onError }: { url: string; title: string; seconds: number; onEnd: () => void; onError: (detail: string) => void }) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    return () => {
      if (!frame) return;
      try { frame.src = "about:blank"; } catch { /* iframe already discarded */ }
    };
  }, [url]);

  return <TimedStage seconds={seconds} onEnd={onEnd}>
    <iframe
      ref={frameRef}
      src={url}
      title={title}
      loading="eager"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      onError={() => onError("webpage_load_error")}
    />
  </TimedStage>;
}

const driveCacheWarms = new Map<string, Promise<void>>();

function driveAssetKey(media: ManifestItem["media"], device: Device) {
  return `${device.screenId}:${media.id}:${media.driveChecksum || media.driveModifiedTime || "latest"}`;
}

function driveCacheRequest(media: ManifestItem["media"], device: Device) {
  return new Request(`${location.origin}/__pv_cache/${device.screenId}/${media.id}/${media.driveChecksum || media.driveModifiedTime || "latest"}`);
}

type NativeBridgeContext = {
  bridge: NonNullable<Window["PontoViewNative"]>;
  session: string;
};

function nativeBridgeContext(): NativeBridgeContext | null {
  const bridge = window.PontoViewNative;
  const session = window.__PV_NATIVE_SESSION;
  return bridge && session ? { bridge, session } : null;
}

let cachedVideoCapabilities: DeviceVideoCapabilities | null = null;
function readNativeVideoCapabilities(): DeviceVideoCapabilities | null {
  if (cachedVideoCapabilities) return cachedVideoCapabilities;
  const native = nativeBridgeContext();
  try {
    if (!native?.bridge.getVideoCapabilities) return null;
    const result = parseDeviceVideoCapabilities(JSON.parse(native.bridge.getVideoCapabilities(native.session)));
    if (result) cachedVideoCapabilities = result;
    return result;
  } catch { return null; }
}
function CompatibilityDriveStage({ media, mode, duration, device, onEnd, onError }: { media: ManifestItem["media"]; mode: VideoMode; duration: number; device: Device; onEnd: () => void; onError: (detail: string) => void }) {
  const native = useNativeBridgeContext();
  const [gate, setGate] = useState<"checking" | "allowed" | "blocked">("checking");
  const settled = useRef(false);
  const errorRef = useRef(onError);
  errorRef.current = onError;

  useEffect(() => {
    if (settled.current) return;
    let active = true;
    let poll: number | undefined;
    let deadline: number | undefined;
    let completion: number | undefined;
    const technical = videoTechnical(media.metadata);
    const finish = (block: VideoBlockReason | null) => {
      if (!active || settled.current || completion !== undefined) return;
      // Deferring the commit also makes the preflight safe under React StrictMode.
      completion = window.setTimeout(() => {
        if (!active) return;
        settled.current = true;
        setGate(block ? "blocked" : "allowed");
        if (block) errorRef.current(block);
      }, 0);
    };
    const policyBlock = videoPolicyBlock(technical, mode);
    if (policyBlock) {
      // Do not mount a video or request a stream when a known screen limit excludes it.
      finish(policyBlock);
      return () => { active = false; if (completion !== undefined) window.clearTimeout(completion); };
    }
    if (!native?.bridge.getVideoPreflight) {
      // APK injection can arrive just after the React tree. Older APKs and browsers
      // retain the metadata-only check and do not block on missing native information.
      if (window.PontoViewNative && !native) deadline = window.setTimeout(() => finish(null), 1800);
      else finish(null);
      return () => { active = false; if (deadline !== undefined) window.clearTimeout(deadline); if (completion !== undefined) window.clearTimeout(completion); };
    }
    const key = driveAssetKey(media, device);
    let streamUrl = "";
    let ticketRequested = false;
    const check = () => {
      if (!active || settled.current) return;
      try {
        const result = JSON.parse(native.bridge.getVideoPreflight!(native.session, key, streamUrl)) as VideoPreflight;
        if (result.status === "needs_source" && !ticketRequested && navigator.onLine) {
          ticketRequested = true;
          void requestDriveStream(media, device).then(ticket => { if (active && !settled.current) { streamUrl = ticket.streamUrl; check(); } }).catch(() => finish(null));
          return;
        }
        if (result.status === "pending") { poll = window.setTimeout(check, 300); return; }
        finish(videoPreflightBlock(technical, mode, result));
      } catch { finish(null); }
    };
    // Bounded metadata probe; an unavailable network or parser is not incompatibility.
    deadline = window.setTimeout(() => finish(null), 8_000);
    check();
    return () => {
      active = false;
      if (poll !== undefined) window.clearTimeout(poll);
      if (deadline !== undefined) window.clearTimeout(deadline);
      if (completion !== undefined) window.clearTimeout(completion);
    };
  }, [native?.session, media.id, media.driveChecksum, media.driveModifiedTime, device.screenId, device.token, mode]);

  if (gate !== "allowed") return <div className="player-loading">{gate === "checking" && <><Loader2 className="spin" /><small>Verificando vídeo…</small></>}</div>;
  return <DriveStage media={media} duration={duration} device={device} onEnd={onEnd} onError={onError} />;
}

function useNativeBridgeContext() {
  const [, setGeneration] = useState(0);
  useEffect(() => {
    const handleReady = () => setGeneration((value) => value + 1);
    window.addEventListener("pontoview-native-ready", handleReady);

    // Some Android WebViews finish the native injection before React mounts.
    // Poll for a few seconds so a missed event never leaves Drive video on <video>.
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (nativeBridgeContext() || attempts >= 40) {
        setGeneration((value) => value + 1);
        window.clearInterval(timer);
      }
    }, 250);

    return () => {
      window.removeEventListener("pontoview-native-ready", handleReady);
      window.clearInterval(timer);
    };
  }, []);
  return nativeBridgeContext();
}

function nativeBounds(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  let rotation = 0;
  let node: HTMLElement | null = element;
  while (node) {
    const transform = window.getComputedStyle(node).transform;
    if (transform && transform !== "none") {
      const match = /^matrix\(([^,]+),\s*([^,]+),/.exec(transform);
      if (match) rotation += Math.atan2(Number(match[2]), Number(match[1])) * 180 / Math.PI;
    }
    node = node.parentElement;
  }
  const snapped = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    rotation: snapped,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  };
}

async function requestDriveStream(media: ManifestItem["media"], device: Device) {
  if (!navigator.onLine) throw new Error("offline");
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${functionsUrl}/drive-media`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabasePublishableKey || "",
        "x-screen-id": device.screenId,
        "x-screen-token": device.token,
      },
      body: JSON.stringify({ mediaId: media.id, action: "ticket" }),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`drive_stream_ticket_http_${response.status}`);
    const payload = await response.json();
    if (!payload?.streamUrl) throw new Error("drive_stream_url_missing");
    return payload as { streamUrl: string; mimeType?: string; expiresAt?: string };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function warmDriveCache(media: ManifestItem["media"], device: Device) {
  if (!navigator.onLine || !("caches" in window)) return;
  const warmKey = driveAssetKey(media, device);
  const existing = driveCacheWarms.get(warmKey);
  if (existing) return existing;

  const promise = (async () => {
    const cache = await caches.open("pontoview-media-v1");
    const request = driveCacheRequest(media, device);
    if (await cache.match(request)) return;

    const response = await fetch(`${functionsUrl}/drive-media`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabasePublishableKey || "",
        "x-screen-id": device.screenId,
        "x-screen-token": device.token,
      },
      body: JSON.stringify({ mediaId: media.id, action: "cache" }),
    });
    if (!response.ok) return;

    const size = Number(response.headers.get("content-length") || 0);
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (size > 0 && estimate?.quota && estimate?.usage != null && estimate.usage + size > estimate.quota * 0.85) return;
    } catch {}

    await cache.put(request, response.clone());

    const prefix = `${location.origin}/__pv_cache/${device.screenId}/${media.id}/`;
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((candidate) => candidate.url.startsWith(prefix) && candidate.url !== request.url)
        .map((candidate) => cache.delete(candidate)),
    );
  })().catch(() => {}).finally(() => {
    driveCacheWarms.delete(warmKey);
  });

  driveCacheWarms.set(warmKey, promise);
  return promise;
}

function consumeDriveAsset(media: ManifestItem["media"], device: Device) {
  return fetchDriveAsset(media, device);
}

function DrivePreloader({ media, device }: { media: ManifestItem["media"]; device: Device }) {
  const native = useNativeBridgeContext();
  useEffect(() => {
    let active = true;
    if (native) {
      const key = driveAssetKey(media, device);
      try {
        const alreadyCached = media.type === "drive_video"
          ? native.bridge.hasCachedVideo(native.session, key)
          : native.bridge.hasCachedImage(native.session, key);
        if (alreadyCached) return () => { active = false; };
      } catch {}
      void requestDriveStream(media, device).then(({ streamUrl }) => {
        if (!active) return;
        if (media.type === "drive_video") native.bridge.preloadVideo(native.session, streamUrl, key);
        else native.bridge.preloadImage(native.session, streamUrl, key);
      }).catch(() => {});
      return () => { active = false; };
    }

    void warmDriveCache(media, device);
    return () => {
      active = false;
    };
  }, [media.id, media.driveChecksum, media.type, device.screenId, device.token, native?.session]);
  return null;
}

function DriveStage({ media, duration, device, onEnd, onError }: { media: ManifestItem["media"]; duration: number; device: Device; onEnd: () => void; onError: (detail: string) => void; }) {
  const native = useNativeBridgeContext();

  if (native && media.type === "drive_video") {
    // The experimental APK opts into native Media3. Production APKs keep their
    // existing tested WebView video path until the Android TV trial succeeds.
    const nativeLab = native.bridge.getVersion() === "4.0.0-lab1";
    if (nativeLab) {
      return <AndroidLabDriveVideoStage media={media} device={device} duration={duration}
        onEnd={onEnd} onError={onError} native={native} />;
    }
    return <AndroidLocalDriveVideoStage media={media} device={device} onEnd={onEnd} onError={onError} native={native} />;
  }

  if (native && media.type === "drive_image") {
    return <NativeDriveStage
      media={media}
      duration={duration}
      device={device}
      onEnd={onEnd}
      onNativeFailure={() => onError("native_drive_image_failed")}
      native={native}
    />;
  }

  return <WebDriveStage media={media} duration={duration} device={device} onEnd={onEnd} onError={onError} />;
}

// Only 4.0.0-lab1 uses this experimental route; released APKs remain unchanged.
function AndroidLabDriveVideoStage({ media, device, duration, onEnd, onError, native }: {
  media: ManifestItem["media"];
  device: Device;
  duration: number;
  onEnd: () => void;
  onError: (detail: string) => void;
  native: NativeBridgeContext;
}) {
  const [useWebView, setUseWebView] = useState(false);
  const failureCount = useRef(0);
  const failure = () => {
    if (failureCount.current++ > 0) return;
    setUseWebView(true);
  };
  return useWebView
    ? <AndroidLocalDriveVideoStage media={media} device={device} onEnd={onEnd} onError={onError} native={native} />
    : <NativeDriveStage media={media} duration={duration} device={device}
        onEnd={onEnd} onNativeFailure={failure} native={native} />;
}

function AndroidLocalDriveVideoStage({ media, device, onEnd, onError, native }: {
  media: ManifestItem["media"];
  device: Device;
  onEnd: () => void;
  onError: (detail: string) => void;
  native: NativeBridgeContext;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [autoplayMuted, setAutoplayMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const soundAttemptedRef = useRef(false);
  const retryRef = useRef(false);
  const onErrorRef = useRef(onError);

  useEffect(() => { onErrorRef.current = onError; }, [onError]);

  useEffect(() => {
    let active = true;
    let timer: number | null = null;
    const key = driveAssetKey(media, device);
    const deadline = Date.now() + 12_000;

    const useLocal = () => {
      try {
        if (!native.bridge.hasCachedVideo(native.session, key)) return false;
        const localUrl = native.bridge.getLocalVideoUrl(native.session, key);
        if (!localUrl) return false;
        if (active) setUrl(localUrl);
        return true;
      } catch {
        return false;
      }
    };

    const poll = () => {
      if (!active || useLocal()) return;
      if (Date.now() >= deadline) {
        if (active) setFallback(true);
        return;
      }
      timer = window.setTimeout(poll, 650);
    };

    if (!useLocal()) {
      void requestDriveStream(media, device).then(({ streamUrl }) => {
        if (!active) return;
        try {
          native.bridge.preloadVideo(native.session, streamUrl, key);
          poll();
        } catch {
          setFallback(true);
        }
      }).catch(() => {
        if (active) setFallback(true);
      });
    }

    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [media.id, media.driveChecksum, media.driveModifiedTime, device.screenId, device.token, native.session]);

  useEffect(() => {
    if (!url || fallback) return;

    let lastTime = -1;
    let lastProgressAt = Date.now();
    let lastFrameAt = Date.now();
    let recoveryStep = 0;
    let frameCallbackId: number | null = null;
    let hardDeadline = Date.now() + 30 * 60_000;
    let failed = false;

    const failAndAdvance = (detail: string) => {
      if (failed) return;
      failed = true;
      try { native.bridge.clearVideoPulse(native.session); } catch {}
      // Let the web player obtain a fresh ticket rather than retrying an expired URL.
      setFallback(true);
    };

    const armFrameWatch = () => {
      const video = videoRef.current as (HTMLVideoElement & {
        requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      }) | null;
      if (!video?.requestVideoFrameCallback) return;

      const onFrame = () => {
        if (failed) return;
        lastFrameAt = Date.now();
        frameCallbackId = video.requestVideoFrameCallback?.(onFrame) ?? null;
      };
      frameCallbackId = video.requestVideoFrameCallback(onFrame);
    };

    const video = videoRef.current;
    if (video) {
      const setDeadline = () => {
        const duration = Number(video.duration);
        if (Number.isFinite(duration) && duration > 0) {
          hardDeadline = Date.now() + Math.max(60_000, (duration + 45) * 1000);
        }
      };
      video.addEventListener("loadedmetadata", setDeadline);
      setDeadline();
    }

    armFrameWatch();

    const watchdog = window.setInterval(() => {
      const currentVideo = videoRef.current;
      if (!currentVideo || currentVideo.ended || failed) return;

      const now = Date.now();
      const current = Number(currentVideo.currentTime || 0);
      try { native.bridge.videoPulse(native.session, media.id, current, true); } catch {}

      if (current > lastTime + 0.12) {
        lastTime = current;
        lastProgressAt = now;
      }

      const supportsFrameWatch = typeof (currentVideo as HTMLVideoElement & { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback === "function";
      const visualProgressAt = supportsFrameWatch ? Math.min(lastProgressAt, lastFrameAt) : lastProgressAt;
      const stalledFor = now - visualProgressAt;

      if (now >= hardDeadline) {
        failAndAdvance("android_video_deadline_exceeded");
        return;
      }

      if (stalledFor >= 6_000 && recoveryStep === 0) {
        recoveryStep = 1;
        currentVideo.muted = true;
        setAutoplayMuted(true);
        void currentVideo.play().catch(() => {});
        return;
      }

      if (stalledFor >= 12_000 && recoveryStep === 1) {
        recoveryStep = 2;
        const resumeAt = current;
        try {
          currentVideo.pause();
          const resume = () => {
            try {
              if (Number.isFinite(resumeAt) && resumeAt > 0) currentVideo.currentTime = resumeAt;
              currentVideo.muted = true;
              setAutoplayMuted(true);
              void currentVideo.play().catch(() => {});
            } catch {}
          };
          currentVideo.addEventListener("loadedmetadata", resume, { once: true });
          currentVideo.load();
        } catch {}
        return;
      }

      if (stalledFor >= 22_000) {
        failAndAdvance("android_local_video_stalled");
      }
    }, 2_000);

    return () => {
      window.clearInterval(watchdog);
      try { native.bridge.clearVideoPulse(native.session); } catch {}
      const currentVideo = videoRef.current as (HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void }) | null;
      if (frameCallbackId !== null) currentVideo?.cancelVideoFrameCallback?.(frameCallbackId);
    };
  }, [url, fallback, media.id, native.session]);

  const start = () => {
    const video = videoRef.current;
    if (!video) return;
    video.controls = false;
    video.muted = true;
    setAutoplayMuted(true);
    void video.play().catch(() => {});
  };

  const handlePlaying = () => {
    const video = videoRef.current;
    if (!video || soundAttemptedRef.current) return;
    soundAttemptedRef.current = true;
    window.setTimeout(() => {
      const current = videoRef.current;
      if (!current || current.ended) return;
      current.muted = false;
      setAutoplayMuted(false);
      void current.play().catch(() => {
        current.muted = true;
        setAutoplayMuted(true);
        void current.play().catch(() => {});
      });
    }, 300);
  };

  const handleError = () => {
    if (!retryRef.current) {
      retryRef.current = true;
      const video = videoRef.current;
      if (video) {
        try {
          video.muted = true;
          setAutoplayMuted(true);
          video.load();
          void video.play().catch(() => {});
          return;
        } catch {}
      }
    }
    try { native.bridge.clearVideoPulse(native.session); } catch {}
    setFallback(true);
  };

  if (fallback) {
    return <WebDriveStage media={media} duration={media.durationSeconds || 15} device={device} onEnd={onEnd} onError={onError} />;
  }

  if (!url) {
    return <div className="drive-stage player-loading"><Loader2 className="spin" /><small>Preparando {media.name}</small></div>;
  }

  return <video
    ref={videoRef}
    src={url}
    autoPlay
    muted={autoplayMuted}
    playsInline
    preload="auto"
    controls={false}
    disablePictureInPicture
    controlsList="nodownload noplaybackrate nofullscreen"
    onLoadedMetadata={start}
    onLoadedData={start}
    onCanPlay={start}
    onPlaying={handlePlaying}
    onEnded={() => {
      try { native.bridge.clearVideoPulse(native.session); } catch {}
      onEnd();
    }}
    onError={handleError}
  />;
}

function NativeDriveStage({ media, duration, device, onEnd, onNativeFailure, native }: { media: ManifestItem["media"]; duration: number; device: Device; onEnd: () => void; onNativeFailure: () => void; native: NativeBridgeContext; }) {
  const host = useRef<HTMLDivElement>(null);
  const playbackId = useRef(`pv-${media.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`).current;
  const onEndRef = useRef(onEnd);
  const onNativeFailureRef = useRef(onNativeFailure);
  const readyRef = useRef(false);
  useEffect(() => { onEndRef.current = onEnd; }, [onEnd]);
  useEffect(() => { onNativeFailureRef.current = onNativeFailure; }, [onNativeFailure]);

  useEffect(() => {
    const previousEnded = window.__pvNativeOnEnded;
    const previousError = window.__pvNativeOnError;
    const previousDiagnostics = window.__pvNativeOnDiagnostics;

    const ended = (id: string) => {
      if (id === playbackId) onEndRef.current();
      else previousEnded?.(id);
    };

    const failed = (id: string, detail?: string) => {
      if (id === playbackId) {
        console.warn("[PontoView] Native Drive playback failed, using WebView fallback:", detail || "native_media_error");
        onNativeFailureRef.current();
      } else {
        previousError?.(id, detail);
      }
    };

    const diagnostics = (id: string, payload: string) => {
      if (id === playbackId) {
        try {
          const data = JSON.parse(payload || "{}");
          window.__PV_NATIVE_DIAGNOSTICS = { ...data, playbackId: id, at: new Date().toISOString() };
          const state = String(data.state || "");
          if (["ready_local_file", "media3_ready", "media3_first_frame", "media3_video_size", "image_ready", "vlc_playing", "vlc_video_output"].some((prefix) => state.startsWith(prefix))) {
            readyRef.current = true;
          }
        } catch {
          readyRef.current = true;
        }
      } else {
        previousDiagnostics?.(id, payload);
      }
    };

    window.__pvNativeOnEnded = ended;
    window.__pvNativeOnError = failed;
    window.__pvNativeOnDiagnostics = diagnostics;

    const startupWatchdog = window.setTimeout(() => {
      if (!readyRef.current) {
        console.warn("[PontoView] Native Drive player did not become ready in time; falling back to WebView.");
        onNativeFailureRef.current();
      }
    }, media.type === "drive_video" ? (window.__PV_NATIVE_APP_VERSION === "4.1.0-experiment" ? 5 * 60_000 : 12_000) : 20_000);

    return () => {
      window.clearTimeout(startupWatchdog);
      if (window.__pvNativeOnEnded === ended) window.__pvNativeOnEnded = previousEnded;
      if (window.__pvNativeOnError === failed) window.__pvNativeOnError = previousError;
      if (window.__pvNativeOnDiagnostics === diagnostics) window.__pvNativeOnDiagnostics = previousDiagnostics;
    };
  }, [playbackId, media.type]);

  useEffect(() => {
    let active = true;
    const key = driveAssetKey(media, device);

    const apply = (streamUrl: string) => {
      if (!active || !host.current) return;
      const bounds = nativeBounds(host.current);
      if (media.type === "drive_video") {
        native.bridge.playVideo(
          native.session, streamUrl, key, playbackId,
          bounds.x, bounds.y, bounds.width, bounds.height, bounds.rotation,
          bounds.viewportWidth, bounds.viewportHeight, false, 1,
        );
      } else {
        native.bridge.showImage(
          native.session, streamUrl, key, playbackId,
          bounds.x, bounds.y, bounds.width, bounds.height, bounds.rotation,
          bounds.viewportWidth, bounds.viewportHeight,
        );
      }
    };

    try {
      const cached = media.type === "drive_video"
        ? native.bridge.hasCachedVideo(native.session, key)
        : native.bridge.hasCachedImage(native.session, key);
      if (cached) {
        apply("");
      } else {
        void requestDriveStream(media, device).then(({ streamUrl }) => apply(streamUrl)).catch(() => {
          if (active) onNativeFailureRef.current();
        });
      }
    } catch {
      void requestDriveStream(media, device).then(({ streamUrl }) => apply(streamUrl)).catch(() => {
        if (active) onNativeFailureRef.current();
      });
    }

    const updateBounds = () => {
      if (!active || !host.current) return;
      const bounds = nativeBounds(host.current);
      native.bridge.updateBounds(
        native.session, playbackId,
        bounds.x, bounds.y, bounds.width, bounds.height, bounds.rotation,
        bounds.viewportWidth, bounds.viewportHeight,
      );
    };
    const timer = window.setInterval(updateBounds, 750);
    window.addEventListener("resize", updateBounds);
    window.addEventListener("orientationchange", updateBounds);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("resize", updateBounds);
      window.removeEventListener("orientationchange", updateBounds);
      if (media.type === "drive_video") native.bridge.stopVideo(native.session, playbackId);
      else native.bridge.stopImage(native.session, playbackId);
    };
  }, [media.id, media.driveChecksum, media.type, device.screenId, device.token, native.session, playbackId]);

  const placeholder = <div ref={host} className="drive-stage player-loading"><Loader2 className="spin" /><small>Preparando {media.name}</small></div>;
  return media.type === "drive_image"
    ? <TimedStage seconds={duration} onEnd={onEnd}>{placeholder}</TimedStage>
    : placeholder;
}

function WebDriveStage({ media, duration, device, onEnd, onError }: { media: ManifestItem["media"]; duration: number; device: Device; onEnd: () => void; onError: (detail: string) => void; }) {
  const [url, setUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [autoplayMuted, setAutoplayMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const soundAttemptedRef = useRef(false);
  const failedAttempt = useRef(-1);
  const onErrorRef = useRef(onError);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);
  const recover = (detail: string) => {
    if (failedAttempt.current === attempt) return;
    failedAttempt.current = attempt;
    if (media.type === "drive_video" && attempt === 0 && navigator.onLine) {
      setUrl(null);
      setAttempt(1);
      return;
    }
    onErrorRef.current(detail);
  };
  useEffect(() => {
    setUrl(null);
    setAutoplayMuted(true);
    soundAttemptedRef.current = false;
    let active = true;
    let objectUrl: string | null = null;
    const load = media.type === "drive_video"
      ? resolveDriveVideoUrl(media, device, attempt > 0)
      : consumeDriveAsset(media, device);
    void load.then((value) => {
      if (value.startsWith("blob:")) objectUrl = value;
      if (active) setUrl(value);
      else if (objectUrl) URL.revokeObjectURL(objectUrl);
    }).catch((error) => {
      if (!active) return;
      const detail = error instanceof Error && /^drive_stream_(ticket_http_\d{3}|url_missing)$/.test(error.message)
        ? error.message : "drive_fetch_error";
      recover(detail);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [media.id, media.driveChecksum, media.driveModifiedTime, device.screenId, device.token, attempt]);
  useEffect(() => {
    if (media.type !== "drive_video" || !url) return;
    let lastTime = -1;
    let lastProgressAt = Date.now();
    let recoveryAttempted = false;
    let failed = false;
    const watchdog = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.ended || failed) return;
      const currentTime = Number(video.currentTime || 0);
      if (currentTime > lastTime + 0.25) {
        lastTime = currentTime;
        lastProgressAt = Date.now();
        recoveryAttempted = false;
        return;
      }
      const stalledFor = Date.now() - lastProgressAt;
      if (stalledFor >= 10_000 && !recoveryAttempted) {
        recoveryAttempted = true;
        void video.play().catch(() => {});
      }
      if (stalledFor >= 22_000) {
        failed = true;
        recover("drive_video_stalled");
      }
    }, 5_000);
    return () => window.clearInterval(watchdog);
  }, [media.type, url, attempt]);
  const startVideo = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = true;
    setAutoplayMuted(true);
    void video.play().catch(() => {});
  };
  const handlePlaying = () => {
    const video = videoRef.current;
    if (!video || soundAttemptedRef.current) return;
    soundAttemptedRef.current = true;
    window.setTimeout(() => {
      const current = videoRef.current;
      if (!current || current.ended) return;
      current.muted = false;
      setAutoplayMuted(false);
      void current.play().catch(() => {
        current.muted = true;
        setAutoplayMuted(true);
        void current.play().catch(() => {});
      });
      window.setTimeout(() => {
        if (current.paused && !current.ended) {
          current.muted = true;
          setAutoplayMuted(true);
          void current.play().catch(() => {});
        }
      }, 350);
    }, 250);
  };
  if (!url) return <div className="player-loading"><Loader2 className="spin" /><small>Preparando {media.name}</small></div>;
  if (media.type === "drive_video") return <video ref={videoRef} src={url} autoPlay muted={autoplayMuted} playsInline preload="auto" controls={false} disablePictureInPicture controlsList="nodownload noplaybackrate nofullscreen" onLoadedData={startVideo} onCanPlay={startVideo} onPlaying={handlePlaying} onEnded={onEnd} onError={() => recover("drive_video_error")} />;
  return <TimedStage seconds={duration} onEnd={onEnd}><img src={url} alt="" decoding="async" onError={() => onError("drive_image_error")} /></TimedStage>;
}

// Use the signed URL directly; the media engine owns byte-range requests.
async function resolveDriveVideoUrl(media: ManifestItem["media"], device: Device, fresh: boolean) {
  if (!fresh && "caches" in window) {
    try {
      const cache = await caches.open("pontoview-media-v1");
      const cached = await cache.match(driveCacheRequest(media, device));
      if (cached && cached.ok && String(cached.headers.get("content-type") || "").toLowerCase().startsWith("video/")) {
        const blob = await cached.blob();
        if (blob.size > 0) return URL.createObjectURL(blob);
      }
    } catch { /* cache is optional, not a requirement for playback */ }
  }
  return (await requestDriveStream(media, device)).streamUrl;
}

async function fetchDriveAsset(media: ManifestItem["media"], device: Device) {
  const cache = await caches.open("pontoview-media-v1");
  const key = driveCacheRequest(media, device);
  const cached = await cache.match(key);
  if (cached) return URL.createObjectURL(await cached.blob());
  if (!navigator.onLine) throw new Error("offline");

  if (media.type === "drive_video") void warmDriveCache(media, device);

  const response = await fetch(`${functionsUrl}/drive-media`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supabasePublishableKey || "",
      "x-screen-id": device.screenId,
      "x-screen-token": device.token,
    },
    body: JSON.stringify({ mediaId: media.id }),
  });
  if (!response.ok) throw new Error("drive_media_error");

  const isStreamTicket = response.headers.get("X-PontoView-Stream-Ticket") === "1";
  if (!isStreamTicket) await cache.put(key, response.clone());
  return URL.createObjectURL(await response.blob());
}

function YouTubeStage({ videoId, options, duration, onEnd, onError }: { videoId: string; options: Record<string, unknown>; duration: number; onEnd: () => void; onError: (detail: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const onEndRef = useRef(onEnd);
  const onErrorRef = useRef(onError);
  useEffect(() => { onErrorRef.current = onError; }, [onError]);
  useEffect(() => { onEndRef.current = onEnd; }, [onEnd]);
  const mute = Boolean(options?.mute);
  const controls = Boolean(options?.controls);
  const start = Number(options?.start || 0);
  const rawEnd = Number(options?.end || 0);
  const seconds = Number.isFinite(duration) && duration > 0 ? duration : 15;

  useEffect(() => {
    let active = true;
    let player: YTPlayer | null = null;
    let ready = false;
    let started = false;
    let failed = false;
    const timer = window.setTimeout(() => {
      if (!active) return;
      active = false;
      if (!ready || !started) onErrorRef.current(!ready ? "youtube_ready_timeout" : failed ? "youtube_autoplay_blocked" : "youtube_never_started");
      else onEndRef.current();
    }, seconds * 1000);
    loadYouTubeApi().then(() => {
      if (!active || !host.current) return;
      const params = new URLSearchParams({
        enablejsapi: "1", autoplay: "1", mute: mute ? "1" : "0",
        playsinline: "1", controls: controls ? "1" : "0",
        rel: "0", origin: window.location.origin,
      });
      if (start > 0) params.set("start", String(start));
      if (rawEnd > 0) params.set("end", String(rawEnd));
      const iframe = document.createElement("iframe");
      iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
      iframe.title = "Vídeo do YouTube";
      iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.style.cssText = "display:block;width:100%;height:100%;border:0";
      host.current.replaceChildren(iframe);
      player = new window.YT.Player(iframe, {
        events: {
          onReady: (event: any) => {
            if (!active) return;
            ready = true;
            if (mute) event.target.mute();
            event.target.playVideo();
          },
          onStateChange: (event: any) => { if (active && event.data === 1) started = true; },
          onAutoplayBlocked: () => { if (active) failed = true; },
          onError: (event: any) => {
            if (!active) return;
            active = false;
            window.clearTimeout(timer);
            onErrorRef.current(`youtube_${String(event.data ?? "unknown")}`);
          },
        },
      });
    }).catch(() => { if (active) failed = true; });
    return () => {
      active = false;
      window.clearTimeout(timer);
      player?.destroy?.();
      host.current?.replaceChildren();
    };
  }, [videoId, mute, controls, start, rawEnd, seconds]);

  return <div className="youtube-stage" ref={host} />;
}

let youtubePromise: Promise<void> | null = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (youtubePromise) return youtubePromise;
  youtubePromise = new Promise<void>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    const script = document.createElement("script");
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (error) {
        youtubePromise = null; // Retry on the next playlist cycle.
        script.remove();
        if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previous;
        reject(error);
      } else {
        resolve();
      }
    };
    const ready = () => {
      previous?.();
      finish();
    };
    const timeout = window.setTimeout(() => finish(new Error("youtube_api_timeout")), 12_000);
    window.onYouTubeIframeAPIReady = ready;
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => finish(new Error("youtube_api_load_error"));
    document.head.appendChild(script);
    if (window.YT?.Player) finish();
  });
  return youtubePromise;
}

function AppStage({ appKey, name, organization }: { appKey: string | null; name: string; organization: PlayerManifest["organization"] }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (appKey === "clock") {
    return <div className="clock-app"><b>{now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</b><span>{now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</span></div>;
  }

  const seasonalRoute = seasonalCampaignRoute(appKey, name);
  if (seasonalRoute) {
    return <iframe src={seasonalRoute} title={name} sandbox="allow-scripts allow-same-origin" style={{ width: "100%", height: "100%", border: 0, display: "block", background: "transparent" }} />;
  }

  return <div className="generic-app"><span className="player-mark"><BrandMark /></span><small>APP PONTOVIEW</small><h1>{name}</h1><p>{organization.displayName}</p></div>;
}

type ForecastDay = { date: string; weather_code: number | null; condition?: string; temp_min: number | null; temp_max: number | null; precipitation_probability?: number | null; };
type WeatherAlert = { id?: string | number | null; title?: string; severity?: string; level?: number; description?: string; ends_at?: string | null; };
type WeatherData = { temperature: number | null; apparent_temperature?: number | null; humidity?: number | null; wind_speed?: number | null; weather_code?: number | null; condition?: string; name?: string; forecast?: ForecastDay[]; alerts?: WeatherAlert[]; };

const PONTOVIEW_CLIMA_API = "https://pontoview-clima.pedrhc258.workers.dev";
const WEATHER_CODES: Record<number, string> = { 0: "Céu limpo", 1: "Predomínio de sol", 2: "Parcialmente nublado", 3: "Nublado", 45: "Neblina", 48: "Neblina", 51: "Garoa leve", 53: "Garoa", 55: "Garoa forte", 61: "Chuva leve", 63: "Chuva", 65: "Chuva forte", 80: "Pancadas de chuva", 81: "Pancadas de chuva", 82: "Pancadas fortes", 95: "Trovoadas", 96: "Trovoadas com granizo", 99: "Trovoadas com granizo" };
async function resolveWidgetWeatherLocation(location: PlayerManifest["settings"]["weather_location"]) {
  let latitude = Number(location?.latitude);
  let longitude = Number(location?.longitude);
  const named = String(location?.name || "").trim();
  if (location?.latitude != null && location?.longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { latitude, longitude, name: named || "Local configurado" };
  if (named) {
    const searchUrl = new URL(PONTOVIEW_CLIMA_API + "/api/localidades");
    searchUrl.searchParams.set("q", named);
    const result = await fetch(searchUrl.toString());
    if (!result.ok) throw new Error("Falha ao localizar cidade configurada");
    const data = await result.json();
    const found = Array.isArray(data?.locations) ? data.locations[0] : null;
    if (!found) throw new Error("Cidade configurada não encontrada");
    return { latitude: Number(found.latitude), longitude: Number(found.longitude), name: named };
  }
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 3500);
    try {
      const ipResponse = await fetch("https://ipwho.is/?lang=pt", { signal: controller.signal });
      if (ipResponse.ok) {
        const ipData = await ipResponse.json();
        latitude = Number(ipData.latitude);
        longitude = Number(ipData.longitude);
        if (Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { latitude, longitude, name: [ipData.city, ipData.region_code].filter(Boolean).join(", ") || "Localização automática" };
      }
    } finally { window.clearTimeout(timeout); }
  } catch {}
  return { latitude: -19.5394, longitude: -40.6306, name: "Colatina, ES" };
}
async function requestPontoViewWeather(location: PlayerManifest["settings"]["weather_location"]): Promise<WeatherData> {
  const selected = await resolveWidgetWeatherLocation(location);
  const endpoint = new URL(PONTOVIEW_CLIMA_API + "/api/clima");
  endpoint.searchParams.set("lat", String(selected.latitude));
  endpoint.searchParams.set("lon", String(selected.longitude));
  endpoint.searchParams.set("cidade", selected.name);
  const response = await fetch(endpoint.toString());
  if (!response.ok) throw new Error("Cloudflare clima " + response.status);
  const data = await response.json();
  if (!data?.ok || !data?.current || !data?.daily) throw new Error("Resposta meteorológica inválida");
  const current = data.current;
  const daily = data.daily;
  const dates: string[] = Array.isArray(daily.time) ? daily.time : [];
  return {
    name: selected.name,
    temperature: current.temperature_2m,
    apparent_temperature: current.apparent_temperature,
    humidity: current.relative_humidity_2m,
    wind_speed: current.wind_speed_10m,
    weather_code: current.weather_code,
    condition: WEATHER_CODES[current.weather_code] || "Tempo variável",
    forecast: dates.map((date: string, index: number) => ({
      date,
      weather_code: daily.weather_code?.[index] ?? null,
      temp_max: daily.temperature_2m_max?.[index] ?? null,
      temp_min: daily.temperature_2m_min?.[index] ?? null,
      condition: WEATHER_CODES[daily.weather_code?.[index]] || "Tempo variável",
    })),
    alerts: Array.isArray(data.alerts) ? data.alerts : [],
  };
}
function WeatherWidget({ screenId, location, preset = "complete" }: { screenId: string; token: string; location: PlayerManifest["settings"]["weather_location"]; preset?: string; }) {
  const [data, setData] = useState<WeatherData | null>(null);
  const locationKey = JSON.stringify(location || {});
  useEffect(() => {
    let active = true;
    const load = () => { void requestPontoViewWeather(location).then(result => { if (active) setData(result); }).catch(error => { console.warn("Cloudflare clima indisponível", error); }); };
    load();
    const timer = window.setInterval(load, 20 * 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [screenId, locationKey]);
  const forecast = Array.isArray(data?.forecast) ? data.forecast.slice(1, 4) : [];
  const alerts = Array.isArray(data?.alerts) ? data.alerts.slice(0, 2) : [];
  return <div className="live-weather"><div className="weather-current"><WeatherGlyph code={data?.weather_code} /><span><b>{data?.temperature != null ? `${Math.round(data.temperature)}°` : "—"}</b><small className="condition">{data?.condition || "Clima"}</small><small>{data?.name || String(location?.name || "Configure a cidade")}</small>{preset === "complete" && (data?.apparent_temperature != null || data?.wind_speed != null) && <span className="weather-detail">{data?.apparent_temperature != null && <em style={{ fontStyle: "normal" }}>Sensação {Math.round(data.apparent_temperature)}°</em>}{data?.wind_speed != null && <em style={{ fontStyle: "normal", display: "inline-flex", alignItems: "center", gap: 3 }}><Wind />{Math.round(data.wind_speed)} km/h</em>}</span>}</span></div>{alerts.length > 0 && <div className="weather-alerts">{alerts.map((alert, position) => <div className={`weather-alert level-${Number(alert.level || 0)}`} key={String(alert.id ?? position)}><AlertTriangle /><span><b>{alert.severity || "Alerta meteorológico"}</b><small>{alert.title || alert.description || "Atenção às condições do tempo"}</small></span></div>)}</div>}{preset !== "essential" && forecast.length > 0 && <div className="weather-forecast">{forecast.map((day) => <div className="weather-day" key={day.date} title={day.condition || "Previsão"}><small>{forecastLabel(day.date)}</small><WeatherGlyph code={day.weather_code} /><span><b>{day.temp_max != null ? `${Math.round(day.temp_max)}°` : "—"}</b><i className="min">{day.temp_min != null ? `${Math.round(day.temp_min)}°` : "—"}</i></span></div>)}</div>}</div>;
}
function WeatherGlyph({ code }: { code?: number | null }) { const value = Number(code ?? 3); const Icon = value <= 1 ? Sun : value === 2 ? CloudSun : value === 3 ? Cloud : [45, 48].includes(value) ? CloudFog : [71, 73, 75].includes(value) ? Snowflake : [95, 96, 99].includes(value) ? CloudLightning : CloudRain; return <Icon aria-hidden="true" />; }
function forecastLabel(date: string) { const parsed = new Date(`${date}T12:00:00`); if (Number.isNaN(parsed.getTime())) return "Dia"; return parsed.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""); }
function SourceBadge({ source, url }: { source: string; url: string }) { const [imageFailed, setImageFailed] = useState(false); const favicon = faviconUrl(url); return <span className="news-source"><span className="news-source-icon"><Newspaper />{favicon && !imageFailed && <img src={favicon} alt="" onError={() => setImageFailed(true)} />}</span><strong>{source || "Fonte"}</strong></span>; }
function CompanySide({ logoUrl, name, preset = "logo", position = "footer" }: { logoUrl: string; name: string; preset?: string; position?: "header" | "footer" }) { const [imageFailed, setImageFailed] = useState(false); const showName = preset === "logo_name" || !logoUrl || imageFailed; return <div className={`live-business business-${preset} position-${position} ${logoUrl && !imageFailed ? "business-logo" : ""}`}>{logoUrl && !imageFailed ? <img src={logoUrl} alt={name} onError={() => setImageFailed(true)} /> : <Building2 />}{showName && <span>{name}</span>}</div>; }
function CompanyFooter({ logoUrl, name, preset = "logo" }: { logoUrl: string; name: string; preset?: string }) { const [imageFailed, setImageFailed] = useState(false); const showName = preset === "logo_name" || !logoUrl || imageFailed; return <span className={`footer-company business-${preset}`}>{logoUrl && !imageFailed ? <img src={logoUrl} alt={name} onError={() => setImageFailed(true)} /> : <Building2 />}{showName && <strong>{name}</strong>}</span>; }
function BrandMark() { const [imageFailed, setImageFailed] = useState(false); return imageFailed ? <span className="pv-brand-fallback">PV</span> : <img className="pv-brand-official" src="/assets/IconeBranco.png?v=20261017-3" alt="" onError={() => setImageFailed(true)} />; }
async function clearPlayerCache(screenId: string) { localStorage.removeItem(`pv_manifest_${screenId}`); for (const key of Object.keys(localStorage)) if (key.startsWith("pv-cache:") || key.startsWith("pv-last:")) localStorage.removeItem(key); if ("caches" in window) { const names = await caches.keys(); await Promise.all(names.filter((name) => name.startsWith("pontoview-")).map((name) => caches.delete(name))); } }
function cacheBustedUrl(rawUrl: string, revision: number) { try { const url = new URL(rawUrl, window.location.origin); if (revision > 0) url.searchParams.set("pv_reload", String(revision)); if (url.origin === window.location.origin && url.pathname.startsWith("/paineis/")) url.searchParams.set("pv_panel_version", "9"); return url.toString(); } catch { return rawUrl; } }
function sourceName(url: string) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "Fonte"; } }
function faviconUrl(url: string) { try { const host = new URL(url).hostname; return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`; } catch { return ""; } }
function readDevice(): Device | null { try { const value = JSON.parse(localStorage.getItem(DEVICE_KEY) || "null"); return value?.screenId && value?.token ? value : null; } catch { return null; } }
function readManifest(id: string): PlayerManifest | null { try { return JSON.parse(localStorage.getItem(`pv_manifest_${id}`) || "null"); } catch { return null; } }
interface YTPlayer { destroy?: () => void; playVideo?: () => void; getCurrentTime?: () => number; getPlayerState?: () => number; }
declare global {
  interface Window {
    YT: { Player: new (element: HTMLElement, options: Record<string, unknown>) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
    __PV_NATIVE_SESSION?: string;
    __PV_NATIVE_APP_VERSION?: string;
    __pvNativeOnEnded?: (playbackId: string) => void;
    __pvNativeOnError?: (playbackId: string, detail?: string) => void;
    __pvNativeOnDiagnostics?: (playbackId: string, payload: string) => void;
    __PV_NATIVE_DIAGNOSTICS?: Record<string, unknown>;
    PontoViewNative?: {
      getVersion: () => string;
      getVideoCapabilities?: (session: string) => string;
      getVideoPreflight?: (session: string, cacheKey: string, streamUrl: string) => string;
      hasCachedVideo: (session: string, cacheKey: string) => boolean;
      hasCachedImage: (session: string, cacheKey: string) => boolean;
      preloadVideo: (session: string, streamUrl: string, cacheKey: string) => void;
      preloadImage: (session: string, streamUrl: string, cacheKey: string) => void;
      playVideo: (session: string, streamUrl: string, cacheKey: string, playbackId: string, x: number, y: number, width: number, height: number, rotation: number, viewportWidth: number, viewportHeight: number, muted: boolean, volume: number) => void;
      showImage: (session: string, streamUrl: string, cacheKey: string, playbackId: string, x: number, y: number, width: number, height: number, rotation: number, viewportWidth: number, viewportHeight: number) => void;
      updateBounds: (session: string, playbackId: string, x: number, y: number, width: number, height: number, rotation: number, viewportWidth: number, viewportHeight: number) => void;
      stopVideo: (session: string, playbackId: string) => void;
      stopImage: (session: string, playbackId: string) => void;
      getCacheStatus: (session: string) => string;
      getLocalVideoUrl: (session: string, cacheKey: string) => string;
      runtimePulse: (session: string) => void;
      videoPulse: (session: string, mediaId: string, positionSeconds: number, active: boolean) => void;
      clearVideoPulse: (session: string) => void;
      setAutoStart: (session: string, enabled: boolean) => void;
      syncManifest: (session: string, screenId: string, token: string, manifestJson: string) => void;
    };
  }
}
