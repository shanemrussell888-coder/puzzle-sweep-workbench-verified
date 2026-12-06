import { Link, useParams } from "wouter";
import { ArrowLeft, History } from "lucide-react";
import { useGetPuzzle, getGetPuzzleQueryKey } from "@workspace/api-client-react";
import { getPuzzle } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { fromEmbedded } from "@/lib/puzzle-rows";
import { attempt, timeAgo } from "@/lib/safe";
import { btcOf } from "@/components/address-report";
import { FrontRunPanel } from "@/components/front-run-panel";
import { DataRow, EmptyState, ErrorState, PageHeader, Panel, Pill, SkeletonRows, errMsg, riskTone } from "@/components/kit";

export default function PuzzleDetail() {
  const params = useParams<{ number: string }>();
  const n = Number(params.number);
  const valid = Number.isInteger(n) && n >= 1 && n <= 160;
  const { offline } = useWorkbench();
  const q = useGetPuzzle(n, { query: { enabled: valid && !offline, queryKey: getGetPuzzleQueryKey(n) } });
  const embedded = valid ? attempt(() => getPuzzle(n)).value : null;
  const p = q.data?.puzzle ?? (embedded ? fromEmbedded(embedded) : null);

  if (!valid) return <EmptyState icon={History} title="No such puzzle" action={<Link href="/puzzles" className="text-primary underline">Back to puzzles</Link>}>Puzzles are numbered 1 to 160.</EmptyState>;

  return (
    <div>
      <Link href="/puzzles" className="mb-3 inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground" data-testid="link-back-puzzles"><ArrowLeft className="size-3.5" />All puzzles</Link>
      <PageHeader kicker={"Puzzle " + n + " \u00b7 " + n + "-bit key"} title={"Puzzle #" + n} right={p && <div className="flex gap-1.5"><Pill tone={p.solved ? "neutral" : "info"}>{p.solved ? "solved" : "unsolved"}</Pill><Pill tone={riskTone(p.riskLevel)}>{p.riskLevel}</Pill></div>} />
      {!offline && q.isLoading && !p ? <SkeletonRows rows={6} /> : !offline && q.isError && !p ? <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} /> : !p ? (
        <EmptyState icon={History} title="Puzzle not in dataset">No data for this puzzle in the embedded dataset.</EmptyState>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
          <div className="space-y-4">
            <Panel kicker="Identity" title="Address & range">
              <DataRow label="Address" value={p.address} testId="text-puzzle-address" />
              <DataRow label="Range start" value={p.rangeStartHex} hint="2^(bits-1)" />
              <DataRow label="Range end" value={p.rangeEndHex} hint="2^bits - 1" />
              <DataRow label="Reward" value={p.rewardBtc + " BTC"} mono={false} />
              <DataRow label="Current balance" value={btcOf(p.balanceSats) + " BTC"} />
              {p.publicKeyHex && <DataRow label="Exposed public key" value={p.publicKeyHex} hint="Visible on-chain" />}
              {p.privateKeyHex && <DataRow label="Published private key" value={p.privateKeyHex} secret hint="Publicly known" />}
              {p.lastActivityAt && <DataRow label="Last activity" value={timeAgo(p.lastActivityAt)} mono={false} />}
            </Panel>
            <Panel kicker="History" title="Event log">
              {offline ? <div className="text-[13px] text-muted-foreground">Event history needs online mode.</div> : q.isLoading ? <SkeletonRows rows={3} /> : !q.data?.events.length ? (
                <EmptyState icon={History} title="No events recorded">The monitor has not observed activity on this address yet.</EmptyState>
              ) : (
                <ol className="relative space-y-3 border-l border-border pl-4">
                  {q.data.events.map((e) => (
                    <li key={e.id} className="relative" data-testid={"event-" + e.id}>
                      <span className={"absolute -left-[21px] top-1 size-2.5 rounded-full " + (e.severity === "critical" ? "bg-fail" : e.severity === "warning" ? "bg-warn" : "bg-info")} />
                      <div className="flex flex-wrap items-center gap-2 text-[12px]"><span className="font-mono uppercase text-muted-foreground">{e.kind}</span><span className="text-muted-foreground">{new Date(e.createdAt).toLocaleString()}</span></div>
                      <div className="text-[13px]">{e.message}</div>
                      {e.txid && <div className="break-all font-mono text-[11.5px] text-muted-foreground">{e.txid}</div>}
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          </div>
          <Panel kicker="Front-running" title="If you broadcast publicly"><FrontRunPanel bits={p.bits} /></Panel>
        </div>
      )}
    </div>
  );
}
