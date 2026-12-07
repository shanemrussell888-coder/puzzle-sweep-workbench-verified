import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Search } from "lucide-react";
import { convertAddress, type ConvertRelation, type ConvertedAddress } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { AddressLookup } from "@/components/address-report";
import { Banner, CopyButton, DataRow, PageHeader, Panel, Pill, type Tone } from "@/components/kit";
import { cn } from "@/lib/utils";

const REL: Record<ConvertRelation, { tone: Tone; label: string }> = {
  input: { tone: "info", label: "what you entered" },
  exact: { tone: "pass", label: "same key, certain" },
  "if-compressed": { tone: "warn", label: "same key if compressed" },
  unknown: { tone: "neutral", label: "can't be worked out" },
};

const EXAMPLES = [
  { label: "Legacy (puzzle #1)", value: "1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH" },
  { label: "Public key (puzzle #1)", value: "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798" },
];

export default function Convert() {
  const [value, setValue] = useState("");
  const r = useMemo(() => (value.trim() ? convertAddress(value) : null), [value]);

  return (
    <div className="space-y-5">
      <PageHeader kicker="Address converter" title="One address, every form">
        Enter any Bitcoin address, or a public key, to see the other address forms that belong to the same key. Check each one's balance with one click. Everything is calculated in your browser.
      </PageHeader>

      <Panel accent="indigo" kicker="Input" title="Address or public key">
        <div className="space-y-3">
          <label htmlFor="address-converter-input" className="block text-[12.5px] font-semibold">Address or public key</label>
          <div className="relative">
            <textarea id="address-converter-input" value={value} onChange={(e) => setValue(e.target.value)} rows={2} spellCheck={false} data-testid="input-convert" aria-describedby="convert-character-count"
              placeholder="1…, 3…, bc1q…, bc1p… address, or a public key (02…/03…/04… hex)"
              className="w-full resize-y rounded-md border-2 border-input bg-background px-3 py-2 pb-9 font-mono text-[13px] outline-none focus:border-primary" />
            <output id="convert-character-count" data-testid="text-convert-character-count" aria-live="polite" aria-atomic="true" className="pointer-events-none absolute bottom-2 right-2 rounded border border-border bg-background/95 px-2 py-1 font-mono text-[11px] tabular-nums text-muted-foreground">{value.length} {value.length === 1 ? "character" : "characters"}</output>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="text-muted-foreground">Try:</span>
            {EXAMPLES.map((e) => (
              <button key={e.label} type="button" onClick={() => setValue(e.value)} data-testid={"example-" + e.label.split(" ")[0]!.toLowerCase()}
                className="rounded border border-border px-2 py-0.5 font-semibold hover:bg-muted">{e.label}</button>
            ))}
            {value && <button type="button" onClick={() => setValue("")} className="ml-auto text-muted-foreground underline">Clear</button>}
          </div>
          <p className="text-[12.5px] text-foreground/75">Only public information goes in here. Never paste a private key; use <Link href="/verify" className="font-semibold text-primary underline">Verify key</Link> for that.</p>
        </div>
      </Panel>

      {r && !r.ok && <Banner tone="fail" title="Can't convert this" testId="banner-convert-error">{r.error}</Banner>}

      {r?.ok && (
        <>
          <Panel accent="blue" kicker="Result" title={r.inputLabel ?? "Result"} testId="panel-convert-result">
            <div className="space-y-3">
              {r.hash160 && <DataRow label="Public key hash (HASH160)" value={r.hash160} hint="shared by the legacy and SegWit forms" testId="text-convert-h160" />}
              {r.publicKeyCompressed && <DataRow label="Public key (compressed)" value={r.publicKeyCompressed} />}
              {r.publicKeyUncompressed && <DataRow label="Public key (uncompressed)" value={r.publicKeyUncompressed} />}
              {r.notes.map((n, i) => <Banner key={i} tone="info">{n}</Banner>)}
              <div className="space-y-2">
                {r.results.map((a) => <ConvertedRow key={a.type} a={a} />)}
              </div>
            </div>
          </Panel>
        </>
      )}

      <Panel accent="slate" kicker="How it works" title="Why some forms can't be worked out">
        <div className="space-y-2 text-[13.5px] leading-relaxed">
          <p>One private key gives one <strong>public key</strong>, and that public key can be written as five different address types. Coins sent to any of them are spent with the same private key.</p>
          <p>Most addresses don't contain the public key itself. They contain a <strong>hash</strong> of it (a one-way fingerprint, 20 bytes long). The legacy <span className="font-mono">1…</span> and native SegWit <span className="font-mono">bc1q…</span> addresses use the <em>same</em> fingerprint, and nested SegWit <span className="font-mono">3…</span> wraps it, so these can be converted into each other.</p>
          <p>A fingerprint can't be turned back into the public key, so forms that need a different fingerprint (the uncompressed legacy form) or the key itself (<strong>Taproot</strong>, <span className="font-mono">bc1p…</span>) can't be worked out from an address. They can from the public key, which becomes public on the blockchain the first time the address spends coins.</p>
          <p><strong>Compressed or uncompressed?</strong> A public key can be written in a short (compressed) or long (uncompressed) way. Each gives a different legacy address. Almost every wallet since 2012 uses compressed keys, and every puzzle key does.</p>
        </div>
      </Panel>
    </div>
  );
}

function ConvertedRow({ a }: { a: ConvertedAddress }) {
  const { offline } = useWorkbench();
  const [open, setOpen] = useState(false);
  const rel = REL[a.relation];
  return (
    <div className={cn("rounded-md border bg-background/60 p-3", a.relation === "input" ? "border-info" : "border-border", !a.address && "opacity-80")} data-testid={"convert-" + a.type}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13.5px] font-semibold">{a.label}</span>
          <Pill tone={rel.tone}>{rel.label}</Pill>
          {a.puzzleNumber != null && <Link href={"/puzzles/" + a.puzzleNumber}><Pill tone="info">puzzle #{a.puzzleNumber}</Pill></Link>}
        </div>
        {a.address && !offline && (
          <button type="button" onClick={() => setOpen((o) => !o)} data-testid={"button-lookup-" + a.type}
            className={cn("inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10.5px] uppercase tracking-wide", open ? "border-info bg-info-bg text-info" : "border-border text-muted-foreground hover:text-foreground")}>
            <Search className="size-3" />{open ? "Hide chain data" : "Look up on chain"}
          </button>
        )}
      </div>
      {a.address ? (
        <div className="mt-1.5 flex items-start gap-2">
          <div className="min-w-0 flex-1 break-all font-mono text-[13px]" data-testid={"text-convert-" + a.type}>{a.address}</div>
          <CopyButton value={a.address} />
        </div>
      ) : (
        <div className="mt-1.5 font-mono text-[12.5px] text-muted-foreground">—</div>
      )}
      <div className="mt-1 text-[12px] text-foreground/75">{a.why}</div>
      {offline && a.address && <div className="mt-1 text-[11.5px] text-muted-foreground">Balance lookups are off in offline mode.</div>}
      {open && a.address && !offline && <div className="mt-2 border-t border-dashed border-border pt-2"><AddressLookup address={a.address} /></div>}
    </div>
  );
}
