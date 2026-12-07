import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Binary, Gauge, KeyRound, Hammer, Grid3x3, Radar, ShieldCheck, Scale, Settings2, Trash2, WifiOff, Wifi, Lock, Sun, Moon, Monitor, Check, ArrowLeftRight, KeySquare, Clock, GraduationCap, LockKeyhole } from "lucide-react";
import { useHealthCheck, getHealthCheckQueryKey } from "@workspace/api-client-react";
import { APP_CREATOR, APP_NAME, COPYRIGHT_NOTICE } from "@workspace/btc-core";
import { useWorkbench, isValidHHMM } from "@/context/workbench";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Dot } from "@/components/kit";
import { cn } from "@/lib/utils";
import { useAnalytics } from "@/hooks/use-analytics";

const NAV = [
  { href: "/", label: "Command", icon: Gauge },
  { href: "/verify", label: "Verify key", icon: KeyRound },
  { href: "/build", label: "Build sweep", icon: Hammer },
  { href: "/decode", label: "Decode tx", icon: Binary },
  { href: "/puzzles", label: "Puzzles", icon: Grid3x3 },
  { href: "/monitor", label: "Monitor", icon: Radar },
  { href: "/convert", label: "Address converter", icon: ArrowLeftRight },
  { href: "/keys", label: "Key Converter Tool", icon: KeySquare },
  { href: "/encrypt", label: "Encrypt data", icon: LockKeyhole },
  { href: "/security", label: "Security guide", icon: ShieldCheck },
  { href: "/practice", label: "Practice", icon: GraduationCap },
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
      <button type="button" data-testid="button-mode-online" onClick={() => setOffline(false)} className={cn("flex items-center gap-1.5 rounded px-2.5 py-1 transition-colors", !offline ? "bg-info text-on-status" : "text-muted-foreground hover:text-foreground")}>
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
  const track = useAnalytics();
  const { offline, setOffline, autoWipeMinutes, setAutoWipeMinutes, heldKey, wipeKey, theme, setTheme, themeSchedule, setThemeSchedule, resolvedTheme } = useWorkbench();
  const [draft, setDraft] = useState(String(autoWipeMinutes));
  const n = Number(draft);
  const valid = Number.isInteger(n) && n >= 1 && n <= 240;
  const wipeDirty = valid && n !== autoWipeMinutes;
  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (v) setDraft(String(autoWipeMinutes)); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Workbench settings</DialogTitle>
          <DialogDescription>Changes save automatically as you make them. Only these non-secret preferences are stored in this browser.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-md border border-border p-3">
            <div className="flex items-center gap-1.5 text-[13.5px] font-medium">{resolvedTheme === "dark" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}Theme</div>
            <div className="text-[12px] text-muted-foreground">High-contrast night palette for long monitoring sessions, follow your device's light/dark setting, or go dark on a schedule. Remembered on this device.</div>
            <div role="radiogroup" aria-label="Theme" className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-md border border-border bg-muted/40 p-1">
              {([
                { value: "light", label: "Light", Icon: Sun },
                { value: "dark", label: "Dark", Icon: Moon },
                { value: "system", label: "Match device", Icon: Monitor },
                { value: "scheduled", label: "Scheduled", Icon: Clock },
              ] as const).map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={theme === value}
                  onClick={() => {
                    if (theme === value) return;
                    setTheme(value);
                    track({ name: "theme_changed", theme: value });
                  }}
                  data-testid={`button-theme-${value}`}
                  className={`flex items-center justify-center gap-1.5 rounded px-2 py-1.5 text-[12.5px] font-medium transition-colors ${theme === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  <Icon className="size-3.5" />{label}
                </button>
              ))}
            </div>
            {theme === "system" && <div className="mt-1.5 text-[12px] text-muted-foreground">Your device is currently set to {resolvedTheme}.</div>}
            {theme === "scheduled" && (
              <div className="mt-2">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <label htmlFor="theme-dark-from" className="text-muted-foreground">Dark from</label>
                  <input
                    id="theme-dark-from"
                    type="time"
                    value={themeSchedule.darkFrom}
                    onChange={(e) => { if (isValidHHMM(e.target.value)) setThemeSchedule({ ...themeSchedule, darkFrom: e.target.value }); }}
                    data-testid="input-theme-dark-from"
                    className="h-8 rounded-md border border-input bg-background px-2 font-mono text-[12.5px]"
                  />
                  <label htmlFor="theme-dark-until" className="text-muted-foreground">until</label>
                  <input
                    id="theme-dark-until"
                    type="time"
                    value={themeSchedule.darkUntil}
                    onChange={(e) => { if (isValidHHMM(e.target.value)) setThemeSchedule({ ...themeSchedule, darkUntil: e.target.value }); }}
                    data-testid="input-theme-dark-until"
                    className="h-8 rounded-md border border-input bg-background px-2 font-mono text-[12.5px]"
                  />
                </div>
                <div className="mt-1.5 text-[12px] text-muted-foreground" data-testid="text-theme-schedule-status">
                  {themeSchedule.darkFrom === themeSchedule.darkUntil
                    ? "Start and end are the same, so the theme stays light all day."
                    : `Uses this computer's local time. It's ${resolvedTheme} right now.`}
                </div>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
            <div>
              <div className="text-[13.5px] font-medium">Offline mode</div>
              <div className="text-[12px] text-muted-foreground">Disables API calls, not page downloads or your connection. Prepare tools before disconnecting. Puzzle data uses the embedded dataset.</div>
            </div>
            <Switch checked={offline} onCheckedChange={setOffline} data-testid="switch-offline" />
          </div>
          <div className="rounded-md border border-border p-3">
            <label htmlFor="wipe-min" className="text-[13.5px] font-medium">Automatic key wipe after inactivity</label>
            <div className="mt-2 flex items-center gap-2">
              <input id="wipe-min" data-testid="input-autowipe" value={draft} onChange={(e) => setDraft(e.target.value)} inputMode="numeric" className="w-24 rounded-md border border-input bg-background px-2 py-1.5 font-mono text-sm" />
              <span className="text-[13px] text-muted-foreground">minutes (1 to 240)</span>
              {wipeDirty ? (
                <button type="button" data-testid="button-save-autowipe" onClick={() => setAutoWipeMinutes(n)} className="ml-auto rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-medium text-accent-foreground">Save</button>
              ) : (
                valid && <span className="ml-auto flex items-center gap-1 text-[12px] text-muted-foreground" data-testid="text-autowipe-saved"><Check className="size-3.5" />Saved</span>
              )}
            </div>
            {!valid && <div className="mt-1 text-[12px] text-fail">Enter a whole number between 1 and 240.</div>}
          </div>
          <button type="button" disabled={!heldKey} onClick={() => { wipeKey(); onOpenChange(false); }} data-testid="button-settings-wipe" className="flex w-full items-center justify-center gap-2 rounded-md border border-fail/40 bg-fail-bg px-3 py-2 text-[13px] font-semibold text-fail disabled:opacity-40">
            <Trash2 className="size-4" />Wipe key from memory now
          </button>
          <div className="flex justify-end">
            <button type="button" onClick={() => onOpenChange(false)} data-testid="button-settings-done" className="rounded-md bg-primary px-4 py-1.5 text-[13px] font-medium text-primary-foreground">Done</button>
          </div>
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
  const { offline, browserOnline } = useWorkbench();
  const [settings, setSettings] = useState(false);
  const health = useHealthCheck({ query: { enabled: !offline && browserOnline, queryKey: getHealthCheckQueryKey(), refetchInterval: 60000 } });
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
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} data-testid={"nav-" + (n.href.replace("/", "") || "home")}
              className={cn("group flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] transition-colors", isActive(n.href) ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-[inset_2px_0_0_hsl(var(--sidebar-primary))]" : "opacity-75 hover:bg-sidebar-accent/60 hover:opacity-100", n.href === "/security" && "mt-4")}>
              <n.icon className={cn("size-4", isActive(n.href) && "text-sidebar-primary")} />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="m-3 rounded-md border border-sidebar-border p-3 font-mono text-[10.5px] uppercase tracking-wider">
          <div className="flex items-center justify-between"><span className="opacity-60">Mode</span><span className={offline ? "text-sidebar-primary" : ""}>{offline ? "Offline mode" : "Online"}</span></div>
          <div className="mt-1 flex items-center justify-between"><span className="opacity-60">API</span><span className="flex items-center gap-1.5"><Dot tone={apiTone} />{offline ? "disabled" : health.isError ? "down" : health.data ? "ok" : "..."}</span></div>
          <div className="mt-1 flex items-center justify-between"><span className="opacity-60">Signing</span><span>in-browser</span></div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn("sticky top-0 z-40 border-b backdrop-blur", offline ? "border-accent/30 bg-accent/[0.06]" : "border-border bg-background/85")}>
          {offline && <div className="bg-accent px-4 py-1 text-center font-mono text-[10.5px] uppercase tracking-[0.2em] text-accent-foreground" data-testid="banner-offline">Offline mode &middot; API calls disabled &middot; not a physical disconnect</div>}
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 md:px-6">
            <Link href="/" className="flex w-full min-w-0 flex-col sm:w-auto lg:hidden" data-testid="link-home-mobile">
              <span className="whitespace-nowrap font-display text-[18px] font-bold leading-tight sm:text-[24px]">{APP_NAME}</span>
              <span className="truncate text-[11px] text-muted-foreground sm:text-[11.5px]">Created by <span className="font-semibold text-foreground">{APP_CREATOR}</span></span>
            </Link>
            <div className="ml-auto flex items-center gap-2">
              <KeyChip />
              <ModeToggle />
              <button type="button" onClick={() => setSettings(true)} data-testid="button-settings" className="grid size-8 place-items-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground" title="Settings"><Settings2 className="size-4" /></button>
            </div>
          </div>
          <nav aria-label="Workbench pages" className="flex flex-wrap gap-1 px-3 pb-2 lg:hidden">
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
