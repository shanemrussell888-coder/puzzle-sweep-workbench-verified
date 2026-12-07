import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, RefreshCw, Inbox } from "lucide-react";
import { useGetRawTransaction, getGetRawTransactionQueryKey } from "@workspace/api-client-react";
import type { DerivedAddress, UtxoInput } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { useAddressReport, btcOf, agreementTone } from "@/components/address-report";
import { Banner, Dot, EmptyState, ErrorState, Pill, SkeletonRows, errMsg } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { shortHash, timeAgo } from "@/lib/safe";
import { cn } from "@/lib/utils";

export type SelectedUtxo = UtxoInput & { address: string };
export const utxoKey = (u: { txid: string; vout: number }) => u.txid + ":" + u.vout;
export const isLegacyScript = (spk?: string) => !!spk && spk.toLowerCase().startsWith("76a9");

export function SourceAddressPanel({ addr, defaultOpen, isPuzzle, selected, onToggle }: {
  addr: DerivedAddress; defaultOpen: boolean; isPuzzle: boolean;
  selected: Record<string, SelectedUtxo>; onToggle: (u: SelectedUtxo, on: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  const q = useAddressReport(addr.address, open);
  const r = q.data;
  return (
    <div className={cn("rounded-md border bg-background/60", isPuzzle ? "border-primary/50" : "border-border")} data-testid={"source-addr-" + addr.type}>
      <button type="button" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-3 py-2 text-left" data-testid={"button-expand-" + addr.type}>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", !open && "-rotate-90")} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">{addr.label}{isPuzzle && <Pill tone="pass">puzzle address</Pill>}</div>
          <div className="truncate font-mono text-[11.5px] text-muted-foreground">{addr.address}</div>
        </div>
        {r && <div className="text-right"><div className="font-mono text-[12.5px] tnum">{btcOf(r.totalSats)} BTC</div><Pill tone={agreementTone(r.agreement)}>{r.agreement}</Pill></div>}
      </button>
      <div id={contentId} hidden={!open}>
      {open && (
        <div className="border-t border-border px-3 py-3">
          {q.isLoading ? <SkeletonRows rows={2} /> : q.isError ? <ErrorState title="Address lookup failed" message={errMsg(q.error)} onRetry={() => q.refetch()} /> : r ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                {r.sources.map((s) => <span key={s.source} className="inline-flex items-center gap-1" title={s.error ?? ""}><Dot tone={s.ok ? "pass" : "fail"} />{s.label}: {s.ok ? btcOf(s.confirmedBalanceSats) : "error"}</span>)}
                <button type="button" onClick={() => q.refetch()} className="ml-auto inline-flex items-center gap-1 hover:text-foreground" data-testid={"button-refetch-" + addr.type}><RefreshCw className={cn("size-3", q.isFetching && "animate-spin")} />{timeAgo(r.checkedAt)}</button>
              </div>
              {r.mempoolSpendDetected && <Banner tone="fail" title="Mempool spend detected">Another transaction is already spending from this address. Someone else may hold this key.</Banner>}
              {r.agreement === "conflict" || r.agreement === "insufficient" ? <Banner tone="warn" title={"Source agreement: " + r.agreement}>Treat balances with suspicion until sources agree. Only UTXOs confirmed by 2+ sources are selectable.</Banner> : null}
              {r.discrepancies.map((d, i) => <Banner key={i} tone="warn">{d}</Banner>)}
              {r.utxos.length === 0 ? <EmptyState icon={Inbox} title="No spendable outputs">This address holds no UTXOs that at least two sources agree on.</EmptyState> : (
                <ul className="space-y-1">
                  {r.utxos.map((u) => {
                    const k = utxoKey(u);
                    const on = !!selected[k];
                    return (
                      <li key={k}>
                        <label className={cn("flex cursor-pointer items-center gap-3 rounded border px-2.5 py-2 font-mono text-[12px] transition-colors", on ? "border-pass bg-pass-bg" : "border-border hover:border-foreground/30")} data-testid={"utxo-" + k}>
                          <Checkbox checked={on} onCheckedChange={(v) => onToggle({ txid: u.txid, vout: u.vout, valueSats: u.valueSats, scriptPubKeyHex: u.scriptPubKey, confirmed: u.confirmed, origin: "online", address: addr.address }, v === true)} />
                          <span className="min-w-0 flex-1 truncate">{shortHash(u.txid, 12)}:{u.vout}</span>
                          <span className="tnum">{btcOf(u.valueSats)}</span>
                          <Pill tone={u.confirmed ? "pass" : "warn"}>{u.confirmed ? "conf" : "unconf"}</Pill>
                          <span className="hidden text-muted-foreground sm:inline">{u.sources.length} src</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      )}
      </div>
    </div>
  );
}

export function PrevTxFetcher({ txid, onVerified }: { txid: string; onVerified: (txid: string, hex: string | null) => void }) {
  const { offline } = useWorkbench();
  const q = useGetRawTransaction(txid, { query: { enabled: !offline && !!txid, queryKey: getGetRawTransactionQueryKey(txid) } });
  const cb = useRef(onVerified);
  cb.current = onVerified;
  useEffect(() => {
    if (q.data) cb.current(txid, q.data.verified && q.data.hex ? q.data.hex : null);
  }, [q.data, txid]);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-card px-2.5 py-1.5 text-[12px]" data-testid={"prevtx-" + txid}>
      <span className="font-mono">{shortHash(txid, 10)}</span>
      {q.isLoading ? <Pill tone="info">fetching prev tx</Pill> : q.isError ? <><Pill tone="fail">fetch failed</Pill><button type="button" className="underline" onClick={() => q.refetch()}>retry</button></> : q.data ? (
        <>
          <Pill tone={q.data.verified ? "pass" : "fail"}>{q.data.verified ? "hash-verified" : "NOT verified"}</Pill>
          <span className="text-muted-foreground">{q.data.sources.filter((s) => s.ok && s.hashMatches).length}/{q.data.sources.length} sources match</span>
        </>
      ) : null}
    </div>
  );
}
