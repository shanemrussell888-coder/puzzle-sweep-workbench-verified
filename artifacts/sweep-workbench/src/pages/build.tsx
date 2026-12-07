import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { KeyRound, PenLine, Inbox, GraduationCap } from "lucide-react";
import { useGetFeeEstimates, getGetFeeEstimatesQueryKey, useGetChainSources, getGetChainSourcesQueryKey } from "@workspace/api-client-react";
import {
  deriveKey, findPuzzleByAddress, validateAddress, parseBtcAmount, parseSatsAmount, parseFeeRate,
  suggestAntiFrontRunFees, buildSweepTransaction, formatBtc, formatSats, getPracticeDestinations, getPracticeKeys, isPracticeTxid,
  type ParseKeyResult, type PracticeKey, type PuzzleInfo, type SweepParams, type BuildResult, type UtxoInput,
} from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { attempt } from "@/lib/safe";
import { KeyInput } from "@/components/key-input";
import { FrontRunPanel } from "@/components/front-run-panel";
import { TxBreakdownView } from "@/components/tx-breakdown";
import { RawAnnotated } from "@/components/raw-annotated";
import { SourceAddressPanel, PrevTxFetcher, utxoKey, isLegacyScript, type SelectedUtxo } from "@/components/build/utxo-online";
import { ManualUtxoEditor, newRow, validateRow, type ManualRow } from "@/components/build/utxo-manual";
import { BroadcastPanel } from "@/components/build/broadcast";
import { PracticePicker, PracticeExport, StepLesson } from "@/components/build/practice";
import { STEP_LESSONS } from "@/content/practice";
import { ACCENTS, Banner, Panel, CheckList, CopyButton, EmptyState, MessageList, PageHeader, Pill, Stat, type Tone } from "@/components/kit";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

const fmtBtc = (s: string) => attempt(() => formatBtc(s)).value ?? s;
const fmtSats = (s: string) => attempt(() => formatSats(s)).value ?? s;
const inputCls = "h-10 w-full rounded-md border border-input bg-background px-3 font-mono text-[13px] outline-none focus:border-primary";

function Step({ n, id, title, status, children, sub, learn }: { n: number; id: string; title: string; status: Tone; children: ReactNode; sub?: ReactNode; learn?: boolean }) {
  const lesson = learn ? STEP_LESSONS.find((l) => l.id === id) : undefined;
  return (
    <section id={id} className={cn("rise panel-frame scroll-mt-28 overflow-hidden rounded-lg bg-card shadow-sm", "accent-" + ACCENTS[(n - 1) % ACCENTS.length])} data-testid={"step-" + id}>
      <header className="panel-banner flex items-center gap-3 px-4 py-3">
        <div className={cn("grid size-8 place-items-center rounded-md font-display text-[14px] font-bold", { pass: "bg-pass text-on-status", fail: "bg-fail text-on-status", warn: "bg-warn text-on-status", info: "bg-info text-on-status", neutral: "bg-muted text-muted-foreground" }[status])}>{n}</div>
        <div className="flex-1">
          <h2 className="panel-heading font-display text-[19px] font-bold leading-snug">{title}</h2>
          {sub && <div className="text-[12.5px] text-foreground/75">{sub}</div>}
        </div>
      </header>
      <div className="p-4">{lesson && <StepLesson lesson={lesson} />}{children}</div>
    </section>
  );
}

function AddressCheck({ value, label }: { value: string; label: string }) {
  const v = value.trim() ? attempt(() => validateAddress(value.trim())).value : null;
  if (!v) return null;
  return (
    <div className="mt-2 space-y-2" data-testid={"validation-" + label}>
      <div className="flex flex-wrap gap-1.5">
        <Pill tone={v.valid ? "pass" : "fail"}>{v.valid ? "valid" : "invalid"}</Pill>
        {v.typeLabel && <Pill tone="info">{v.typeLabel}</Pill>}
        {v.encoding && <Pill tone="neutral">{v.encoding}</Pill>}
        {v.network && <Pill tone={v.network === "mainnet" ? "pass" : "fail"}>{v.network}</Pill>}
        {v.dustLimitSats && <Pill tone="neutral">dust &lt; {v.dustLimitSats} sats</Pill>}
      </div>
      <MessageList errors={v.errors} warnings={v.warnings} />
      <CheckList checks={v.checks} compact />
    </div>
  );
}

