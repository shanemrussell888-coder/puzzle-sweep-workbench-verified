import { useState } from "react";
import { Download, ExternalLink, Radio, ShieldCheck } from "lucide-react";
import { useBroadcastTransaction, useGetTransactionStatus, getGetTransactionStatusQueryKey } from "@workspace/api-client-react";
import type { BroadcastInputTargetsItem } from "@workspace/api-client-react";
import { useWorkbench } from "@/context/workbench";
import { Checkbox } from "@/components/ui/checkbox";
import { Banner, CopyButton, Dot, Pill, errMsg } from "@/components/kit";
import { downloadText, timeAgo } from "@/lib/safe";
import { cn } from "@/lib/utils";

const TARGETS: { id: BroadcastInputTargetsItem; label: string }[] = [
  { id: "mempool", label: "mempool.space" },
  { id: "blockstream", label: "Blockstream" },
  { id: "blockcypher", label: "BlockCypher" },
];

export function HexExport({ hex, txid }: { hex: string; txid: string }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <CopyButton value={hex} label="Copy signed hex" testId="button-copy-signed-hex" className="px-3 py-2 text-[11.5px]" />
        <button type="button" onClick={() => downloadText("signed-tx-" + txid.slice(0, 12) + ".txt", hex + "\n")} data-testid="button-download-hex" className="inline-flex items-center gap-1 rounded border border-border bg-background/70 px-3 py-2 font-mono text-[11.5px] uppercase tracking-wide text-muted-foreground hover:text-foreground"><Download className="size-3" />Download .txt</button>
      </div>
      <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-[hsl(214_42%_12%)] p-3 font-mono text-[12px] text-[hsl(40_30%_92%)]" data-testid="text-signed-hex">{hex}</pre>
    </div>
  );
}

function StatusTracker({ txid }: { txid: string }) {
  const q = useGetTransactionStatus(txid, { query: { enabled: !!txid, queryKey: getGetTransactionStatusQueryKey(txid), refetchInterval: 15000 } });
  const st = q.data?.state;
  const tone = st === "confirmed" ? "pass" : st === "mempool" ? "info" : st === "not_found" ? "warn" : "neutral";
  return (
    <div className="rounded-md border border-border bg-background/60 p-3" data-testid="panel-tx-status">
      <div className="flex flex-wrap items-center gap-2">
        <Dot tone={tone} pulse={st !== "confirmed"} />
        <span className="font-display text-[15px] font-semibold" data-testid="text-tx-state">{st === "confirmed" ? "Confirmed" + (q.data?.confirmations ? " (" + q.data.confirmations + ")" : "") : st === "mempool" ? "In mempool, waiting for a block" : st === "not_found" ? "Not seen by sources yet" : q.isError ? "Status check failed" : "Checking"}</span>
        <span className="ml-auto text-[11.5px] text-muted-foreground">polling every 15s{q.data ? " \u00b7 " + timeAgo(q.data.checkedAt) : ""}</span>
      </div>
      {q.data && (
        <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
          {q.data.sources.map((s) => <span key={s.source} className="inline-flex items-center gap-1.5"><Dot tone={s.state === "confirmed" ? "pass" : s.state === "mempool" ? "info" : s.ok ? "warn" : "fail"} />{s.label}: {s.state}{s.blockHeight ? " @" + s.blockHeight : ""}</span>)}
        </div>
      )}
      {q.isError && <div className="mt-1 text-[12px] text-fail">{errMsg(q.error)}</div>}
    </div>
  );
}

