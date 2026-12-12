import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Cpu, Terminal, Compass, Layers, Wrench, ShieldAlert, ArrowRight, RotateCcw, CircleAlert, TriangleAlert, CircleCheck } from "lucide-react";
import { PUZZLES, suggestedKangarooDpBits, validateBsgsPublicKeys, validateKangarooPublicKeys, type BsgsDiagnostic, type BsgsFixAction, type PuzzleInfo } from "@workspace/btc-core";
import {
  ALGORITHM_COMPARISON,
  DP_GUIDANCE,
  KEYHUNT_STEPS,
  KANGAROO_STEPS,
  OTHER_TOOLS,
  POST_FIND_CHECKLIST,
  type CommandStep,
} from "@/content/hunting";
import { Banner, CopyButton, DataRow, PageHeader, Panel, Pill, type Accent } from "@/components/kit";
import { cn } from "@/lib/utils";

type HuntTab = "overview" | "keyhunt" | "kangaroo" | "tools" | "builder";

const TABS: { id: HuntTab; label: string; icon: typeof Compass; activeClass: string; testId: string }[] = [
  { id: "overview", label: "Overview & strategy", icon: Compass, activeClass: "bg-info text-on-status", testId: "tab-hunt-overview" },
  { id: "keyhunt", label: "KeyHunt tutorial", icon: Terminal, activeClass: "bg-primary text-primary-foreground", testId: "tab-hunt-keyhunt" },
  { id: "kangaroo", label: "Kangaroo tutorial", icon: Cpu, activeClass: "bg-emerald-600 text-white", testId: "tab-hunt-kangaroo" },
  { id: "tools", label: "Other tools & pools", icon: Layers, activeClass: "bg-indigo-600 text-white", testId: "tab-hunt-tools" },
  { id: "builder", label: "Command builder", icon: Wrench, activeClass: "bg-purple-600 text-white", testId: "tab-hunt-builder" },
];

const QUICK_PUZZLES = [
  { number: 40, tag: "Solved test (40-bit, pubkey)" },
  { number: 65, tag: "Solved test (65-bit, pubkey)" },
  { number: 71, tag: "Unsolved (71-bit, Hash160 only)" },
  { number: 135, tag: "Unsolved (135-bit, exposed pubkey)" },
];

function trimHexRange(hex64: string): string {
  return hex64.replace(/^0+/, "") || "0";
}

export default function Hunting() {
  const [tab, setTab] = useState<HuntTab>("overview");

  return (
    <div className="space-y-5">
      <PageHeader kicker="Key hunting guide" title="Private key hunting & tutorials">
        Practical field manual for Bitcoin puzzle solvers: when to use brute-force vs. Pollard&apos;s Kangaroo or BSGS, step-by-step tutorials for KeyHunt and Kangaroo, GPU tools, and a puzzle command builder. All calculations stay in your browser.
      </PageHeader>

      <div className="flex flex-wrap gap-1 rounded-md border border-border bg-muted/40 p-1" role="tablist" aria-label="Key hunting sections">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={t.testId}
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex flex-1 min-w-[140px] items-center justify-center gap-1.5 rounded px-3 py-2 text-[13px] font-semibold transition-colors",
                active ? t.activeClass : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "overview" && <OverviewTab onJump={setTab} />}
      {tab === "keyhunt" && <TutorialTab accent="orange" kicker="KeyHunt (albertobsd/keyhunt)" title="CPU BSGS, Address, RMD160 & XPOINT solver" intro="KeyHunt is one of the most versatile open-source solvers for Bitcoin puzzle ranges. Use BSGS or XPOINT mode when a puzzle has an exposed public key, and Address/RMD160 mode for Hash160-only targets." steps={KEYHUNT_STEPS} />}
      {tab === "kangaroo" && <KangarooTab />}
      {tab === "tools" && <OtherToolsTab />}
      {tab === "builder" && <CommandBuilderTab />}
    </div>
  );
}

function CodeBlock({ title, code, testId }: { title?: string; code: string; testId?: string }) {
  return (
    <div className="overflow-hidden rounded-md border border-border bg-background/80">
      {title && (
        <div className="flex items-center justify-between border-b border-border bg-muted/50 px-3 py-1.5">
          <span className="font-mono text-[11px] font-semibold text-muted-foreground">{title}</span>
          <CopyButton value={code} />
        </div>
      )}
      <div className="flex items-start gap-2 p-3">
        <pre className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[12px] leading-relaxed text-foreground" data-testid={testId}>{code}</pre>
        {!title && <CopyButton value={code} />}
      </div>
    </div>
  );
}

