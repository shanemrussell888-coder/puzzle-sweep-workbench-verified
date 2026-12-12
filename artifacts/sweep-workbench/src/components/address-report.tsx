import { useQuery } from "@tanstack/react-query";
import { useGetAddressData, getGetAddressDataQueryKey } from "@workspace/api-client-react";
import type { AddressReport } from "@workspace/api-client-react";
import { formatBtc, type ConvertedForkAddress } from "@workspace/btc-core";
import { RefreshCw } from "lucide-react";
import { attempt, shortHash, timeAgo } from "@/lib/safe";
import { Banner, Dot, ErrorState, Pill, SkeletonRows, errMsg, type Tone } from "@/components/kit";
import { useWorkbench } from "@/context/workbench";

export const agreementTone = (a: string): Tone => (a === "full" ? "pass" : a === "majority" || a === "single" ? "info" : a === "conflict" || a === "unavailable" ? "fail" : "warn");
export const btcOf = (s: string | null | undefined) => (s == null ? "\u2014" : attempt(() => formatBtc(s)).value ?? s);

export function formatForkUnits(units: string | null | undefined, decimals: number): string {
  if (units == null) return "\u2014";
  try {
    const raw = BigInt(units);
    const neg = raw < 0n;
    const abs = neg ? -raw : raw;
    const scale = 10n ** BigInt(decimals);
    const whole = abs / scale;
    const frac = (abs % scale).toString().padStart(decimals, "0");
    return `${neg ? "-" : ""}${whole.toString()}.${frac}`;
  } catch {
    return units;
  }
}

export function useAddressReport(address: string, enabled: boolean) {
  const { offline } = useWorkbench();
  return useGetAddressData(address, { query: { enabled: enabled && !offline && !!address, queryKey: getGetAddressDataQueryKey(address) } });
}

