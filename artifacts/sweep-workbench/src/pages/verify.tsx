import { useState } from "react";
import { useLocation } from "wouter";
import { ArrowRight, KeyRound } from "lucide-react";
import type { ParseKeyResult } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { KeyInput } from "@/components/key-input";
import { DerivedKeyView, PuzzleMatchCard } from "@/components/key-details";
import { Banner, CheckList, EmptyState, MessageList, PageHeader, Panel, Pill } from "@/components/kit";
import { cn } from "@/lib/utils";

export default function Verify() {
  const [, navigate] = useLocation();
  const { holdKey } = useWorkbench();
  const [result, setResult] = useState<ParseKeyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);

  const idx = picked ?? result?.recommendedIndex ?? (result?.interpretations.length ? 0 : null);
  const interp = result && idx !== null ? result.interpretations[idx] ?? null : null;
  const failing = interp?.checks.some((c) => c.status === "fail") ?? false;

  return (
    <div>
      <PageHeader kicker="Step zero" title="Verify the key">Prove the key is real, find which puzzle it unlocks, and see everything it derives before a single byte touches the network.</PageHeader>
      <Panel kicker="Secure input" title="Private key">
        <KeyInput showCharacterCount onResult={(r, e) => { setResult(r); setError(e); setPicked(null); }} />
      </Panel>

      <div className="mt-4 space-y-4">
        {error && <Banner tone="fail" title="Parser error">{error}</Banner>}
        {!result && !error && <EmptyState icon={KeyRound} title="Waiting for a key">Paste a key above. Ambiguous inputs (like 1010) are shown under every plausible reading.</EmptyState>}
        {result && <MessageList errors={result.errors} warnings={result.warnings} />}
        {result && result.interpretations.length === 0 && !result.errors.length && <Banner tone="fail" title="No valid interpretation">The input is not a valid private key in any supported format.</Banner>}

        {result && result.interpretations.length > 1 && (
          <Panel kicker={result.ambiguous ? "Ambiguous input" : "Interpretations"} title={result.interpretations.length + " readings of this input"}>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {result.interpretations.map((it, i) => (
                <button key={i} type="button" aria-pressed={i === idx} onClick={() => setPicked(i)} data-testid={"button-interp-" + i}
                  className={cn("rounded-md border p-3 text-left transition-colors", i === idx ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-background/60 hover:border-foreground/30")}>
                  <div className="flex items-center justify-between gap-2"><span className="text-[13px] font-semibold">{it.formatLabel}</span>{i === result.recommendedIndex && <Pill tone="pass">recommended</Pill>}</div>
                  <div className="mt-1 text-[12px] text-muted-foreground">{it.puzzleMatch ? "Opens puzzle #" + it.puzzleMatch.puzzle.number : "No puzzle match"} &middot; {it.key.bitLength} bits</div>
                </button>
              ))}
            </div>
          </Panel>
        )}

        {interp && (
          <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr]">
            <div className="space-y-4">
              <PuzzleMatchCard match={interp.puzzleMatch} />
              <Panel kicker="Integrity" title="Checks" right={<div className="flex gap-1"><Pill tone="neutral">{interp.formatLabel}</Pill>{interp.network && <Pill tone={interp.network === "mainnet" ? "info" : "warn"}>{interp.network}</Pill>}</div>}>
                <CheckList checks={interp.checks} testId="list-key-checks" />
              </Panel>
              <button type="button" disabled={failing}
                onClick={() => { holdKey(interp.key.privateKeyHex, interp.formatLabel + (interp.puzzleMatch ? " \u00b7 puzzle #" + interp.puzzleMatch.puzzle.number : "")); navigate("/build"); }}
                data-testid="button-use-key"
                className="group flex w-full items-center justify-between rounded-lg bg-primary px-5 py-4 text-left text-primary-foreground shadow-lg transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40">
                <div>
                  <div className="font-display text-[17px] font-semibold">Use this key to build a sweep</div>
                  <div className="text-[12px] opacity-85">{failing ? "Resolve failing checks first." : "Held in memory only. Wiped after inactivity."}</div>
                </div>
                <ArrowRight className="size-5 transition-transform group-hover:translate-x-1" />
              </button>
            </div>
            <Panel kicker="Derivation" title="Everything this key controls"><DerivedKeyView k={interp.key} /></Panel>
          </div>
        )}
      </div>
    </div>
  );
}
