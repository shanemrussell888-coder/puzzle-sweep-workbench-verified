import { ShieldAlert } from "lucide-react";
import { assessFrontRunRisk } from "@workspace/btc-core";
import { attempt } from "@/lib/safe";
import { Banner, Pill, riskTone } from "@/components/kit";
import { cn } from "@/lib/utils";

export function FrontRunPanel({ bits }: { bits: number }) {
  const r = attempt(() => assessFrontRunRisk(bits));
  if (!r.value) return <Banner tone="warn" title="Risk model unavailable">{r.error}</Banner>;
  const a = r.value;
  const tone = riskTone(a.level);
  const levels = ["low", "moderate", "high", "extreme"] as const;
  return (
    <div className="space-y-3" data-testid="panel-frontrun">
      <div className="flex flex-wrap items-center gap-4">
        <div className={cn("grid size-14 place-items-center rounded-md border", { pass: "border-pass/40 bg-pass-bg text-pass", fail: "border-fail/40 bg-fail-bg text-fail", warn: "border-warn/40 bg-warn-bg text-warn", info: "border-info/40 bg-info-bg text-info", neutral: "border-border bg-muted" }[tone])}>
          <ShieldAlert className="size-7" />
        </div>
        <div>
          <div className="flex items-center gap-2"><Pill tone={tone} testId="text-risk-level">{a.level} risk</Pill><span className="font-mono text-[12px] text-muted-foreground">{a.bits}-bit key</span></div>
          <div className="mt-1 font-display text-lg font-semibold">Pubkey-to-key crack time: <span data-testid="text-crack-time">{a.humanTime}</span></div>
          <div className="font-mono text-[11.5px] text-muted-foreground">2^{a.expectedOpsLog2.toFixed(1)} ops at {a.attackerOpsPerSec.toExponential(1)} ops/s</div>
        </div>
      </div>
      <div className="flex gap-1">
        {levels.map((l) => (
          <div key={l} className={cn("h-1.5 flex-1 rounded-full", levels.indexOf(l) <= levels.indexOf(a.level) ? { low: "bg-pass", moderate: "bg-info", high: "bg-warn", extreme: "bg-fail" }[a.level] : "bg-muted")} />
        ))}
      </div>
      <p className="text-[13px]">{a.summary}</p>
      <ol className="space-y-1.5">
        {a.recommendations.map((rec, i) => (
          <li key={i} className="flex gap-2 text-[13px]"><span className="font-mono text-[11px] text-primary">{String(i + 1).padStart(2, "0")}</span><span>{rec}</span></li>
        ))}
      </ol>
    </div>
  );
}
