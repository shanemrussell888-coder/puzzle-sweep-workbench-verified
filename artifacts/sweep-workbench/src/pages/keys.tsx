import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { KeyRound, Loader2, Lock, Radio } from "lucide-react";
import { convertPublicKey, encryptBip38, type KeyFormat, type ParseKeyResult } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { KeyInput } from "@/components/key-input";
import { KeyCard, KeyTag, KEY_COLORS, type KeyColor } from "@/components/key-card";
import { Banner, EmptyState, MessageList, PageHeader, Panel, Pill } from "@/components/kit";
import { cn } from "@/lib/utils";
import { navigateTabs } from "@/lib/tab-navigation";

/** Which colour each input format uses, so the "detected as" tag matches its output card. */
const FORMAT_COLOR: Record<KeyFormat, KeyColor> = {
  hex: "hex", decimal: "decimal", binary: "binary", wif: "wifc", base64: "base64", bip38: "bip38", mini: "mini",
};

const TIPS = {
  hex: <>The key as a 256-bit number written in base 16 (0-9, a-f), padded to 64 characters. Leading zeros don't change the number. Most tools and puzzle lists use this form.</>,
  decimal: <>The same number in everyday base 10. Handy for checking which puzzle range a key falls in, but easy to mistype because there's no checksum.</>,
  binary: <>The number in base 2: one character per bit. The count of digits (without leading zeros) is the key's <b>bit length</b>; puzzle #n keys have exactly n bits.</>,
  wifc: <>Wallet Import Format for wallets that use <b>compressed</b> public keys (starts with <b>K</b> or <b>L</b>). It has a built-in checksum, so a typo is caught. This is what modern wallets import.</>,
  wifu: <>WIF for <b>uncompressed</b> public keys (starts with <b>5</b>). Same key, but it unlocks different addresses: the old uncompressed legacy address. Use it only for coins sent to that address.</>,
  base64: <>The 32 raw key bytes in Base64 text. Rarely used by wallets; some libraries and APIs export keys this way.</>,
  bip38: <>The key locked with a passphrase (starts with <b>6P</b>). Safe-ish to store on paper: without the passphrase it's useless. Encrypting takes a few seconds on purpose, which slows down guessing.</>,
  mini: <>Casascius mini keys (starts with <b>S</b>) are turned into a key with a one-way hash. You can go from a mini key to hex, but never back: no other key can be written as a mini key.</>,
  pubc: <>33 bytes: a prefix (02 = Y is even, 03 = Y is odd) plus the X coordinate. Used by modern legacy and all SegWit addresses. Safe to share, but once seen on-chain a puzzle key can be attacked much faster.</>,
  pubu: <>65 bytes: 04 + X + Y. The original 2009-era format; it produces a different legacy address than the compressed form of the same key.</>,
  xonly: <>32 bytes: just X. Taproot (bc1p…) uses this form and always assumes the even Y.</>,
  coord: <>A public key is a point (X, Y) on the secp256k1 curve, each a 256-bit number. Compressed form keeps X and only one bit of Y, because Y can be recomputed from X.</>,
  h160: <>RIPEMD-160 of SHA-256 of the public key: the 20 bytes inside 1… and bc1q… addresses. Compressed and uncompressed keys give different hashes, which is why they have different addresses.</>,
};

export default function Keys() {
  const tabId = useId();
  const [tab, setTab] = useState<"private" | "public" | "xpoint">("private");
  return (
    <div className="space-y-5">
      <PageHeader kicker="Key conversion" title="Key Converter Tool">
        Convert a private key or a public key into all of its other forms: hex, decimal, binary, WIF, Base64, BIP38 and more. Every result is worked out in your browser. Each colour is one form; tap "What's this?" on any card for a short explanation.
      </PageHeader>

      <div role="tablist" aria-label="Key type" onKeyDown={navigateTabs} className="flex flex-wrap gap-2">
        {([
          ["private", "Private key", Lock, "#ff2d95"],
          ["public", "Public key", Radio, "#00c9a7"],
          ["xpoint", "XPOINT", Radio, KEY_COLORS.xonly.color],
        ] as const).map(([id, label, Icon, c]) => (
          <button key={id} id={`${tabId}-tab-${id}`} aria-controls={`${tabId}-panel-${id}`} tabIndex={tab === id ? 0 : -1} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)} data-testid={"tab-" + id}
            className={cn("inline-flex items-center gap-2 rounded-lg border-2 px-4 py-2 font-display text-[14px] font-bold transition-colors", tab === id ? "text-white shadow" : "bg-card text-muted-foreground hover:text-foreground")}
            style={tab === id ? { background: c, borderColor: c, textShadow: "0 1px 1px rgba(0,0,0,.3)" } : { borderColor: c + "66" }}>
            <Icon className="size-4" />{label}
          </button>
        ))}
      </div>

      {(["private", "public", "xpoint"] as const).map((id) => (
        <div key={id} id={`${tabId}-panel-${id}`} role="tabpanel" aria-labelledby={`${tabId}-tab-${id}`} hidden={tab !== id} tabIndex={0} className="space-y-5">
          {tab === id && <><Legend tab={tab} />{id === "private" ? <PrivateConverter /> : id === "public" ? <PublicConverter /> : <XpointConverter />}</>}
        </div>
      ))}
    </div>
  );
}

