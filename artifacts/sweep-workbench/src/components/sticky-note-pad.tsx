import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Download, StickyNote, Trash2 } from "lucide-react";
import {
  COLOR_STORAGE_KEY,
  detectSensitiveNoteMaterial,
  NOTE_STORAGE_KEY,
  readColor,
  readStorage,
  SYNC_EVENT,
  writeStorage,
  type StickyNoteColor,
} from "@/lib/sticky-note-storage";
import { cn } from "@/lib/utils";

const StickyNoteExportDialog = lazy(() =>
  import("@/components/sticky-note-export-dialog").then((m) => ({ default: m.StickyNoteExportDialog })),
);

export type { StickyNoteColor };

const NOTE_THEMES: Record<
  StickyNoteColor,
  {
    label: string;
    swatch: string;
    card: string;
    header: string;
    footer: string;
    text: string;
    placeholder: string;
    iconBtn: string;
  }
> = {
  yellow: {
    label: "Yellow",
    swatch: "bg-amber-300 border-amber-600/70",
    card: "border-amber-400/90 bg-amber-100/95 shadow-[0_3px_10px_rgba(0,0,0,0.28)]",
    header: "border-amber-400/60 bg-amber-200/90 text-amber-950",
    footer: "border-amber-400/50 bg-amber-200/55 text-amber-950/75",
    text: "text-stone-900",
    placeholder: "placeholder:text-amber-950/50",
    iconBtn: "text-amber-950/75 hover:bg-amber-300/70 hover:text-amber-950",
  },
  mint: {
    label: "Mint",
    swatch: "bg-emerald-300 border-emerald-700/70",
    card: "border-emerald-400/85 bg-emerald-100/95 shadow-[0_3px_10px_rgba(0,0,0,0.28)]",
    header: "border-emerald-400/60 bg-emerald-200/90 text-emerald-950",
    footer: "border-emerald-400/50 bg-emerald-200/55 text-emerald-950/75",
    text: "text-stone-900",
    placeholder: "placeholder:text-emerald-950/50",
    iconBtn: "text-emerald-950/75 hover:bg-emerald-300/70 hover:text-emerald-950",
  },
  sky: {
    label: "Sky",
    swatch: "bg-sky-300 border-sky-700/70",
    card: "border-sky-400/85 bg-sky-100/95 shadow-[0_3px_10px_rgba(0,0,0,0.28)]",
    header: "border-sky-400/60 bg-sky-200/90 text-sky-950",
    footer: "border-sky-400/50 bg-sky-200/55 text-sky-950/75",
    text: "text-stone-900",
    placeholder: "placeholder:text-sky-950/50",
    iconBtn: "text-sky-950/75 hover:bg-sky-300/70 hover:text-sky-950",
  },
};

