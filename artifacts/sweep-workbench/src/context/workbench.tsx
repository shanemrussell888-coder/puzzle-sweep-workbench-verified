import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/hooks/use-toast";

const OFFLINE_KEY = "psw.offlineMode";
const WIPE_KEY = "psw.autoWipeMinutes";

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
  holdKey: (hex: string, sourceLabel: string) => void;
  wipeKey: (reason?: string) => void;
  /** Increments each time secrets are wiped, so pages can clear local inputs */
  wipeEpoch: number;
  autoWipeMinutes: number;
  setAutoWipeMinutes: (m: number) => void;
  secondsUntilWipe: number | null;
}

const Ctx = createContext<WorkbenchState | null>(null);

function readBool(key: string): boolean {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [offline, setOfflineState] = useState<boolean>(() => readBool(OFFLINE_KEY));
  const [browserOnline, setBrowserOnline] = useState<boolean>(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [heldKey, setHeldKey] = useState<HeldKey | null>(null);
  const [wipeEpoch, setWipeEpoch] = useState(0);
  const [autoWipeMinutes, setAutoWipeState] = useState<number>(() => {
    try { const v = Number(localStorage.getItem(WIPE_KEY)); return v >= 1 && v <= 240 ? v : 15; } catch { return 15; }
  });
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

  const holdKey = useCallback((hex: string, sourceLabel: string) => {
    lastActivity.current = Date.now();
    setHeldKey({ privateKeyHex: hex, sourceLabel, loadedAt: Date.now() });
  }, []);

  const wipeKey = useCallback((reason?: string) => {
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
      const remain = Math.round((lastActivity.current + autoWipeMinutes * 60000 - Date.now()) / 1000);
      if (remain <= 0) {
        wipeRef.current("Automatic wipe after " + autoWipeMinutes + " minutes of inactivity.");
      } else {
        setSecondsUntilWipe(remain);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [heldKey, autoWipeMinutes]);

  const value = useMemo<WorkbenchState>(() => ({
    offline, setOffline, browserOnline, heldKey, holdKey, wipeKey, wipeEpoch, autoWipeMinutes, setAutoWipeMinutes, secondsUntilWipe,
  }), [offline, setOffline, browserOnline, heldKey, holdKey, wipeKey, wipeEpoch, autoWipeMinutes, setAutoWipeMinutes, secondsUntilWipe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkbench(): WorkbenchState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWorkbench must be used inside WorkbenchProvider");
  return v;
}