function Legend({ tab }: { tab: "private" | "public" | "xpoint" }) {
  const kinds: KeyColor[] = tab === "private"
    ? ["hex", "decimal", "binary", "wifc", "wifu", "base64", "bip38", "pubc", "pubu", "xonly"]
    : tab === "public" ? ["pubc", "pubu", "xonly", "coord", "h160"] : ["pubc", "pubu", "xonly"];
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-border bg-card/60 px-3 py-2" data-testid="key-legend">
      <span className="mr-1 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground">Colour key</span>
      {kinds.map((k) => <KeyTag key={k} kind={k} />)}
      {tab === "private" && <span className="ml-auto text-[11.5px] text-muted-foreground">Warm colours = secret. Cool colours = safe to share.</span>}
    </div>
  );
}

/* ---------------- private keys ---------------- */

function PrivateConverter() {
  const { wipeEpoch } = useWorkbench();
  const [result, setResult] = useState<ParseKeyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  useEffect(() => { setPick(result?.recommendedIndex ?? 0); }, [result]);
  useEffect(() => { setResult(null); setError(null); }, [wipeEpoch]);

  const interp = result?.interpretations[pick] ?? null;
  const k = interp?.key ?? null;

  return (
    <div className="space-y-4">
      <Panel kicker="Secure input" title="Paste a private key">
        <KeyInput showCharacterCount actionLabel="Convert" onResult={(r, e) => { setResult(r); setError(e); }} />
        <p className="mt-2 text-[12px] text-muted-foreground">Accepts hex, decimal, binary, WIF, Base64, mini keys and BIP38 (with its passphrase). Want to practise? Use a key from <Link href="/practice" className="font-semibold text-primary underline">Practice</Link> — never a key that holds real coins on an online computer.</p>
      </Panel>

      {error && <Banner tone="fail" title="Couldn't read this key">{error}</Banner>}
      {result && !result.ok && <MessageList errors={result.errors} warnings={result.warnings} />}

      {result && result.interpretations.length > 1 && (
        <Panel kicker="Ambiguous input" title="This could be read more than one way">
          <p className="mb-2 text-[12.5px] text-foreground/80">Some inputs are valid in several formats (for example "1010" is binary, decimal and hex). Pick the one you meant; every result below follows your choice.</p>
          <div className="flex flex-wrap gap-2">
            {result.interpretations.map((it, i) => (
              <button key={it.format} type="button" aria-pressed={i === pick} onClick={() => setPick(i)} data-testid={"interp-" + it.format}
                className={cn("rounded-full border-2 p-0.5 transition-opacity", i === pick ? "opacity-100" : "opacity-50 hover:opacity-80")}
                style={{ borderColor: i === pick ? KEY_COLORS[FORMAT_COLOR[it.format]].color : "transparent" }}>
                <KeyTag kind={FORMAT_COLOR[it.format]}>{it.formatLabel}{it.puzzleMatch ? " · puzzle #" + it.puzzleMatch.puzzle.number : ""}</KeyTag>
              </button>
            ))}
          </div>
        </Panel>
      )}

      {!result && !error && (
        <EmptyState icon={KeyRound} title="Results appear here">Paste a key above. You'll get every other form of it, each in its own colour.</EmptyState>
      )}

      {interp && k && (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-3" data-testid="key-summary">
            <span className="text-[12.5px] text-muted-foreground">Read as</span>
            <KeyTag kind={FORMAT_COLOR[interp.format]}>{interp.formatLabel}</KeyTag>
            <Pill tone="info">{k.bitLength}-bit key</Pill>
            {interp.compressedFlag != null && <Pill tone="neutral">{interp.compressedFlag ? "marked compressed" : "marked uncompressed"}</Pill>}
            {interp.puzzleMatch && <Pill tone="warn">puzzle #{interp.puzzleMatch.puzzle.number}</Pill>}
            <span className="ml-auto text-[11.5px] text-muted-foreground">Secret forms are hidden until you press Reveal.</span>
          </div>

          <SectionTitle color="#ff2d95">Private key forms <span className="text-muted-foreground">· keep these secret</span></SectionTitle>
          <div className="grid gap-3 lg:grid-cols-2">
            <KeyCard kind="hex" title="Hexadecimal" value={k.privateKeyHex} secret tip={TIPS.hex} meta="64 characters" testId="out-hex" />
            <KeyCard kind="decimal" title="Decimal" value={k.privateKeyDecimal} secret tip={TIPS.decimal} meta={k.privateKeyDecimal.length + " digits"} testId="out-decimal" />
            <KeyCard kind="wifc" title="WIF (compressed)" value={k.wifCompressed} secret tip={TIPS.wifc} meta="starts K / L" testId="out-wifc" />
            <KeyCard kind="wifu" title="WIF (uncompressed)" value={k.wifUncompressed} secret tip={TIPS.wifu} meta="starts 5" testId="out-wifu" />
            <KeyCard kind="binary" title="Binary" value={k.privateKeyBinary} secret tip={TIPS.binary} meta={k.bitLength + " bits"} testId="out-binary" />
            <KeyCard kind="base64" title="Base64" value={hexToBase64(k.privateKeyHex)} secret tip={TIPS.base64} meta="32 raw bytes" testId="out-base64" />
            <Bip38Card privateKeyHex={k.privateKeyHex} defaultCompressed={interp.compressedFlag ?? true} />
            <KeyCard kind="mini" title="Mini key" tip={TIPS.mini} testId="out-mini">
              <div className="text-[12.5px] text-muted-foreground">{interp.format === "mini" ? "You entered a mini key; the forms above are what it stands for." : "Can't be made from another key: mini keys only work one way (mini → key)."}</div>
            </KeyCard>
          </div>

          <SectionTitle color="#00c9a7">Public key forms <span className="text-muted-foreground">· safe to share</span></SectionTitle>
          <div className="grid gap-3 lg:grid-cols-2">
            <KeyCard kind="pubc" title="Compressed" value={k.publicKeyCompressed} tip={TIPS.pubc} meta="33 bytes" testId="out-pubc" />
            <KeyCard kind="pubu" title="Uncompressed" value={k.publicKeyUncompressed} tip={TIPS.pubu} meta="65 bytes" testId="out-pubu" />
            <KeyCard kind="xonly" title="X-only (Taproot)" value={k.xOnlyPublicKey} tip={TIPS.xonly} meta="32 bytes" testId="out-xonly" />
            <KeyCard kind="h160" title="HASH160 (compressed / uncompressed)" tip={TIPS.h160} testId="out-h160">
              <HashPair c={k.hash160Compressed} u={k.hash160Uncompressed} />
            </KeyCard>
          </div>
          <p className="text-[12.5px] text-muted-foreground">Need the addresses too? <Link href="/verify" className="font-semibold text-primary underline">Verify key</Link> shows all five, with balances.</p>
        </>
      )}
    </div>
  );
}

export function Bip38Card({ privateKeyHex, defaultCompressed, encrypt = encryptBip38 }: {
  privateKeyHex: string; defaultCompressed: boolean; encrypt?: typeof encryptBip38;
}) {
  const passId = useId();
  const [pass, setPass] = useState("");
  const [compressed, setCompressed] = useState(defaultCompressed);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ value: string; err: string | null } | null>(null);
  const generation = useRef(0);
  const invalidate = () => {
    generation.current++;
    setOut(null);
    setBusy(false);
  };
  // Invalidate source changes before paint and pending work on unmount. Event
  // handlers invalidate synchronously so editing back to an old value is safe.
  useLayoutEffect(() => {
    invalidate();
    setPass("");
    setCompressed(defaultCompressed);
    return () => { generation.current++; };
  }, [privateKeyHex, defaultCompressed]);
  const run = async () => {
    const operation = ++generation.current;
    setBusy(true);
    setOut(null);
    try {
      const value = await encrypt(privateKeyHex, pass, compressed);
      if (operation === generation.current) setOut({ value, err: null });
    }
    catch (e) {
      if (operation === generation.current) setOut({ value: "", err: e instanceof Error ? e.message : String(e) });
    }
    finally {
      if (operation === generation.current) setBusy(false);
    }
  };
  return (
    <KeyCard kind="bip38" title="BIP38 (passphrase-encrypted)" tip={TIPS.bip38} meta="starts 6P" value={out?.value || undefined} secret testId="out-bip38">
      <label htmlFor={passId} className="mt-1 block text-[12.5px] font-semibold">BIP38 encryption passphrase</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input id={passId} type="password" value={pass} onChange={(e) => { invalidate(); setPass(e.target.value); }} placeholder="Choose a passphrase" autoComplete="new-password" data-testid="input-bip38-encrypt"
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-[12.5px]" />
        <label className="flex items-center gap-1 text-[12px]"><input type="checkbox" checked={compressed} onChange={(e) => { invalidate(); setCompressed(e.target.checked); }} data-testid="check-bip38-compressed" />compressed</label>
        <button type="button" onClick={run} disabled={!pass || busy} data-testid="button-bip38-encrypt"
          className="inline-flex h-8 items-center gap-1 rounded-md px-3 text-[12.5px] font-bold text-white disabled:opacity-40" style={{ background: KEY_COLORS.bip38.color }}>
          {busy && <Loader2 className="size-3.5 animate-spin" />}{busy ? "Encrypting…" : "Encrypt"}
        </button>
      </div>
      {out?.err && <div className="mt-1 text-[12px] text-fail">{out.err}</div>}
      {out?.value && <div className="mt-1 text-[11.5px] text-muted-foreground">Write the passphrase down separately. Without it this key can't be opened by anyone, including you.</div>}
    </KeyCard>
  );
}

/* ---------------- public keys ---------------- */

const PUB_EXAMPLES = [
  { label: "Compressed (puzzle #1)", value: "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798" },
  { label: "Exposed key (puzzle #140)", value: "031f6a332d3c5c4f2de2378c012f429cd109ba07d69690c6c701b6bb87860d6640" },
];

function PublicConverter() {
  const [value, setValue] = useState("");
  const r = useMemo(() => (value.trim() ? convertPublicKey(value) : null), [value]);
  const inputKind: Record<string, KeyColor> = { compressed: "pubc", uncompressed: "pubu", "x-only": "xonly" };
  return (
    <div className="space-y-4">
      <Panel kicker="Input" title="Paste a public key">
        <label htmlFor="public-key-converter" className="mb-1 block text-[12.5px] font-semibold">Public key</label>
        <textarea id="public-key-converter" value={value} onChange={(e) => setValue(e.target.value)} rows={2} spellCheck={false} data-testid="input-pubkey"
          placeholder="02… / 03… (66 hex), 04… (130 hex) or x-only (64 hex)"
          className="w-full resize-y rounded-md border-2 border-input bg-background px-3 py-2 font-mono text-[13px] outline-none focus:border-primary" />
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="text-muted-foreground">Try:</span>
          {PUB_EXAMPLES.map((e) => (
            <button key={e.label} type="button" onClick={() => setValue(e.value)} className="rounded border border-border px-2 py-0.5 font-semibold hover:bg-muted">{e.label}</button>
          ))}
          {value && <button type="button" onClick={() => setValue("")} className="ml-auto text-muted-foreground underline">Clear</button>}
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">A public key can't be turned back into a private key — that one-way step is what keeps Bitcoin safe. For addresses, use the <Link href="/convert" className="font-semibold text-primary underline">Address converter</Link>.</p>
      </Panel>

      {r && !r.ok && <Banner tone="fail" title="Can't convert this" testId="banner-pubkey-error">{r.error}</Banner>}
      {!r && <EmptyState icon={Radio} title="Results appear here">Paste a public key in any of its three forms to see the others.</EmptyState>}

      {r?.ok && (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-3" data-testid="pubkey-summary">
            <span className="text-[12.5px] text-muted-foreground">Read as</span>
            <KeyTag kind={inputKind[r.inputForm!]!}>{r.inputForm}</KeyTag>
            <Pill tone="pass">valid curve point</Pill>
            <Pill tone="neutral">Y is {r.yParity}</Pill>
          </div>
          {r.notes.map((n, i) => <Banner key={i} tone="info">{n}</Banner>)}
          <div className="grid gap-3 lg:grid-cols-2">
            <KeyCard kind="pubc" title="Compressed" value={r.compressed} tip={TIPS.pubc} meta="33 bytes" testId="pub-out-c" />
            <KeyCard kind="pubu" title="Uncompressed" value={r.uncompressed} tip={TIPS.pubu} meta="65 bytes" testId="pub-out-u" />
            <KeyCard kind="xonly" title="X-only (Taproot)" value={r.xOnly} tip={TIPS.xonly} meta="32 bytes" testId="pub-out-x" />
            <KeyCard kind="coord" title="Curve point (X, Y)" tip={TIPS.coord} testId="pub-out-xy">
              <div className="space-y-1 font-mono text-[12.5px]">
                <div className="break-all"><span className="mr-2 font-bold text-muted-foreground">X</span>{r.x}</div>
                <div className="break-all"><span className="mr-2 font-bold text-muted-foreground">Y</span>{r.y}</div>
              </div>
            </KeyCard>
            <KeyCard kind="h160" title="HASH160 (compressed / uncompressed)" tip={TIPS.h160} testId="pub-out-h160">
              <HashPair c={r.hash160Compressed} u={r.hash160Uncompressed} />
            </KeyCard>
          </div>
        </>
      )}
    </div>
  );
}

const XPOINT_EXAMPLES = [
  { label: "Compressed example", value: "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798" },
  { label: "Uncompressed example", value: "0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8" },
];

function XpointConverter() {
  const [value, setValue] = useState("");
  const result = useMemo(() => (value.trim() ? convertPublicKey(value) : null), [value]);
  const inputKind: Record<string, KeyColor> = { compressed: "pubc", uncompressed: "pubu", "x-only": "xonly" };

  return (
    <div className="space-y-4">
      <Panel kicker="Public key only" title="Convert to XPOINT">
        <label htmlFor="xpoint-public-key" className="mb-1 block text-[12.5px] font-semibold">Compressed or uncompressed public key</label>
        <textarea
          id="xpoint-public-key"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          rows={2}
          spellCheck={false}
          data-testid="input-xpoint"
          placeholder="02… / 03… (66 hex) or 04… (130 hex)"
          className="w-full resize-y rounded-md border-2 border-input bg-background px-3 py-2 font-mono text-[13px] outline-none focus:border-primary"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="text-muted-foreground">Try:</span>
          {XPOINT_EXAMPLES.map((example) => (
            <button key={example.label} type="button" onClick={() => setValue(example.value)} className="rounded border border-border px-2 py-0.5 font-semibold hover:bg-muted">
              {example.label}
            </button>
          ))}
          {value && <button type="button" onClick={() => setValue("")} className="ml-auto text-muted-foreground underline">Clear</button>}
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">
          Conversion runs in this browser. XPOINT is the 32-byte BIP-340 x-only public key (the even-Y point); it is not a Taproot output key or Bitcoin address.
        </p>
      </Panel>

      {!result && <EmptyState icon={Radio} title="XPOINT result appears here">Paste a compressed or uncompressed public key above.</EmptyState>}
      {result && !result.ok && <Banner tone="fail" title="Can't convert this public key">{result.error}</Banner>}
      {result?.ok && (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-3" data-testid="xpoint-summary">
            <span className="text-[12.5px] text-muted-foreground">{result.inputForm === "x-only" ? "Already in" : "Converted from"}</span>
            <KeyTag kind={inputKind[result.inputForm!]!}>{result.inputForm}</KeyTag>
            <Pill tone="pass">valid secp256k1 point</Pill>
          </div>
          <KeyCard
            kind="xonly"
            title="XPOINT (BIP-340 x-only public key)"
            value={result.xOnly}
            tip={TIPS.xonly}
            meta="32-byte X coordinate · even-Y lift"
            testId="xpoint-out"
          />
          {result.inputForm === "x-only" && <Banner tone="info">This input is already in XPOINT form. The displayed value is unchanged.</Banner>}
        </>
      )}
    </div>
  );
}

/* ---------------- helpers ---------------- */

function SectionTitle({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 pt-1 font-display text-[16px] font-bold">
      <span className="h-4 w-1.5 rounded-full" style={{ background: color }} />{children}
    </h3>
  );
}

function HashPair({ c, u }: { c: string; u: string }) {
  return (
    <div className="space-y-1 font-mono text-[12.5px]">
      <div className="break-all"><span className="mr-2 font-bold" style={{ color: KEY_COLORS.pubc.color }}>C</span>{c}</div>
      <div className="break-all"><span className="mr-2 font-bold" style={{ color: KEY_COLORS.pubu.color }}>U</span>{u}</div>
    </div>
  );
}

function hexToBase64(hex: string): string {
  const bytes = hex.match(/../g)!.map((b) => parseInt(b, 16));
  return btoa(String.fromCharCode(...bytes));
}
