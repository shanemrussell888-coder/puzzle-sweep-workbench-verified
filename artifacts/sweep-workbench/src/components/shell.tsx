import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Binary, Gauge, KeyRound, Hammer, Grid3x3, Radar, ShieldCheck, Scale, Settings2, Trash2, WifiOff, Wifi, Lock } from "lucide-react";
import { useHealthCheck, getHealthCheckQueryKey } from "@workspace/api-client-react";
import { APP_CREATOR, APP_NAME, COPYRIGHT_NOTICE } from "@workspace/btc-core";
import { useWorkbench } from "@/context/workbench";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Dot } from "@/components/kit";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Command", icon: Gauge },
  { href: "/verify", label: "Verify key", icon: KeyRound },
  { href: "/build", label: "Build sweep", icon: Hammer },
  { href: "/decode", label: "Decode tx", icon: Binary },
  { href: "/puzzles", label: "Puzzles", icon: Grid3x3 },
  { href: "/monitor", label: "Monitor", icon: Radar },
  { href: "/security", label: "Security guide", icon: ShieldCheck },
  { href: "/legal", label: "Legal", icon: Scale },
];

function fmtCountdown(s: number) {
  const m = Math.floor(s / 60);
  return m + ":" + String(s % 60).padStart(2, "0");
}

