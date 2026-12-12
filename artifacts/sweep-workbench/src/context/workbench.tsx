import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onlineManager } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";

const OFFLINE_KEY = "psw.offlineMode";
const WIPE_KEY = "psw.autoWipeMinutes";
const THEME_KEY = "psw.theme";
const SCHEDULE_FROM_KEY = "psw.themeDarkFrom";
const SCHEDULE_UNTIL_KEY = "psw.themeDarkUntil";
const DEFAULT_DARK_FROM = "19:00";
const DEFAULT_DARK_UNTIL = "07:00";

export type Theme = "light" | "dark";
/**
 * What the user picked in Settings; "system" follows the OS prefers-color-scheme setting,
 * "scheduled" is dark between darkFrom and darkUntil (local time), light otherwise.
 */
export type ThemePreference = Theme | "system" | "scheduled";

/** Dark-hours window in local 24h "HH:MM" times. May cross midnight (e.g. 19:00 → 07:00). */
export interface ThemeSchedule {
  darkFrom: string;
  darkUntil: string;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidHHMM(v: string): boolean {
  return HHMM.test(v);
}

function toMinutes(v: string): number {
  const m = HHMM.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** Whether the schedule says dark at the given moment. Equal start/end means the window is empty (always light). */
export function isScheduledDark(schedule: ThemeSchedule, at: Date = new Date()): boolean {
  const now = at.getHours() * 60 + at.getMinutes();
  const from = toMinutes(schedule.darkFrom);
  const until = toMinutes(schedule.darkUntil);
  if (from === until) return false;
  return from < until ? now >= from && now < until : now >= from || now < until;
}

/** Milliseconds from `at` until the next schedule boundary (start or end of dark hours). */
function msUntilNextBoundary(schedule: ThemeSchedule, at: Date): number {
  const nowMs = (at.getHours() * 60 + at.getMinutes()) * 60000 + at.getSeconds() * 1000 + at.getMilliseconds();
  const day = 24 * 60 * 60000;
  const deltas = [schedule.darkFrom, schedule.darkUntil].map((t) => {
    const d = toMinutes(t) * 60000 - nowMs;
    return d > 0 ? d : d + day;
  });
  return Math.min(...deltas);
}

interface HeldKey {
  privateKeyHex: string;
  sourceLabel: string;
  loadedAt: number;
}

interface WorkbenchState {
  offline: boolean;
  setOffline: (v: boolean) => void;
  browserOnline: boolean;
  heldKey: HeldKey | null;
  heldKeyPresentRef: { current: boolean };
  holdKey: (hex: string, sourceLabel: string) => void;
  wipeKey: (reason?: string) => void;
  /** Increments each time secrets are wiped, so pages can clear local inputs */
  wipeEpoch: number;
  autoWipeMinutes: number;
  setAutoWipeMinutes: (m: number) => void;
  secondsUntilWipe: number | null;
  /** Saved preference (light / dark / match device) */
  theme: ThemePreference;
  setTheme: (t: ThemePreference) => void;
  /** Dark-hours window used when theme is "scheduled" */
  themeSchedule: ThemeSchedule;
  setThemeSchedule: (s: ThemeSchedule) => void;
  /** The theme actually applied right now */
  resolvedTheme: Theme;
}

const Ctx = createContext<WorkbenchState | null>(null);

function readBool(key: string): boolean {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

function readTheme(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_KEY);
    // Dark is the default until the user picks something else.
    return v === "light" || v === "system" || v === "scheduled" ? v : "dark";
  } catch { return "dark"; }
}

function readSchedule(): ThemeSchedule {
  try {
    const from = localStorage.getItem(SCHEDULE_FROM_KEY) ?? "";
    const until = localStorage.getItem(SCHEDULE_UNTIL_KEY) ?? "";
    return {
      darkFrom: isValidHHMM(from) ? from : DEFAULT_DARK_FROM,
      darkUntil: isValidHHMM(until) ? until : DEFAULT_DARK_UNTIL,
    };
  } catch { return { darkFrom: DEFAULT_DARK_FROM, darkUntil: DEFAULT_DARK_UNTIL }; }
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
}

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [offline, setOfflineState] = useState<boolean>(() => readBool(OFFLINE_KEY));
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => {
    const online = typeof navigator === "undefined" ? true : navigator.onLine;
    // TanStack Query defaults to online until it receives a browser event.
    // Set the initial state before child data consumers mount and start queries.
    onlineManager.setOnline(online);
    return online;
  });
  const [heldKey, setHeldKey] = useState<HeldKey | null>(null);
  const heldKeyPresentRef = useRef(false);
  const [wipeEpoch, setWipeEpoch] = useState(0);
  const [autoWipeMinutes, setAutoWipeState] = useState<number>(() => {
    try { const v = Number(localStorage.getItem(WIPE_KEY)); return v >= 1 && v <= 240 ? v : 15; } catch { return 15; }
  });
  const [theme, setThemeState] = useState<ThemePreference>(readTheme);
  const [osDark, setOsDark] = useState<boolean>(systemPrefersDark);
  const [themeSchedule, setThemeScheduleState] = useState<ThemeSchedule>(readSchedule);
  const [scheduleDark, setScheduleDark] = useState<boolean>(() => isScheduledDark(readSchedule()));
  const [secondsUntilWipe, setSecondsUntilWipe] = useState<number | null>(null);
  const lastActivity = useRef(Date.now());

  const setOffline = useCallback((v: boolean) => {
    setOfflineState(v);
    try { localStorage.setItem(OFFLINE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
  }, []);

  const setAutoWipeMinutes = useCallback((m: number) => {
    const v = Math.max(1, Math.min(240, Math.round(m)));
    setAutoWipeState(v);
    try { localStorage.setItem(WIPE_KEY, String(v)); } catch { /* ignore */ }
  }, []);

  const setTheme = useCallback((t: ThemePreference) => {
    setThemeState(t);
    try { localStorage.setItem(THEME_KEY, t); } catch { /* ignore */ }
  }, []);

  const setThemeSchedule = useCallback((next: ThemeSchedule) => {
    if (!isValidHHMM(next.darkFrom) || !isValidHHMM(next.darkUntil)) return;
    setThemeScheduleState(next);
    try {
      localStorage.setItem(SCHEDULE_FROM_KEY, next.darkFrom);
      localStorage.setItem(SCHEDULE_UNTIL_KEY, next.darkUntil);
    } catch { /* ignore */ }
  }, []);

  // While on a schedule, re-evaluate exactly at each boundary so the theme flips live.
  // Timers can be delayed in background tabs or across sleep, so also re-check when the tab comes back.
  useEffect(() => {
    if (theme !== "scheduled") return;
    let timer: number | undefined;
    const evaluate = () => {
      window.clearTimeout(timer);
      const now = new Date();
      setScheduleDark(isScheduledDark(themeSchedule, now));
      // +250ms so we land just after the boundary minute begins.
      timer = window.setTimeout(evaluate, msUntilNextBoundary(themeSchedule, now) + 250);
    };
    evaluate();
    const onVisible = () => { if (document.visibilityState === "visible") evaluate(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", evaluate);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", evaluate);
    };
  }, [theme, themeSchedule]);

  // Track the OS light/dark setting live so "Match device" follows it without a reload.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = () => setOsDark(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const resolvedTheme: Theme =
    theme === "system" ? (osDark ? "dark" : "light")
    : theme === "scheduled" ? (scheduleDark ? "dark" : "light")
    : theme;

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
  }, [resolvedTheme]);

  const holdKey = useCallback((hex: string, sourceLabel: string) => {
    lastActivity.current = Date.now();
    heldKeyPresentRef.current = true;
    setHeldKey({ privateKeyHex: hex, sourceLabel, loadedAt: Date.now() });
  }, []);

  const wipeKey = useCallback((reason?: string) => {
    heldKeyPresentRef.current = false;
    setHeldKey(null);
    setWipeEpoch((e) => e + 1);
    toast({ title: "Key wiped from memory", description: reason ?? "All secret material has been discarded from this tab." });
  }, []);

  useEffect(() => {
    const on = () => setBrowserOnline(true);
    const off = () => setBrowserOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  useEffect(() => {
    const bump = () => { lastActivity.current = Date.now(); };
    const evs = ["pointerdown", "keydown", "mousemove", "wheel", "touchstart"] as const;
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    return () => evs.forEach((e) => window.removeEventListener(e, bump));
  }, []);

  const wipeRef = useRef(wipeKey);
  wipeRef.current = wipeKey;
  useEffect(() => {
    if (!heldKey) { setSecondsUntilWipe(null); return; }
    const tick = () => {
      if (!heldKeyPresentRef.current) return;
      const remain = Math.round((lastActivity.current + autoWipeMinutes * 60000 - Date.now()) / 1000);
      if (remain <= 0) {
        wipeRef.current("Automatic wipe after " + autoWipeMinutes + " minutes of inactivity.");
      } else {
        setSecondsUntilWipe(remain);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") tick();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [heldKey, autoWipeMinutes]);

  const value = useMemo<WorkbenchState>(() => ({
    offline, setOffline, browserOnline, heldKey, heldKeyPresentRef, holdKey, wipeKey, wipeEpoch, autoWipeMinutes, setAutoWipeMinutes, secondsUntilWipe, theme, setTheme, themeSchedule, setThemeSchedule, resolvedTheme,
  }), [offline, setOffline, browserOnline, heldKey, heldKeyPresentRef, holdKey, wipeKey, wipeEpoch, autoWipeMinutes, setAutoWipeMinutes, secondsUntilWipe, theme, setTheme, themeSchedule, setThemeSchedule, resolvedTheme]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkbench(): WorkbenchState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWorkbench must be used inside WorkbenchProvider");
  return v;
}
