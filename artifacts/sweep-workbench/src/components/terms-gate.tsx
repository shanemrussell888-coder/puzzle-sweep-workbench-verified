import { useState } from "react";
import { Link } from "wouter";
import { Scale } from "lucide-react";
import { APP_NAME, COPYRIGHT_NOTICE, TERMS_VERSION, LEGAL_JURISDICTION } from "@workspace/btc-core";
import { TERMS_SUMMARY } from "@/content/legal";
import { Checkbox } from "@/components/ui/checkbox";
import { useAnalytics } from "@/hooks/use-analytics";

const KEY = "psw.termsAccepted";

function accepted(): boolean {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    const v = JSON.parse(raw) as { version?: string };
    return v.version === TERMS_VERSION;
  } catch { return false; }
}

export function TermsGate() {
  const track = useAnalytics();
  const [ok, setOk] = useState<boolean>(accepted);
  const [ticked, setTicked] = useState(false);
  if (ok) return null;
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-[hsl(214_42%_10%/0.72)] p-4 backdrop-blur-sm" data-testid="dialog-terms">
      <div role="dialog" aria-modal="true" aria-labelledby="terms-title" className="stamp flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-card-border bg-card shadow-2xl">
        <div className="flex items-center gap-3 border-b border-border bg-sidebar px-5 py-4 text-sidebar-foreground">
          <div className="grid size-9 place-items-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground"><Scale className="size-5" /></div>
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] opacity-70">Before you begin &middot; Terms v{TERMS_VERSION}</div>
            <h2 id="terms-title" className="font-display text-lg font-semibold">{APP_NAME}</h2>
          </div>
        </div>
        <div className="overflow-y-auto px-5 py-4 text-[13.5px]">
          <p className="mb-3 text-muted-foreground">This tool handles private keys that may control significant value. Read the summary below. The full text is on the <Link href="/legal" className="font-medium text-primary underline underline-offset-2" data-testid="link-terms-legal">Legal page</Link>.</p>
          {TERMS_SUMMARY.length > 0 ? (
            <ul className="space-y-2">
              {TERMS_SUMMARY.map((t, i) => (
                <li key={i} className="flex gap-2.5"><span className="mt-[3px] font-mono text-[10.5px] text-primary">{String(i + 1).padStart(2, "0")}</span><span>{t}</span></li>
              ))}
            </ul>
          ) : (
            <div className="rounded border border-dashed border-border px-3 py-2 text-muted-foreground">The terms summary is being finalized. Review the Legal page for the full Terms of Use, Disclaimer and Limitation of Liability.</div>
          )}
          <div className="mt-4 rounded-md bg-muted px-3 py-2 font-mono text-[11px] text-muted-foreground">{COPYRIGHT_NOTICE} Governing jurisdiction: {LEGAL_JURISDICTION}.</div>
        </div>
        <div className="border-t border-border bg-background/60 px-5 py-4">
          <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
            <Checkbox checked={ticked} onCheckedChange={(v) => setTicked(v === true)} data-testid="checkbox-accept-terms" className="mt-0.5" />
            <span>I have read and agree to the Terms of Use, Disclaimer and Limitation of Liability</span>
          </label>
          <button
            type="button"
            disabled={!ticked}
            data-testid="button-accept-terms"
            onClick={() => {
              try { localStorage.setItem(KEY, JSON.stringify({ version: TERMS_VERSION, acceptedAt: new Date().toISOString() })); } catch { /* ignore */ }
              setOk(true);
              track({ name: "terms_accepted" });
            }}
            className="mt-3 w-full rounded-md bg-primary px-4 py-2.5 font-display text-[14px] font-semibold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
          >
            Accept and open the workbench
          </button>
        </div>
      </div>
    </div>
  );
}