function ModeToggle() {
  const { offline, setOffline } = useWorkbench();
  return (
    <div className="flex rounded-md border border-border bg-background p-0.5 font-mono text-[11px] uppercase tracking-wider" data-testid="toggle-mode">
      <button type="button" data-testid="button-mode-online" onClick={() => setOffline(false)} className={cn("flex items-center gap-1.5 rounded px-2.5 py-1 transition-colors", !offline ? "bg-info text-white" : "text-muted-foreground hover:text-foreground")}>
        <Wifi className="size-3.5" />Online
      </button>
      <button type="button" data-testid="button-mode-offline" onClick={() => setOffline(true)} className={cn("flex items-center gap-1.5 rounded px-2.5 py-1 transition-colors", offline ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground")}>
        <WifiOff className="size-3.5" />Offline
      </button>
    </div>
  );
}

function KeyChip() {
  const { heldKey, wipeKey, secondsUntilWipe } = useWorkbench();
  if (!heldKey) {
    return (
      <div className="hidden items-center gap-1.5 rounded-md border border-dashed border-border px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground sm:flex" data-testid="status-key-empty">
        <Lock className="size-3.5" />No key in memory
      </div>
    );
  }
  const low = secondsUntilWipe !== null && secondsUntilWipe < 120;
  return (
    <div className="flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 py-0.5 pl-2.5 pr-0.5" data-testid="status-key-held">
      <Dot tone="fail" pulse />
      <span className="font-mono text-[11px] uppercase tracking-wider text-primary">Key held</span>
      {secondsUntilWipe !== null && <span className={cn("hidden font-mono text-[11px] tnum sm:inline", low ? "text-fail" : "text-muted-foreground")} data-testid="text-wipe-countdown">auto-wipe {fmtCountdown(secondsUntilWipe)}</span>}
      <button type="button" onClick={() => wipeKey()} data-testid="button-wipe-key" className="ml-1 inline-flex items-center gap-1 rounded bg-primary px-2 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-primary-foreground hover:opacity-90">
        <Trash2 className="size-3.5" />Wipe
      </button>
    </div>
  );
}

function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { offline, setOffline, autoWipeMinutes, setAutoWipeMinutes, heldKey, wipeKey } = useWorkbench();
  const [draft, setDraft] = useState(String(autoWipeMinutes));
  const n = Number(draft);
  const valid = Number.isInteger(n) && n >= 1 && n <= 240;
  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (v) setDraft(String(autoWipeMinutes)); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Workbench settings</DialogTitle>
          <DialogDescription>Only these two non-secret preferences are stored in this browser.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
            <div>
              <div className="text-[13.5px] font-medium">Offline mode</div>
              <div className="text-[12px] text-muted-foreground">Disables every network request. Puzzle data falls back to the embedded dataset.</div>
            </div>
            <Switch checked={offline} onCheckedChange={setOffline} data-testid="switch-offline" />
          </div>
          <div className="rounded-md border border-border p-3">
            <label htmlFor="wipe-min" className="text-[13.5px] font-medium">Automatic key wipe after inactivity</label>
            <div className="mt-2 flex items-center gap-2">
              <input id="wipe-min" data-testid="input-autowipe" value={draft} onChange={(e) => setDraft(e.target.value)} inputMode="numeric" className="w-24 rounded-md border border-input bg-background px-2 py-1.5 font-mono text-sm" />
              <span className="text-[13px] text-muted-foreground">minutes (1 to 240)</span>
              <button type="button" disabled={!valid} data-testid="button-save-autowipe" onClick={() => setAutoWipeMinutes(n)} className="ml-auto rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-medium text-accent-foreground disabled:opacity-40">Save</button>
            </div>
            {!valid && <div className="mt-1 text-[12px] text-fail">Enter a whole number between 1 and 240.</div>}
          </div>
          <button type="button" disabled={!heldKey} onClick={() => { wipeKey(); onOpenChange(false); }} data-testid="button-settings-wipe" className="flex w-full items-center justify-center gap-2 rounded-md border border-fail/40 bg-fail-bg px-3 py-2 text-[13px] font-semibold text-fail disabled:opacity-40">
            <Trash2 className="size-4" />Wipe key from memory now
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function Footer() {
  return (
    <footer className="mt-12 flex flex-col gap-2 border-t border-border py-5 text-[12px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between" data-testid="footer">
      <span data-testid="text-copyright">{COPYRIGHT_NOTICE}</span>
      <span className="flex gap-4">
        <Link href="/legal" className="hover:text-foreground" data-testid="link-footer-legal">Legal &amp; Terms</Link>
        <Link href="/security" className="hover:text-foreground" data-testid="link-footer-security">Security guide</Link>
      </span>
    </footer>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { offline } = useWorkbench();
  const [settings, setSettings] = useState(false);
  const health = useHealthCheck({ query: { enabled: !offline, queryKey: getHealthCheckQueryKey(), refetchInterval: 60000 } });
  const apiTone = offline ? "neutral" : health.isError ? "fail" : health.data ? "pass" : "warn";
  const isActive = (href: string) => (href === "/" ? location === "/" : location.startsWith(href));

  return (
    <div className="flex min-h-[100dvh]">
      <aside className="sticky top-0 hidden h-[100dvh] w-64 shrink-0 flex-col bg-sidebar text-sidebar-foreground lg:flex">
        <Link href="/" className="block border-b border-sidebar-border px-5 pb-5 pt-6" data-testid="link-home">
          <div className="mb-3 grid size-11 place-items-center rounded-md bg-sidebar-primary font-display text-[20px] font-bold text-sidebar-primary-foreground">PS</div>
          <div className="font-display text-[28px] font-bold leading-[1.05]">Puzzle Sweep</div>
          <div className="mt-1 font-mono text-[20px] font-semibold uppercase tracking-[0.14em] text-sidebar-primary">Workbench</div>
          <div className="mt-2.5 text-[12.5px] opacity-85" data-testid="text-creator">Created by <span className="font-semibold">{APP_CREATOR}</span></div>
        </Link>
        <nav className="flex-1 space-y-0.5 px-3">
          {NAV.map((n, i) => (
            <Link key={n.href} href={n.href} data-testid={"nav-" + (n.href.replace("/", "") || "home")}
              className={cn("group flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] transition-colors", isActive(n.href) ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-[inset_2px_0_0_hsl(var(--sidebar-primary))]" : "opacity-75 hover:bg-sidebar-accent/60 hover:opacity-100", i === 6 && "mt-4")}>
              <n.icon className={cn("size-4", isActive(n.href) && "text-sidebar-primary")} />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="m-3 rounded-md border border-sidebar-border p-3 font-mono text-[10.5px] uppercase tracking-wider">
          <div className="flex items-center justify-between"><span className="opacity-60">Mode</span><span className={offline ? "text-sidebar-primary" : ""}>{offline ? "Air-gapped" : "Online"}</span></div>
          <div className="mt-1 flex items-center justify-between"><span className="opacity-60">API</span><span className="flex items-center gap-1.5"><Dot tone={apiTone} />{offline ? "disabled" : health.isError ? "down" : health.data ? "ok" : "..."}</span></div>
          <div className="mt-1 flex items-center justify-between"><span className="opacity-60">Signing</span><span>in-browser</span></div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn("sticky top-0 z-40 border-b backdrop-blur", offline ? "border-accent/30 bg-[hsl(214_42%_16%/0.06)]" : "border-border bg-background/85")}>
          {offline && <div className="bg-accent px-4 py-1 text-center font-mono text-[10.5px] uppercase tracking-[0.2em] text-accent-foreground" data-testid="banner-offline">Offline mode &middot; no network requests are made</div>}
          <div className="flex items-center gap-2 px-4 py-2.5 md:px-6">
            <Link href="/" className="flex flex-col lg:hidden" data-testid="link-home-mobile">
              <span className="font-display text-[24px] font-bold leading-tight">{APP_NAME}</span>
              <span className="text-[11.5px] text-muted-foreground">Created by <span className="font-semibold text-foreground">{APP_CREATOR}</span></span>
            </Link>
            <div className="ml-auto flex items-center gap-2">
              <KeyChip />
              <ModeToggle />
              <button type="button" onClick={() => setSettings(true)} data-testid="button-settings" className="grid size-8 place-items-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground" title="Settings"><Settings2 className="size-4" /></button>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className={cn("shrink-0 rounded-md px-2.5 py-1 text-[12px]", isActive(n.href) ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>{n.label}</Link>
            ))}
          </nav>
        </header>
        <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-6 md:px-6">
          {children}
          <Footer />
        </main>
      </div>
      <SettingsDialog open={settings} onOpenChange={setSettings} />
    </div>
  );
}