function StepCard({ step, accent }: { step: CommandStep; accent: Accent }) {
  return (
    <Panel accent={accent} title={step.title}>
      <div className="space-y-3 text-[13.5px] leading-relaxed">
        <p className="text-foreground/90">{step.summary}</p>
        {step.fileContent && (
          <CodeBlock title={`File: ${step.fileContent.filename}`} code={step.fileContent.content} />
        )}
        {step.command && (
          <CodeBlock title="Command" code={step.command} />
        )}
        <ul className="space-y-1.5 text-[13px] text-foreground/85">
          {step.notes.map((n, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[8px] size-1.5 shrink-0 rounded-full bg-primary" />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

function OverviewTab({ onJump }: { onJump: (t: HuntTab) => void }) {
  const unsolvedExposed = useMemo(() => PUZZLES.filter((p) => !p.solved && !!p.publicKeyHex), []);
  const easiestHashOnly = useMemo(() => PUZZLES.find((p) => !p.solved && !p.publicKeyHex), []);

  return (
    <div className="space-y-5">
      <Panel accent="blue" kicker="Start here" title="Two completely different puzzle classes">
        <div className="space-y-3 text-[13.5px] leading-relaxed">
          <p>
            Every Bitcoin puzzle key sits inside a known bit range <span className="font-mono">[2^(n-1), 2^n - 1]</span>. Before downloading a solver or renting GPUs, check whether the puzzle&apos;s <strong>public key</strong> has been exposed on-chain — that single fact determines whether the search takes <span className="font-mono">O(N)</span> brute-force or <span className="font-mono">O(√N)</span> elliptic-curve math.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-md border border-border bg-background/60 p-3.5 space-y-2">
              <div className="flex items-center gap-2">
                <Pill tone="warn">Hash160 only · O(N)</Pill>
                {easiestHashOnly && <span className="font-mono text-[11.5px] text-muted-foreground">e.g. Puzzle #{easiestHashOnly.number}</span>}
              </div>
              <p className="text-[13px]">
                The address has never spent coins, so only its 20-byte HASH160 (<span className="font-mono">1…</span> address) is public. Square-root algorithms like Kangaroo and BSGS <strong>cannot</strong> work here — you must hash every candidate key on GPUs using <strong>cuBitCrack</strong>, <strong>BitCrackRandomiser</strong>, or <strong>KeyHunt address mode</strong>.
              </p>
            </div>
            <div className="rounded-md border border-border bg-background/60 p-3.5 space-y-2">
              <div className="flex items-center gap-2">
                <Pill tone="pass">Exposed pubkey · O(√N)</Pill>
                <span className="font-mono text-[11.5px] text-muted-foreground">{unsolvedExposed.length} unsolved</span>
              </div>
              <p className="text-[13px]">
                An outgoing transaction revealed the 33-byte compressed public key (puzzles {unsolvedExposed.slice(0, 6).map((p) => `#${p.number}`).join(", ")}). This unlocks <strong>Pollard&apos;s Kangaroo</strong> and <strong>KeyHunt BSGS / XPOINT</strong>, cutting a 135-bit search from <span className="font-mono">2^134</span> down to <span className="font-mono">~2^68</span> operations.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={() => onJump("keyhunt")} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-[12.5px] font-semibold hover:bg-muted">
              Open KeyHunt tutorial <ArrowRight className="size-3.5" />
            </button>
            <button type="button" onClick={() => onJump("kangaroo")} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-[12.5px] font-semibold hover:bg-muted">
              Open Kangaroo tutorial <ArrowRight className="size-3.5" />
            </button>
            <button type="button" onClick={() => onJump("builder")} className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:opacity-90">
              Generate commands for any puzzle <ArrowRight className="size-3.5" />
            </button>
          </div>
        </div>
      </Panel>

      <Panel accent="indigo" kicker="Comparison" title="Algorithm & tool matrix">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[680px] text-[12.5px]">
            <thead className="bg-muted/70 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left">Method</th>
                <th className="px-3 py-2 text-left">Required target</th>
                <th className="px-3 py-2 text-left">Complexity</th>
                <th className="px-3 py-2 text-left">Memory</th>
                <th className="px-3 py-2 text-left">Best for</th>
                <th className="px-3 py-2 text-left">Main tools</th>
              </tr>
            </thead>
            <tbody>
              {ALGORITHM_COMPARISON.map((row) => (
                <tr key={row.method} className="border-t border-border align-top">
                  <td className="px-3 py-2.5 font-semibold">{row.method}</td>
                  <td className="px-3 py-2.5">{row.targetNeeded}</td>
                  <td className="px-3 py-2.5 font-mono text-[11.5px]">{row.complexity}</td>
                  <td className="px-3 py-2.5">{row.memory}</td>
                  <td className="px-3 py-2.5">{row.bestFor}</td>
                  <td className="px-3 py-2.5 font-mono text-[11.5px]">{row.tools}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel accent="amber" kicker="Operational security" title="What to do the moment a key is found">
        <div className="space-y-3 text-[13.5px] leading-relaxed">
          <Banner tone="warn" title="Never broadcast a puzzle sweep to the public mempool">
            Automated bots watch the Bitcoin mempool for any spend from a puzzle address. The instant your transaction reveals the public key on a low-bit puzzle, bots can derive your key in seconds and replace your transaction with a higher fee.
          </Banner>
          <ol className="space-y-2 text-[13px]">
            {POST_FIND_CHECKLIST.map((item, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 font-mono text-[11px] font-bold text-primary">{i + 1}</span>
                <span>{item}</span>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-3 pt-1 text-[12.5px]">
            <Link href="/verify" className="font-semibold text-primary underline">Verify key (offline)</Link>
            <Link href="/build" className="font-semibold text-primary underline">Build sweep</Link>
            <Link href="/keys" className="font-semibold text-primary underline">Key Converter / XPOINT</Link>
            <Link href="/security" className="font-semibold text-primary underline">Full security &amp; front-running guide</Link>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function TutorialTab({
  accent,
  kicker,
  title,
  intro,
  steps,
}: {
  accent: Accent;
  kicker: string;
  title: string;
  intro: string;
  steps: CommandStep[];
}) {
  return (
    <div className="space-y-4">
      <Panel accent={accent} kicker={kicker} title={title}>
        <p className="text-[13.5px] leading-relaxed text-foreground/90">{intro}</p>
      </Panel>
      {steps.map((s) =>
        s.title.startsWith("3. Running BSGS") ? (
          <KeyHuntBsgsStep3 key={s.title} step={s} accent={accent} />
        ) : (
          <StepCard key={s.title} step={s} accent={accent} />
        ),
      )}
    </div>
  );
}

const DEFAULT_BSGS_PUZZLE = 135;
const DEFAULT_BSGS_PUBKEY = PUZZLES.find((p) => p.number === DEFAULT_BSGS_PUZZLE)?.publicKeyHex ?? "02145d2611c823a396ef6712ce0f712f09b9b4f3135e3e0aa3230fb9b6d08d1e16";

const DEFAULT_KANGAROO_PUZZLE = 40;
const DEFAULT_KANGAROO_PUBKEY = PUZZLES.find((p) => p.number === DEFAULT_KANGAROO_PUZZLE)?.publicKeyHex ?? "03a2efa402fd5268400c77c20e574ba86409ededee7c4020e4b9f0edbee53de0d4";

interface PubkeyStepValidationView {
  ok: boolean;
  hasErrors: boolean;
  hasWarnings: boolean;
  uniqueKeys: { compressed: string }[];
  detectedPuzzles: PuzzleInfo[];
  resolvedPuzzle: PuzzleInfo;
  diagnostics: BsgsDiagnostic[];
  fileName: string;
  fileContent: string;
  commandTitle: string;
  command: string;
}

function InteractivePubkeyStep({
  step,
  accent,
  prefix,
  panelTestId,
  defaultPuzzle,
  defaultPubkey,
  rangeLabel,
  validate,
}: {
  step: CommandStep;
  accent: Accent;
  prefix: "bsgs" | "kangaroo";
  panelTestId: string;
  defaultPuzzle: number;
  defaultPubkey: string;
  rangeLabel: string;
  validate: (rawInput: string, targetPuzzle: number) => PubkeyStepValidationView;
}) {
  const [rawInput, setRawInput] = useState(defaultPubkey);
  const [targetPuzzle, setTargetPuzzle] = useState<number>(defaultPuzzle);

  const validation = useMemo(() => validate(rawInput, targetPuzzle), [validate, rawInput, targetPuzzle]);

  const handleInputChange = (nextText: string) => {
    setRawInput(nextText);
    const probe = validate(nextText, targetPuzzle);
    if (probe.detectedPuzzles.length === 1 && probe.uniqueKeys.length > 0 && probe.detectedPuzzles[0]!.number !== targetPuzzle) {
      setTargetPuzzle(probe.detectedPuzzles[0]!.number);
    }
  };

  const applyFix = (fix: BsgsFixAction) => {
    if (fix.type === "replace_line") {
      const lines = rawInput.split(/\r?\n/);
      if (fix.line >= 1 && fix.line <= lines.length) {
        lines[fix.line - 1] = fix.value;
        handleInputChange(lines.join("\n"));
      }
      return;
    }
    if (fix.type === "deduplicate") {
      const seen = new Set<string>();
      const nextLines: string[] = [];
      for (const line of rawInput.split(/\r?\n/)) {
        const t = line.trim().toLowerCase();
        if (!t) continue;
        if (seen.has(t)) continue;
        seen.add(t);
        nextLines.push(line.trim());
      }
      setRawInput(nextLines.join("\n"));
      return;
    }
    if (fix.type === "select_puzzle") {
      setTargetPuzzle(fix.puzzleNumber);
      return;
    }
    if (fix.type === "restore_puzzle_key") {
      const p = PUZZLES.find((x) => x.number === fix.puzzleNumber);
      if (p?.publicKeyHex) {
        setTargetPuzzle(p.number);
        setRawInput(p.publicKeyHex);
      }
    }
  };

  const resetToExample = () => {
    setTargetPuzzle(defaultPuzzle);
    setRawInput(defaultPubkey);
  };

  const nonEmptyLines = rawInput.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  const isDefault = targetPuzzle === defaultPuzzle && rawInput.trim().toLowerCase() === defaultPubkey.toLowerCase();
  const errorCount = validation.diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = validation.diagnostics.filter((d) => d.severity === "warning").length;

  return (
    <Panel accent={accent} title={step.title} testId={panelTestId}>
      <div className="space-y-4 text-[13.5px] leading-relaxed">
        <p className="text-foreground/90">{step.summary}</p>

        <div className="space-y-3 rounded-md border border-border bg-muted/20 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`${prefix}-pubkey-input`} className="text-[12.5px] font-semibold">
              Example Public Key / User Desired Public Key Input
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {validation.ok && !validation.hasWarnings && (
                <Pill tone="pass" testId={`${prefix}-status-badge`}>
                  <CircleCheck className="size-3" />
                  {validation.uniqueKeys.length} valid key{validation.uniqueKeys.length === 1 ? "" : "s"} · Puzzle #{validation.resolvedPuzzle.number}
                </Pill>
              )}
              {errorCount > 0 && (
                <Pill tone="fail" testId={`${prefix}-status-badge`}>
                  <CircleAlert className="size-3" />
                  {errorCount} error{errorCount === 1 ? "" : "s"}
                </Pill>
              )}
              {errorCount === 0 && warningCount > 0 && (
                <Pill tone="warn" testId={`${prefix}-status-badge`}>
                  <TriangleAlert className="size-3" />
                  {warningCount} warning{warningCount === 1 ? "" : "s"}
                </Pill>
              )}
              {!isDefault && (
                <button
                  type="button"
                  onClick={resetToExample}
                  data-testid={`button-${prefix}-reset`}
                  className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="size-3" />
                  Reset to Puzzle #{defaultPuzzle}
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <textarea
              id={`${prefix}-pubkey-input`}
              data-testid={`input-${prefix}-pubkeys`}
              value={rawInput}
              onChange={(e) => handleInputChange(e.target.value)}
              rows={3}
              spellCheck={false}
              aria-describedby={`${prefix}-input-count`}
              placeholder="Paste one or more 66-character compressed secp256k1 public keys (02… or 03…), one per line"
              className="w-full resize-y rounded-md border-2 border-input bg-background px-3 py-2 pb-8 font-mono text-[12.5px] outline-none focus:border-primary"
            />
            <output
              id={`${prefix}-input-count`}
              data-testid={`text-${prefix}-input-count`}
              aria-live="polite"
              aria-atomic="true"
              className="pointer-events-none absolute bottom-2 right-2 rounded border border-border bg-background/95 px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-muted-foreground"
            >
              {nonEmptyLines} {nonEmptyLines === 1 ? "line" : "lines"} · {rawInput.length} chars
            </output>
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <div>
              <label htmlFor={`${prefix}-puzzle-select`} className="mb-1 block text-[12px] font-semibold">
                {rangeLabel}
              </label>
              <select
                id={`${prefix}-puzzle-select`}
                data-testid={`select-${prefix}-puzzle`}
                value={targetPuzzle}
                onChange={(e) => setTargetPuzzle(Number(e.target.value))}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[12.5px]"
              >
                {PUZZLES.map((p) => (
                  <option key={p.number} value={p.number}>
                    Puzzle #{p.number} ({p.bits}-bit{p.publicKeyHex ? " · exposed pubkey" : " · Hash160 only"}{p.solved ? " · solved" : ""})
                  </option>
                ))}
              </select>
            </div>
            {validation.resolvedPuzzle.publicKeyHex &&
              rawInput.trim().toLowerCase() !== validation.resolvedPuzzle.publicKeyHex.toLowerCase() && (
                <button
                  type="button"
                  data-testid={`button-${prefix}-load-selected`}
                  onClick={() => setRawInput(validation.resolvedPuzzle.publicKeyHex!)}
                  className="h-9 rounded-md border border-border bg-background px-3 text-[12px] font-semibold hover:bg-muted"
                >
                  Load Puzzle #{validation.resolvedPuzzle.number} key
                </button>
              )}
          </div>
          <p className="text-[11.5px] text-muted-foreground">
            Validated 100% locally in your browser against secp256k1 point math and all 160 Bitcoin puzzle keyspaces. Entering a known puzzle&apos;s exposed public key automatically syncs the target range.
          </p>
        </div>

        {validation.diagnostics.length > 0 && (
          <div
            role="alert"
            aria-live="polite"
            data-testid={`${prefix}-diagnostics-panel`}
            className="space-y-3 rounded-md border border-border bg-background/80 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Validation diagnostics ({validation.diagnostics.length})
              </span>
              <span className="text-[11.5px] text-muted-foreground">
                Review each issue and apply a suggested fix below
              </span>
            </div>
            <div className="space-y-3">
              {validation.diagnostics.map((d) => (
                <div
                  key={d.id}
                  data-testid={`${prefix}-diag-${d.code}`}
                  className={cn(
                    "rounded-md border p-3 text-[12.5px]",
                    d.severity === "error"
                      ? "border-fail/40 bg-fail-bg/70"
                      : "border-warn/40 bg-warn-bg/70",
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={d.severity === "error" ? "fail" : "warn"}>{d.severity}</Pill>
                    {d.line !== null && <Pill tone="neutral">Line {d.line}</Pill>}
                    <span className="font-semibold text-foreground">{d.title}</span>
                  </div>
                  <p className="mt-1.5 text-foreground/90">{d.summary}</p>
                  {d.explanations.length > 0 && (
                    <div className="mt-2">
                      <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Possible explanations
                      </div>
                      <ul className="mt-1 space-y-1 text-foreground/85">
                        {d.explanations.map((ex, i) => (
                          <li key={i} className="flex gap-2">
                            <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-current opacity-60" />
                            <span>{ex}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {d.solutions.length > 0 && (
                    <div className="mt-2">
                      <div className="font-mono text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Possible solutions
                      </div>
                      <ul className="mt-1 space-y-1 text-foreground/85">
                        {d.solutions.map((sol, i) => (
                          <li key={i} className="flex gap-2">
                            <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" />
                            <span>{sol}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {d.fixes.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {d.fixes.map((fix, i) => (
                        <button
                          key={i}
                          type="button"
                          data-testid={`${prefix}-fix-${d.code}-${i}`}
                          onClick={() => applyFix(fix)}
                          className="rounded border border-primary/40 bg-background px-2.5 py-1 text-[12px] font-semibold text-primary hover:bg-primary/10"
                        >
                          {fix.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {validation.uniqueKeys.length > 0 && (
          <CodeBlock
            title={`File: ${validation.fileName}`}
            code={validation.fileContent}
            testId={`${prefix}-file-preview`}
          />
        )}

        <CodeBlock
          title={validation.hasErrors ? "Command (fix errors above before running)" : validation.commandTitle}
          code={validation.command}
          testId={`${prefix}-dynamic-command`}
        />

        <ul className="space-y-1.5 text-[13px] text-foreground/85">
          {step.notes.map((n, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-[8px] size-1.5 shrink-0 rounded-full bg-primary" />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

function validateBsgsForStep(rawInput: string, targetPuzzle: number): PubkeyStepValidationView {
  const res = validateBsgsPublicKeys(rawInput, targetPuzzle);
  return {
    ok: res.ok,
    hasErrors: res.hasErrors,
    hasWarnings: res.hasWarnings,
    uniqueKeys: res.uniqueKeys,
    detectedPuzzles: res.detectedPuzzles,
    resolvedPuzzle: res.resolvedPuzzle,
    diagnostics: res.diagnostics,
    fileName: res.fileName,
    fileContent: res.fileContent,
    commandTitle: `Command (Puzzle #${res.resolvedPuzzle.number} · ${res.resolvedPuzzle.bits}-bit)`,
    command: res.command,
  };
}

function validateKangarooForStep(rawInput: string, targetPuzzle: number): PubkeyStepValidationView {
  const res = validateKangarooPublicKeys(rawInput, targetPuzzle);
  return {
    ok: res.ok,
    hasErrors: res.hasErrors,
    hasWarnings: res.hasWarnings,
    uniqueKeys: res.uniqueKeys,
    detectedPuzzles: res.detectedPuzzles,
    resolvedPuzzle: res.resolvedPuzzle,
    diagnostics: res.diagnostics,
    fileName: res.inFileName,
    fileContent: res.inFileContent,
    commandTitle: `Command (Puzzle #${res.resolvedPuzzle.number} · ${res.resolvedPuzzle.bits}-bit · suggested -d ${res.dpBits})`,
    command: res.command,
  };
}

function KeyHuntBsgsStep3({ step, accent }: { step: CommandStep; accent: Accent }) {
  return (
    <InteractivePubkeyStep
      step={step}
      accent={accent}
      prefix="bsgs"
      panelTestId="panel-bsgs-step3"
      defaultPuzzle={DEFAULT_BSGS_PUZZLE}
      defaultPubkey={DEFAULT_BSGS_PUBKEY}
      rangeLabel="Target puzzle range (-r start:end)"
      validate={validateBsgsForStep}
    />
  );
}

function KangarooStep2({ step, accent }: { step: CommandStep; accent: Accent }) {
  return (
    <InteractivePubkeyStep
      step={step}
      accent={accent}
      prefix="kangaroo"
      panelTestId="panel-kangaroo-step2"
      defaultPuzzle={DEFAULT_KANGAROO_PUZZLE}
      defaultPubkey={DEFAULT_KANGAROO_PUBKEY}
      rangeLabel="Target puzzle range (in.txt lines 1–2 & -d DP bits)"
      validate={validateKangarooForStep}
    />
  );
}

function KangarooTab() {
  return (
    <div className="space-y-4">
      <Panel accent="green" kicker="Pollard's Kangaroo" title="How GPU Kangaroo solves exposed-pubkey puzzles">
        <div className="space-y-2.5 text-[13.5px] leading-relaxed text-foreground/90">
          <p>
            Pollard&apos;s Kangaroo launches two herds of pseudorandom elliptic-curve walks inside <span className="font-mono">[start, end]</span>: <strong>tame kangaroos</strong> (starting from known private keys) and <strong>wild kangaroos</strong> (starting from the target public key). Whenever a kangaroo lands on a <strong>Distinguished Point (DP)</strong> — a point whose X-coordinate starts or ends with <span className="font-mono">d</span> zero bits — it records that point.
          </p>
          <p>
            The moment a tame kangaroo and a wild kangaroo hit the same Distinguished Point, their paths have collided and subtracting their traveled distances immediately reveals the exact private key in roughly <span className="font-mono">2.08 × √(end − start)</span> operations.
          </p>
        </div>
      </Panel>

      {KANGAROO_STEPS.map((s) =>
        s.title.startsWith("2. Create the Kangaroo input file") ? (
          <KangarooStep2 key={s.title} step={s} accent="green" />
        ) : (
          <StepCard key={s.title} step={s} accent="green" />
        ),
      )}

      <Panel accent="slate" kicker="Tuning reference" title="Choosing Distinguished Point bits (-d)">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[560px] text-[12.5px]">
            <thead className="bg-muted/70 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left">Puzzle size</th>
                <th className="px-3 py-2 text-left">Expected Kangaroo ops</th>
                <th className="px-3 py-2 text-left">Suggested -d</th>
                <th className="px-3 py-2 text-left">Why</th>
              </tr>
            </thead>
            <tbody>
              {DP_GUIDANCE.map((row) => (
                <tr key={row.bits} className="border-t border-border align-top">
                  <td className="px-3 py-2 font-semibold">{row.bits}</td>
                  <td className="px-3 py-2 font-mono text-[11.5px]">{row.expectedOps}</td>
                  <td className="px-3 py-2 font-mono text-[11.5px] text-emerald-500">{row.suggestedDp}</td>
                  <td className="px-3 py-2">{row.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function OtherToolsTab() {
  return (
    <div className="space-y-4">
      <Panel accent="indigo" kicker="Ecosystem" title="GPU Hash160 scanners, Kangaroo forks & distributed pools">
        <p className="text-[13.5px] leading-relaxed text-foreground/90">
          Beyond KeyHunt and JeanLucPons/Kangaroo, most puzzle hunters use CUDA/OpenCL scanners for Hash160-only ranges and newer CUDA Kangaroo kernels for modern RTX GPUs. Always verify binaries from official source repositories before running them.
        </p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        {OTHER_TOOLS.map((tool) => (
          <Panel key={tool.name} accent={tool.accent} kicker={tool.role} title={tool.name}>
            <div className="space-y-3 text-[13px] leading-relaxed">
              <p className="text-foreground/90">{tool.summary}</p>
              <CodeBlock title="Example" code={tool.example} />
              <ul className="space-y-1.5 text-foreground/85">
                {tool.bullets.map((b, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[8px] size-1.5 shrink-0 rounded-full bg-primary" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        ))}
      </div>

      <Banner tone="info" title="Hardware & probability reality check">
        A single RTX 4090 scans roughly 2–4 billion Hash160 keys/sec (~2^31–2^32 keys/sec) on cuBitCrack, and roughly 4–8 billion Kangaroo ops/sec (~2^32–2^33 ops/sec) on optimized CUDA Kangaroo. Treat solo hunting on unsolved 71-bit or 135-bit puzzles as long-odds computational research, and always test your pipeline on a solved puzzle (#40 or #65) first.
      </Banner>
    </div>
  );
}

function CommandBuilderTab() {
  const [puzzleNumber, setPuzzleNumber] = useState<number>(135);
  const [threads, setThreads] = useState<number>(8);
  const [kFactor, setKFactor] = useState<number>(256);

  const puzzle = useMemo(() => PUZZLES.find((p) => p.number === puzzleNumber) ?? PUZZLES[0]!, [puzzleNumber]);
  const startHex = trimHexRange(puzzle.rangeStartHex);
  const endHex = trimHexRange(puzzle.rangeEndHex);
  const dpBits = suggestedKangarooDpBits(puzzle.bits);
  const hasPubkey = !!puzzle.publicKeyHex;
  const xpointHex = puzzle.publicKeyHex ? puzzle.publicKeyHex.slice(2) : null;

  const keyhuntBsgsCmd = `./keyhunt -m bsgs -f p${puzzle.number}_pub.txt -r ${startHex}:${endHex} -k ${kFactor} -t ${threads} -R -s 10`;
  const keyhuntXpointCmd = `./keyhunt -m xpoint -f p${puzzle.number}_xpoint.txt -r ${startHex}:${endHex} -t ${threads} -R -s 10`;
  const keyhuntAddrCmd = `./keyhunt -m address -f p${puzzle.number}_addr.txt -r ${startHex}:${endHex} -t ${threads} -R -s 10`;
  const kangarooInFile = hasPubkey ? `${startHex}\n${endHex}\n${puzzle.publicKeyHex}` : "";
  const kangarooCmd = `./kangaroo -t 0 -gpu -d ${dpBits} -w p${puzzle.number}_work.txt -wi 300 -o p${puzzle.number}_found.txt p${puzzle.number}_in.txt`;
  const bitcrackCmd = `./cuBitCrack -b 64 -t 256 -p 256 --keyspace ${startHex}:${endHex} -o p${puzzle.number}_found.txt ${puzzle.address}`;

  return (
    <div className="space-y-4">
      <Panel accent="violet" kicker="Interactive generator" title="Generate exact commands for any Bitcoin puzzle">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="text-muted-foreground">Quick presets:</span>
            {QUICK_PUZZLES.map((q) => (
              <button
                key={q.number}
                type="button"
                data-testid={`preset-puzzle-${q.number}`}
                onClick={() => setPuzzleNumber(q.number)}
                className={cn(
                  "rounded border px-2 py-1 font-semibold transition-colors",
                  puzzleNumber === q.number ? "border-purple-500 bg-purple-600 text-white" : "border-border hover:bg-muted",
                )}
              >
                #{q.number} · {q.tag}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="hunt-puzzle-select" className="block text-[12px] font-semibold mb-1">Puzzle (#1–#160)</label>
              <select
                id="hunt-puzzle-select"
                data-testid="select-hunt-puzzle"
                value={puzzleNumber}
                onChange={(e) => setPuzzleNumber(Number(e.target.value))}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[13px]"
              >
                {PUZZLES.map((p) => (
                  <option key={p.number} value={p.number}>
                    #{p.number} ({p.bits}-bit{p.publicKeyHex ? ", pubkey" : ", Hash160"}{p.solved ? ", solved" : ""})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="hunt-threads" className="block text-[12px] font-semibold mb-1">KeyHunt CPU threads (-t)</label>
              <input
                id="hunt-threads"
                type="number"
                min={1}
                max={256}
                value={threads}
                onChange={(e) => setThreads(Math.max(1, Math.min(256, Number(e.target.value) || 1)))}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[13px]"
              />
            </div>
            <div>
              <label htmlFor="hunt-kfactor" className="block text-[12px] font-semibold mb-1">KeyHunt BSGS RAM (-k)</label>
              <input
                id="hunt-kfactor"
                type="number"
                min={1}
                max={4096}
                value={kFactor}
                onChange={(e) => setKFactor(Math.max(1, Math.min(4096, Number(e.target.value) || 64)))}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[13px]"
              />
            </div>
          </div>

          <div className="space-y-1.5 rounded-md border border-border bg-background/60 p-3">
            <div className="flex flex-wrap items-center gap-2 pb-1">
              <span className="font-display text-[15px] font-bold">Puzzle #{puzzle.number}</span>
              <Pill tone="info">{puzzle.bits}-bit range</Pill>
              <Pill tone={hasPubkey ? "pass" : "warn"}>{hasPubkey ? "Public key exposed (ECDLP ready)" : "Hash160 only (brute-force only)"}</Pill>
              <Pill tone={puzzle.solved ? "neutral" : "pass"}>{puzzle.solved ? "Solved (good for testing)" : "Unsolved"}</Pill>
            </div>
            <DataRow label="Target address" value={puzzle.address} />
            <DataRow label="Hex range (-r / --keyspace)" value={`${startHex}:${endHex}`} />
            {puzzle.publicKeyHex && <DataRow label="Exposed compressed pubkey" value={puzzle.publicKeyHex} />}
            {xpointHex && <DataRow label="XPOINT (32-byte x-only)" value={xpointHex} />}
          </div>
        </div>
      </Panel>

      {hasPubkey ? (
        <>
          <Panel accent="green" kicker="Recommended for exposed pubkey" title={`Pollard's Kangaroo — Puzzle #${puzzle.number}`}>
            <div className="space-y-3">
              <CodeBlock title={`1. Save as p${puzzle.number}_in.txt`} code={kangarooInFile} testId="cmd-kangaroo-infile" />
              <CodeBlock title={`2. Run Kangaroo (suggested -d ${dpBits})`} code={kangarooCmd} testId="cmd-kangaroo-cli" />
            </div>
          </Panel>

          <Panel accent="orange" kicker="CPU BSGS / XPOINT" title={`KeyHunt — Puzzle #${puzzle.number}`}>
            <div className="space-y-3">
              <CodeBlock title={`BSGS mode (save pubkey to p${puzzle.number}_pub.txt)`} code={keyhuntBsgsCmd} testId="cmd-keyhunt-bsgs" />
              {xpointHex && (
                <CodeBlock title={`XPOINT mode (save ${xpointHex.slice(0, 14)}… to p${puzzle.number}_xpoint.txt)`} code={keyhuntXpointCmd} testId="cmd-keyhunt-xpoint" />
              )}
            </div>
          </Panel>
        </>
      ) : (
        <>
          <Banner tone="warn" title={`Puzzle #${puzzle.number} does not have an exposed public key`}>
            Kangaroo and KeyHunt BSGS require a public key and cannot run on Puzzle #{puzzle.number}. Use GPU Hash160 scanning (cuBitCrack) or KeyHunt address mode below.
          </Banner>

          <Panel accent="amber" kicker="Recommended for Hash160-only" title={`cuBitCrack (GPU) — Puzzle #${puzzle.number}`}>
            <CodeBlock title="CUDA GPU command" code={bitcrackCmd} testId="cmd-bitcrack" />
          </Panel>

          <Panel accent="orange" kicker="CPU address scan" title={`KeyHunt (-m address) — Puzzle #${puzzle.number}`}>
            <div className="space-y-3">
              <CodeBlock title={`1. Save target address to p${puzzle.number}_addr.txt`} code={puzzle.address} />
              <CodeBlock title="2. Run KeyHunt" code={keyhuntAddrCmd} testId="cmd-keyhunt-address" />
            </div>
          </Panel>
        </>
      )}

      <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/30 p-3 text-[12.5px] text-foreground/80">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          <strong>Reminder:</strong> Test your solver against a solved puzzle (like #40 or #65) first. If you ever find a real unsolved key, verify it offline in <Link href="/verify" className="font-semibold text-primary underline">Verify key</Link> and sweep via <Link href="/build" className="font-semibold text-primary underline">Build sweep</Link> using private pool submission.
        </span>
      </div>
    </div>
  );
}
