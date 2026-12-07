import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { BellOff, Check, Play, Radar } from "lucide-react";
import {
  useListAlerts, getListAlertsQueryKey, useAcknowledgeAlert, useListScanRuns, getListScanRunsQueryKey,
  useTriggerScan, useGetMonitorSettings, getGetMonitorSettingsQueryKey, useUpdateMonitorSettings,
  useGetMonitorSummary, getGetMonitorSummaryQueryKey,
} from "@workspace/api-client-react";
import { useWorkbench } from "@/context/workbench";
import { timeAgo } from "@/lib/safe";
import { toast } from "@/hooks/use-toast";
import { Switch } from "@/components/ui/switch";
import { Dot, EmptyState, ErrorState, OfflineNotice, PageHeader, Panel, Pill, SkeletonRows, errMsg } from "@/components/kit";
import { cn } from "@/lib/utils";
import { NotificationPanel, channelLabel } from "@/components/notification-panel";
import { useMonitorAccess, MonitorAccessNotice, monitorWriteRequest } from "@/hooks/use-monitor-access";

export default function Monitor() {
  const { offline, setOffline } = useWorkbench();
  const qc = useQueryClient();
  const access = useMonitorAccess();
  const [onlyOpen, setOnlyOpen] = useState(false);
  const params = { limit: 100, unacknowledgedOnly: onlyOpen };
  const summary = useGetMonitorSummary({ query: { enabled: !offline, queryKey: getGetMonitorSummaryQueryKey(), refetchInterval: 30000 } });
  const alerts = useListAlerts(params, { query: { enabled: !offline, queryKey: getListAlertsQueryKey(params), refetchInterval: 30000 } });
  const runs = useListScanRuns({ query: { enabled: !offline, queryKey: getListScanRunsQueryKey(), refetchInterval: 30000 } });
  const settings = useGetMonitorSettings({ query: { enabled: !offline, queryKey: getGetMonitorSettingsQueryKey() } });

  const invalidateAll = () => {
    qc.invalidateQueries({ predicate: (q) => /^\/api\/(monitor|puzzles)/.test(String(q.queryKey[0] ?? "")) });
    qc.invalidateQueries({ queryKey: getGetMonitorSummaryQueryKey() });
    qc.invalidateQueries({ queryKey: getListScanRunsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetMonitorSettingsQueryKey() });
  };
  const ack = useAcknowledgeAlert({ request: monitorWriteRequest, mutation: { onSuccess: invalidateAll, onError: (e) => { void access.refetch(); toast({ title: "Could not acknowledge alert", description: errMsg(e), variant: "destructive" }); } } });
  const scan = useTriggerScan({ request: monitorWriteRequest, mutation: { onSuccess: () => { toast({ title: "Scan started" }); invalidateAll(); }, onError: (e) => { void access.refetch(); toast({ title: "Scan failed to start", description: errMsg(e), variant: "destructive" }); } } });
  const update = useUpdateMonitorSettings({ request: monitorWriteRequest, mutation: { onSuccess: () => { toast({ title: "Schedule saved" }); invalidateAll(); }, onError: (e) => { void access.refetch(); toast({ title: "Could not save", description: errMsg(e), variant: "destructive" }); } } });

  const [enabled, setEnabled] = useState(true);
  const [interval, setIntervalStr] = useState("60");
  useEffect(() => {
    if (settings.data) { setEnabled(settings.data.enabled); setIntervalStr(String(settings.data.intervalMinutes)); }
  }, [settings.data]);
  const iv = Number(interval);
  const ivOk = Number.isInteger(iv) && iv >= 10 && iv <= 1440;

  return (
    <div>
      <PageHeader kicker="Monitor" title="Activity monitor" right={
        <button type="button" disabled={!access.canOperate || scan.isPending} onClick={() => { if (access.canOperate) scan.mutate(); }} data-testid="button-scan-now" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 font-display text-[13.5px] font-semibold text-primary-foreground disabled:opacity-50">
          <Play className={cn("size-4", scan.isPending && "animate-pulse")} />{scan.isPending ? "Starting scan" : "Scan now"}
        </button>
      }>
        Watches every puzzle address across independent sources for new transactions, exposed keys and mempool spends.
      </PageHeader>
      <MonitorAccessNotice access={access} />

      {offline && <div className="mb-4"><OfflineNotice what="The puzzle activity monitor" onGoOnline={() => setOffline(false)} /></div>}

      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Panel className="self-start" kicker="Alerts" title={"Alerts" + (!offline && summary.data ? " \u00b7 " + summary.data.unacknowledgedAlerts + " open" : "")} right={
          <label className="flex items-center gap-2 text-[12px] text-muted-foreground">Open only<Switch disabled={offline} checked={onlyOpen} onCheckedChange={setOnlyOpen} data-testid="switch-open-only" /></label>
        }>
          {offline ? <OfflineNotice what="Live alerts" /> : alerts.isLoading ? <SkeletonRows rows={6} /> : alerts.isError ? <ErrorState message={errMsg(alerts.error)} onRetry={() => alerts.refetch()} /> : !alerts.data?.length ? (
            <EmptyState icon={BellOff} title="No alerts">Nothing has moved on any watched address.</EmptyState>
          ) : (
            <ul className="space-y-1.5">
              {alerts.data.map((a) => {
                const tone = a.severity === "critical" ? "fail" : a.severity === "warning" ? "warn" : "info";
                return (
                  <li key={a.id} data-testid={"alert-row-" + a.id} className={cn("flex items-start gap-3 rounded-md border px-3 py-2 transition-opacity", a.acknowledged ? "border-border bg-background/50 opacity-60" : { fail: "border-fail/40 bg-fail-bg", warn: "border-warn/40 bg-warn-bg", info: "border-info/30 bg-info-bg" }[tone])}>
                    <div className="pt-1"><Dot tone={tone} pulse={!a.acknowledged && tone === "fail"} /></div>
                    <div className="min-w-0 flex-1 text-[12.5px]">
                      <div className="flex flex-wrap items-center gap-2"><Link href={"/puzzles/" + a.puzzleNumber} className="font-mono font-semibold">#{a.puzzleNumber}</Link><Pill tone={tone}>{a.severity}</Pill><span className="font-mono text-[10.5px] uppercase text-muted-foreground">{a.kind}</span><span className="text-[11px] text-muted-foreground">{timeAgo(a.createdAt)}</span>{a.deliveries?.length ? a.deliveries.filter((dl) => dl.status !== "skipped").map((dl) => (
                        <span key={dl.channel} data-testid={`alert-delivery-${a.id}-${dl.channel}`} className={cn("font-mono text-[10.5px] uppercase", dl.status === "sent" ? "text-pass" : dl.status === "failed" ? "text-fail" : "text-muted-foreground")}>
                          {channelLabel(dl.channel).split(" (")[0]} {dl.status === "sent" ? "\u2713" : dl.status === "failed" ? "failed" : dl.status}
                        </span>
                      )) : a.notifyStatus === "sent" ? <span className="font-mono text-[10.5px] uppercase text-pass" data-testid={"alert-notified-" + a.id}>notified</span> : a.notifyStatus === "failed" ? <span className="font-mono text-[10.5px] uppercase text-fail">notify failed</span> : null}</div>
                      <div className="mt-0.5">{a.message}</div>
                      {a.txid && <div className="break-all font-mono text-[11px] text-muted-foreground">{a.txid}</div>}
                    </div>
                    {a.acknowledged ? <span className="font-mono text-[10.5px] uppercase text-muted-foreground">acked</span> : (
                      <button type="button" disabled={!access.canOperate || ack.isPending} onClick={() => { if (access.canOperate) ack.mutate({ id: a.id }); }} data-testid={"button-ack-" + a.id} className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-1 font-mono text-[10.5px] uppercase disabled:opacity-50"><Check className="size-3" />Acknowledge</button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <div className="space-y-4">
          <Panel kicker="Schedule" title="Automatic scanning">
            {offline ? <OfflineNotice what="Schedule settings" /> : settings.isLoading ? <SkeletonRows rows={2} /> : settings.isError ? <ErrorState message={errMsg(settings.error)} onRetry={() => settings.refetch()} /> : (
              <div className="space-y-3">
                <fieldset disabled={!access.canOperate || update.isPending} className="space-y-3">
                <label className="flex items-center justify-between text-[13px]">Scheduled scans enabled<Switch checked={enabled} onCheckedChange={setEnabled} data-testid="switch-monitor-enabled" /></label>
                <div>
                  <label htmlFor="iv" className="text-[13px]">Interval (minutes, 10 to 1440)</label>
                  <input id="iv" value={interval} onChange={(e) => setIntervalStr(e.target.value)} inputMode="numeric" data-testid="input-interval" className={cn("mt-1 w-full rounded-md border bg-background px-2 py-1.5 font-mono text-sm", ivOk ? "border-input" : "border-fail")} />
                  {!ivOk && <div className="mt-1 text-[12px] text-fail">Must be a whole number from 10 to 1440.</div>}
                </div>
                <button type="button" disabled={!access.canOperate || !ivOk || update.isPending} onClick={() => { if (access.canOperate) update.mutate({ data: { enabled, intervalMinutes: iv } }); }} data-testid="button-save-schedule" className="w-full rounded-md bg-accent px-3 py-2 text-[13px] font-semibold text-accent-foreground disabled:opacity-40">{update.isPending ? "Saving" : "Save schedule"}</button>
                </fieldset>
                {summary.data?.nextScanAt && <div className="text-[12px] text-muted-foreground">Next scan {timeAgo(summary.data.nextScanAt)}</div>}
              </div>
            )}
          </Panel>
          {offline ? (
            <Panel kicker="Delivery" title="Alerts outside the app" testId="panel-notifications">
              <OfflineNotice what="Notification settings" />
            </Panel>
          ) : <NotificationPanel />}
          <Panel kicker="History" title="Scan runs">
            {offline ? <OfflineNotice what="Scan history" /> : runs.isLoading ? <SkeletonRows rows={4} /> : runs.isError ? <ErrorState message={errMsg(runs.error)} onRetry={() => runs.refetch()} /> : !runs.data?.length ? (
              <EmptyState icon={Radar} title="No scans yet">Run the first scan to establish a baseline.</EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {runs.data.map((r) => (
                  <li key={r.id} className="py-2 text-[12.5px]" data-testid={"scan-run-" + r.id}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2"><Dot tone={r.status === "completed" ? "pass" : r.status === "failed" ? "fail" : "info"} pulse={r.status === "running"} /><span className="font-mono">#{r.id}</span><span className="text-muted-foreground">{timeAgo(r.startedAt)}</span></span>
                      <Pill tone={r.status === "completed" ? "pass" : r.status === "failed" ? "fail" : "info"}>{r.status}</Pill>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-muted-foreground">{r.addressesChecked} addresses &middot; {r.alertsRaised} alerts{r.sourcesUsed?.length ? " \u00b7 " + r.sourcesUsed.join(", ") : ""}</div>
                    {r.error && <div className="text-[11.5px] text-fail">{r.error}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