export function StickyNotePad({ className }: { className?: string }) {
  const instanceId = useId();
  const [text, setText] = useState<string>(() => readStorage(NOTE_STORAGE_KEY));
  const [color, setColor] = useState<StickyNoteColor>(() => readColor());
  const [copied, setCopied] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const textRef = useRef(text);
  textRef.current = text;

  const sensitive = detectSensitiveNoteMaterial(text);

  useEffect(() => {
    const onLocalSync = (event: Event) => {
      const detail = (event as CustomEvent<{ sourceId?: string; text?: string; color?: StickyNoteColor }>).detail;
      if (!detail || detail.sourceId === instanceId) return;
      if (typeof detail.text === "string") setText(detail.text);
      if (detail.color) setColor(detail.color);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === NOTE_STORAGE_KEY && !detectSensitiveNoteMaterial(textRef.current).hasSensitive) {
        setText(readStorage(NOTE_STORAGE_KEY));
      } else if (event.key === COLOR_STORAGE_KEY) {
        setColor(readColor());
      }
    };
    window.addEventListener(SYNC_EVENT, onLocalSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SYNC_EVENT, onLocalSync);
      window.removeEventListener("storage", onStorage);
    };
  }, [instanceId]);

  const updateText = (next: string) => {
    setText(next);
    textRef.current = next;
    const check = detectSensitiveNoteMaterial(next);
    if (check.hasSensitive) {
      // Never persist key-like material to localStorage; keep memory-only
      writeStorage(NOTE_STORAGE_KEY, "");
    } else {
      writeStorage(NOTE_STORAGE_KEY, next);
    }
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { sourceId: instanceId, text: next } }));
  };

  const updateColor = (next: StickyNoteColor) => {
    setColor(next);
    writeStorage(COLOR_STORAGE_KEY, next);
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: { sourceId: instanceId, color: next } }));
  };

  const handleLoadNote = (nextText: string, nextColor?: StickyNoteColor) => {
    updateText(nextText);
    if (nextColor) updateColor(nextColor);
  };

  const handleCopy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const theme = NOTE_THEMES[color];
  const charCount = text.length;

  return (
    <>
      <section
        aria-label="Sticky notes"
        data-testid="section-sticky-note"
        data-note-color={color}
        data-memory-only={sensitive.hasSensitive ? "true" : "false"}
        className={cn(
          "flex min-h-[156px] flex-col overflow-hidden rounded-md border antialiased transition-colors duration-200",
          theme.card,
          className,
        )}
      >
        {/* Adhesive-style top bar */}
        <div
          className={cn(
            "flex items-center justify-between gap-1 border-b px-2 py-1.5",
            theme.header,
          )}
        >
          <div className="flex items-center gap-1 font-mono text-[10.5px] font-bold uppercase tracking-wider">
            <StickyNote className="size-3.5 shrink-0" />
            <span>Notes</span>
          </div>

          <div className="flex items-center gap-0.5">
            <div className="mr-0.5 flex items-center gap-1" role="group" aria-label="Sticky note color">
              {(["yellow", "mint", "sky"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`${NOTE_THEMES[c].label} sticky note`}
                  aria-pressed={color === c}
                  data-testid={`button-sticky-note-color-${c}`}
                  onClick={() => updateColor(c)}
                  className={cn(
                    "size-2.5 rounded-full border transition-transform",
                    NOTE_THEMES[c].swatch,
                    color === c ? "scale-110 ring-1 ring-stone-900/70" : "opacity-75 hover:opacity-100",
                  )}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={() => setExportOpen(true)}
              title="Save, export, or import note"
              aria-label="Save or export sticky note"
              data-testid="button-sticky-note-export"
              className={cn(
                "grid size-5.5 place-items-center rounded transition-colors",
                theme.iconBtn,
              )}
            >
              <Download className="size-3" />
            </button>

            <button
              type="button"
              disabled={!text}
              onClick={handleCopy}
              title={copied ? "Copied" : "Copy note"}
              aria-label="Copy sticky note"
              data-testid="button-sticky-note-copy"
              className={cn(
                "grid size-5.5 place-items-center rounded transition-colors disabled:opacity-35",
                theme.iconBtn,
              )}
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
            </button>

            <button
              type="button"
              disabled={!text}
              onClick={() => updateText("")}
              title="Clear note"
              aria-label="Clear sticky note"
              data-testid="button-sticky-note-clear"
              className={cn(
                "grid size-5.5 place-items-center rounded transition-colors disabled:opacity-35",
                theme.iconBtn,
              )}
            >
              <Trash2 className="size-3" />
            </button>
          </div>
        </div>

        {/* Scratchpad textarea */}
        <textarea
          value={text}
          onChange={(e) => updateText(e.target.value)}
          placeholder="Jot addresses, hex ranges, or reminders… Click ↓ to save or export."
          aria-label="Sticky note text"
          data-testid="textarea-sticky-note"
          spellCheck={false}
          className={cn(
            "min-h-[104px] w-full flex-1 resize-y bg-transparent px-2.5 py-2 font-sans text-[12.5px] font-medium leading-snug focus:outline-none",
            theme.text,
            theme.placeholder,
          )}
        />

        {/* Footer status */}
        <div
          className={cn(
            "flex items-center justify-between gap-1 border-t px-2 py-1 font-mono text-[10px] tracking-wide",
            sensitive.hasSensitive
              ? "border-amber-600/60 bg-amber-300/80 text-amber-950 font-semibold"
              : theme.footer,
          )}
        >
          <span className="flex items-center gap-1 truncate" data-testid="text-sticky-note-status">
            {sensitive.hasSensitive ? (
              <>
                <AlertTriangle className="size-3 shrink-0" />
                Memory only
              </>
            ) : charCount > 0 ? (
              `${charCount} chars · saved`
            ) : (
              "Local only"
            )}
          </span>
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            data-testid="button-sticky-note-save-export"
            className="shrink-0 underline decoration-current/45 underline-offset-2 hover:decoration-current"
          >
            Save / Export
          </button>
        </div>
      </section>

      {exportOpen && (
        <Suspense fallback={null}>
          <StickyNoteExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            text={text}
            color={color}
            onLoadNote={handleLoadNote}
          />
        </Suspense>
      )}
    </>
  );
}
