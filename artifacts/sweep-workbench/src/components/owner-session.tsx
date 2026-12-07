import { lazy, Suspense } from "react";
import { useLocation } from "wouter";
import { useWorkbench } from "@/context/workbench";

const SessionKeeper = lazy(() => import("@/pages/owner-account").then((module) => ({ default: module.SessionKeeper })));

// Keep Clerk's short-lived session cookie fresh after leaving account pages,
// without downloading auth code for public visitors or offline key tools.
export function OwnerSession() {
  const [location] = useLocation();
  const { offline } = useWorkbench();
  let requested = false;
  try { requested = sessionStorage.getItem("monitor-account-requested") === "1"; } catch { /* Storage may be disabled. */ }
  if (offline || !requested || /^\/(sign-in|sign-up|account)(\/|$)/.test(location)) return null;
  return <Suspense fallback={null}><SessionKeeper /></Suspense>;
}
