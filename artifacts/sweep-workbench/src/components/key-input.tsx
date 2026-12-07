import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Eye, EyeOff, Loader2, WifiOff } from "lucide-react";
import { detectKeyFormats, parsePrivateKey, KEY_FORMAT_LABELS, type KeyFormat, type ParseKeyResult } from "@workspace/btc-core";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Banner } from "@/components/kit";
import { useWorkbench } from "@/context/workbench";
import { attempt } from "@/lib/safe";
import { cn } from "@/lib/utils";

/** Secure key entry. Holds secret text only in local component state. */
export function KeyInput({ onResult, actionLabel, showCharacterCount = false }: { onResult: (r: ParseKeyResult | null, error: string | null) => void; actionLabel?: string; showCharacterCount?: boolean }) {
  const characterCountId = useId();
  const inputId = useId();
  const { offline, browserOnline, wipeEpoch } = useWorkbench();
  const [text, setText] = useState("");
  const [format, setFormat] = useState<KeyFormat | "auto">("auto");
  const [pass, setPass] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  useLayoutEffect(() => {
    // Invalidate before a pending decryption can publish into the wiped UI.
    ++seq.current;
    setText("");
    setPass("");
    setShown(false);
    setBusy(false);
    onResultRef.current(null, null);
    // Unmounted inputs must not publish results (or update busy state) either.
    return () => { ++seq.current; };
  }, [wipeEpoch]);

  const trimmed = text.trim();
  const detected = trimmed ? attempt(() => detectKeyFormats(trimmed)).value ?? [] : [];
  const isBip38 = format === "bip38" || (format === "auto" && detected.includes("bip38"));

  const run = async () => {
    const id = ++seq.current;
    if (!trimmed) { setBusy(false); onResultRef.current(null, null); return; }
    setBusy(true);
    try {
      const r = await parsePrivateKey(trimmed, { format, bip38Passphrase: isBip38 ? pass : undefined });
      if (id === seq.current) onResultRef.current(r, null);
    } catch (e) {
      if (id === seq.current) onResultRef.current(null, e instanceof Error ? e.message : String(e));
    } finally {
      if (id === seq.current) setBusy(false);
    }
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    if (isBip38) return;
    const t = window.setTimeout(() => runRef.current(), 350);
    return () => window.clearTimeout(t);
  }, [trimmed, format, isBip38]);

  return (
    <div className="space-y-3">
      {!offline && (
        <Banner tone={browserOnline ? "warn" : "info"} title={browserOnline ? "You are online" : "Browser reports no network"} testId="banner-online-warning">
          For maximum security, enable offline mode and disconnect from the internet before entering a key.
        </Banner>
      )}
      {offline && (
        <div className="flex items-center gap-2 rounded-md border border-accent/30 bg-accent/5 px-3 py-2 text-[12.5px]"><WifiOff className="size-4" />Offline mode is on. {browserOnline ? "Your browser still reports a network connection; unplug it for a true air gap." : "No network detected."}</div>
      )}
      <label htmlFor={inputId} className="block text-[12.5px] font-semibold">Private key</label>
      <div className="relative">
        <textarea
          id={inputId}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); } }}
          rows={3}
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
          data-lpignore="true" data-1p-ignore="true"
          placeholder="WIF, hex, decimal, binary, mini key, BIP38 or base64"
          data-testid="input-private-key"
          aria-describedby={showCharacterCount ? characterCountId : undefined}
          className={cn("w-full resize-none rounded-md border-2 border-accent/80 bg-code-bg p-4 pr-24 font-mono text-[15px] text-code-fg caret-[hsl(var(--primary))] outline-none placeholder:text-code-muted focus:border-primary", showCharacterCount && "pb-10", !shown && trimmed && "masked")}
        />
        <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
          <button type="button" onClick={() => setShown((s) => !s)} data-testid="button-toggle-key-visibility" className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 font-mono text-[10.5px] uppercase text-code-fg hover:bg-white/20">
            {shown ? <EyeOff className="size-3" /> : <Eye className="size-3" />}{shown ? "Mask" : "Show"}
          </button>
          {busy && <Loader2 className="size-4 animate-spin text-code-fg" />}
        </div>
        {showCharacterCount && (
          <output id={characterCountId} data-testid="text-key-character-count" aria-live="polite" aria-atomic="true"
            className="pointer-events-none absolute bottom-3 right-3 rounded border border-code-muted/30 bg-code-bg px-2 py-1 font-mono text-[11px] tabular-nums text-code-fg">
            {text.length} {text.length === 1 ? "character" : "characters"}
          </output>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div>
          <label className="mb-1 block text-[12px] text-muted-foreground">Format</label>
          <Select value={format} onValueChange={(v) => setFormat(v as KeyFormat | "auto")}>
            <SelectTrigger data-testid="select-key-format"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Auto-detect{detected.length ? " (" + detected.join(", ") + ")" : ""}</SelectItem>
              {(Object.keys(KEY_FORMAT_LABELS) as KeyFormat[]).map((f) => <SelectItem key={f} value={f}>{KEY_FORMAT_LABELS[f]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {isBip38 ? (
          <div>
            <label htmlFor="bip38" className="mb-1 block text-[12px] text-muted-foreground">BIP38 passphrase</label>
            <input id="bip38" type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="off" data-testid="input-bip38-passphrase" className="h-9 w-full rounded-md border border-input bg-background px-3 font-mono text-sm" />
          </div>
        ) : <div className="hidden sm:block" />}
        <button type="button" onClick={run} disabled={!trimmed || busy} data-testid="button-verify-key" className="h-9 rounded-md bg-primary px-4 font-display text-[13.5px] font-semibold text-primary-foreground disabled:opacity-40">{isBip38 ? "Decrypt & " + (actionLabel ?? "verify").toLowerCase() : actionLabel ?? "Verify now"}</button>
      </div>
      <div className="text-[11.5px] text-muted-foreground">Parsed locally by btc-core. Nothing you type here is transmitted, stored or logged.{detected.length > 0 && <> Detected: <span className="font-mono">{detected.join(", ")}</span>.</>}</div>
    </div>
  );
}
