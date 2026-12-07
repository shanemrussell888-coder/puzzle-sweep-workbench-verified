import { useCallback, useRef } from "react";
import { useWorkbench } from "@/context/workbench";
import { trackEvent, type AnalyticsEvent } from "@/lib/analytics";

export function useAnalytics() {
  const { offline, browserOnline, heldKey, heldKeyPresentRef } = useWorkbench();
  const allowed = useRef(false);
  allowed.current = !offline && browserOnline && !heldKey;

  // Async preparation callbacks check the latest safety state, not the state
  // when a download started. Never send a completion event after going offline.
  return useCallback((event: AnalyticsEvent) => {
    trackEvent(event, () => allowed.current && !heldKeyPresentRef.current);
  }, []);
}
