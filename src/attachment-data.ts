export interface Attachment {
  id: string;
  position?: number;
  mimeType: string;
  dataUrl: string;
}

export type AttachmentKind = "image" | "pdf" | "file";

export interface AttachmentInfo {
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  typeLabel: string;
  size: number | null;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/zip": "zip",
  "application/octet-stream": "bin",
};

export const MAX_ATTACHMENT_DATA_CHARS = 1_500_000;

function normalizeMime(value: string): string {
  const mime = value.trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mime) ? mime : "";
}

function splitData(dataUrl: string): { header: string; body: string } | null {
  if (!/^data:/i.test(dataUrl)) return null;
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return null;
  return { header: dataUrl.slice(5, comma), body: dataUrl.slice(comma + 1) };
}

export function cleanFileName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").trim().slice(0, 180);
}

export function fileMime(file: { name: string; type: string }): string {
  const given = normalizeMime(file.type.split(";")[0] ?? "");
  if (given) return given;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "jpeg") return "image/jpeg";
  const found = Object.entries(EXTENSIONS).find(([, e]) => e === ext);
  return found?.[0] ?? "application/octet-stream";
}

/** Keep the original file name inside the existing synced data URL; no database migration is needed. */
export function withFileName(dataUrl: string, name: string, mimeType: string): string {
  const parts = splitData(dataUrl);
  if (!parts) return dataUrl;
  const base64 = parts.header.split(";").some((p) => p.trim().toLowerCase() === "base64");
  const mime = normalizeMime(mimeType) || "application/octet-stream";
  return "data:" + mime + ";filename=" + encodeURIComponent(cleanFileName(name)) + (base64 ? ";base64" : "") + "," + parts.body;
}

export function attachmentMime(a: Pick<Attachment, "mimeType" | "dataUrl">): string {
  const parts = splitData(a.dataUrl ?? "");
  const embedded = parts ? normalizeMime(parts.header.split(";")[0] ?? "") : "";
  // The data URL records the actual content. Older syncs stored every non-image as image/jpeg.
  return embedded || normalizeMime((a.mimeType ?? "").split(";")[0] ?? "") || "application/octet-stream";
}

export function attachmentKind(a: Pick<Attachment, "mimeType" | "dataUrl">): AttachmentKind {
  const mime = attachmentMime(a);
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  return "file";
}

export function attachmentInfo(a: Attachment, index = 0): AttachmentInfo {
  const mimeType = attachmentMime(a);
  const kind = attachmentKind(a);
  const parts = splitData(a.dataUrl ?? "");
  let name = "";
  let size: number | null = null;
  if (parts) {
    const params = parts.header.split(";");
    const named = params.find((p) => /^filename=/i.test(p));
    if (named) {
      try { name = cleanFileName(decodeURIComponent(named.slice(named.indexOf("=") + 1))); } catch { name = ""; }
    }
    const base64 = params.some((p) => p.trim().toLowerCase() === "base64");
    if (base64) {
      const body = parts.body.replace(/%3d/gi, "=").replace(/\s/g, "");
      const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
      size = Math.max(0, Math.floor(body.length * 3 / 4) - padding);
    } else {
      try { size = decode(parts).length; } catch { size = null; }
    }
  }
  if (!name) {
    const label = kind === "image" ? "Photo" : kind === "pdf" ? "Document" : "Attachment";
    name = label + "-" + (index + 1) + "." + (EXTENSIONS[mimeType] ?? "bin");
  }
  let typeLabel: string;
  if (kind === "pdf") typeLabel = "PDF Document";
  else if (kind === "image") typeLabel = (EXTENSIONS[mimeType] ?? mimeType.slice(6)).replace("jpg", "jpeg").toUpperCase() + " Image";
  else if (mimeType === "text/plain") typeLabel = "Text File";
  else if (mimeType === "application/octet-stream") typeLabel = "File";
  else typeLabel = mimeType;
  return { kind, name, mimeType, typeLabel, size };
}

