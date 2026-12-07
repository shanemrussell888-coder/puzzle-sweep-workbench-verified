type AnalyticsData = Record<string, string | number | boolean>;
type PreparationStatus = "started" | "ready" | "failed" | "reset";
type PracticeSection = "start" | "builder" | "glossary" | "faq";
type PuzzleFilter = "all" | "unsolved" | "solved" | "exposed" | "critical";
type ThemePreference = "light" | "dark" | "system" | "scheduled";

export type AnalyticsEvent =
  | { name: "terms_accepted" }
  | { name: "offline_tools_preparation"; status: PreparationStatus }
  | { name: "practice_section_selected"; section: PracticeSection }
  | { name: "theme_changed"; theme: ThemePreference }
  | { name: "puzzle_filter_selected"; filter: PuzzleFilter }
  | { name: "puzzle_details_opened" }
  | { name: "puzzle_list_retry_requested" };

declare global {
  interface Window {
    umami?: {
      track(name: string, data?: AnalyticsData): void | Promise<unknown>;
    };
  }
}

/**
 * Custom events only. Replit supplies pageviews and the tracker on publish.
 * Never pass inputs, addresses, transaction data, URLs or raw errors here.
 * No queue/replay: events skipped offline or before tracker loading are dropped.
 */
export function trackEvent(event: AnalyticsEvent, allowed: () => boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (!allowed() || window.navigator.onLine === false || window.navigator.doNotTrack === "1") return;
    if (window.localStorage.getItem("psw.offlineMode") === "1") return;

    // Rebuild an allowlisted payload, even if a caller bypasses TypeScript.
    let data: AnalyticsData | undefined;
    switch (event.name) {
      case "terms_accepted":
      case "puzzle_details_opened":
      case "puzzle_list_retry_requested":
        break;
      case "offline_tools_preparation":
        if (!["started", "ready", "failed", "reset"].includes(event.status)) return;
        data = { status: event.status };
        break;
      case "practice_section_selected":
        if (!["start", "builder", "glossary", "faq"].includes(event.section)) return;
        data = { section: event.section };
        break;
      case "theme_changed":
        if (!["light", "dark", "system", "scheduled"].includes(event.theme)) return;
        data = { theme: event.theme };
        break;
      case "puzzle_filter_selected":
        if (!["all", "unsolved", "solved", "exposed", "critical"].includes(event.filter)) return;
        data = { filter: event.filter };
        break;
      default:
        return;
    }
    const result = window.umami?.track(event.name, data);
    if (result) void Promise.resolve(result).catch(() => {});
  } catch {
    // Missing tracker, blocked storage or analytics failures must not affect tools.
  }
}
