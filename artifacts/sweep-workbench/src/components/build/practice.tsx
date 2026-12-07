import { useState } from "react";
import { useLocation } from "wouter";
import { FileSearch, Lightbulb, Loader2 } from "lucide-react";
import type { StepLesson as Lesson } from "@/content/practice";
import { formatBtc, getPracticeKeys, parsePrivateKey, type PracticeKey } from "@workspace/btc-core";
import { Banner, CopyButton, Panel, Pill } from "@/components/kit";
import { cn } from "@/lib/utils";

export const DECODE_PREFILL_KEY = "pswb.decode.prefill";
export const DECODE_FROM_PRACTICE_KEY = "pswb.decode.fromPractice";

const TYPE_LABEL: Record<string, string> = {
  "p2pkh-compressed": "Legacy 1… (compressed)",
  "p2pkh-uncompressed": "Legacy 1… (uncompressed)",
  "p2wpkh": "Native SegWit bc1q",
  "p2sh-p2wpkh": "Nested SegWit 3…",
  "p2tr": "Taproot bc1p",
};

/** The 10 practice keys to choose from. */
export function PracticePicker({ selectedId, onLoaded }: {
  selectedId: number | null;
  onLoaded: (p: PracticeKey, privateKeyHex: string) => void;
}) {
  const keys = getPracticeKeys();
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const use = async (p: PracticeKey) => {
    setBusy(p.id);
    setErr(null);
    try {
      // Goes through the same parser as a pasted key, so the format is really decoded.
      const r = await parsePrivateKey(p.value, { format: p.format, bip38Passphrase: p.passphrase });
      const it = r.interpretations[r.recommendedIndex ?? 0];
      if (!it || it.checks.some((c) => c.status === "fail")) throw new Error(r.errors.join("; ") || "Practice key did not parse");
      onLoaded(p, it.key.privateKeyHex);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel accent="green" kicker="Choose one" title="Practice keys" testId="panel-practice">
      <div className="space-y-3">
        <Banner tone="warn" title="Practice only">These keys are public and their coins do not exist. A practice transaction is correctly signed but every node will reject it. Never send real bitcoin to a practice address.</Banner>
        <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {keys.map((p) => {
            const total = p.coins.reduce((s, c) => s + BigInt(c.valueSats), 0n);
            const sel = selectedId === p.id;
            return (
              <div key={p.id} data-testid={"practice-key-" + p.id}
                className={cn("flex flex-col rounded-md border-2 bg-card p-3 transition-colors", sel ? "border-pass shadow-[0_0_0_3px_hsl(var(--pass)/0.18)]" : "border-border")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-display text-[14.5px] font-bold leading-snug"><span className="mr-1.5 font-mono text-[12px] text-pass">#{p.id}</span>{p.title}</div>
                  {sel && <Pill tone="pass">loaded</Pill>}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1"><Pill tone="info">{p.formatLabel}</Pill><Pill tone="neutral">{TYPE_LABEL[p.addressType]}</Pill></div>
                <div className="mt-2 flex items-start gap-1.5">
                  <div className="line-clamp-3 min-w-0 flex-1 break-all rounded bg-muted px-2 py-1 font-mono text-[11.5px]" title={p.value}>{p.value}</div>
                  <CopyButton value={p.value} testId={"copy-practice-" + p.id} />
                </div>
                {p.passphrase && <div className="mt-1 text-[12px]">Passphrase: <span className="font-mono font-semibold">{p.passphrase}</span></div>}
                <div className="mt-1.5 text-[12px] text-foreground/75">{p.lesson}</div>
                <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
                  <span className="font-mono text-[12px]">{p.coins.length} coin{p.coins.length > 1 ? "s" : ""} &middot; {formatBtc(total)} BTC</span>
                  <button type="button" onClick={() => use(p)} disabled={busy !== null} data-testid={"button-use-practice-" + p.id}
                    className="inline-flex items-center gap-1.5 rounded-md bg-pass px-3 py-1.5 text-[12.5px] font-semibold text-on-status disabled:opacity-50">
                    {busy === p.id && <Loader2 className="size-3.5 animate-spin" />}{sel ? "Reload" : "Use this key"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {err && <Banner tone="fail" title="Could not load practice key">{err}</Banner>}
        <div className="text-[12.5px] text-foreground/75">Choosing a key fills in step 1 (key), step 2 (its practice coin) and step 3 (a practice destination). Pick a fee in step 4, then build and sign in step 6. You can change any field to see what happens.</div>
      </div>
    </Panel>
  );
}

/** Replaces the broadcast step when the transaction spends practice coins. */
export function PracticeExport({ hex, txid }: { hex: string; txid: string }) {
  const [, navigate] = useLocation();
  return (
    <div className="space-y-3" data-testid="practice-export">
      <Banner tone="info" title="Practice transaction: not broadcast">Broadcasting is switched off because these coins don't exist. Copy the hex, or open it in the Decoder to check it byte by byte on its own.</Banner>
      <div className="flex items-center gap-2 font-mono text-[12px]"><span className="w-12 text-muted-foreground">txid</span><span className="min-w-0 flex-1 break-all">{txid}</span></div>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={hex} label="Copy raw hex" testId="button-copy-practice-hex" className="px-3 py-2 text-[12px]" />
        <button type="button" data-testid="button-open-decoder"
          onClick={() => { try { sessionStorage.setItem(DECODE_PREFILL_KEY, hex); sessionStorage.setItem(DECODE_FROM_PRACTICE_KEY, "1"); } catch { /* storage blocked */ } navigate("/decode"); }}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-[13px] font-semibold text-primary-foreground">
          <FileSearch className="size-4" />Open in Decoder
        </button>
      </div>
    </div>
  );
}

/** Plain-language explanation shown at the top of each step in the Practice section. */
export function StepLesson({ lesson }: { lesson: Lesson }) {
  return (
    <details className="group mb-4 rounded-md border-2 border-pass/40 bg-pass-bg/60 px-3 py-2" data-testid={"lesson-" + lesson.id} open>
      <summary className="flex cursor-pointer list-none items-start gap-2 text-[13px] font-semibold">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-pass" />
        <span className="flex-1">What's happening here: <span className="font-normal">{lesson.summary}</span></span>
        <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground group-open:hidden">show</span>
        <span className="hidden font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground group-open:inline">hide</span>
      </summary>
      <div className="mt-2 space-y-1.5 pl-6 text-[13px] leading-relaxed text-foreground/90">
        {lesson.detail.map((d, i) => <p key={i}>{d}</p>)}
        {lesson.tryThis && <p className="rounded bg-card px-2 py-1"><span className="font-semibold text-pass">Try this: </span>{lesson.tryThis}</p>}
      </div>
    </details>
  );
}
