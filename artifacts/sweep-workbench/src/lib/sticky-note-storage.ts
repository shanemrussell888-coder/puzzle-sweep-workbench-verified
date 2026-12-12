export const NOTE_STORAGE_KEY = "psw_sticky_note_v1";
export const COLOR_STORAGE_KEY = "psw_sticky_note_color_v1";
export const SNAPSHOTS_STORAGE_KEY = "psw_sticky_note_snapshots_v1";
export const SYNC_EVENT = "psw-sticky-note-sync";

export const MAX_NOTE_IMPORT_BYTES = 256 * 1024;
export const MAX_SAVED_SNAPSHOTS = 20;

export type StickyNoteColor = "yellow" | "mint" | "sky";

export interface SavedStickyNote {
  id: string;
  title: string;
  text: string;
  color: StickyNoteColor;
  savedAt: string;
}

export interface SensitiveCheckResult {
  hasSensitive: boolean;
  reason: string | null;
}

const WIF_RE = /\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/;
const XPRV_RE = /\b[xyz]prv[1-9A-HJ-NP-Za-km-z]{70,120}\b/;
const RAW_HEX_KEY_RE = /\b(?:0x)?[0-9a-fA-F]{64}\b/;

/**
 * Heuristic check for Bitcoin private keys (WIF, extended private keys, or 64-hex scalars)
 * so accidentally pasted secret material is never silently written to browser localStorage.
 */
export function detectSensitiveNoteMaterial(text: string): SensitiveCheckResult {
  if (!text) return { hasSensitive: false, reason: null };
  if (WIF_RE.test(text)) {
    return { hasSensitive: true, reason: "Looks like a WIF private key" };
  }
  if (XPRV_RE.test(text)) {
    return { hasSensitive: true, reason: "Looks like an extended private key (xprv/yprv/zprv)" };
  }
  if (RAW_HEX_KEY_RE.test(text)) {
    return { hasSensitive: true, reason: "Contains a 64-character hex string (possible raw private key)" };
  }
  return { hasSensitive: false, reason: null };
}

export function readStorage(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function readColor(): StickyNoteColor {
  const raw = readStorage(COLOR_STORAGE_KEY);
  if (raw === "mint" || raw === "sky" || raw === "yellow") return raw;
  return "yellow";
}

export function readSavedSnapshots(): SavedStickyNote[] {
  const raw = readStorage(SNAPSHOTS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedStickyNote =>
          Boolean(item) &&
          typeof item.id === "string" &&
          typeof item.title === "string" &&
          typeof item.text === "string" &&
          typeof item.savedAt === "string",
      )
      .slice(0, MAX_SAVED_SNAPSHOTS);
  } catch {
    return [];
  }
}

export function writeSavedSnapshots(list: SavedStickyNote[]): void {
  writeStorage(SNAPSHOTS_STORAGE_KEY, list.length > 0 ? JSON.stringify(list.slice(0, MAX_SAVED_SNAPSHOTS)) : "");
}

export function buildExportFilename(ext: "txt" | "md" | "psw-note.json", title?: string): string {
  const date = new Date().toISOString().slice(0, 10);
  const slug = (title ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const base = slug ? `sticky-note-${slug}-${date}` : `sticky-note-${date}`;
  return `${base}.${ext}`;
}

export function downloadLocalTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
