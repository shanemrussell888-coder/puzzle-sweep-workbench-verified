import { Fragment, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { TxBreakdown, TxField, TxFieldCategory } from "@workspace/btc-core";
import { formatBtc, formatSats } from "@workspace/btc-core";
import { cn } from "@/lib/utils";
import { attempt } from "@/lib/safe";
import { CopyButton, Pill, Stat } from "@/components/kit";

export const CATEGORY_META: Record<TxFieldCategory, { label: string; varName: string }> = {
  version: { label: "Version", varName: "--cat-version" },
  "segwit-flag": { label: "SegWit marker/flag", varName: "--cat-segwit-flag" },
  count: { label: "Count (varint)", varName: "--cat-count" },
  outpoint: { label: "Outpoint", varName: "--cat-outpoint" },
  script: { label: "Script", varName: "--cat-script" },
  sequence: { label: "Sequence", varName: "--cat-sequence" },
  value: { label: "Value", varName: "--cat-value" },
  witness: { label: "Witness", varName: "--cat-witness" },
  locktime: { label: "Locktime", varName: "--cat-locktime" },
};

export const catColor = (c: TxFieldCategory, alpha = 1) => "hsl(var(" + CATEGORY_META[c].varName + ") / " + alpha + ")";

function btc(s: string) {
  const r = attempt(() => formatBtc(s));
  return r.value ?? s;
}
function sats(s: string) {
  const r = attempt(() => formatSats(s));
  return r.value ?? s;
}

export function CategoryLegend() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1.5">
      {(Object.keys(CATEGORY_META) as TxFieldCategory[]).map((c) => (
        <span key={c} className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span className="size-2.5 rounded-[2px]" style={{ background: catColor(c) }} />
          {CATEGORY_META[c].label}
        </span>
      ))}
    </div>
  );
}

