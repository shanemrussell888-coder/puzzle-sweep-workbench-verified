import { Fragment, useMemo, useState } from "react";
import { annotateRawTx, type AnnotCategory, type AnnotSegment } from "@workspace/btc-core";
import { cn } from "@/lib/utils";
import { Banner, CheckList, CopyButton } from "@/components/kit";
import { SignatureMap } from "@/components/signature-map";

/** Colours for each kind of byte. Shown on a dark background, so lightness is high. */
const CAT: Record<AnnotCategory, { color: string; label: string }> = {
  version: { color: "262 80% 78%", label: "Version" },
  "segwit-flag": { color: "280 45% 80%", label: "SegWit marker/flag" },
  count: { color: "216 20% 72%", label: "Count / length" },
  outpoint: { color: "204 90% 70%", label: "Coin being spent" },
  sequence: { color: "36 95% 64%", label: "Sequence" },
  value: { color: "14 95% 66%", label: "Amount" },
  locktime: { color: "226 80% 76%", label: "Lock time" },
  opcode: { color: "168 70% 60%", label: "Script opcode" },
  push: { color: "168 30% 62%", label: "Push length" },
  der: { color: "48 30% 70%", label: "DER tag / length" },
  "sig-r": { color: "45 100% 58%", label: "Signature r" },
  "sig-s": { color: "318 95% 72%", label: "Signature s" },
  sighash: { color: "0 90% 70%", label: "Sighash type" },
  pubkey: { color: "190 85% 64%", label: "Public key" },
  hash: { color: "140 65% 62%", label: "Hash / program" },
  data: { color: "0 0% 80%", label: "Other data" },
};
const col = (c: AnnotCategory, a = 1) => `hsl(${CAT[c].color} / ${a})`;

/** Plain-text listing that can be saved and checked on another computer. */
function toText(segs: AnnotSegment[], total: number) {
  const lines = [`Annotated raw transaction (${total} bytes, ${segs.length} parts)`, ""];
  let sec = "";
  for (const s of segs) {
    if (s.section !== sec) { sec = s.section; lines.push("", `== ${sec} ==`); }
    lines.push(`@${String(s.offset).padStart(4, " ")} +${String(s.length).padEnd(3, " ")} ${s.label.padEnd(34, " ")} ${s.hex}`);
    if (s.decoded && s.decoded !== "0x" + s.hex) lines.push(`${" ".repeat(11)}= ${s.decoded}`);
  }
  return lines.join("\n");
}

