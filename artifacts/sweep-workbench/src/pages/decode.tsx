import { useMemo, useState } from "react";
import { FileSearch } from "lucide-react";
import { decodeTransaction } from "@workspace/btc-core";
import { attempt } from "@/lib/safe";
import { TxBreakdownView } from "@/components/tx-breakdown";
import { Banner, EmptyState, PageHeader, Panel } from "@/components/kit";

export default function Decode() {
  const [hex, setHex] = useState("");
  const clean = hex.replace(/\s+/g, "");
  const result = useMemo(() => (clean ? attempt(() => decodeTransaction(clean)) : null), [clean]);
  const bd = result?.value;
  return (
    <div>
      <PageHeader kicker="Decode" title="Read every byte">Paste any raw transaction. Nothing is sent anywhere; decoding happens in this tab.</PageHeader>
      <Panel kicker="Input" title="Raw transaction hex">
        <textarea value={hex} onChange={(e) => setHex(e.target.value)} spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" rows={5} placeholder="0200000001..." data-testid="input-raw-hex" className="w-full resize-y rounded-md border border-input bg-background p-3 font-mono text-[12.5px] outline-none focus:border-primary" />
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