export function AddressReportView({ report }: { report: AddressReport }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={agreementTone(report.agreement)} testId="text-agreement">sources: {report.agreement}</Pill>
        <span className="font-display text-lg font-semibold tnum">{btcOf(report.totalSats)} BTC</span>
        <span className="text-[12px] text-muted-foreground">{report.utxos.length} agreed UTXO(s) &middot; checked {timeAgo(report.checkedAt)}</span>
        {report.pubkeyExposed && <Pill tone="warn">pubkey exposed</Pill>}
      </div>
      {report.mempoolSpendDetected && <Banner tone="fail" title="Someone is spending from this address right now">A mempool transaction spending these coins was detected. If it is not yours, the key may already be compromised; act immediately with a higher fee via a private pool.</Banner>}
      {report.discrepancies.map((d, i) => <Banner key={i} tone="warn">{d}</Banner>)}
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[560px] text-[12px]">
          <thead className="bg-muted/70 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <tr><th className="px-2 py-1.5 text-left">Source</th><th className="px-2 py-1.5 text-right">Confirmed</th><th className="px-2 py-1.5 text-right">Mempool &Delta;</th><th className="px-2 py-1.5 text-right">Txs</th><th className="px-2 py-1.5 text-right">UTXOs</th><th className="px-2 py-1.5 text-right">Mempool spends</th></tr>
          </thead>
          <tbody>
            {report.sources.map((s) => (
              <tr key={s.source} className="border-t border-border font-mono">
                <td className="px-2 py-1.5"><span className="inline-flex items-center gap-1.5 font-sans"><Dot tone={s.ok ? "pass" : "fail"} />{s.label}</span>{s.error && <div className="font-sans text-[11px] text-fail">{s.error}</div>}</td>
                <td className="px-2 py-1.5 text-right tnum">{btcOf(s.confirmedBalanceSats)}</td>
                <td className="px-2 py-1.5 text-right tnum">{btcOf(s.mempoolBalanceDeltaSats)}</td>
                <td className="px-2 py-1.5 text-right tnum">{s.txCount ?? "\u2014"}</td>
                <td className="px-2 py-1.5 text-right tnum">{s.utxoCount ?? "\u2014"}</td>
                <td className="px-2 py-1.5 text-right tnum">{s.mempoolSpendCount ?? "\u2014"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {report.utxos.length > 0 && (
        <ul className="space-y-1">
          {report.utxos.map((u) => (
            <li key={u.txid + ":" + u.vout} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background/60 px-2 py-1 font-mono text-[11.5px]">
              <span>{shortHash(u.txid, 10)}:{u.vout}</span>
              <span className="tnum">{btcOf(u.valueSats)} BTC</span>
              <span className="text-muted-foreground">{u.confirmed ? "conf @" + (u.blockHeight ?? "?") : "unconfirmed"} &middot; {u.sources.length} src</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AddressLookup({ address }: { address: string }) {
  const q = useAddressReport(address, true);
  if (q.isLoading) return <SkeletonRows rows={3} />;
  if (q.isError) return <ErrorState title="Could not load address data" message={errMsg(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data) return null;
  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <button type="button" data-testid="button-refresh-address" onClick={() => q.refetch()} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground hover:text-foreground">
          <RefreshCw className={"size-3 " + (q.isFetching ? "animate-spin" : "")} />Refresh
        </button>
      </div>
      <AddressReportView report={q.data} />
    </div>
  );
}

interface ForkAddressReportData {
  ticker: ConvertedForkAddress["ticker"];
  networkName: string;
  decimals: number;
  address: string;
  agreement: "full" | "majority" | "conflict" | "single" | "unavailable";
  discrepancies: string[];
  confirmedBalanceUnits: string | null;
  unconfirmedBalanceUnits: string | null;
  utxoCount: number | null;
  txCount: number | null;
  sources: {
    source: string;
    label: string;
    ok: boolean;
    error: string | null;
    confirmedBalanceUnits: string | null;
    unconfirmedBalanceUnits: string | null;
    txCount: number | null;
    utxoCount: number | null;
  }[];
  utxos: {
    txid: string;
    vout: number;
    valueUnits: string;
    confirmed: boolean;
    blockHeight: number | null;
  }[];
  checkedAt: string;
}

export function ForkAddressLookup({ ticker, address }: { ticker: ConvertedForkAddress["ticker"]; address: string }) {
  const { offline } = useWorkbench();
  const q = useQuery<ForkAddressReportData>({
    queryKey: ["fork-address", ticker, address],
    enabled: !offline && !!address,
    queryFn: async () => {
      const base = import.meta.env.BASE_URL.replace(/\/$/, "");
      const res = await fetch(`${base}/api/chain/fork/${ticker.toLowerCase()}/address/${encodeURIComponent(address)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      return (await res.json()) as ForkAddressReportData;
    },
  });

  if (q.isLoading) return <SkeletonRows rows={3} />;
  if (q.isError) return <ErrorState title={`Could not load ${ticker} chain data`} message={errMsg(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data) return null;

  const report = q.data;
  const fmt = (u: string | null | undefined) => formatForkUnits(u, report.decimals);
  return (
    <div className="space-y-2" data-testid={"fork-lookup-report-" + ticker.toLowerCase()}>
      <div className="flex justify-end">
        <button type="button" data-testid={"button-refresh-fork-" + ticker.toLowerCase()} onClick={() => q.refetch()} className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground hover:text-foreground">
          <RefreshCw className={"size-3 " + (q.isFetching ? "animate-spin" : "")} />Refresh
        </button>
      </div>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={agreementTone(report.agreement)}>sources: {report.agreement}</Pill>
          <span className="font-display text-lg font-semibold tnum">{fmt(report.confirmedBalanceUnits)} {report.ticker}</span>
          <span className="text-[12px] text-muted-foreground">
            {report.utxoCount ?? "\u2014"} UTXO(s) &middot; {report.txCount ?? "\u2014"} tx(s) &middot; checked {timeAgo(report.checkedAt)}
          </span>
        </div>
        {report.discrepancies.map((d, i) => <Banner key={i} tone="warn">{d}</Banner>)}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[460px] text-[12px]">
            <thead className="bg-muted/70 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 text-left">Source</th>
                <th className="px-2 py-1.5 text-right">Confirmed ({report.ticker})</th>
                <th className="px-2 py-1.5 text-right">Unconfirmed</th>
                <th className="px-2 py-1.5 text-right">Txs</th>
                <th className="px-2 py-1.5 text-right">UTXOs</th>
              </tr>
            </thead>
            <tbody>
              {report.sources.map((s) => (
                <tr key={s.source} className="border-t border-border font-mono">
                  <td className="px-2 py-1.5">
                    <span className="inline-flex items-center gap-1.5 font-sans"><Dot tone={s.ok ? "pass" : "fail"} />{s.label}</span>
                    {s.error && <div className="font-sans text-[11px] text-fail">{s.error}</div>}
                  </td>
                  <td className="px-2 py-1.5 text-right tnum">{fmt(s.confirmedBalanceUnits)}</td>
                  <td className="px-2 py-1.5 text-right tnum">{fmt(s.unconfirmedBalanceUnits)}</td>
                  <td className="px-2 py-1.5 text-right tnum">{s.txCount ?? "\u2014"}</td>
                  <td className="px-2 py-1.5 text-right tnum">{s.utxoCount ?? "\u2014"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.utxos.length > 0 && (
          <ul className="space-y-1">
            {report.utxos.slice(0, 20).map((u) => (
              <li key={u.txid + ":" + u.vout} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background/60 px-2 py-1 font-mono text-[11.5px]">
                <span>{shortHash(u.txid, 10)}:{u.vout}</span>
                <span className="tnum">{fmt(u.valueUnits)} {report.ticker}</span>
                <span className="text-muted-foreground">{u.confirmed ? "conf @" + (u.blockHeight ?? "?") : "unconfirmed"}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
