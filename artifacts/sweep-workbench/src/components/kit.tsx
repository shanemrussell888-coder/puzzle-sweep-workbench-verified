import { useState, type ReactNode } from "react";
import { Check, Copy, Eye, EyeOff, CircleCheck, CircleX, TriangleAlert, Info } from "lucide-react";
import type { CheckResult } from "@workspace/btc-core";
import { cn } from "@/lib/utils";

export type Tone = "pass" | "fail" | "warn" | "info" | "neutral";

export const toneClass: Record<Tone, string> = {
  pass: "text-pass bg-pass-bg border-pass/30",
  fail: "text-fail bg-fail-bg border-fail/30",
  warn: "text-warn bg-warn-bg border-warn/30",
  info: "text-info bg-info-bg border-info/30",
  neutral: "text-muted-foreground bg-muted border-border",
};

export const toneIcon: Record<Tone, typeof Info> = {
  pass: CircleCheck,
  fail: CircleX,
  warn: TriangleAlert,
  info: Info,
  neutral: Info,
};

export function Pill({ tone, children, className, testId }: { tone: Tone; children: ReactNode; className?: string; testId?: string }) {
  return (
    <span data-testid={testId} className={cn("inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider", toneClass[tone], className)}>
      {children}
    </span>
  );
}

export function Dot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
  const c = { pass: "bg-pass", fail: "bg-fail", warn: "bg-warn", info: "bg-info", neutral: "bg-muted-foreground" }[tone];
  return <span className={cn("inline-block size-2 rounded-full", c, pulse && "pulse-dot")} />;
}

export type Accent = "orange" | "blue" | "teal" | "rose" | "amber" | "violet" | "green" | "indigo" | "slate";
export const ACCENTS: Accent[] = ["blue", "teal", "orange", "violet", "green", "amber", "indigo", "rose"];

/** Fixed colours for common section types, so the same kind of section looks the same everywhere. */
const KICKER_ACCENT: Record<string, Accent> = {
  monitor: "blue", chain: "teal", alerts: "rose", fees: "amber", targets: "orange",
  provenance: "slate", identity: "blue", history: "indigo", "front-running": "rose",
  input: "teal", "secure input": "orange", breakdown: "violet", integrity: "green",
  derivation: "indigo", interpretations: "teal", "ambiguous input": "amber", schedule: "violet",
};

export function accentFor(label: unknown): Accent {
  const key = typeof label === "string" ? label.trim().toLowerCase() : "";
  if (!key) return "slate";
  if (KICKER_ACCENT[key]) return KICKER_ACCENT[key];
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ACCENTS[h % ACCENTS.length];
}

export function Panel({ title, kicker, right, children, className, bodyClass, testId, accent }: { title?: ReactNode; kicker?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; testId?: string; accent?: Accent }) {
  const a = accent ?? accentFor(typeof kicker === "string" ? kicker : typeof title === "string" ? title : "");
  return (
    <section data-testid={testId} className={cn("rise panel-frame overflow-hidden rounded-lg bg-card shadow-sm", "accent-" + a, className)}>
      {(title || right) && (
        <header className="panel-banner flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            {kicker && <div className="panel-kicker font-mono text-[11px] font-semibold uppercase tracking-[0.16em]">{kicker}</div>}
            {title && <h2 className="panel-heading font-display text-[18px] font-bold leading-snug">{title}</h2>}
          </div>
          {right}
        </header>
      )}
      <div className={cn("p-4", bodyClass)}>{children}</div>
    </section>
  );
}

export function CopyButton({ value, label, className, testId }: { value: string; label?: string; className?: string; testId?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      data-testid={testId ?? "button-copy"}
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1400); } catch { /* clipboard blocked */ }
      }}
      className={cn("inline-flex shrink-0 items-center gap-1 rounded border border-border bg-background/70 px-1.5 py-1 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground", done && "border-pass/40 text-pass", className)}
      title="Copy to clipboard"
    >
      {done ? <Check className="size-3" /> : <Copy className="size-3" />}
      {label ?? (done ? "Copied" : "Copy")}
    </button>
  );
}

export function DataRow({ label, value, mono = true, secret, hint, testId }: { label: string; value: string; mono?: boolean; secret?: boolean; hint?: string; testId?: string }) {
  const [shown, setShown] = useState(!secret);
  return (
    <div className="group grid grid-cols-1 gap-1 border-b border-dashed border-border py-2 last:border-0 sm:grid-cols-[180px_1fr_auto] sm:items-start sm:gap-3">
      <div className="pt-0.5">
        <div className="text-[12px] font-medium text-muted-foreground">{label}</div>
        {hint && <div className="text-[10.5px] text-muted-foreground/80">{hint}</div>}
      </div>
      <div data-testid={testId} className={cn("min-w-0 break-all text-[13px]", mono && "font-mono", !shown && "select-none tracking-widest text-muted-foreground")}>
        {shown ? value : "\u2022".repeat(Math.min(48, Math.max(12, value.length)))}
      </div>
      <div className="flex gap-1.5">
        {secret && (
          <button type="button" data-testid={(testId ?? "secret") + "-reveal"} onClick={() => setShown((s) => !s)} className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-1 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground hover:text-foreground">
            {shown ? <EyeOff className="size-3" /> : <Eye className="size-3" />}{shown ? "Hide" : "Reveal"}
          </button>
        )}
        <CopyButton value={value} testId={(testId ?? "value") + "-copy"} />
      </div>
    </div>
  );
}

