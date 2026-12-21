// Drive reports dimensions, duration and size, not a reliable codec/profile or FPS.
export type VideoTechnical = { width?: number; height?: number; durationMs?: number; sizeBytes?: number; bitrate?: number };
export type VideoMode = "auto" | "original" | "optimized";
export type DecoderCapability = { mime: string; name: string; hardware: boolean; fullHd30: boolean; uhd30: boolean; maxBitrate: number };
export type DeviceVideoCapabilities = { androidSdk: number; decoders: DecoderCapability[] };
export type DriveTechnicalFile = { mimeType?: string; size?: string | number | null; videoMediaMetadata?: { width?: number | string; height?: number | string; durationMillis?: number | string } | null };
export type OptimizedVideo = { id: string; name: string; driveMimeType: string | null; driveFileId: string | null; driveChecksum: string | null; driveModifiedTime: string | null; technical?: VideoTechnical };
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
export function optimizedVideo(metadata: unknown): OptimizedVideo | null {
  const v = record(record(metadata).optimized_video);
  if (typeof v.id !== "string" || !/^[0-9a-f-]{36}$/i.test(v.id) || typeof v.name !== "string") return null;
  const str = (x: unknown) => typeof x === "string" ? x : null;
  return { id: v.id, name: v.name, driveMimeType: str(v.driveMimeType), driveFileId: str(v.driveFileId), driveChecksum: str(v.driveChecksum), driveModifiedTime: str(v.driveModifiedTime), technical: videoTechnical({ video_technical: v.technical }) };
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
// A decoder declaration is not a playback guarantee. Unknown capabilities preserve the original.
export function shouldPreferOptimized(mode: VideoMode, t: VideoTechnical, capabilities: DeviceVideoCapabilities | null): boolean {
  if (mode === "optimized") return true;
  if (mode === "original" || !capabilities || !videoWarnings(t).length) return false;
  const hardware = capabilities.decoders.filter(d => d.hardware && d.mime === "video/avc");
  if (!hardware.length) return false; // codec unknown, do not infer absence from an incomplete report
  const aboveFullHd = Boolean(t.width && t.height && (Math.max(t.width, t.height) > 1920 || Math.min(t.width, t.height) > 1080));
  return !hardware.some(d => (!aboveFullHd || d.uhd30) && (!t.bitrate || t.bitrate <= d.maxBitrate));
}
export function makeOptimizedMedia<T extends {id: string; name: string; driveMimeType: string | null; driveFileId: string | null; driveChecksum: string | null; driveModifiedTime: string | null; metadata: Record<string, unknown>}>(media: T): T | null {
  const variant = optimizedVideo(media.metadata);
  if (!variant || variant.id === media.id) return null;
  return { ...media, id: variant.id, name: variant.name, driveMimeType: variant.driveMimeType, driveFileId: variant.driveFileId, driveChecksum: variant.driveChecksum, driveModifiedTime: variant.driveModifiedTime, metadata: { video_technical: variant.technical } };
}
