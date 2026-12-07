import { useId } from "react";
import { Plus, Trash2 } from "lucide-react";
import { parseBtcAmount, parseSatsAmount, validateUtxo, type DerivedKey, type UtxoInput, type UtxoValidation } from "@workspace/btc-core";
import { attempt } from "@/lib/safe";
import { CheckList, Pill } from "@/components/kit";
import { cn } from "@/lib/utils";

export interface ManualRow { id: number; txid: string; vout: string; amount: string; unit: "sats" | "btc"; spk: string; prevHex: string }

export const newRow = (id: number): ManualRow => ({ id, txid: "", vout: "0", amount: "", unit: "sats", spk: "", prevHex: "" });

export function manualToUtxo(r: ManualRow): { utxo: UtxoInput | null; error: string | null } {
  if (!/^[0-9a-fA-F]{64}$/.test(r.txid.trim())) return { utxo: null, error: "txid must be 64 hex characters" };
  const vout = Number(r.vout);
  if (!Number.isInteger(vout) || vout < 0) return { utxo: null, error: "vout must be a non-negative integer" };
  const amt = attempt(() => (r.unit === "btc" ? parseBtcAmount(r.amount) : parseSatsAmount(r.amount))).value;
  if (!amt || !amt.ok || !amt.sats) return { utxo: null, error: amt?.error ?? "Invalid amount" };
  const spk = r.spk.trim();
  const prev = r.prevHex.replace(/\s+/g, "");
  if (!spk && !prev) return { utxo: null, error: "Provide the scriptPubKey hex or the full previous transaction" };
  return { utxo: { txid: r.txid.trim().toLowerCase(), vout, valueSats: amt.sats, scriptPubKeyHex: spk || undefined, prevTxHex: prev || undefined, origin: "manual" }, error: null };
}

export function validateRow(r: ManualRow, key: DerivedKey | null): { utxo: UtxoInput | null; error: string | null; v: UtxoValidation | null } {
  const c = manualToUtxo(r);
  if (!c.utxo || !key) return { ...c, v: null };
  const v = attempt(() => validateUtxo(c.utxo!, key));
  return { utxo: c.utxo, error: v.error, v: v.value };
}

const inputCls = "h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-[12.5px] outline-none focus:border-primary";

export function ManualUtxoEditor({ rows, setRows, keyData }: { rows: ManualRow[]; setRows: (fn: (r: ManualRow[]) => ManualRow[]) => void; keyData: DerivedKey | null }) {
  const editorId = useId();
  const upd = (id: number, patch: Partial<ManualRow>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-3">
      {rows.map((r, i) => {
        const res = validateRow(r, keyData);
        const ok = !!res.v?.ok;
        const touched = r.txid || r.amount || r.spk || r.prevHex;
        const id = `${editorId}-${r.id}`;
        return (
          <div key={r.id} className={cn("rounded-md border p-3", !touched ? "border-border" : ok ? "border-pass/60" : "border-fail/50")} data-testid={"manual-utxo-" + i}>
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Input {i + 1}{touched && <Pill tone={ok ? "pass" : "fail"}>{ok ? "valid" : "invalid"}</Pill>}{res.v?.matchedAddressType && <Pill tone="info">{res.v.matchedAddressType}</Pill>}</div>
              <button type="button" aria-label={`Remove input ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} data-testid={"button-remove-utxo-" + i} className="text-muted-foreground hover:text-fail"><Trash2 aria-hidden="true" className="size-4" /></button>
            </div>
            <div className="grid gap-2 md:grid-cols-[1fr_80px_200px]">
              <div>
                <label htmlFor={`${id}-txid`} className="mb-1 block text-[12px] font-medium">Input {i + 1} txid</label>
                <input id={`${id}-txid`} className={inputCls} placeholder="txid (64 hex)" value={r.txid} onChange={(e) => upd(r.id, { txid: e.target.value })} data-testid={"input-utxo-txid-" + i} spellCheck={false} />
              </div>
              <div>
                <label htmlFor={`${id}-vout`} className="mb-1 block text-[12px] font-medium">Input {i + 1} vout</label>
                <input id={`${id}-vout`} className={inputCls} placeholder="vout" value={r.vout} onChange={(e) => upd(r.id, { vout: e.target.value })} data-testid={"input-utxo-vout-" + i} inputMode="numeric" />
              </div>
              <div>
                <label htmlFor={`${id}-amount`} className="mb-1 block text-[12px] font-medium">Input {i + 1} value ({r.unit})</label>
                <div className="flex gap-1">
                  <input id={`${id}-amount`} className={inputCls} placeholder="value" value={r.amount} onChange={(e) => upd(r.id, { amount: e.target.value })} data-testid={"input-utxo-amount-" + i} />
                  <button type="button" onClick={() => upd(r.id, { unit: r.unit === "sats" ? "btc" : "sats" })} data-testid={"button-utxo-unit-" + i} className="h-9 w-14 shrink-0 rounded-md border border-border font-mono text-[11px] uppercase">{r.unit}</button>
                </div>
              </div>
            </div>
            <label htmlFor={`${id}-spk`} className="mb-1 mt-2 block text-[12px] font-medium">Input {i + 1} scriptPubKey hex (required unless previous transaction given)</label>
            <input id={`${id}-spk`} className={inputCls} placeholder="scriptPubKey hex (required unless previous tx given)" value={r.spk} onChange={(e) => upd(r.id, { spk: e.target.value })} data-testid={"input-utxo-spk-" + i} spellCheck={false} />
            <label htmlFor={`${id}-prevhex`} className="mb-1 mt-2 block text-[12px] font-medium">Input {i + 1} previous transaction hex (optional; required by some legacy signers)</label>
            <textarea id={`${id}-prevhex`} className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-[11.5px] outline-none focus:border-primary" rows={2} placeholder="Optional: full previous transaction hex (hash-verified; required by some signers for legacy inputs)" value={r.prevHex} onChange={(e) => upd(r.id, { prevHex: e.target.value })} data-testid={"input-utxo-prevhex-" + i} spellCheck={false} />
            {touched && res.error && <div className="mt-2 text-[12px] text-fail">{res.error}</div>}
            {res.v && <div className="mt-2"><CheckList checks={res.v.checks} compact />{res.v.errors.map((e, k) => <div key={k} className="mt-1 text-[12px] text-fail">{e}</div>)}</div>}
          </div>
        );
      })}
      <button type="button" onClick={() => setRows((rs) => [...rs, newRow(Date.now())])} data-testid="button-add-utxo" className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2 text-[12.5px] text-muted-foreground hover:border-foreground/40 hover:text-foreground"><Plus className="size-4" />Add input</button>
    </div>
  );
}
