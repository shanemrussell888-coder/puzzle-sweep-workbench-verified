import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Binary, Hammer, KeyRound, BellOff, Check } from "lucide-react";
import {
  useGetMonitorSummary, getGetMonitorSummaryQueryKey, useListAlerts, getListAlertsQueryKey,
  useGetChainSources, getGetChainSourcesQueryKey, useGetFeeEstimates, getGetFeeEstimatesQueryKey,
  useListPuzzles, getListPuzzlesQueryKey, useAcknowledgeAlert,
} from "@workspace/api-client-react";
import { useWorkbench } from "@/context/workbench";
import { embeddedRows } from "@/lib/puzzle-rows";
import { timeAgo } from "@/lib/safe";
import { Dot, EmptyState, ErrorState, OfflineNotice, PageHeader, Panel, Pill, SkeletonRows, Stat, errMsg, riskTone } from "@/components/kit";
import { cn } from "@/lib/utils";
import { useMonitorAccess, MonitorAccessNotice, monitorWriteRequest } from "@/hooks/use-monitor-access";
import { toast } from "@/hooks/use-toast";

const ALERT_PARAMS = { unacknowledgedOnly: true, limit: 8 };

function QueryFreshness({ updatedAt, isFetching, isError, testId }: {
  updatedAt: number;
  isFetching: boolean;
  isError: boolean;
  testId: string;
}) {
  const updated = updatedAt > 0 ? new Date(updatedAt) : null;
  const timestamp = updated?.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  const status = isError
    ? updated ? "Latest refresh failed" : "Refresh failed; no successful update yet"
    : isFetching
      ? updated ? "Refreshing…" : "Waiting for first update…"
      : updated ? null : "Waiting for first update…";

  return (
    <p className="mt-3 border-t border-dashed border-border pt-2 text-[11.5px] text-muted-foreground" data-testid={testId}>
      {updated ? (
        <time dateTime={updated.toISOString()} title={updated.toLocaleString()}>Last updated {timestamp}</time>
      ) : (
        <span>Last updated: not yet</span>
      )}
      {status && <span> · {status}</span>}
    </p>
  );
}

