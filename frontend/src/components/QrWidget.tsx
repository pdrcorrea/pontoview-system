import { useMemo } from "react";
import qrcode from "../vendor/qrcode-generator";
import type { ScreenQrSettings } from "../types";

export const defaultQrSettings: ScreenQrSettings = { url: "", title: "Saiba mais", description: "Aponte a câmera do celular", position: "side_footer", size: "medium", mode: "fixed" };

export function validQrUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 512) return null;
  try {
    const u = new URL(raw.trim());
    return ["http:", "https:"].includes(u.protocol) && u.hostname && !u.username && !u.password && u.href.length <= 512 ? u.href : null;
  } catch { return null; }
}
export function qrMatrix(raw: unknown) {
  const url = validQrUrl(raw);
  if (!url) return null;
  try {
    const qr = qrcode(0, "M");
    qr.addData(url, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    let path = "";
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (qr.isDark(y, x)) path += `M${x+4} ${y+4}h1v1h-1z`;
    return { count: count+8, path };
  } catch { return null; }
}
export function QrWidget({ config, compact = false, preview = false, pixels }: { config: ScreenQrSettings; compact?: boolean; preview?: boolean; pixels?: number }) {
  const matrix = useMemo(() => qrMatrix(config.url), [config.url]);
  if (!matrix) return null;
  return <div className="pv-client-qr" style={{ display: "flex", flexDirection: compact ? "row" : "column", justifyContent: "center", alignItems: "center", gap: preview ? 3 : ".35em", flex: "0 1 auto", minWidth: 0, minHeight: 0, maxWidth: "100%", maxHeight: "100%", overflow: "hidden", textAlign: compact ? "left" : "center" }}>
    <svg role="img" aria-label="QR Code" viewBox={`0 0 ${matrix.count} ${matrix.count}`} shapeRendering="crispEdges" style={{ display: "block", background: "#fff", flex: "0 0 auto", width: pixels ? `${Math.round(pixels)}px` : "min(100%, 180px)", height: "auto", maxWidth: "100%", maxHeight: "100%", aspectRatio: "1 / 1" }}>
      <rect width={matrix.count} height={matrix.count} fill="white" /><path d={matrix.path} fill="black" />
    </svg>
    {(config.title || config.description) && <div style={{ minWidth: 0, overflow: "hidden", overflowWrap: "anywhere", lineHeight: 1.15, fontSize: preview ? "clamp(6px, 1vw, 11px)" : "clamp(10px, 1.05vw, 21px)" }}>
      {config.title && <strong style={{ display: "block" }}>{config.title}</strong>}
      {config.description && <span style={{ display: "block", fontSize: ".76em", marginTop: ".2em" }}>{config.description}</span>}
    </div>}
  </div>;
}