const practiceRows = (p: PracticeKey): ManualRow[] =>
  p.coins.map((c, i) => ({ ...newRow(i + 1), txid: c.txid, vout: String(c.vout), amount: c.valueSats, unit: "sats" as const, spk: c.scriptPubKeyHex }));

/**
 * Practice builder form state, kept in memory (never in storage) so a trip to the
 * Decoder and back doesn't lose the transaction. Only used for public practice keys.
 */
interface PracticeSnapshot {
  loadedAt: number; rows: ManualRow[]; mode: "sweep" | "send"; dest: string; amount: string; amountUnit: "btc" | "sats"; change: string;
  feeMode: "rate" | "absolute"; rate: string; absFee: string; rbf: boolean; locktime: string; locktimeTouched: boolean; allowHighFee: boolean;
  result: { r: BuildResult | null; error: string | null; sig: string } | null;
}
let practiceSnapshot: PracticeSnapshot | null = null;

export default function Build() {
  return <SweepBuilder />;
}

/** The 7-step sweep builder. With `practice`, it runs on practice keys and made-up coins and can never broadcast. */
export function SweepBuilder({ practice = false }: { practice?: boolean }) {
  const { heldKey, holdKey, wipeKey, offline } = useWorkbench();
  const heldPracticeId = heldKey ? Number(/^Practice key #(\d+)/.exec(heldKey.sourceLabel)?.[1] ?? NaN) : NaN;
  const heldIsPractice = Number.isInteger(heldPracticeId);
  // Coming back to the Practice section with a practice key still in memory restores its coins.
  const restored = practice && heldIsPractice ? getPracticeKeys().find((p) => p.id === heldPracticeId) ?? null : null;
  const [practiceId, setPracticeId] = useState<number | null>(restored?.id ?? null);
  const snap = restored && heldKey && practiceSnapshot?.loadedAt === heldKey.loadedAt ? practiceSnapshot : null;
  // Practice and offline both take coins from the manual list instead of the blockchain
  const manualInputs = offline || practice;
  const fees = useGetFeeEstimates({ query: { enabled: !offline, queryKey: getGetFeeEstimatesQueryKey(), refetchInterval: 60000 } });
  const chain = useGetChainSources({ query: { enabled: !offline, queryKey: getGetChainSourcesQueryKey() } });

  // Step 1: key
  const [pasteResult, setPasteResult] = useState<ParseKeyResult | null>(null);
  const derived = useMemo(() => (heldKey ? attempt(() => deriveKey(heldKey.privateKeyHex)) : null), [heldKey]);
  const key = derived?.value ?? null;
  const puzzle: PuzzleInfo | null = useMemo(() => {
    if (!key) return null;
    for (const a of key.addresses) {
      const p = attempt(() => findPuzzleByAddress(a.address)).value;
      if (p) return p;
    }
    return null;
  }, [key]);

  // Step 2: inputs
  const [selected, setSelected] = useState<Record<string, SelectedUtxo>>({});
  const [prevHex, setPrevHex] = useState<Record<string, string | null>>({});
  const [rows, setRows] = useState<ManualRow[]>(() => snap?.rows ?? (restored ? practiceRows(restored) : [newRow(1)]));

  // Step 3: outputs
  const [mode, setMode] = useState<"sweep" | "send">(snap?.mode ?? "sweep");
  const [dest, setDest] = useState(() => snap?.dest ?? (restored ? getPracticeDestinations().destination : ""));
  const [amount, setAmount] = useState(snap?.amount ?? "");
  const [amountUnit, setAmountUnit] = useState<"btc" | "sats">(snap?.amountUnit ?? "btc");
  const [change, setChange] = useState(() => snap?.change ?? (restored ? getPracticeDestinations().change : ""));

  // Step 4: fee
  const [feeMode, setFeeMode] = useState<"rate" | "absolute">(snap?.feeMode ?? "rate");
  const [rate, setRate] = useState(snap?.rate ?? "");
  const [absFee, setAbsFee] = useState(snap?.absFee ?? "");
  const [rbf, setRbf] = useState(snap?.rbf ?? true);
  const [locktime, setLocktime] = useState(snap?.locktime ?? "0");
  const [locktimeTouched, setLocktimeTouched] = useState(snap?.locktimeTouched ?? false);
  const [allowHighFee, setAllowHighFee] = useState(snap?.allowHighFee ?? false);

  // Step 6
  const [result, setResult] = useState<{ r: BuildResult | null; error: string | null; sig: string } | null>(snap?.result ?? null);

  useEffect(() => {
    if (!heldKey) { setResult(null); setSelected({}); setPrevHex({}); setRows([newRow(1)]); setPracticeId(null); }
    else if (!heldKey.sourceLabel.startsWith("Practice key")) {
      setPracticeId(null);
      // A real key must never inherit the publicly known practice payout addresses.
      const d = getPracticeDestinations();
      setDest((v) => (v === d.destination ? "" : v));
      setChange((v) => (v === d.change ? "" : v));
    }
  }, [heldKey]);

  useEffect(() => {
    if (!practice) return;
    practiceSnapshot = heldIsPractice && heldKey
      ? { loadedAt: heldKey.loadedAt, rows, mode, dest, amount, amountUnit, change, feeMode, rate, absFee, rbf, locktime, locktimeTouched, allowHighFee, result }
      : null;
  }, [practice, heldIsPractice, heldKey, rows, mode, dest, amount, amountUnit, change, feeMode, rate, absFee, rbf, locktime, locktimeTouched, allowHighFee, result]);

  const loadPractice = (p: PracticeKey, hex: string) => {
    holdKey(hex, `Practice key #${p.id} · ${p.formatLabel}`);
    setPracticeId(p.id);
    setResult(null);
    setRows(practiceRows(p));
    const d = getPracticeDestinations();
    setMode("sweep");
    setDest(d.destination);
    setChange(d.change);
    if (!rate) setRate("5");
    setTimeout(() => document.getElementById("key")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  useEffect(() => {
    // Fill the current height once; refreshing it later would silently invalidate a signed transaction.
    if (!locktimeTouched && !offline && locktime === "0" && chain.data?.consensusHeight) setLocktime(String(chain.data.consensusHeight));
  }, [chain.data, locktimeTouched, offline, locktime]);

  useEffect(() => {
    if (!rate && fees.data) setRate(String(fees.data.consensus.fastest));
  }, [fees.data, rate]);

  // Assemble utxos
  const manualChecked = useMemo(() => rows.map((r) => validateRow(r, key)), [rows, key]);
  const utxos: UtxoInput[] = useMemo(() => {
    if (manualInputs) return manualChecked.filter((m) => m.utxo && m.v?.ok).map((m) => m.utxo!);
    return Object.values(selected).map(({ address: _a, ...u }) => {
      const h = prevHex[u.txid];
      return h ? { ...u, prevTxHex: h } : u;
    });
  }, [manualInputs, manualChecked, selected, prevHex]);
  const legacySelected = manualInputs ? [] : Array.from(new Set(Object.values(selected).filter((u) => isLegacyScript(u.scriptPubKeyHex)).map((u) => u.txid)));
  const totalIn = utxos.reduce((s, u) => s + BigInt(u.valueSats), 0n);

  const destV = dest.trim() ? attempt(() => validateAddress(dest.trim())).value : null;
  const destIsSource = !!key && key.addresses.some((a) => a.address === dest.trim());
  const amountParse = mode === "send" && amount.trim() ? attempt(() => (amountUnit === "btc" ? parseBtcAmount(amount) : parseSatsAmount(amount))).value : null;
  const rateParse = feeMode === "rate" && rate.trim() ? attempt(() => parseFeeRate(rate)).value : null;
  const absParse = feeMode === "absolute" && absFee.trim() ? attempt(() => parseSatsAmount(absFee)).value : null;
  const lt = Number(locktime || "0");
  const ltOk = Number.isInteger(lt) && lt >= 0 && lt <= 0xffffffff;

  const fastest = fees.data?.consensus.fastest ?? null;
  const antiFr = fastest ? attempt(() => suggestAntiFrontRunFees(fastest)).value ?? [] : [];

  const params: SweepParams | null = key ? {
    privateKeyHex: key.privateKeyHex, utxos, mode, destinationAddress: dest.trim(),
    amountSats: mode === "send" ? amountParse?.sats ?? undefined : undefined,
    changeAddress: mode === "send" && change.trim() ? change.trim() : undefined,
    feeMode, feeRateSatVb: feeMode === "rate" ? rateParse?.satPerVb ?? undefined : undefined,
    absoluteFeeSats: feeMode === "absolute" ? absParse?.sats ?? undefined : undefined,
    rbf, locktime: ltOk ? lt : 0, allowHighFee,
  } : null;
  const sig = params ? JSON.stringify({ ...params, privateKeyHex: params.privateKeyHex.length }) + heldKey?.loadedAt : "";
  const stale = !!result && result.sig !== sig;

  const s1: Tone = key ? "pass" : "neutral";
  const s2: Tone = utxos.length ? "pass" : key ? "warn" : "neutral";
  const s3: Tone = destV ? (destV.valid && !destIsSource && destV.puzzleNumber == null ? "pass" : destV.valid ? "warn" : "fail") : "neutral";
  const s4: Tone = (feeMode === "rate" ? rateParse?.ok : absParse?.ok) && ltOk ? "pass" : rate || absFee ? "fail" : "neutral";
  const s6: Tone = result?.r?.ok && !stale ? "pass" : result && (!result.r?.ok || result.error) ? "fail" : "neutral";
  const canBuild = !!params && utxos.length > 0 && !!destV?.valid && s4 === "pass" && (mode === "sweep" || !!amountParse?.ok);

  const steps = [
    { id: "key", label: "Key", t: s1 }, { id: "inputs", label: "Inputs", t: s2 }, { id: "outputs", label: "Outputs", t: s3 },
    { id: "fee", label: "Fee", t: s4 }, { id: "risk", label: "Front-run risk", t: (puzzle || key ? "info" : "neutral") as Tone },
    { id: "sign", label: "Review & sign", t: s6 }, { id: "broadcast", label: practice ? "Check" : offline ? "Export" : "Broadcast", t: (s6 === "pass" ? "info" : "neutral") as Tone },
  ];

  const tx = result?.r?.tx ?? null;
  // Any made-up coin makes this a practice transaction: never offer broadcast for it.
  const isPracticeTx = practice || heldIsPractice || utxos.some((u) => isPracticeTxid(u.txid));

  return (
    <div>
      {!practice && <PageHeader kicker="Sweep builder" title="Build, sign, send">Every step runs locally. The private key never leaves this tab; only the finished, signed transaction can.</PageHeader>}
      {!practice && heldIsPractice && (
        <Banner className="mb-4" tone="warn" title="A practice key is loaded">
          <div className="flex flex-wrap items-center gap-3">
            <span>Practice keys are public and can't be broadcast from here. Continue in the Practice section, or wipe it to load a real key.</span>
            <Link href="/practice" data-testid="link-to-practice" className="inline-flex items-center gap-1.5 rounded-md bg-pass px-3 py-1.5 text-[12.5px] font-semibold text-on-status"><GraduationCap className="size-4" />Go to Practice</Link>
            <button type="button" onClick={() => wipeKey("Practice key removed.")} data-testid="button-wipe-practice" className="rounded-md border border-border bg-card px-3 py-1.5 text-[12.5px] font-semibold">Wipe it</button>
          </div>
        </Banner>
      )}
      {!practice && !heldKey && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-4 py-2.5 text-[13px]" data-testid="hint-practice">
          <GraduationCap className="size-4 text-pass" />First time? Rehearse the whole process with sample keys in the <Link href="/practice" className="font-semibold text-primary underline">Practice section</Link>.
        </div>
      )}
      {practice && <div className="mb-4"><PracticePicker selectedId={practiceId} onLoaded={loadPractice} /></div>}
      {practice && <div className="mb-4 rounded-md border-2 border-pass bg-pass-bg px-4 py-2 text-center font-mono text-[12px] font-bold uppercase tracking-[0.18em] text-pass" data-testid="banner-practice">Practice mode{practiceId ? " · key #" + practiceId : ""} · nothing can be broadcast</div>}
      <div className="grid gap-6 lg:grid-cols-[200px_1fr]">
        <nav className="hidden lg:block">
          <ol className="sticky top-24 space-y-1">
            {steps.map((s, i) => (
              <li key={s.id}>
                <a href={"#" + s.id} className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-muted" data-testid={"rail-" + s.id}>
                  <span className={cn("grid size-5 place-items-center rounded font-mono text-[10.5px] font-bold transition-colors", { pass: "bg-pass text-on-status", fail: "bg-fail text-on-status", warn: "bg-warn text-on-status", info: "bg-info text-on-status", neutral: "bg-muted text-muted-foreground" }[s.t])}>{i + 1}</span>
                  {s.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 space-y-4">
          <Step learn={practice} n={1} id="key" title="Signing key" status={s1} sub={heldKey ? heldKey.sourceLabel : practice ? "Choose a practice key above" : "Load a key from Verify or paste one here"}>
            {key ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone="pass">key in memory</Pill>
                  <Pill tone="neutral">{key.bitLength} bits</Pill>
                  {puzzle ? <Pill tone="pass">puzzle #{puzzle.number}</Pill> : <Pill tone="warn">no puzzle match</Pill>}
                </div>
                <div className="font-mono text-[12px] text-muted-foreground">pubkey {key.publicKeyCompressed}</div>
              </div>
            ) : derived?.error ? (
              <Banner tone="fail" title="Could not derive key">{derived.error}</Banner>
            ) : practice ? (
              <EmptyState icon={KeyRound} title="Choose a practice key above">Click "Use this key" on any card. Never paste a real private key into the Practice section.</EmptyState>
            ) : (
              <div className="space-y-3">
                <KeyInput showCharacterCount onResult={(r) => setPasteResult(r)} />
                {pasteResult && pasteResult.recommendedIndex !== null && pasteResult.interpretations[pasteResult.recommendedIndex] && (() => {
                  const it = pasteResult.interpretations[pasteResult.recommendedIndex!];
                  const fail = it.checks.some((c) => c.status === "fail");
                  return (
                    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
                      <div className="flex-1 text-[13px]">{it.formatLabel} &middot; {it.key.bitLength} bits {it.puzzleMatch ? "\u00b7 puzzle #" + it.puzzleMatch.puzzle.number : ""}</div>
                      <button type="button" disabled={fail} onClick={() => holdKey(it.key.privateKeyHex, it.formatLabel)} data-testid="button-load-key" className="rounded-md bg-primary px-4 py-2 text-[13px] font-semibold text-primary-foreground disabled:opacity-40">Load this key</button>
                    </div>
                  );
                })()}
                {pasteResult && <MessageList errors={pasteResult.errors} />}
                <div className="text-[12px] text-muted-foreground">Want the full verification report first? <Link href="/verify" className="text-primary underline">Open Verify</Link>.</div>
              </div>
            )}
          </Step>

          <Step learn={practice} n={2} id="inputs" title="Inputs to spend" status={s2} sub={utxos.length ? utxos.length + " input(s) \u00b7 " + fmtBtc(totalIn.toString()) + " BTC" : practice ? "Practice coins" : offline ? "Manual entry (offline)" : "Select agreed UTXOs"}>
            {!key ? <EmptyState icon={KeyRound} title="Load a key first">Inputs are discovered from the addresses your key controls.</EmptyState> : manualInputs ? (
              <ManualUtxoEditor rows={rows} setRows={setRows} keyData={key} />
            ) : (
              <div className="space-y-2">
                {key.addresses.map((a) => (
                  <SourceAddressPanel key={a.type} addr={a} isPuzzle={puzzle?.address === a.address} defaultOpen={puzzle ? puzzle.address === a.address : a.type === "p2pkh-compressed"}
                    selected={selected} onToggle={(u, on) => setSelected((s) => { const n = { ...s }; if (on) n[utxoKey(u)] = u; else delete n[utxoKey(u)]; return n; })} />
                ))}
                {legacySelected.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">Previous transactions for legacy inputs</div>
                    {legacySelected.map((t) => <PrevTxFetcher key={t} txid={t} onVerified={(id, h) => setPrevHex((p) => (p[id] === h ? p : { ...p, [id]: h }))} />)}
                  </div>
                )}
                {Object.keys(selected).length === 0 && <div className="pt-1 text-[12.5px] text-muted-foreground">Expand an address and tick the outputs to sweep.</div>}
              </div>
            )}
          </Step>

          <Step learn={practice} n={3} id="outputs" title="Where the coins go" status={s3}>
            <div className="mb-3 flex gap-1 rounded-md border border-border p-0.5 text-[12.5px] sm:w-fit">
              {(["sweep", "send"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} data-testid={"button-mode-" + m} className={cn("flex-1 rounded px-4 py-1.5", mode === m ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>{m === "sweep" ? "Sweep everything" : "Send amount + change"}</button>
              ))}
            </div>
            <label htmlFor="dest" className="text-[12.5px] font-medium">Receiving Address</label>
            <input id="dest" value={dest} onChange={(e) => setDest(e.target.value)} spellCheck={false} autoComplete="off" placeholder="bc1q..., 1..., 3..., bc1p..." data-testid="input-destination" className={cn(inputCls, "mt-1", destV && (destV.valid ? "border-pass" : "border-fail"))} />
            {destIsSource && <Banner className="mt-2" tone="fail" title="Destination is your source address">Sending back to the compromised puzzle address achieves nothing and leaves the coins exposed.</Banner>}
            {destV?.puzzleNumber != null && <Banner className="mt-2" tone="fail" title={"Destination is puzzle #" + destV.puzzleNumber}>This address belongs to a public puzzle. Anyone who solves it can take these coins.</Banner>}
            <AddressCheck value={dest} label="destination" />
            {mode === "send" && (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <div>
                  <label htmlFor="send-amount" className="text-[12.5px] font-medium">Amount</label>
                  <div className="mt-1 flex gap-1">
                    <input id="send-amount" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-amount" className={cn(inputCls, amountParse && (amountParse.ok ? "border-pass" : "border-fail"))} placeholder={amountUnit === "btc" ? "0.00000000" : "sats"} />
                    <button type="button" onClick={() => setAmountUnit((u) => (u === "btc" ? "sats" : "btc"))} data-testid="button-amount-unit" className="h-10 w-16 shrink-0 rounded-md border border-border font-mono text-[11px] uppercase">{amountUnit}</button>
                  </div>
                  {amountParse && (amountParse.ok && amountParse.sats ? <div className="mt-1 font-mono text-[12px] text-pass">= {fmtSats(amountParse.sats)} sats ({fmtBtc(amountParse.sats)} BTC)</div> : <div className="mt-1 text-[12px] text-fail">{amountParse.error}</div>)}
                </div>
                <div>
                  <label htmlFor="change-address" className="text-[12.5px] font-medium">Change address</label>
                  <input id="change-address" value={change} onChange={(e) => setChange(e.target.value)} spellCheck={false} data-testid="input-change" className={cn(inputCls, "mt-1")} placeholder="A fresh address you control (not the puzzle address)" />
                  <AddressCheck value={change} label="change" />
                </div>
              </div>
            )}
          </Step>

          <Step learn={practice} n={4} id="fee" title="Fee & policy" status={s4}>
            <div className="mb-3 flex gap-1 rounded-md border border-border p-0.5 text-[12.5px] sm:w-fit">
              {(["rate", "absolute"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={feeMode === m} onClick={() => setFeeMode(m)} data-testid={"button-feemode-" + m} className={cn("flex-1 rounded px-4 py-1.5", feeMode === m ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>{m === "rate" ? "Fee rate (sat/vB)" : "Absolute fee (sats)"}</button>
              ))}
            </div>
            {feeMode === "rate" ? (
              <div>
                <label htmlFor="rate" className="text-[12.5px] font-medium">Fee Rate</label>
                <input id="rate" value={rate} onChange={(e) => setRate(e.target.value)} data-testid="input-fee-rate" className={cn(inputCls, "mt-1 max-w-xs", rateParse && (rateParse.ok ? "border-pass" : "border-fail"))} placeholder="sat/vB" />
                {rateParse && !rateParse.ok && <div className="mt-1 text-[12px] text-fail">{rateParse.error}</div>}
                {rateParse?.warnings.map((w, i) => <div key={i} className="mt-1 text-[12px] text-warn">{w}</div>)}
                {!offline && fees.data && (
                  <div className="mt-3 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(["fastest", "halfHour", "hour", "economy"] as const).map((k) => (
                        <button key={k} type="button" onClick={() => setRate(String(fees.data!.consensus[k]))} data-testid={"chip-fee-" + k} className={cn("rounded-full border px-3 py-1 text-[12px]", rate === String(fees.data!.consensus[k]) ? "border-info bg-info-bg text-info" : "border-border hover:border-foreground/30")}>
                          {k === "halfHour" ? "30 min" : k} <span className="font-mono">{fees.data!.consensus[k]}</span>
                        </button>
                      ))}
                    </div>
                    {antiFr.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {antiFr.map((f) => (
                          <button key={f.label} type="button" title={f.rationale} onClick={() => setRate(String(f.satPerVb))} data-testid={"chip-antifr-" + f.satPerVb} className={cn("rounded-full border px-3 py-1 text-[12px]", rate === String(f.satPerVb) ? "border-primary bg-primary/10 text-primary" : "border-primary/40 text-primary hover:bg-primary/5")}>
                            {f.label} <span className="font-mono">{f.satPerVb}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {offline && <div className="mt-2 text-[12px] text-muted-foreground">Fee estimates are unavailable offline. Check current rates on your online machine.</div>}
              </div>
            ) : (
              <div>
                <label htmlFor="absolute-fee" className="text-[12.5px] font-medium">Absolute fee (sats)</label>
                <input id="absolute-fee" value={absFee} onChange={(e) => setAbsFee(e.target.value)} data-testid="input-abs-fee" className={cn(inputCls, "mt-1 max-w-xs", absParse && (absParse.ok ? "border-pass" : "border-fail"))} />
                {absParse && !absParse.ok && <div className="mt-1 text-[12px] text-fail">{absParse.error}</div>}
              </div>
            )}
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-[13px]">
                <div><div className="font-medium">Replace-by-fee</div><div className="text-[11.5px] text-muted-foreground">Lets you bump the fee later</div></div>
                <Switch checked={rbf} onCheckedChange={setRbf} data-testid="switch-rbf" />
              </label>
              <div className="rounded-md border border-border p-3">
                <label htmlFor="transaction-locktime" className="text-[13px] font-medium">Locktime</label>
                <input id="transaction-locktime" value={locktime} onChange={(e) => { setLocktime(e.target.value); setLocktimeTouched(true); }} data-testid="input-locktime" className={cn(inputCls, "mt-1 h-8", !ltOk && "border-fail")} />
                <div className="mt-1 text-[11px] text-muted-foreground">{chain.data?.consensusHeight ? "Consensus height " + chain.data.consensusHeight : "0 = none"}</div>
              </div>
              <label className="flex items-start gap-2.5 rounded-md border border-warn/40 bg-warn-bg/50 p-3 text-[13px]">
                <Checkbox checked={allowHighFee} onCheckedChange={(v) => setAllowHighFee(v === true)} data-testid="checkbox-allow-high-fee" className="mt-0.5" />
                <span><span className="font-medium">Allow high fee</span><span className="block text-[11.5px] text-muted-foreground">I intend to pay above the absurd-fee guard to outbid bots.</span></span>
              </label>
            </div>
          </Step>

          <Step learn={practice} n={5} id="risk" title="Front-running risk" status={puzzle || key ? "info" : "neutral"} sub={puzzle ? "Puzzle #" + puzzle.number : key ? "Based on key bit length" : undefined}>
            {puzzle || key ? <FrontRunPanel bits={puzzle?.bits ?? key!.bitLength} /> : <div className="text-[13px] text-muted-foreground">Load a key to assess.</div>}
          </Step>

          <Step learn={practice} n={6} id="sign" title="Review & sign" status={s6}>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={!canBuild}
                onClick={() => { if (!params) return; const r = attempt(() => buildSweepTransaction(params)); setResult({ r: r.value, error: r.error, sig }); }}
                data-testid="button-sign" className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 font-display text-[14px] font-semibold text-primary-foreground disabled:opacity-40">
                <PenLine className="size-4" />{result ? "Rebuild & re-sign" : "Build & sign transaction"}
              </button>
              {!canBuild && <span className="text-[12.5px] text-muted-foreground">Complete steps 1 to 4 first.</span>}
            </div>
            {stale && <Banner className="mt-3" tone="warn" title="Parameters changed since signing">Rebuild before broadcasting so the signed transaction matches what you see.</Banner>}
            {result?.error && <Banner className="mt-3" tone="fail" title="Builder crashed">{result.error}</Banner>}
            {result?.r && (
              <div className="mt-4 space-y-4">
                <div className={cn("stamp flex items-center gap-3 rounded-md border-2 px-4 py-3", result.r.ok ? "border-pass bg-pass-bg" : "border-fail bg-fail-bg")} data-testid="status-build">
                  <div className={cn("font-display text-xl font-bold", result.r.ok ? "text-pass" : "text-fail")}>{result.r.ok ? "Signed and verified" : "Not signed"}</div>
                  <div className="text-[12.5px] text-muted-foreground">{result.r.checks.length} checks &middot; {result.r.errors.length} errors &middot; {result.r.warnings.length} warnings</div>
                </div>
                <MessageList errors={result.r.errors} warnings={result.r.warnings} />
                {tx && (
                  <div className="grid grid-cols-2 gap-4 rounded-md border border-border bg-background/60 p-4 sm:grid-cols-4">
                    <Stat label="Total in" value={fmtBtc(tx.totalInSats)} sub={fmtSats(tx.totalInSats) + " sats"} />
                    <Stat label="Total out" value={fmtBtc(tx.totalOutSats)} sub={fmtSats(tx.totalOutSats) + " sats"} tone="pass" />
                    <Stat label="Fee" value={fmtSats(tx.feeSats)} sub="sats" tone="warn" testId="text-fee" />
                    <Stat label="Actual rate" value={tx.feeRateSatVb.toFixed(2)} sub="sat/vB" />
                    <Stat label="vSize" value={tx.vsize} sub="vB" />
                    <Stat label="Weight" value={tx.weight} sub="WU" />
                    <Stat label="Size" value={tx.sizeBytes} sub="bytes" />
                    <Stat label="RBF / Locktime" value={(tx.rbf ? "on" : "off") + " / " + tx.locktime} />
                    <div className="col-span-2 space-y-1 sm:col-span-4">
                      {tx.outputs.map((o) => (
                        <div key={o.index} className="flex flex-wrap items-center gap-2 font-mono text-[12px]"><Pill tone={o.role === "destination" ? "pass" : "info"}>{o.role}</Pill><span className="min-w-0 flex-1 break-all">{o.address}</span><span>{fmtBtc(o.valueSats)} BTC</span></div>
                      ))}
                      <div className="flex items-center gap-2 font-mono text-[12px]"><span className="w-12 text-muted-foreground">txid</span><span className="min-w-0 flex-1 break-all" data-testid="text-built-txid">{tx.txid}</span><CopyButton value={tx.txid} /></div>
                      <div className="flex items-center gap-2 font-mono text-[12px]"><span className="w-12 text-muted-foreground">wtxid</span><span className="min-w-0 flex-1 break-all">{tx.wtxid}</span><CopyButton value={tx.wtxid} /></div>
                    </div>
                  </div>
                )}
                <CheckList checks={result.r.checks} testId="list-build-checks" />
                {tx && (
                  <>
                    <div>
                      <div className="mb-1 flex items-center justify-between"><span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">Signed transaction hex</span><CopyButton value={tx.hex} testId="button-copy-hex-sign" /></div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-code-bg p-3 font-mono text-[12px] text-code-fg">{tx.hex}</pre>
                    </div>
                    <Panel accent="violet" kicker="Verify before sending" title="Raw broadcastable transaction, every part labelled" testId="panel-raw-annotated">
                      <RawAnnotated hex={tx.hex} />
                    </Panel>
                    <TxBreakdownView breakdown={tx.breakdown} />
                  </>
                )}
              </div>
            )}
          </Step>

          <Step learn={practice} n={7} id="broadcast" title={isPracticeTx ? "Check your practice transaction" : offline ? "Export for an online machine" : "Broadcast"} status={s6 === "pass" ? "info" : "neutral"}>
            {tx && result?.r?.ok && !stale ? (isPracticeTx ? <PracticeExport hex={tx.hex} txid={tx.txid} /> : <BroadcastPanel hex={tx.hex} txid={tx.txid} />) : stale && result?.r?.ok ? <EmptyState icon={Inbox} title="Rebuild needed">Something changed after signing. Click "Rebuild & re-sign" in step 6.</EmptyState> : <EmptyState icon={Inbox} title="Nothing to send yet">Sign a valid transaction in step 6 first.</EmptyState>}
          </Step>
        </div>
      </div>
    </div>
  );
}