export function RawAnnotated({ hex }: { hex: string }) {
  const a = useMemo(() => annotateRawTx(hex), [hex]);
  const [view, setView] = useState<"labelled" | "table">("labelled");
  const [active, setActive] = useState<number | null>(null);

  if (a.error) return <Banner tone="fail" title="Could not annotate this transaction">{a.error}</Banner>;
  // Consecutive runs of the same section, so bytes always display in their real order
  const runs: { secName: string; items: { s: AnnotSegment; i: number }[] }[] = [];
  a.segments.forEach((seg, i) => {
    const last = runs[runs.length - 1];
    if (last && last.secName === seg.section) last.items.push({ s: seg, i });
    else runs.push({ secName: seg.section, items: [{ s: seg, i }] });
  });
  const used = Array.from(new Set(a.segments.map((s) => s.category)));
  const act = active !== null ? a.segments[active] : null;
  const sigChecks = a.checks.filter((c) => c.id !== "tile" && c.id !== "rebuild");
  const core = a.checks.filter((c) => c.id === "tile" || c.id === "rebuild");

  return (
    <div className="space-y-3" data-testid="raw-annotated">
      <p className="text-[13px] text-foreground/85">
        This is the exact transaction you will broadcast, split into its {a.segments.length} smallest parts. Each part is labelled, including the signature's <b>r</b> and <b>s</b> values, the sighash byte and the public key. Read it from left to right: joining the parts in order gives back the {a.totalBytes}-byte hex above.
      </p>
      <CheckList checks={core} compact testId="list-annotate-core" />

      <details open className="rounded-md border-2 border-border bg-background/50 p-3" data-testid="details-sigmap">
        <summary className="cursor-pointer font-display text-[15px] font-bold">Where r and s are in each signature</summary>
        <p className="mt-1.5 mb-3 text-[12.5px] text-foreground/80">
          A signature is two numbers, <b className="text-amber-700 dark:text-amber-300">r</b> and <b className="text-fuchsia-700 dark:text-fuchsia-300">s</b>. Below, each signed input's {""}
          scriptSig (legacy) or witness (SegWit and Taproot) is drawn to scale, with r and s marked and their exact byte positions listed.
        </p>
        <SignatureMap segments={a.segments} color={col} />
      </details>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border-2 border-border p-0.5">
          {(["labelled", "table"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} data-testid={"button-annot-" + v}
              className={cn("rounded px-3 py-1 text-[12.5px] font-semibold", view === v ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground")}>
              {v === "labelled" ? "Labelled raw" : "Line by line"}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <CopyButton value={hex} label="Copy raw hex" testId="button-copy-annot-hex" />
          <CopyButton value={toText(a.segments, a.totalBytes)} label="Copy annotated text" testId="button-copy-annot-text" />
        </div>
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {used.map((c) => (
          <span key={c} className="inline-flex items-center gap-1.5 text-[11.5px] text-foreground/80">
            <span className="size-2.5 rounded-[2px]" style={{ background: col(c), filter: "brightness(0.8)" }} />{CAT[c].label}
          </span>
        ))}
      </div>

      {view === "labelled" ? (
        <>
          <div className="max-h-[520px] overflow-auto rounded-md border-2 border-[hsl(214_42%_20%)] bg-[hsl(214_48%_9%)] p-3" data-testid="annot-labelled">
            {runs.map(({ secName, items }) => {
              return (
                <div key={items[0]!.i} className="mb-3 last:mb-0">
                  <div className="mb-1 border-b border-white/15 pb-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-white/60">{secName}</div>
                  <div className="flex flex-wrap items-start gap-1">
                    {items.map(({ s, i }) => (
                      <button key={i} type="button" onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onClick={() => setActive(i)} data-testid={"annot-seg-" + i}
                        className={cn("flex min-w-0 max-w-full flex-col rounded-[3px] border px-1 py-0.5 text-left transition-colors", active === i ? "bg-white/15" : "bg-white/[0.03] hover:bg-white/10")}
                        style={{ borderColor: col(s.category, active === i ? 1 : 0.45) }}>
                        <span className={cn("font-mono font-bold uppercase tracking-wider", s.category === "sig-r" || s.category === "sig-s" ? "text-[11.5px]" : "text-[9.5px]")} style={{ color: col(s.category) }}>{s.category === "sig-r" || s.category === "sig-s" ? `${s.tag} value · ${s.length} bytes` : s.tag}</span>
                        <span className="break-all font-mono text-[12.5px] leading-snug" style={{ color: col(s.category) }}>{s.hex}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="min-h-[58px] rounded-md border-2 border-border bg-card px-3 py-2 text-[12.5px]" data-testid="annot-detail">
            {act ? (
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <span className="size-2.5 self-center rounded-[2px]" style={{ background: col(act.category), filter: "brightness(0.75)" }} />
                  <span className="font-semibold">{act.label}</span>
                  <span className="font-mono text-muted-foreground">byte {act.offset}, {act.length} byte{act.length === 1 ? "" : "s"}</span>
                  <span className="text-muted-foreground">{act.section}</span>
                </div>
                <div className="break-all font-mono">{act.decoded}</div>
                <div className="text-foreground/80">{act.note}</div>
              </div>
            ) : <span className="text-muted-foreground">Point at or tap any part to see what it is and what to check.</span>}
          </div>
        </>
      ) : (
        <div className="max-h-[620px] overflow-auto rounded-md border-2 border-border" data-testid="annot-table">
          <table className="w-full min-w-[860px] text-left text-[12.5px]">
            <thead className="sticky top-0 bg-muted font-mono text-[10.5px] uppercase tracking-[0.12em] text-foreground/75">
              <tr><th className="px-3 py-2">Byte</th><th className="px-3 py-2">Part</th><th className="px-3 py-2">Raw hex</th><th className="px-3 py-2">Value / meaning</th></tr>
            </thead>
            <tbody>
              {a.segments.map((s, i) => (
                <Fragment key={i}>
                  {(i === 0 || a.segments[i - 1]!.section !== s.section) && (
                    <tr className="border-t-2 border-border bg-secondary"><td colSpan={4} className="px-3 py-1.5 font-display text-[13px] font-bold">{s.section}</td></tr>
                  )}
                  <tr className="border-t border-border/70 align-top" style={{ boxShadow: "inset 4px 0 0 " + col(s.category) }}>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono tnum text-muted-foreground">{s.offset}<span className="text-muted-foreground/70"> +{s.length}</span></td>
                    <td className="px-3 py-1.5"><div className="font-semibold">{s.label}</div><div className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{s.tag}</div></td>
                    <td className="max-w-[300px] break-all px-3 py-1.5 font-mono text-[12px]"><span className="rounded-[2px] px-1 py-0.5" style={{ background: "hsl(214 48% 11%)", color: col(s.category) }}>{s.hex}</span></td>
                    <td className="max-w-[360px] px-3 py-1.5"><div className="break-all font-mono text-[12px]">{s.decoded}</div><div className="text-[11.5px] text-foreground/70">{s.note}</div></td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sigChecks.length > 0 && (
        <div>
          <div className="mb-1 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground/75">Signature checks</div>
          <CheckList checks={sigChecks} compact testId="list-annotate-sig" />
        </div>
      )}
    </div>
  );
}
