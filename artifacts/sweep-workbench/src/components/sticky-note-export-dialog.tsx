import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { runLocalCrypto } from "@/lib/local-crypto";
import {
  buildExportFilename,
  detectSensitiveNoteMaterial,
  downloadLocalTextFile,
  MAX_NOTE_IMPORT_BYTES,
  MAX_SAVED_SNAPSHOTS,
  readSavedSnapshots,
  writeSavedSnapshots,
  type SavedStickyNote,
  type StickyNoteColor,
} from "@/lib/sticky-note-storage";
import { cn } from "@/lib/utils";

type TabId = "export" | "saved" | "import";

interface StickyNoteExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  text: string;
  color: StickyNoteColor;
  onLoadNote: (text: string, color?: StickyNoteColor) => void;
}

export function StickyNoteExportDialog({
  open,
  onOpenChange,
  text,
  color,
  onLoadNote,
}: StickyNoteExportDialogProps) {
  const [tab, setTab] = useState<TabId>("export");
  const [noteTitle, setNoteTitle] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [ackPlaintextRisk, setAckPlaintextRisk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; msg: string } | null>(null);
  const [snapshots, setSnapshots] = useState<SavedStickyNote[]>(() => readSavedSnapshots());

  // Import tab state
  const [pendingEncryptedRaw, setPendingEncryptedRaw] = useState<string | null>(null);
  const [pendingFilename, setPendingFilename] = useState<string>("");
  const [importPassphrase, setImportPassphrase] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const sensitive = detectSensitiveNoteMaterial(text);
  const hasText = text.trim().length > 0;

  useEffect(() => {
    if (open) {
      setSnapshots(readSavedSnapshots());
      setFeedback(null);
      setAckPlaintextRisk(false);
    } else {
      abortRef.current?.abort();
      setPassphrase("");
      setConfirmPassphrase("");
      setImportPassphrase("");
      setPendingEncryptedRaw(null);
      setPendingFilename("");
      setShowPass(false);
      setBusy(false);
    }
  }, [open]);

  const handleSaveSnapshot = () => {
    setFeedback(null);
    if (!hasText) {
      setFeedback({ tone: "err", msg: "Write something in your sticky note first." });
      return;
    }
    if (sensitive.hasSensitive) {
      setFeedback({
        tone: "err",
        msg: "Browser storage is blocked while key-like text is present. Use Encrypted Export instead.",
      });
      return;
    }
    const cleanTitle =
      noteTitle.trim() ||
      text.trim().split("\n")[0]!.slice(0, 40) ||
      `Note ${new Date().toLocaleDateString()}`;
    const entry: SavedStickyNote = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: cleanTitle,
      text,
      color,
      savedAt: new Date().toISOString(),
    };
    const next = [entry, ...snapshots].slice(0, MAX_SAVED_SNAPSHOTS);
    writeSavedSnapshots(next);
    setSnapshots(next);
    setNoteTitle("");
    setFeedback({ tone: "ok", msg: `Saved "${cleanTitle}" to this browser.` });
  };

  const handleDeleteSnapshot = (id: string) => {
    const next = snapshots.filter((s) => s.id !== id);
    writeSavedSnapshots(next);
    setSnapshots(next);
  };

  const handleEncryptedExport = async () => {
    setFeedback(null);
    if (!hasText) {
      setFeedback({ tone: "err", msg: "Your sticky note is empty." });
      return;
    }
    if (passphrase.length < 8) {
      setFeedback({ tone: "err", msg: "Use a passphrase of at least 8 characters." });
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setFeedback({ tone: "err", msg: "Passphrases do not match." });
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const encryptedJson = await runLocalCrypto("encrypt", text, passphrase, controller.signal);
      const filename = buildExportFilename("psw-note.json", noteTitle);
      downloadLocalTextFile(encryptedJson, filename, "application/json;charset=utf-8");
      setPassphrase("");
      setConfirmPassphrase("");
      setFeedback({ tone: "ok", msg: `Encrypted & downloaded ${filename} locally.` });
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setFeedback({ tone: "err", msg: (err as Error).message || "Encryption failed." });
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePlainExport = (ext: "txt" | "md") => {
    setFeedback(null);
    if (!hasText) {
      setFeedback({ tone: "err", msg: "Your sticky note is empty." });
      return;
    }
    if (sensitive.hasSensitive && !ackPlaintextRisk) {
      setFeedback({
        tone: "err",
        msg: "Confirm the unencrypted plain-text warning first, or use Encrypted Export above.",
      });
      return;
    }
    const content =
      ext === "md"
        ? `# ${noteTitle.trim() || "Sticky Note"}\n\n${text}\n`
        : text;
    const filename = buildExportFilename(ext, noteTitle);
    const mime = ext === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    downloadLocalTextFile(content, filename, mime);
    setFeedback({ tone: "ok", msg: `Downloaded ${filename} locally.` });
  };

  const handleFilePicked = async (file: File | undefined) => {
    setFeedback(null);
    setPendingEncryptedRaw(null);
    setPendingFilename("");
    if (!file) return;
    if (file.size > MAX_NOTE_IMPORT_BYTES) {
      setFeedback({ tone: "err", msg: "File is too large (256 KB limit for sticky notes)." });
      return;
    }
    try {
      const raw = await file.text();
      let looksEncrypted = false;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && typeof parsed.ciphertext === "string" && typeof parsed.salt === "string") {
          looksEncrypted = true;
        }
      } catch {
        // Plain text file
      }
      if (looksEncrypted) {
        setPendingEncryptedRaw(raw);
        setPendingFilename(file.name);
        setFeedback({ tone: "ok", msg: `Loaded encrypted file "${file.name}". Enter its passphrase to decrypt.` });
      } else {
        onLoadNote(raw);
        setFeedback({ tone: "ok", msg: `Imported "${file.name}" into your sticky note.` });
      }
    } catch {
      setFeedback({ tone: "err", msg: "Could not read that file." });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDecryptImport = async () => {
    setFeedback(null);
    if (!pendingEncryptedRaw) return;
    if (!importPassphrase) {
      setFeedback({ tone: "err", msg: "Enter the passphrase used to encrypt this file." });
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      const plaintext = await runLocalCrypto("decrypt", pendingEncryptedRaw, importPassphrase, controller.signal);
      onLoadNote(plaintext);
      setImportPassphrase("");
      setPendingEncryptedRaw(null);
      setPendingFilename("");
      setFeedback({ tone: "ok", msg: "Decrypted locally and loaded into your sticky note." });
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setFeedback({ tone: "err", msg: (err as Error).message || "Wrong passphrase or corrupted file." });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="dialog-sticky-note-export">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display">
            <ShieldCheck className="size-4 text-primary" />
            Save &amp; Export Sticky Note
          </DialogTitle>
          <DialogDescription>
            100% browser-local — nothing is ever sent to a server. Encrypt sensitive notes before saving to disk.
          </DialogDescription>
        </DialogHeader>

        {sensitive.hasSensitive && (
          <div
            data-testid="alert-sticky-note-sensitive"
            className="flex items-start gap-2 rounded-md border border-amber-500/60 bg-amber-500/12 px-3 py-2 text-[12.5px] text-amber-900 dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <span className="font-semibold">Sensitive material detected:</span> {sensitive.reason}. Browser storage is paused; use{" "}
              <span className="font-semibold">Encrypted Export</span> below to keep it protected.
            </div>
          </div>
        )}

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Sticky note save and export options"
          className="grid grid-cols-3 gap-1 rounded-md border border-border bg-muted/45 p-1"
        >
          {(
            [
              { id: "export", label: "Export file", Icon: Download },
              { id: "saved", label: `Saved (${snapshots.length})`, Icon: FolderOpen },
              { id: "import", label: "Import", Icon: Upload },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-testid={`tab-sticky-note-${id}`}
              onClick={() => {
                setTab(id);
                setFeedback(null);
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded px-2 py-1.5 text-[12.5px] font-medium transition-colors",
                tab === id
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>

        {tab === "export" && (
          <div className="space-y-3.5">
            <div>
              <label htmlFor="sticky-export-title" className="text-[12px] font-medium text-muted-foreground">
                Optional file name label
              </label>
              <input
                id="sticky-export-title"
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="e.g. puzzle-66-ranges"
                data-testid="input-sticky-export-title"
                className="mt-1 w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[13px] focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            {/* Option 1: Encrypted export */}
            <div className="space-y-2.5 rounded-md border border-emerald-500/45 bg-emerald-500/[0.06] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                  <Lock className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                  Encrypted file (.psw-note.json)
                </div>
                <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                  Recommended
                </span>
              </div>
              <p className="text-[12px] text-muted-foreground">
                Encrypted off the main thread in a local Web Worker. Compatible with Import here and the Encrypt data tool.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="relative">
                  <input
                    type={showPass ? "text" : "password"}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Passphrase (8+ chars)"
                    aria-label="Encryption passphrase"
                    autoComplete="new-password"
                    data-testid="input-sticky-encrypt-passphrase"
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 pr-8 text-[12.5px] focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? "Hide passphrase" : "Show passphrase"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showPass ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </button>
                </div>
                <input
                  type={showPass ? "text" : "password"}
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Confirm passphrase"
                  aria-label="Confirm encryption passphrase"
                  autoComplete="new-password"
                  data-testid="input-sticky-encrypt-confirm"
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[12.5px] focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
              <button
                type="button"
                disabled={!hasText || busy}
                onClick={handleEncryptedExport}
                data-testid="button-sticky-export-encrypted"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-45"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Lock className="size-3.5" />}
                Encrypt &amp; Download (.psw-note.json)
              </button>
            </div>

            {/* Option 2: Plain-text / Markdown export */}
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                <FileText className="size-3.5 text-muted-foreground" />
                Plain-text download (for non-secret notes)
              </div>
              {sensitive.hasSensitive && (
                <label className="flex items-start gap-2 text-[12px] text-amber-800 dark:text-amber-300">
                  <input
                    type="checkbox"
                    checked={ackPlaintextRisk}
                    onChange={(e) => setAckPlaintextRisk(e.target.checked)}
                    data-testid="checkbox-sticky-ack-plaintext"
                    className="mt-0.5"
                  />
                  <span>I understand this downloads an unencrypted plain-text file to my device.</span>
                </label>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!hasText || (sensitive.hasSensitive && !ackPlaintextRisk)}
                  onClick={() => handlePlainExport("txt")}
                  data-testid="button-sticky-export-txt"
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-[12.5px] font-medium hover:bg-muted disabled:opacity-45"
                >
                  <Download className="size-3.5" />
                  Download .txt
                </button>
                <button
                  type="button"
                  disabled={!hasText || (sensitive.hasSensitive && !ackPlaintextRisk)}
                  onClick={() => handlePlainExport("md")}
                  data-testid="button-sticky-export-md"
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-[12.5px] font-medium hover:bg-muted disabled:opacity-45"
                >
                  <Download className="size-3.5" />
                  Download .md
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "saved" && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Snapshot title (optional)"
                data-testid="input-sticky-snapshot-title"
                className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 text-[13px] focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="button"
                disabled={!hasText || sensitive.hasSensitive}
                onClick={handleSaveSnapshot}
                data-testid="button-sticky-save-snapshot"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[12.5px] font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-45"
              >
                <BookmarkPlus className="size-3.5" />
                Save note
              </button>
            </div>
            <p className="text-[11.5px] text-muted-foreground">
              Saved snapshots stay in this browser&apos;s local storage (up to {MAX_SAVED_SNAPSHOTS}). Private-key-like text cannot be saved here.
            </p>

            {snapshots.length === 0 ? (
              <div className="rounded-md border border-dashed border-border p-5 text-center text-[12.5px] text-muted-foreground">
                No saved snapshots yet. Click &ldquo;Save note&rdquo; above to keep a reusable copy.
              </div>
            ) : (
              <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1" data-testid="list-sticky-snapshots">
                {snapshots.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold">{item.title}</div>
                      <div className="truncate text-[11.5px] text-muted-foreground">
                        {item.text.replace(/\s+/g, " ").slice(0, 70)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onLoadNote(item.text, item.color);
                          setFeedback({ tone: "ok", msg: `Loaded "${item.title}" into sticky note.` });
                        }}
                        data-testid={`button-load-snapshot-${item.id}`}
                        className="rounded border border-border bg-background px-2 py-1 text-[11.5px] font-medium hover:bg-muted"
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSnapshot(item.id)}
                        aria-label={`Delete ${item.title}`}
                        data-testid={`button-delete-snapshot-${item.id}`}
                        className="grid size-7 place-items-center rounded border border-border bg-background text-muted-foreground hover:text-fail"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === "import" && (
          <div className="space-y-3">
            <div className="rounded-md border border-dashed border-border p-4 text-center">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.json,.psw-note.json,text/plain,text/markdown,application/json"
                onChange={(e) => handleFilePicked(e.target.files?.[0])}
                data-testid="input-sticky-import-file"
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                data-testid="button-sticky-choose-file"
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3.5 py-2 text-[12.5px] font-semibold hover:bg-muted"
              >
                <Upload className="size-3.5" />
                Choose .psw-note.json, .txt, or .md file
              </button>
              <p className="mt-2 text-[11.5px] text-muted-foreground">
                Read locally in your browser (256 KB max). Encrypted files are decrypted in an isolated local worker.
              </p>
            </div>

            {pendingEncryptedRaw && (
              <div className="space-y-2 rounded-md border border-emerald-500/45 bg-emerald-500/[0.06] p-3">
                <div className="text-[12.5px] font-semibold">
                  Decrypt <span className="font-mono">{pendingFilename}</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type={showPass ? "text" : "password"}
                    value={importPassphrase}
                    onChange={(e) => setImportPassphrase(e.target.value)}
                    placeholder="Enter passphrase"
                    autoComplete="off"
                    data-testid="input-sticky-decrypt-passphrase"
                    className="min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 text-[12.5px] focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <button
                    type="button"
                    disabled={busy || !importPassphrase}
                    onClick={handleDecryptImport}
                    data-testid="button-sticky-decrypt-import"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                  >
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Lock className="size-3.5" />}
                    Decrypt
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {feedback && (
          <div
            data-testid="text-sticky-export-feedback"
            className={cn(
              "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] font-medium",
              feedback.tone === "ok"
                ? "border-emerald-500/45 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                : "border-fail/45 bg-fail-bg text-fail",
            )}
          >
            {feedback.tone === "ok" ? <Check className="size-3.5 shrink-0" /> : <AlertTriangle className="size-3.5 shrink-0" />}
            <span>{feedback.msg}</span>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
