// Drive reports dimensions, duration and size, not a reliable codec/profile or FPS.
export type VideoTechnical = { width?: number; height?: number; durationMs?: number; sizeBytes?: number; bitrate?: number };
export type VideoMode = "auto" | "full_hd";
export type VideoBlockReason = "video_incompatible_resolution" | "video_incompatible_bitrate" | "video_incompatible_decoder";
export type VideoPreflight = { status: "pending" | "needs_source" | "supported" | "unsupported" | "unknown"; width?: number; height?: number; bitrate?: number; mime?: string };
export type DecoderCapability = { mime: string; name: string; hardware: boolean; fullHd30: boolean; uhd30: boolean; maxBitrate: number };
export type DeviceVideoCapabilities = { androidSdk: number; decoders: DecoderCapability[] };
export type DriveTechnicalFile = { mimeType?: string; size?: string | number | null; videoMediaMetadata?: { width?: number | string; height?: number | string; durationMillis?: number | string } | null };
const positive = (value: unknown): number | undefined => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function driveVideoTechnical(file: DriveTechnicalFile): VideoTechnical {
  const width = positive(file.videoMediaMetadata?.width), height = positive(file.videoMediaMetadata?.height);
  const durationMs = positive(file.videoMediaMetadata?.durationMillis), sizeBytes = positive(file.size);
  return { width, height, durationMs, sizeBytes, bitrate: sizeBytes && durationMs ? Math.round(sizeBytes * 8000 / durationMs) : undefined };
}
export function videoTechnical(metadata: unknown): VideoTechnical {
  const v = record(record(metadata).video_technical);
  return { width: positive(v.width), height: positive(v.height), durationMs: positive(v.durationMs), sizeBytes: positive(v.sizeBytes), bitrate: positive(v.bitrate) };
}
export function videoWarnings(technical: VideoTechnical): string[] {
  const warnings: string[] = [];
  if (technical.width && technical.height && (Math.max(technical.width, technical.height) > 1920 || Math.min(technical.width, technical.height) > 1080)) warnings.push("Resolução acima de Full HD");
  if (technical.bitrate && technical.bitrate > 5_000_000) warnings.push("Bitrate médio acima de 5 Mb/s");
  return warnings;
}
export function formatVideoTechnical(t: VideoTechnical): string {
  return [t.width && t.height ? `${t.width} × ${t.height}` : "", t.bitrate ? `${(t.bitrate / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} Mb/s (estimado)` : "", t.sizeBytes ? `${(t.sizeBytes / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : ""].filter(Boolean).join(" · ");
}
export function parseDeviceVideoCapabilities(value: unknown): DeviceVideoCapabilities | null {
  const root = record(value);
  if (!Array.isArray(root.decoders) || !positive(root.androidSdk)) return null;
  const decoders = root.decoders.slice(0, 24).filter((d): d is DecoderCapability => {
    const c = record(d);
    return typeof c.mime === "string" && typeof c.name === "string" && typeof c.hardware === "boolean" && typeof c.fullHd30 === "boolean" && typeof c.uhd30 === "boolean" && typeof c.maxBitrate === "number" && Number.isFinite(c.maxBitrate) && c.maxBitrate > 0;
  });
  return { androidSdk: Number(root.androidSdk), decoders };
}
// The explicit per-screen limit is a conservative policy, not a blanket upload restriction.
export function normalizeVideoMode(mode: unknown): VideoMode {
  return mode === "full_hd" || mode === "optimized" ? "full_hd" : "auto";
}
export function videoPolicyBlock(t: VideoTechnical, mode: unknown): VideoBlockReason | null {
  if (normalizeVideoMode(mode) !== "full_hd") return null;
  if (t.width && t.height && (Math.max(t.width, t.height) > 1920 || Math.min(t.width, t.height) > 1080)) return "video_incompatible_resolution";
  if (t.bitrate && t.bitrate > 5_000_000) return "video_incompatible_bitrate";
  return null;
}
export function videoPreflightBlock(t: VideoTechnical, mode: unknown, probe: VideoPreflight | null): VideoBlockReason | null {
  const knownBlock = videoPolicyBlock(t, mode);
  if (knownBlock) return knownBlock;
  if (!probe) return null;
  const exactBlock = videoPolicyBlock({ width: positive(probe.width), height: positive(probe.height), bitrate: positive(probe.bitrate) }, mode);
  if (exactBlock) return exactBlock;
  // Only a conclusive native format/decoder comparison can block automatic mode.
  return probe.status === "unsupported" ? "video_incompatible_decoder" : null;
}
export function videoBlockMessage(reason: string): string {
  switch (reason) {
    case "video_incompatible_resolution": return "Não reproduzido: resolução acima do limite Full HD desta tela.";
    case "video_incompatible_bitrate": return "Não reproduzido: bitrate acima do limite de 5 Mb/s desta tela.";
    case "video_incompatible_decoder": return "Não reproduzido: o decodificador do dispositivo não declara suporte ao formato deste vídeo.";
    default: return reason === "offline_content_skipped" ? "Conteúdo requer internet" : "Erro de reprodução";
  }
}