export function CheckList({ checks, compact, testId }: { checks: CheckResult[]; compact?: boolean; testId?: string }) {
  if (!checks.length) return <div className="text-sm text-muted-foreground">No checks reported.</div>;
  const counts = { pass: 0, fail: 0, warn: 0, info: 0 };
  checks.forEach((c) => { counts[c.status]++; });
  return (
    <div data-testid={testId}>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {(["pass", "fail", "warn", "info"] as const).map((k) => counts[k] > 0 && <Pill key={k} tone={k}>{counts[k]} {k}</Pill>)}
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
        {checks.map((c, i) => {
          const Icon = toneIcon[c.status];
          return (
            <li key={c.id + i} data-testid={"check-" + c.id} className={cn("rise flex gap-2.5 bg-card px-3", compact ? "py-1.5" : "py-2")} style={{ animationDelay: i * 25 + "ms" }}>
              <span className={cn("mt-0.5 w-1 shrink-0 self-stretch rounded-full", { pass: "bg-pass", fail: "bg-fail", warn: "bg-warn", info: "bg-info" }[c.status])} />
              <Icon className={cn("mt-0.5 size-4 shrink-0", { pass: "text-pass", fail: "text-fail", warn: "text-warn", info: "text-info" }[c.status])} />
              <div className="min-w-0">
                <div className="text-[13px] font-medium">{c.label}</div>
                {c.detail && <div className="break-words text-[12px] text-muted-foreground">{c.detail}</div>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function MessageList({ errors, warnings }: { errors?: string[]; warnings?: string[] }) {
  if (!errors?.length && !warnings?.length) return null;
  return (
    <div className="space-y-1.5">
      {errors?.map((e, i) => <Banner key={"e" + i} tone="fail">{e}</Banner>)}
      {warnings?.map((w, i) => <Banner key={"w" + i} tone="warn">{w}</Banner>)}
    </div>
  );
}

export function Banner({ tone, title, children, className, testId }: { tone: Tone; title?: ReactNode; children?: ReactNode; className?: string; testId?: string }) {
  const Icon = toneIcon[tone];
  return (
    <div data-testid={testId} className={cn("rise flex gap-2.5 rounded-md border px-3 py-2 text-[13px]", toneClass[tone], className)}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 text-foreground/90">
        {title && <div className="font-semibold text-foreground">{title}</div>}
        {children}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, tone, testId }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; testId?: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      <div data-testid={testId} className={cn("tnum truncate font-display text-xl font-bold", tone && tone !== "neutral" && { pass: "text-pass", fail: "text-fail", warn: "text-warn", info: "text-info" }[tone])}>{value}</div>
      {sub && <div className="truncate text-[11.5px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-7 animate-pulse rounded bg-muted" style={{ opacity: 1 - i * 0.15 }} />
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: typeof Info; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid-paper flex flex-col items-center justify-center rounded-md border border-dashed border-border px-6 py-10 text-center">
      <div className="mb-3 grid size-10 place-items-center rounded-full border border-border bg-card"><Icon className="size-5 text-muted-foreground" /></div>
      <div className="font-display text-[16px] font-bold">{title}</div>
      {children && <div className="mt-1 max-w-md text-[13px] text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ title, message, onRetry, retryLabel }: { title?: string; message?: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div className="rounded-md border border-fail/30 bg-fail-bg px-4 py-3 text-[13px]">
      <div role="alert" aria-atomic="true">
        <div className="flex items-center gap-2 font-semibold text-fail"><CircleX className="size-4" />{title ?? "Request failed"}</div>
        {message && <div className="mt-1 text-foreground/80">{message}</div>}
      </div>
      {onRetry && <button type="button" aria-label={retryLabel} data-testid="button-retry" onClick={onRetry} className="mt-2 rounded border border-fail/40 px-2 py-1 font-mono text-[11px] uppercase tracking-wide text-fail hover:bg-fail/10">Retry</button>}
    </div>
  );
}

export function OfflineNotice({ what, onGoOnline }: { what: string; onGoOnline?: () => void }) {
  return (
    <div className="rounded-md border border-dashed border-info/40 bg-info-bg/60 px-3 py-2 text-[12.5px] text-info">
      Offline mode is on. {what} is unavailable until you switch back to online mode.
      {onGoOnline && (
        <button type="button" onClick={onGoOnline} data-testid="button-return-online" className="ml-2 rounded border border-info/40 px-2 py-1 font-semibold hover:bg-info/10">
          Return to online mode
        </button>
      )}
    </div>
  );
}

export function errMsg(e: unknown): string {
  if (!e) return "Unknown error";
  if (typeof e === "object" && e !== null) {
    const any = e as { data?: { error?: string }; message?: string };
    if (any.data?.error) return any.data.error;
    if (any.message) return any.message;
  }
  return String(e);
}

export function PageHeader({ kicker, title, children, right }: { kicker: string; title: string; children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="rise mb-5 flex flex-col gap-3 border-b border-border pb-4 md:flex-row md:items-end md:justify-between">
      <div>
        <div className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.2em] text-primary">{kicker}</div>
        <h1 className="font-display text-[32px] font-extrabold leading-tight md:text-[38px]">{title}</h1>
        {children && <p className="mt-1 max-w-2xl text-[13.5px] text-muted-foreground">{children}</p>}
      </div>
      {right}
    </div>
  );
}

export const riskTone = (level: string): Tone =>
  level === "critical" || level === "extreme" ? "fail" : level === "high" ? "warn" : level === "elevated" || level === "moderate" ? "info" : level === "solved" ? "neutral" : "pass";
