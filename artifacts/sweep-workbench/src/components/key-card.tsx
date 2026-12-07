import { useEffect, useState, type ReactNode } from "react";
import { Eye, EyeOff, Info, X } from "lucide-react";
import { CopyButton } from "@/components/kit";
import { cn } from "@/lib/utils";

/**
 * Colour code for every key form in the Key converter. Private-key forms use warm/loud colours,
 * public-key forms use cool colours, so "secret" vs "safe to share" is visible at a glance.
 */
export const KEY_COLORS = {
  hex: { color: "#ff2d95", label: "Hex" },
  decimal: { color: "#2f7bff", label: "Decimal" },
  binary: { color: "#7ed321", label: "Binary" },
  wifc: { color: "#ff6a00", label: "WIF · compressed" },
  wifu: { color: "#ffb800", label: "WIF · uncompressed" },
  base64: { color: "#a64dff", label: "Base64" },
  bip38: { color: "#ff3b3b", label: "BIP38 encrypted" },
  mini: { color: "#8a8f98", label: "Mini key" },
  pubc: { color: "#00c9a7", label: "Public · compressed" },
  pubu: { color: "#00a3ff", label: "Public · uncompressed" },
  xonly: { color: "#e040fb", label: "Public · x-only" },
  coord: { color: "#14b8a6", label: "Curve point" },
  h160: { color: "#facc15", label: "HASH160" },
} as const;
export type KeyColor = keyof typeof KEY_COLORS;

/** A small coloured tag naming a key form. */
export function KeyTag({ kind, children }: { kind: KeyColor; children?: ReactNode }) {
  const c = KEY_COLORS[kind].color;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wide text-white shadow-sm"
      style={{ background: c, color: "#10131a" }}>
      {children ?? KEY_COLORS[kind].label}
    </span>
  );
}

/** One converted form of a key: coloured edge, value, copy, optional mask and a "what is this?" tip. */
export function KeyCard({ kind, title, value, secret, tip, meta, testId, children }: {
  kind: KeyColor; title?: string; value?: string; secret?: boolean; tip: ReactNode; meta?: ReactNode; testId?: string; children?: ReactNode;
}) {
  const [shown, setShown] = useState(!secret);
  const [tipOpen, setTipOpen] = useState(false);
  const c = KEY_COLORS[kind].color;
  // Readable text in both themes: mix the vivid colour toward the theme's foreground.
  const ink = `color-mix(in srgb, ${c} 72%, hsl(var(--foreground)))`;
  useEffect(() => { if (secret) setShown(false); }, [value, secret]);
  return (
    <div data-testid={testId} className="rise relative overflow-hidden rounded-lg border bg-card shadow-sm"
      style={{ borderColor: c + "66", boxShadow: `inset 5px 0 0 ${c}, 0 0 0 1px ${c}14` }}>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-1 pl-5 pt-3" style={{ background: `linear-gradient(90deg, ${c}22, transparent 70%)` }}>
        <KeyTag kind={kind} />
        {title && <span className="font-display text-[14px] font-bold">{title}</span>}
        {meta && <span className="text-[11.5px] text-muted-foreground">{meta}</span>}
        <span className="ml-auto flex gap-1.5">
          <button type="button" onClick={() => setTipOpen((o) => !o)} aria-expanded={tipOpen} aria-label={"What is " + (title ?? KEY_COLORS[kind].label) + "?"}
            data-testid={(testId ?? "key") + "-tip"} className="inline-flex items-center gap-1 rounded border px-1.5 py-1 font-mono text-[10.5px] uppercase tracking-wide hover:bg-muted"
            style={{ borderColor: c + "88", color: ink }}>
            {tipOpen ? <X className="size-3" /> : <Info className="size-3" />}{tipOpen ? "Close" : "What's this?"}
          </button>
          {value && secret && (
            <button type="button" onClick={() => setShown((s) => !s)} data-testid={(testId ?? "key") + "-reveal"}
              className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-1 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground hover:text-foreground">
              {shown ? <EyeOff className="size-3" /> : <Eye className="size-3" />}{shown ? "Hide" : "Reveal"}
            </button>
          )}
          {value && <CopyButton value={value} testId={(testId ?? "key") + "-copy"} />}
        </span>
      </div>
      {tipOpen && (
        <div className="mx-4 ml-5 mt-1 rounded-md border px-3 py-2 text-[12.5px] leading-relaxed" style={{ borderColor: c + "55", background: c + "12" }} data-testid={(testId ?? "key") + "-tip-text"}>
          {tip}
        </div>
      )}
      <div className="px-4 pb-3 pl-5 pt-2">
        {value != null && (
          <div className={cn("break-all font-mono text-[13.5px] font-semibold", !shown && "select-none tracking-widest text-muted-foreground")} style={shown ? { color: ink } : undefined} data-testid={(testId ?? "key") + "-value"}>
            {shown ? value : "\u2022".repeat(Math.min(48, Math.max(12, value.length)))}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