export function TxBreakdownView({ breakdown }: { breakdown: TxBreakdown }) {
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const active = hover ?? pinned;

  const byGroup = useMemo(() => {
    const m = new Map<string, TxField[]>();
    breakdown.fields.forEach((f) => {
      const arr = m.get(f.groupId) ?? [];
      arr.push(f);
      m.set(f.groupId, arr);
    });
    return m;
  }, [breakdown.fields]);

  const publicKeyEntries = useMemo(() => {
    const byPublicKey = new Map<string, number[]>();
    for (const input of breakdown.inputs) {
      if (!input.publicKeyHex) continue;
      const inputs = byPublicKey.get(input.publicKeyHex) ?? [];
      inputs.push(input.index);
      byPublicKey.set(input.publicKeyHex, inputs);
    }
    return [...byPublicKey].map(([publicKeyHex, inputs]) => ({ publicKeyHex, inputs }));
  }, [breakdown.inputs]);

  const s = breakdown.summary;
  const select = (id: string) => {
    setPinned((p) => (p === id ? null : id));
    const el = document.getElementById("field-row-" + id);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const activeField = breakdown.fields.find((f) => f.id === active) ?? null;

  return (
    <div className="space-y-4" data-testid="tx-breakdown">
      {s && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-md border border-border bg-background/60 p-3 sm:grid-cols-4 lg:grid-cols-6">
          <Stat label="Size" value={s.sizeBytes + " B"} />
          <Stat label="vSize" value={s.vsize + " vB"} />
          <Stat label="Weight" value={s.weight + " WU"} />
          <Stat label="Version" value={s.version} />
          <Stat label="In / Out" value={s.inputCount + " / " + s.outputCount} />
          <Stat label="Total out" value={btc(s.totalOutSats)} sub={sats(s.totalOutSats) + " sats"} />
          <div className="col-span-2 flex flex-wrap items-center gap-1.5 sm:col-span-4 lg:col-span-6">
            <Pill tone={s.segwit ? "info" : "neutral"}>{s.segwit ? "SegWit" : "Legacy"}</Pill>
            <Pill tone={s.rbfSignaled ? "warn" : "neutral"}>{s.rbfSignaled ? "RBF signaled" : "No RBF"}</Pill>
            <Pill tone="neutral">Locktime {s.locktime}</Pill>
            <span className="text-[12px] text-muted-foreground">{s.locktimeMeaning}</span>
          </div>
          <div className="col-span-2 space-y-1 sm:col-span-4 lg:col-span-6">
            <div className="flex items-center gap-2 font-mono text-[12px]"><span className="w-12 text-muted-foreground">txid</span><span className="min-w-0 flex-1 break-all" data-testid="text-txid">{s.txid}</span><CopyButton value={s.txid} testId="copy-txid" /></div>
            <div className="flex items-center gap-2 font-mono text-[12px]"><span className="w-12 text-muted-foreground">wtxid</span><span className="min-w-0 flex-1 break-all">{s.wtxid}</span><CopyButton value={s.wtxid} testId="copy-wtxid" /></div>
          </div>
        </div>
      )}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground">Raw bytes &mdash; hover or click a segment</div>
          <CategoryLegend />
        </div>
        <div className="max-h-72 overflow-auto rounded-md border border-border bg-code-bg p-3 font-mono text-[12.5px] leading-[1.9] break-all" data-testid="hex-strip">
          {breakdown.fields.map((f) => (
            <button type="button" aria-label={`Select ${f.label}`}
              key={f.id}
              onMouseEnter={() => setHover(f.id)}
              onMouseLeave={() => setHover(null)}
              onClick={() => select(f.id)}
              data-testid={"hex-seg-" + f.id}
              className="cursor-pointer rounded-[2px] px-[1px] transition-[opacity,box-shadow] duration-150"
              style={{
                color: active === f.id ? "hsl(var(--on-status))" : catColor(f.category, 1),
                background: active === f.id ? catColor(f.category, 0.95) : catColor(f.category, 0.14),
                opacity: active && active !== f.id ? 0.45 : 1,
                filter: active === f.id ? "none" : "var(--hex-seg-filter)",
              }}
            >
              {f.hex}
            </button>
          ))}
        </div>
        <div className="mt-2 min-h-[42px] rounded-md border border-border bg-card px-3 py-2 text-[12.5px]">
          {activeField ? (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="size-2.5 self-center rounded-[2px]" style={{ background: catColor(activeField.category) }} />
              <span className="font-semibold">{activeField.label}</span>
              <span className="font-mono text-muted-foreground">@{activeField.offset} +{activeField.length}B</span>
              <span className="font-mono">{activeField.decoded}</span>
              <span className="w-full text-muted-foreground">{activeField.description}</span>
            </div>
          ) : (
            <span className="text-muted-foreground">Point at any byte range to see what it means.</span>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[760px] text-left text-[12.5px]">
          <thead className="bg-muted/70 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Field</th>
              <th className="px-3 py-2">Decoded</th>
              <th className="px-3 py-2">Hex</th>
              <th className="px-3 py-2 text-right">Offset</th>
              <th className="px-3 py-2 text-right">Len</th>
            </tr>
          </thead>
          <tbody>
            {breakdown.groups.map((g) => (
              <Fragment key={g.id}>
                <tr className="border-t border-border bg-secondary/60">
                  <td colSpan={5} className="px-3 py-1.5 font-display text-[12.5px] font-semibold">
                    <span className="mr-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{g.kind}</span>{g.label}
                  </td>
                </tr>
                {(byGroup.get(g.id) ?? []).map((f) => (
                  <FieldRows key={f.id} field={f} depth={0} active={active} open={open} setOpen={setOpen} setHover={setHover} select={select} />
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground">Inputs ({breakdown.inputs.length})</div>
          <ul className="space-y-1.5">
            {breakdown.inputs.map((i) => (
              <li key={i.index} className="rounded-md border border-border bg-card px-3 py-2 font-mono text-[12px]" data-testid={"decoded-input-" + i.index}>
                <div className="flex justify-between gap-2"><span className="text-muted-foreground">#{i.index}</span><span>seq 0x{i.sequence.toString(16).padStart(8, "0")}</span></div>
                <div className="break-all" style={{ color: catColor("outpoint") }}>{i.prevTxid}:{i.prevVout}</div>
                {i.sighashType && <div className="text-muted-foreground">sighash {i.sighashType}</div>}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-[0.16em] text-muted-foreground">Outputs ({breakdown.outputs.length})</div>
          <ul className="space-y-1.5">
            {breakdown.outputs.map((o) => (
              <li key={o.index} className="rounded-md border border-border bg-card px-3 py-2 font-mono text-[12px]" data-testid={"decoded-output-" + o.index}>
                <div className="flex justify-between gap-2"><span className="text-muted-foreground">#{o.index} {o.scriptType}</span><span style={{ color: catColor("value") }}>{btc(o.valueSats)} BTC</span></div>
                <div className="break-all">{o.address ?? "(non-standard script)"}</div>
                <div className="break-all text-muted-foreground" style={{ color: catColor("script", 0.85) }}>{o.scriptPubKeyHex}</div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <section className="rounded-md border border-info/40 bg-info-bg/40 p-3" data-testid="decoded-public-keys" aria-label="Public keys found in transaction inputs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-display text-[14px] font-semibold">Public keys found</h3>
            <p className="mt-0.5 text-[12px] text-muted-foreground">Full public keys extracted from the transaction&apos;s input scripts or witness data. These are public identifiers, not private keys.</p>
          </div>
          <Pill tone={publicKeyEntries.length ? "info" : "neutral"}>
            {publicKeyEntries.length ? `${publicKeyEntries.length} ${publicKeyEntries.length === 1 ? "key" : "keys"}` : "none found"}
          </Pill>
        </div>
        {publicKeyEntries.length ? (
          <ul className="mt-3 space-y-2">
            {publicKeyEntries.map((entry, index) => (
              <li key={entry.publicKeyHex} className="rounded-md border border-border bg-background/80 p-2.5" data-testid={`decoded-public-key-${index}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[12.5px] font-semibold">Public key {index + 1}</div>
                    <div className="text-[11.5px] text-muted-foreground">Found in input{entry.inputs.length === 1 ? "" : "s"} {entry.inputs.map((inputIndex) => `#${inputIndex}`).join(", ")}</div>
                  </div>
                  <CopyButton value={entry.publicKeyHex} label="Copy public key" testId={`button-copy-decoded-public-key-${index}`} />
                </div>
                <div className="mt-2 break-all font-mono text-[12px] leading-relaxed text-foreground" data-testid={`text-decoded-public-key-${index}`}>{entry.publicKeyHex}</div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[12px] text-muted-foreground">No public key was found in this transaction&apos;s input data. Unsigned transactions and some input types do not reveal one in the raw bytes.</p>
        )}
      </section>
    </div>
  );
}

function FieldRows({ field, depth, active, open, setOpen, setHover, select }: {
  field: TxField; depth: number; active: string | null; open: Record<string, boolean>;
  setOpen: (fn: (o: Record<string, boolean>) => Record<string, boolean>) => void;
  setHover: (id: string | null) => void; select: (id: string) => void;
}) {
  const hasKids = !!field.children?.length;
  const isOpen = !!open[field.id];
  const isActive = active === field.id;
  return (
    <>
      <tr
        id={"field-row-" + field.id}
        data-testid={"field-row-" + field.id}
        onMouseEnter={() => depth === 0 && setHover(field.id)}
        onMouseLeave={() => depth === 0 && setHover(null)}
        className={cn("border-t border-border/70 align-top transition-colors", isActive ? "bg-secondary" : "hover:bg-muted/50")}
        style={{ boxShadow: "inset 3px 0 0 " + catColor(field.category, isActive ? 1 : 0.7) }}
      >
        <td className="px-3 py-1.5" style={{ paddingLeft: 12 + depth * 18 }}>
          <div className="flex items-start gap-1">
            <div>
              {hasKids || depth === 0 ? (
                <button type="button" className="inline-flex items-center gap-1 rounded text-left font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  aria-label={hasKids ? `${field.label} details` : `Select ${field.label}`}
                  aria-expanded={hasKids ? isOpen : undefined}
                  aria-controls={hasKids && isOpen ? field.children!.map((c) => "field-row-" + c.id).join(" ") : undefined}
                  onClick={() => hasKids ? setOpen((o) => ({ ...o, [field.id]: !o[field.id] })) : select(field.id)}>
                  {hasKids && <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0 transition-transform", isOpen && "rotate-90")} />}
                  {field.label}
                </button>
              ) : <div className="font-medium">{field.label}</div>}
              <div className="max-w-xs text-[11.5px] text-muted-foreground">{field.description}</div>
            </div>
          </div>
        </td>
        <td className="max-w-[240px] px-3 py-1.5 font-mono text-[12px] break-words">{field.decoded}</td>
        <td className="max-w-[280px] px-3 py-1.5 font-mono text-[11.5px] break-all" style={{ color: catColor(field.category) }}>{field.hex}</td>
        <td className="px-3 py-1.5 text-right font-mono tnum text-muted-foreground">{field.offset}</td>
        <td className="px-3 py-1.5 text-right font-mono tnum text-muted-foreground">{field.length}</td>
      </tr>
      {hasKids && isOpen && field.children!.map((c) => (
        <FieldRows key={c.id} field={c} depth={depth + 1} active={active} open={open} setOpen={setOpen} setHover={setHover} select={select} />
      ))}
    </>
  );
}