export function BroadcastPanel({ hex, txid }: { hex: string; txid: string }) {
  const { offline } = useWorkbench();
  const [mode, setMode] = useState<"private" | "public">("private");
  const [ack, setAck] = useState(false);
  const [targets, setTargets] = useState<BroadcastInputTargetsItem[]>(["mempool", "blockstream"]);
  const [tracking, setTracking] = useState<string | null>(null);
  const bc = useBroadcastTransaction();

  if (offline) {
    return (
      <div className="space-y-3">
        <Banner tone="info" title="Offline: move the signed transaction to an online machine">Copy the hex, or save it as a .txt file, then submit it from a connected device (preferably privately to a mining pool). The hex contains no private key, but it does reveal your public key once broadcast.</Banner>
        <HexExport hex={hex} txid={txid} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" onClick={() => setMode("private")} data-testid="button-mode-private" className={cn("rounded-md border-2 p-3 text-left transition-colors", mode === "private" ? "border-pass bg-pass-bg" : "border-border")}>
          <div className="flex items-center gap-2 font-display font-semibold"><ShieldCheck className="size-4 text-pass" />Private submission <Pill tone="pass">recommended</Pill></div>
          <div className="mt-1 text-[12.5px] text-muted-foreground">Send directly to a mining pool. Your public key never reaches the public mempool where bots watch.</div>
        </button>
        <button type="button" onClick={() => setMode("public")} data-testid="button-mode-public" className={cn("rounded-md border-2 p-3 text-left transition-colors", mode === "public" ? "border-fail bg-fail-bg" : "border-border")}>
          <div className="flex items-center gap-2 font-display font-semibold"><Radio className="size-4 text-fail" />Public broadcast <Pill tone="fail">risky</Pill></div>
          <div className="mt-1 text-[12.5px] text-muted-foreground">Anyone can read your public key and race to replace your transaction.</div>
        </button>
      </div>

      {mode === "private" ? (
        <div className="space-y-3">
          <ol className="space-y-1.5 text-[13px]">
            <li><span className="mr-2 font-mono text-primary">01</span>Copy the signed hex below.</li>
            <li><span className="mr-2 font-mono text-primary">02</span>Open MARA Slipstream and paste it for direct, non-public inclusion.</li>
            <li><span className="mr-2 font-mono text-primary">03</span>Paste the txid into a block explorer only after it confirms.</li>
          </ol>
          <a href="https://slipstream.mara.com/" target="_blank" rel="noreferrer noopener" data-testid="link-slipstream" className="inline-flex items-center gap-2 rounded-md bg-pass px-4 py-2 font-display text-[13.5px] font-semibold text-white">Open MARA Slipstream<ExternalLink className="size-4" /></a>
          <HexExport hex={hex} txid={txid} />
          <button type="button" onClick={() => setTracking(txid)} data-testid="button-track-private" className="text-[12.5px] text-info underline underline-offset-2">I submitted it privately &mdash; track this txid</button>
        </div>
      ) : (
        <div className="space-y-3">
          <Banner tone="fail" title="Public mempool exposure">Broadcasting reveals the public key for this address. For low-bit puzzles, bots can derive the private key in seconds and replace your transaction with a higher fee.</Banner>
          <div className="flex flex-wrap gap-2">
            {TARGETS.map((t) => {
              const on = targets.includes(t.id);
              return (
                <label key={t.id} className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-[13px]", on ? "border-info bg-info-bg" : "border-border")} data-testid={"target-" + t.id}>
                  <Checkbox checked={on} onCheckedChange={(v) => setTargets((ts) => (v === true ? [...ts, t.id] : ts.filter((x) => x !== t.id)))} />{t.label}
                </label>
              );
            })}
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-fail/40 bg-fail-bg/60 p-3 text-[13px]">
            <Checkbox checked={ack} onCheckedChange={(v) => setAck(v === true)} data-testid="checkbox-ack-public" className="mt-0.5" />
            <span>I understand that public broadcast exposes my public key to front-running bots and that I may lose these funds.</span>
          </label>
          <button type="button" disabled={!ack || targets.length === 0 || bc.isPending}
            onClick={() => bc.mutate({ data: { hex, targets, acknowledgePublicMempoolRisk: true } }, { onSuccess: (r) => { if (r.anyAccepted) setTracking(r.txid); } })}
            data-testid="button-broadcast" className="rounded-md bg-fail px-5 py-2.5 font-display text-[14px] font-semibold text-white disabled:opacity-40">
            {bc.isPending ? "Broadcasting" : "Broadcast publicly to " + targets.length + " endpoint" + (targets.length === 1 ? "" : "s")}
          </button>
          {bc.isError && <Banner tone="fail" title="Broadcast request failed">{errMsg(bc.error)}</Banner>}
          {bc.data && (
            <div className="space-y-1.5" data-testid="list-broadcast-results">
              {bc.data.results.map((r) => (
                <div key={r.target} className={cn("flex flex-wrap items-center gap-2 rounded border px-3 py-1.5 text-[12.5px]", r.ok ? "border-pass/40 bg-pass-bg" : "border-fail/40 bg-fail-bg")}>
                  <Dot tone={r.ok ? "pass" : "fail"} /><span className="font-semibold">{r.label}</span><span className="text-muted-foreground">{r.ok ? "accepted" : r.error}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {tracking && <StatusTracker txid={tracking} />}
    </div>
  );
}
