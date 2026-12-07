import { useMemo } from "react";
import type { AnnotCategory, AnnotSegment } from "@workspace/btc-core";
import { CopyButton } from "@/components/kit";
import { cn } from "@/lib/utils";

/** One signed input: its scriptSig or witness, split into parts. */
interface SigGroup {
  title: string;
  container: "scriptSig" | "witness";
  /** The length / item-count byte(s) that come before the content */
  lead: AnnotSegment[];
  parts: AnnotSegment[];
  contentStart: number;
  contentLength: number;
  schnorr: boolean;
}

function groupSignatures(segs: AnnotSegment[]): SigGroup[] {
  const out: SigGroup[] = [];
  const seen = new Set<string>();
  segs.forEach((s) => {
    if (s.category !== "sig-r") return;
    // "Input #0 › scriptSig › Signature" → "Input #0 › scriptSig"; "Witness #0 › Signature" → "Witness #0"
    const key = s.section.replace(/ › (Schnorr signature|Signature)$/, "");
    if (seen.has(key)) return;
    seen.add(key);
    const parts = segs.filter((x) => x.section === key || x.section.startsWith(key + " › "));
    const firstIdx = segs.indexOf(parts[0]!);
    const lead: AnnotSegment[] = [];
    const prev = segs[firstIdx - 1];
    if (prev && (prev.tag === "ss len" || prev.tag === "items")) lead.push(prev);
    const witness = key.startsWith("Witness");
    const end = parts[parts.length - 1]!;
    out.push({
      title: witness ? key.replace("Witness", "Input") + " · witness" : key.replace(" › ", " · "),
      container: witness ? "witness" : "scriptSig",
      lead, parts,
      contentStart: parts[0]!.offset,
      contentLength: end.offset + end.length - parts[0]!.offset,
      schnorr: s.tag === "R.x",
    });
  });
  return out;
}

const PART_NAME: Partial<Record<string, string>> = {
  push: "Push length", "30": "DER sequence tag", len: "Length", "02": "Integer tag", "r len": "Length of r", "s len": "Length of s",
  r: "r value", "R.x": "R (nonce point x)", s: "s value", sighash: "Sighash type", prefix: "Public key prefix", X: "Public key X", Y: "Public key Y",
};

export function SignatureMap({ segments, color }: { segments: AnnotSegment[]; color: (c: AnnotCategory, a?: number) => string }) {
  const groups = useMemo(() => groupSignatures(segments), [segments]);
  if (!groups.length) return null;
  return (
    <div className="space-y-4" data-testid="signature-map">
      {groups.map((g, gi) => {
        const r = g.parts.find((p) => p.category === "sig-r")!;
        const s = g.parts.find((p) => p.category === "sig-s")!;
        const rel = (p: AnnotSegment) => p.offset - g.contentStart;
        return (
          <div key={gi} className="rounded-md border-2 border-border bg-card p-3" data-testid={"sigmap-" + gi}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-display text-[15px] font-bold">{g.title}</div>
              <div className="font-mono text-[11.5px] text-muted-foreground">{g.contentLength} bytes, starting at byte {g.contentStart} of the transaction</div>
            </div>

            {/* Proportional strip: every byte of the scriptSig / witness, with r and s called out */}
            <div className="rounded-md bg-[hsl(214_48%_9%)] p-2">
              <div className="flex flex-wrap items-stretch gap-[2px] md:flex-nowrap">
                {[...g.lead, ...g.parts].map((p, i) => {
                  const big = p.category === "sig-r" || p.category === "sig-s";
                  return (
                    <div key={i} title={`${p.label}: ${p.length} byte${p.length === 1 ? "" : "s"}`}
                      className={cn("flex flex-col justify-center rounded-[3px] border px-0.5 py-1 text-center", big ? "min-w-[150px] border-2" : "min-w-[34px]")}
                      style={{ flexGrow: Math.max(p.length, 2), flexBasis: 0, borderColor: color(p.category, big ? 1 : 0.5), background: color(p.category, big ? 0.22 : 0.08) }}>
                      <span className={cn("whitespace-nowrap font-mono font-bold", big ? "text-[15px]" : "text-[9px] uppercase")} style={{ color: color(p.category) }}>{big ? (p.tag === "R.x" ? "R.x value" : p.tag + " value") : p.tag}</span>
                      {big && <span className="font-mono text-[10.5px]" style={{ color: color(p.category) }}>{p.length} bytes</span>}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="mt-1 text-[11.5px] text-muted-foreground">
              Read left to right. {g.lead.length ? <>The first {g.lead.reduce((n, x) => n + x.length, 0) === 1 ? "byte" : "bytes"} ({g.lead.map((x) => x.tag).join(", ")}) {g.container === "witness" ? "count the witness items" : "give the scriptSig length"} and sit just before it. </> : null}
              {g.schnorr ? "A Taproot signature has no DER wrapping: it is simply R then s, 32 bytes each." : "The signature is DER-encoded: 30 [length] 02 [r length] r 02 [s length] s, followed by the sighash byte."}
            </div>

            {/* r and s pulled out on their own */}
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              {[r, s].map((p) => (
                <div key={p.offset} className="rounded-md border-2 p-2" style={{ borderColor: color(p.category), background: "hsl(214 48% 9%)" }} data-testid={"sigmap-" + gi + "-" + (p.category === "sig-r" ? "r" : "s")}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[13px] font-bold" style={{ color: color(p.category) }}>{p === r ? (g.schnorr ? "R.x" : "r") : "s"} &middot; {p.length} bytes</span>
                    <CopyButton value={p.hex} />
                  </div>
                  <div className="mt-1 break-all font-mono text-[12px] leading-snug" style={{ color: color(p.category) }}>{p.hex}</div>
                  <div className="mt-1.5 font-mono text-[11px] text-white/70">
                    bytes {rel(p)}–{rel(p) + p.length - 1} of the {g.container} &middot; bytes {p.offset}–{p.offset + p.length - 1} of the transaction &middot; hex characters {p.offset * 2 + 1}–{(p.offset + p.length) * 2}
                  </div>
                  {p.length === 33 && <div className="mt-1 text-[11px] text-white/70">Starts with a 00 padding byte because the next byte is 0x80 or higher. The number itself is the 32 bytes after it.</div>}
                </div>
              ))}
            </div>

            {/* Every part with its position */}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] text-[12px]">
                <thead><tr className="border-b-2 border-border text-left font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-1 pr-2">Part</th><th className="py-1 pr-2">In {g.container}</th><th className="py-1 pr-2">In transaction</th><th className="py-1">Hex</th>
                </tr></thead>
                <tbody>
                  {g.parts.map((p, i) => {
                    const big = p.category === "sig-r" || p.category === "sig-s";
                    return (
                      <tr key={i} className={cn("border-b border-border/60 align-top", big && "font-semibold")} style={{ boxShadow: "inset 4px 0 0 " + color(p.category) }}>
                        <td className="py-1 pl-2.5 pr-2">{PART_NAME[p.tag] ?? p.label}</td>
                        <td className="whitespace-nowrap py-1 pr-2 font-mono tnum">{p.length === 1 ? `byte ${rel(p)}` : `bytes ${rel(p)}–${rel(p) + p.length - 1}`}</td>
                        <td className="whitespace-nowrap py-1 pr-2 font-mono tnum">{p.length === 1 ? `byte ${p.offset}` : `bytes ${p.offset}–${p.offset + p.length - 1}`}</td>
                        <td className="break-all py-1 font-mono">{p.hex}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
