import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { DECODE_FROM_PRACTICE_KEY, DECODE_PREFILL_KEY } from "@/components/build/practice";
import { FileSearch } from "lucide-react";
import { decodeTransaction } from "@workspace/btc-core";
import { attempt } from "@/lib/safe";
import { TxBreakdownView } from "@/components/tx-breakdown";
import { Banner, EmptyState, PageHeader, Panel } from "@/components/kit";

export default function Decode() {
  // A transaction handed over from Build Sweep ("Open in Decoder") is read once, then removed
  const [hex, setHex] = useState(() => {
    try { return sessionStorage.getItem(DECODE_PREFILL_KEY) ?? ""; } catch { return ""; }
  });
  const [fromPractice] = useState(() => { try { return sessionStorage.getItem(DECODE_FROM_PRACTICE_KEY) === "1"; } catch { return false; } });
  useEffect(() => { try { sessionStorage.removeItem(DECODE_PREFILL_KEY); sessionStorage.removeItem(DECODE_FROM_PRACTICE_KEY); } catch { /* storage blocked */ } }, []);
  const clean = hex.replace(/\s+/g, "");
  const result = useMemo(() => (clean ? attempt(() => decodeTransaction(clean)) : null), [clean]);
  const bd = result?.value;
  return (
    <div>
      <PageHeader kicker="Decode" title="Read every byte">Paste any raw transaction. Nothing is sent anywhere; decoding happens in this tab.</PageHeader>
      {fromPractice && (
        <Banner className="mb-4" tone="info" title="Your practice transaction">
          Decoded from scratch, independently of the builder. Check the input count, the output address and amount, and the fee match what you saw in step 6. <Link href="/practice" data-testid="link-back-practice" className="font-semibold underline">Back to Practice</Link>
        </Banner>
      )}
      <Panel kicker="Input" title="Raw transaction hex">
        <label htmlFor="raw-transaction-hex" className="mb-1 block text-[12.5px] font-semibold">Raw transaction hex</label>
        <div className="relative">
          <textarea id="raw-transaction-hex" value={hex} onChange={(e) => setHex(e.target.value)} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" rows={5} placeholder="0200000001..." data-testid="input-raw-hex" aria-describedby="raw-hex-character-count" className="w-full resize-y rounded-md border border-input bg-background p-3 pb-10 font-mono text-[12.5px] outline-none focus:border-primary" />
          <output id="raw-hex-character-count" data-testid="text-raw-hex-character-count" aria-live="polite" aria-atomic="true" className="pointer-events-none absolute bottom-3 right-3 rounded border border-border bg-background/95 px-2 py-1 font-mono text-[11px] tabular-nums text-muted-foreground">{hex.length} {hex.length === 1 ? "character" : "characters"}</output>
        </div>
        <div className="mt-1 flex justify-between text-[11.5px] text-muted-foreground"><span>{clean.length / 2} bytes</span>{hex && <button type="button" onClick={() => setHex("")} data-testid="button-clear-hex" className="hover:text-foreground">Clear</button>}</div>
      </Panel>
      <div className="mt-4">
        {!clean ? (
          <EmptyState icon={FileSearch} title="Nothing to decode yet">Paste a signed or unsigned transaction to see each field color-coded by category.</EmptyState>
        ) : result?.error ? (
          <Banner tone="fail" title="Decoder error">{result.error}</Banner>
        ) : bd && !bd.ok ? (
          <Banner tone="fail" title="Not a valid transaction">{bd.error ?? "The bytes could not be parsed."}</Banner>
        ) : bd ? (
          <Panel kicker="Breakdown" title="Transaction anatomy"><TxBreakdownView breakdown={bd} /></Panel>
        ) : null}
      </div>
    </div>
  );
}