export default function Dashboard() {
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState !== "hidden",
  );
  useEffect(() => {
    const updateVisibility = () => setIsDocumentVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);
  const { offline, setOffline, heldKey } = useWorkbench();
  const qc = useQueryClient();
  const access = useMonitorAccess({ pollingEnabled: isDocumentVisible });
  const summary = useGetMonitorSummary({ query: { enabled: !offline, queryKey: getGetMonitorSummaryQueryKey() } });
  const alerts = useListAlerts(ALERT_PARAMS, { query: { enabled: !offline, queryKey: getListAlertsQueryKey(ALERT_PARAMS) } });
  const sources = useGetChainSources({ query: { enabled: !offline, queryKey: getGetChainSourcesQueryKey() } });
  const fees = useGetFeeEstimates({ query: { enabled: !offline, queryKey: getGetFeeEstimatesQueryKey() } });
  const puzzles = useListPuzzles({ query: { enabled: !offline, queryKey: getListPuzzlesQueryKey() } });
  useEffect(() => {
    if (offline || !isDocumentVisible) return;

    const refresh30Seconds = () => {
      void qc.refetchQueries(
        { queryKey: getGetMonitorSummaryQueryKey(), exact: true, type: "active" },
        { cancelRefetch: false },
      );
      void qc.refetchQueries(
        { queryKey: getListAlertsQueryKey(ALERT_PARAMS), exact: true, type: "active" },
        { cancelRefetch: false },
      );
    };
    const refresh60Seconds = () => {
      void qc.refetchQueries(
        { queryKey: getGetChainSourcesQueryKey(), exact: true, type: "active" },
        { cancelRefetch: false },
      );
      void qc.refetchQueries(
        { queryKey: getGetFeeEstimatesQueryKey(), exact: true, type: "active" },
        { cancelRefetch: false },
      );
    };
    const summaryAndAlertsTimer = setInterval(refresh30Seconds, 30000);
    const chainDataTimer = setInterval(refresh60Seconds, 60000);
    return () => {
      clearInterval(summaryAndAlertsTimer);
      clearInterval(chainDataTimer);
    };
  }, [offline, isDocumentVisible, qc]);
  const ack = useAcknowledgeAlert({
    request: monitorWriteRequest,
    mutation: {
      onError: (e) => { void access.refetch(); toast({ title: "Could not acknowledge alert", description: errMsg(e), variant: "destructive" }); },
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListAlertsQueryKey(ALERT_PARAMS) });
        qc.invalidateQueries({ queryKey: getGetMonitorSummaryQueryKey() });
      },
    },
  });

  const rows = offline ? embeddedRows() : puzzles.data ?? [];
  const easiest = rows.filter((p) => !p.solved).sort((a, b) => a.number - b.number).slice(0, 6);
  const s = summary.data;

  return (
    <div>
      <PageHeader kicker="Command" title="Sweep control">
        One place to read the chain, watch the puzzles, and move a found key to safety without leaking it.
      </PageHeader>
      <MonitorAccessNotice access={access} />

      <div className="grid gap-3 md:grid-cols-3">
        {[
          { href: "/verify", icon: KeyRound, title: "Verify a key", text: "Prove it is authentic and which puzzle it opens.", accent: true },
          { href: "/build", icon: Hammer, title: heldKey ? "Continue sweep" : "Build a sweep", text: heldKey ? "A key is loaded. Pick inputs and sign." : "Construct and sign entirely in this tab." },
          { href: "/decode", icon: Binary, title: "Decode raw tx", text: "Read every byte before it leaves your hands." },
        ].map((c, i) => (
          <Link key={c.href} href={c.href} data-testid={"link-quick-" + c.href.slice(1)} className={cn("rise group flex items-start gap-3 rounded-lg border p-4 transition-transform hover:-translate-y-0.5", c.accent ? "border-primary bg-primary text-primary-foreground" : "border-card-border bg-card")} style={{ animationDelay: i * 60 + "ms" }}>
            <c.icon className="mt-0.5 size-5 shrink-0" />
            <div className="flex-1">
              <div className="font-display text-[16px] font-semibold">{c.title}</div>
              <div className={cn("text-[12.5px]", c.accent ? "opacity-85" : "text-muted-foreground")}>{c.text}</div>
            </div>
            <ArrowRight className="size-4 opacity-60 transition-transform group-hover:translate-x-1" />
          </Link>
        ))}
      </div>

      {offline ? (
        <div className="mt-5 space-y-4">
          <OfflineNotice what="Live monitoring, chain health and fee data" onGoOnline={() => setOffline(false)} />
          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            {[
              { kicker: "Monitor", title: "Puzzle watch", id: "panel-summary" },
              { kicker: "Chain", title: "Source health", id: "panel-sources" },
              { kicker: "Alerts", title: "Unacknowledged", id: "panel-alerts" },
              { kicker: "Fees", title: "Consensus fee rates", id: "panel-fees" },
            ].map((panel) => (
              <Panel key={panel.id} kicker={panel.kicker} title={panel.title} testId={panel.id}>
                <p className="text-[12.5px] text-muted-foreground">Still available in online mode. Live data is disabled while offline; no API requests are being made.</p>
              </Panel>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Panel kicker="Monitor" title="Puzzle watch" right={<Link href="/monitor" className="font-mono text-[11px] uppercase tracking-wider text-primary" data-testid="link-monitor">Open</Link>} testId="panel-summary">
            {summary.isLoading ? <SkeletonRows rows={3} /> : summary.isError ? <ErrorState title="Puzzle watch failed" message={errMsg(summary.error)} retryLabel="Retry puzzle watch" onRetry={() => summary.refetch({ cancelRefetch: false })} /> : s ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Stat label="Unsolved" value={s.unsolvedCount} sub={"of " + s.totalPuzzles} testId="stat-unsolved" />
                <Stat label="Exposed, unsolved" value={s.exposedUnsolvedCount} tone={s.exposedUnsolvedCount ? "warn" : "pass"} sub="pubkey on-chain" />
                <Stat label="Open alerts" value={s.unacknowledgedAlerts} tone={s.criticalAlerts ? "fail" : s.unacknowledgedAlerts ? "warn" : "pass"} sub={s.criticalAlerts + " critical"} testId="stat-alerts" />
                <Stat label="Remaining reward" value={s.remainingRewardBtc} sub="BTC" />
                <div className="col-span-2 flex flex-wrap items-center gap-2 border-t border-dashed border-border pt-3 text-[12px] text-muted-foreground sm:col-span-4">
                  <Pill tone={s.monitorEnabled ? "pass" : "neutral"}>{s.monitorEnabled ? "scanning every " + s.intervalMinutes + "m" : "monitor paused"}</Pill>
                  <span>Last scan {timeAgo(s.lastScan?.startedAt)}{s.lastScan ? " (" + s.lastScan.status + ")" : ""}</span>
                  {s.nextScanAt && <span>&middot; next {timeAgo(s.nextScanAt)}</span>}
                  {s.easiestUnsolved != null && <span>&middot; easiest unsolved <Link href={"/puzzles/" + s.easiestUnsolved} className="font-mono text-foreground underline">#{s.easiestUnsolved}</Link></span>}
                </div>
              </div>
            ) : null}
            <QueryFreshness updatedAt={summary.dataUpdatedAt} isFetching={summary.isFetching} isError={summary.isError} testId="text-refresh-summary" />
          </Panel>

          <Panel kicker="Chain" title="Source health" testId="panel-sources" right={sources.data && <Pill tone={sources.data.heightsAgree ? "pass" : "warn"}>{sources.data.heightsAgree ? "heights agree" : "height drift"}</Pill>}>
            {sources.isLoading ? <SkeletonRows rows={4} /> : sources.isError ? <ErrorState title="Source health failed" message={errMsg(sources.error)} retryLabel="Retry source health" onRetry={() => sources.refetch({ cancelRefetch: false })} /> : sources.data ? (
              <div>
                <div className="mb-2 flex items-baseline gap-2"><span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">consensus height</span><span className="font-display text-xl font-semibold tnum" data-testid="text-consensus-height">{sources.data.consensusHeight ?? "\u2014"}</span></div>
                <ul className="divide-y divide-border">
                  {sources.data.sources.map((src) => (
                    <li key={src.source} className="flex items-center justify-between gap-2 py-1.5 text-[12.5px]">
                      <span className="flex items-center gap-2"><Dot tone={src.ok ? "pass" : "fail"} />{src.label}</span>
                      <span className="font-mono text-[12px] tnum text-muted-foreground">{src.ok ? (src.blockHeight ?? "\u2014") + " \u00b7 " + src.latencyMs + "ms" : src.error ?? "unreachable"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <QueryFreshness updatedAt={sources.dataUpdatedAt} isFetching={sources.isFetching} isError={sources.isError} testId="text-refresh-sources" />
          </Panel>

          <Panel kicker="Alerts" title="Unacknowledged" testId="panel-alerts">
            {alerts.isLoading ? <SkeletonRows rows={3} /> : alerts.isError ? <ErrorState title="Unacknowledged alerts failed" message={errMsg(alerts.error)} retryLabel="Retry unacknowledged alerts" onRetry={() => alerts.refetch({ cancelRefetch: false })} /> : !alerts.data?.length ? (
              <EmptyState icon={BellOff} title="All quiet">No unacknowledged activity on any puzzle address.</EmptyState>
            ) : (
              <ul className="space-y-1.5">
                {alerts.data.map((a) => (
                  <li key={a.id} className={cn("flex items-start gap-2.5 rounded-md border px-3 py-2", a.severity === "critical" ? "border-fail/40 bg-fail-bg" : a.severity === "warning" ? "border-warn/40 bg-warn-bg" : "border-info/30 bg-info-bg")} data-testid={"alert-" + a.id}>
                    <Dot tone={a.severity === "critical" ? "fail" : a.severity === "warning" ? "warn" : "info"} pulse={a.severity === "critical"} />
                    <div className="min-w-0 flex-1 text-[12.5px]">
                      <div><Link href={"/puzzles/" + a.puzzleNumber} className="font-mono font-semibold">#{a.puzzleNumber}</Link> <span className="font-mono text-[10.5px] uppercase text-muted-foreground">{a.kind}</span></div>
                      <div>{a.message}</div>
                      <div className="text-[11px] text-muted-foreground">{timeAgo(a.createdAt)}</div>
                    </div>
                    <button type="button" disabled={!access.canOperate || ack.isPending} onClick={() => { if (access.canOperate) ack.mutate({ id: a.id }); }} data-testid={"button-ack-" + a.id} className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-1 font-mono text-[10.5px] uppercase disabled:opacity-50"><Check className="size-3" />Ack</button>
                  </li>
                ))}
              </ul>
            )}
            <QueryFreshness updatedAt={alerts.dataUpdatedAt} isFetching={alerts.isFetching} isError={alerts.isError} testId="text-refresh-alerts" />
          </Panel>

          <Panel kicker="Fees" title="Consensus fee rates" testId="panel-fees" right={fees.data && <Pill tone={fees.data.spread === "tight" ? "pass" : fees.data.spread === "moderate" ? "info" : "warn"}>spread {fees.data.spread}</Pill>}>
            {fees.isLoading ? <SkeletonRows rows={2} /> : fees.isError ? <ErrorState title="Consensus fee rates failed" message={errMsg(fees.error)} retryLabel="Retry consensus fee rates" onRetry={() => fees.refetch({ cancelRefetch: false })} /> : fees.data ? (
              <div>
                <div className="grid grid-cols-4 gap-2">
                  {(["fastest", "halfHour", "hour", "economy"] as const).map((k) => (
                    <div key={k} className={cn("rounded-md border p-2 text-center", k === "fastest" ? "border-primary/40 bg-primary/5" : "border-border")}>
                      <div className="font-mono text-[9.5px] uppercase tracking-widest text-muted-foreground">{k === "halfHour" ? "30 min" : k}</div>
                      <div className="font-display text-lg font-semibold tnum" data-testid={"fee-" + k}>{fees.data!.consensus[k]}</div>
                      <div className="text-[10px] text-muted-foreground">sat/vB</div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 text-[11.5px] text-muted-foreground">
                  {fees.data.mempoolTxCount != null && <>Mempool {fees.data.mempoolTxCount.toLocaleString()} txs &middot; </>}
                  {fees.data.nextBlockMedianFee != null && <>next block median {Number(fees.data.nextBlockMedianFee).toFixed(2)} sat/vB</>}
                </div>
              </div>
            ) : null}
            <QueryFreshness updatedAt={fees.dataUpdatedAt} isFetching={fees.isFetching} isError={fees.isError} testId="text-refresh-fees" />
          </Panel>
        </div>
      )}

      <Panel className="mt-4" kicker="Targets" title="Easiest unsolved puzzles" right={<Link href="/puzzles" className="font-mono text-[11px] uppercase tracking-wider text-primary" data-testid="link-all-puzzles">All 160</Link>} testId="panel-easiest">
        {!offline && puzzles.isLoading ? <SkeletonRows rows={3} /> : !offline && puzzles.isError ? <ErrorState title="Easiest unsolved puzzles failed" message={errMsg(puzzles.error)} retryLabel="Retry easiest unsolved puzzles" onRetry={() => puzzles.refetch({ cancelRefetch: false })} /> : easiest.length === 0 ? (
          <EmptyState icon={KeyRound} title="No puzzle data">The embedded dataset is empty or every puzzle is solved.</EmptyState>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {easiest.map((p) => (
              <Link key={p.number} href={"/puzzles/" + p.number} data-testid={"card-puzzle-" + p.number} className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-background/60 px-3 py-2 hover:border-foreground/30 sm:gap-3">
                <div className="shrink-0 font-display text-xl font-bold tnum sm:text-2xl">#{p.number}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-[11.5px]">{p.address}</div>
                  <div className="text-[11.5px] text-muted-foreground">{p.bits} bits &middot; {p.rewardBtc} BTC</div>
                </div>
                <span className="shrink-0"><Pill tone={riskTone(p.riskLevel)}>{p.riskLevel}</Pill></span>
              </Link>
            ))}
          </div>
        )}
        {!offline && <QueryFreshness updatedAt={puzzles.dataUpdatedAt} isFetching={puzzles.isFetching} isError={puzzles.isError} testId="text-refresh-puzzles" />}
      </Panel>
    </div>
  );
}
