import { useEffect, useId, useRef, useState } from "react";
import { LockKeyhole, UnlockKeyhole } from "lucide-react";
import { runLocalCrypto } from "@/lib/local-crypto";
import { useWorkbench } from "@/context/workbench";
import { Banner, CopyButton, EmptyState, PageHeader, Panel } from "@/components/kit";
import { cn } from "@/lib/utils";
import { navigateTabs } from "@/lib/tab-navigation";

const MIN_PASSPHRASE_LENGTH = 12;
const ENCRYPTED_EXAMPLE = `Private keys, public keys, and signed raw transactions can be pasted here. Encryption is local; this page never uploads your content.`;

export default function EncryptData() {
  const tabId = useId();
  const { wipeEpoch } = useWorkbench();
  const [mode, setMode] = useState<"encrypt" | "decrypt">("encrypt");
  const [input, setInput] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [revealed, setRevealed] = useState(false);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => () => { operation.current?.abort(); }, []);

  // Wipe decrypted/plaintext state when the app-wide key wipe is used.
  useEffect(() => {
    operation.current?.abort();
    operation.current = null;
    setBusy(false);
    setInput("");
    setPassphrase("");
    setConfirmation("");
    setResult("");
    setError("");
    setRevealed(false);
  }, [wipeEpoch]);

  const clear = () => {
    operation.current?.abort();
    operation.current = null;
    setBusy(false);
    setInput("");
    setPassphrase("");
    setConfirmation("");
    setResult("");
    setError("");
    setRevealed(false);
  };

  const changeMode = (next: "encrypt" | "decrypt") => {
    clear();
    setMode(next);
  };

  const run = async () => {
    if (busy) return;
    setError("");
    setResult("");
    setRevealed(false);
    if (!input.trim()) { setError(mode === "encrypt" ? "Enter data to encrypt." : "Paste an encrypted package."); return; }
    if (mode === "encrypt") {
      if (passphrase.length < MIN_PASSPHRASE_LENGTH) { setError("Use a passphrase of at least 12 characters."); return; }
      if (passphrase !== confirmation) { setError("The passphrases don't match."); return; }
    } else if (!passphrase) {
      setError("Enter the passphrase for this package.");
      return;
    }

    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    try {
      const output = await runLocalCrypto(mode, input, passphrase, controller.signal);
      if (!controller.signal.aborted) setResult(output);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Encryption failed.");
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setBusy(false);
      }
    }
  };

  const importFile = async (file?: File) => {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { setError("File is too large (maximum 3 MiB)."); return; }
    try {
      const text = await file.text();
      setInput(text);
      setError("");
      setResult("");
    } catch {
      setError("Couldn't read that file.");
    }
  };

  const saveEncryptedFile = () => {
    if (!result || mode !== "encrypt") return;
    const blob = new Blob([result], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = "encrypted-data.json";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  return (
    <div className="space-y-5">
      <PageHeader kicker="Local-only tool" title="Encrypt sensitive data">
        Encrypt private keys, public keys, signed transactions, or any text into a passphrase-locked package. Decrypt it again here. Nothing is uploaded or saved by this tool.
      </PageHeader>

      <Banner tone="warn" title="Encryption protects a copy, not your browser session">
        Encryption and decryption run in this browser only. The input remains visible in the page until you clear it or leave. Use this on a trusted, updated device; a compromised browser or malicious extension can read what you type.
      </Banner>

      <div role="tablist" aria-label="Encryption operation" onKeyDown={navigateTabs} className="flex gap-2">
        <button id={`${tabId}-tab-encrypt`} aria-controls={`${tabId}-panel-encrypt`} tabIndex={mode === "encrypt" ? 0 : -1} type="button" role="tab" aria-selected={mode === "encrypt"} onClick={() => changeMode("encrypt")} data-testid="tab-encrypt"
          className={cn("inline-flex items-center gap-2 rounded-lg border-2 px-4 py-2 font-display text-sm font-bold", mode === "encrypt" ? "border-[#ff3b3b] bg-[#ff3b3b] text-white" : "border-[#ff3b3b]/50 bg-card text-foreground")}>
          <LockKeyhole className="size-4" />Encrypt
        </button>
        <button id={`${tabId}-tab-decrypt`} aria-controls={`${tabId}-panel-decrypt`} tabIndex={mode === "decrypt" ? 0 : -1} type="button" role="tab" aria-selected={mode === "decrypt"} onClick={() => changeMode("decrypt")} data-testid="tab-decrypt"
          className={cn("inline-flex items-center gap-2 rounded-lg border-2 px-4 py-2 font-display text-sm font-bold", mode === "decrypt" ? "border-[#00a3ff] bg-[#00a3ff] text-white" : "border-[#00a3ff]/50 bg-card text-foreground")}>
          <UnlockKeyhole className="size-4" />Decrypt
        </button>
      </div>

      {(["encrypt", "decrypt"] as const).map((id) => (
      <div key={id} id={`${tabId}-panel-${id}`} role="tabpanel" aria-labelledby={`${tabId}-tab-${id}`} hidden={mode !== id} tabIndex={0} className="space-y-5">
      {mode === id && <>
      <Panel accent={mode === "encrypt" ? "rose" : "blue"} kicker={mode === "encrypt" ? "Encrypt in this browser" : "Open an encrypted package"} title={mode === "encrypt" ? "Data to protect" : "Encrypted package"}>
        <div className="space-y-3">
          <label className="block text-[12.5px] font-semibold" htmlFor="encrypt-input">
            {mode === "encrypt" ? "Paste the data you want to protect" : "Paste the complete JSON package"}
          </label>
          <textarea id="encrypt-input" value={input} disabled={busy} onChange={(e) => { setInput(e.target.value); setResult(""); setError(""); }} rows={7}
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-testid="input-encryption-data"
            placeholder={mode === "encrypt" ? ENCRYPTED_EXAMPLE : "Paste the encrypted-data JSON here…"}
            className="w-full resize-y rounded-md border-2 border-input bg-code-bg p-3 font-mono text-[12.5px] text-code-fg outline-none focus:border-primary" />
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border px-2.5 py-1.5 font-semibold hover:bg-muted">
              Import JSON file<input className="sr-only" type="file" disabled={busy} accept=".json,application/json,text/plain" data-testid="input-import-encrypted" onChange={(e) => { void importFile(e.target.files?.[0]); e.currentTarget.value = ""; }} />
            </label>
            {input && <button type="button" onClick={clear} className="text-muted-foreground underline">Clear all</button>}
            <span className="ml-auto text-muted-foreground">Maximum plaintext: 2 MiB</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[12.5px] font-semibold" htmlFor="encryption-passphrase">Passphrase</label>
              <input id="encryption-passphrase" type="password" value={passphrase} disabled={busy} onChange={(e) => { setPassphrase(e.target.value); setResult(""); setError(""); }}
                autoComplete="new-password" data-testid="input-encryption-passphrase" placeholder={mode === "encrypt" ? "Use 12+ characters" : "Passphrase for this package"}
                className="h-10 w-full rounded-md border border-input bg-background px-3 font-mono text-[13px]" />
            </div>
            {mode === "encrypt" && (
              <div>
                <label className="mb-1 block text-[12.5px] font-semibold" htmlFor="encryption-confirm">Confirm passphrase</label>
                <input id="encryption-confirm" type="password" value={confirmation} disabled={busy} onChange={(e) => { setConfirmation(e.target.value); setResult(""); setError(""); }}
                  autoComplete="new-password" data-testid="input-encryption-confirm" placeholder="Type it again"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 font-mono text-[13px]" />
              </div>
            )}
          </div>
          {mode === "encrypt" && <p className="text-[11.5px] text-muted-foreground">A long, unique passphrase is essential. If you lose it, the encrypted data cannot be recovered. The passphrase is not included in the encrypted file.</p>}
          {error && <div role="alert" className="rounded-md border border-fail/40 bg-fail-bg px-3 py-2 text-[12.5px] text-fail" data-testid="text-encryption-error">{error}</div>}
          <button type="button" onClick={() => void run()} disabled={busy || !input.trim()} data-testid="button-run-encryption"
            className={cn("inline-flex h-10 items-center gap-2 rounded-md px-4 font-display text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40", mode === "encrypt" ? "bg-[#d51e35] hover:bg-[#b8162b]" : "bg-[#087fc4] hover:bg-[#066ba7]")}>
            {busy ? "Working…" : mode === "encrypt" ? "Encrypt data" : "Decrypt package"}
          </button>
          {busy && <p role="status" className="text-[11.5px] text-muted-foreground">Working locally in the background. You can still navigate or use Clear all to cancel.</p>}
          <p className="text-[11.5px] text-muted-foreground">Lightweight native browser encryption runs in a separate worker only when you click Encrypt or Decrypt. No background polling or extra cryptography library is required.</p>
        </div>
      </Panel>

      {result ? (
        <Panel accent={mode === "encrypt" ? "green" : "amber"} kicker={mode === "encrypt" ? "Encrypted output" : "Decrypted output"} title={mode === "encrypt" ? "Save this package somewhere safe" : "Your plaintext"}>
          {mode === "decrypt" && !revealed ? (
            <div className="space-y-3">
              <p className="text-[12.5px] text-muted-foreground">Decryption succeeded. The plaintext is hidden until you reveal it.</p>
              <button type="button" onClick={() => setRevealed(true)} data-testid="button-reveal-decrypted" className="rounded-md border border-amber-500 px-3 py-2 text-[12.5px] font-bold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/30">Reveal plaintext</button>
            </div>
          ) : (
            <div className="space-y-3">
              <pre data-testid="text-encryption-result" className={cn("max-h-[26rem] overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-muted/50 p-3 font-mono text-[12px]", mode === "decrypt" && "select-all")}>{result}</pre>
              <div className="flex flex-wrap gap-2">
                <CopyButton value={result} testId="button-copy-encryption-result" />
                {mode === "encrypt" && <button type="button" onClick={saveEncryptedFile} data-testid="button-save-encrypted-file" className="rounded border border-border px-2 py-1 font-mono text-[10.5px] uppercase hover:bg-muted">Download JSON</button>}
                {mode === "decrypt" && <button type="button" onClick={() => setRevealed(false)} className="rounded border border-border px-2 py-1 font-mono text-[10.5px] uppercase hover:bg-muted">Hide</button>}
              </div>
              {mode === "encrypt" && <p className="text-[11.5px] text-muted-foreground">The package contains a random salt and nonce; every encryption produces a different result. Keep a separate backup of the passphrase.</p>}
            </div>
          )}
        </Panel>
      ) : (
        <EmptyState icon={mode === "encrypt" ? LockKeyhole : UnlockKeyhole} title={mode === "encrypt" ? "Encrypted result appears here" : "Plaintext stays hidden until you reveal it"}>
          {mode === "encrypt" ? "The encrypted package is JSON you can copy or download. It contains no passphrase." : "Paste an encrypted package, enter its passphrase, and decrypt it locally."}
        </EmptyState>
      )}

      </>}
      </div>
      ))}

      <Panel accent="amber" kicker="Important" title="What this does—and doesn't—protect">
        <ul className="ml-4 list-disc space-y-1.5 text-[12.5px] text-foreground/80">
          <li>Uses AES-256-GCM with a random nonce and PBKDF2-SHA-256 (600,000 rounds) to derive a key from the passphrase.</li>
          <li>The authentication tag detects a wrong passphrase or any change to the encrypted package.</li>
          <li>The tool does not save content in this app, local storage, or a server. Your browser may still retain page state until you clear it or leave.</li>
          <li>A signed raw transaction can be broadcast by anyone who gets it. Encrypting it only protects the copy before you share or broadcast it.</li>
          <li>Public keys are not secret, but you may still encrypt them to bundle or protect associated notes.</li>
          <li>This is not a hardware wallet or audited backup system. Use an offline, trusted device for valuable private keys, and keep the passphrase separately.</li>
        </ul>
      </Panel>
    </div>
  );
}