function decode(parts: { header: string; body: string }): Uint8Array<ArrayBuffer> {
  if (parts.header.split(";").some((p) => p.trim().toLowerCase() === "base64")) {
    const binary = atob(decodeURIComponent(parts.body).replace(/\s/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const bytes: number[] = [];
  for (let i = 0; i < parts.body.length; i++) {
    const ch = parts.body[i]!;
    if (ch === "%" && /^[0-9a-f]{2}$/i.test(parts.body.slice(i + 1, i + 3))) {
      bytes.push(parseInt(parts.body.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const point = parts.body.codePointAt(i)!;
      const text = String.fromCodePoint(point);
      bytes.push(...new TextEncoder().encode(text));
      if (text.length > 1) i++;
    }
  }
  return new Uint8Array(bytes);
}

export function attachmentFile(a: Attachment, index = 0): File {
  const parts = splitData(a.dataUrl ?? "");
  if (!parts) throw new Error("This attachment could not be read.");
  const info = attachmentInfo(a, index);
  return new File([decode(parts)], info.name, { type: info.mimeType });
}

export function formatFileSize(size: number | null): string {
  if (size === null) return "Size unavailable";
  if (size < 1024) return size + " B";
  if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10 * 1024 ? 1 : 0) + " KB";
  return (size / (1024 * 1024)).toFixed(1) + " MB";
}

export function noteImages<T extends Attachment>(attachments: readonly T[]): T[] {
  return attachments.filter((a) => attachmentKind(a) === "image");
}

export interface Transform {
  scale: number;
  x: number;
  y: number;
}

export const MAX_ZOOM = 5;
export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function clampPan(t: Transform, bounds: { width: number; height: number; imageWidth: number; imageHeight: number }): Transform {
  if (t.scale <= 1.001) return { scale: 1, x: 0, y: 0 };
  const maxX = Math.max(0, (bounds.imageWidth * t.scale - bounds.width) / 2);
  const maxY = Math.max(0, (bounds.imageHeight * t.scale - bounds.height) / 2);
  return { scale: t.scale, x: clamp(t.x, -maxX, maxX), y: clamp(t.y, -maxY, maxY) };
}

/** Zoom around a point measured from the center of the viewing area. */
export function zoomAt(t: Transform, scale: number, fx: number, fy: number, toX = fx, toY = fy): Transform {
  const next = clamp(scale, 1, MAX_ZOOM);
  const ratio = next / t.scale;
  return { scale: next, x: toX - (fx - t.x) * ratio, y: toY - (fy - t.y) * ratio };
}

export type SwipeResult = "next" | "previous" | "close" | null;

export function classifySwipe(dx: number, dy: number, scale: number, width = 0): SwipeResult {
  if (scale > 1.001) return null;
  const horizontal = Math.max(45, Math.min(90, width * 0.12));
  if (Math.abs(dx) >= horizontal && Math.abs(dx) > Math.abs(dy) * 1.2) return dx < 0 ? "next" : "previous";
  if (dy >= 90 && dy > Math.abs(dx) * 1.2) return "close";
  return null;
}

export interface ShareNavigator {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
}

export function canShareFile(file: File, nav: ShareNavigator): boolean {
  try {
    return typeof nav.share === "function" && (typeof nav.canShare !== "function" || nav.canShare({ files: [file] }));
  } catch {
    return false;
  }
}

export async function shareAttachment(file: File, download: (file: File) => void, nav: ShareNavigator): Promise<"shared" | "downloaded" | "cancelled"> {
  if (canShareFile(file, nav)) {
    try {
      // Call synchronously from the user's tap so iOS retains the user activation.
      await nav.share!({ files: [file], title: file.name });
      return "shared";
    } catch (error) {
      if (error && typeof error === "object" && "name" in error && (error as { name: string }).name === "AbortError") return "cancelled";
    }
  }
  download(file);
  return "downloaded";
}
