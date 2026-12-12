import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import React, { act } from "react";
import { JSDOM } from "jsdom";

test("a delayed summary failure keeps cached values and recovers on the next tick", async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost/",
  });
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    location: dom.window.location,
    history: dom.window.history,
    localStorage: dom.window.localStorage,
    addEventListener: dom.window.addEventListener.bind(dom.window),
    removeEventListener: dom.window.removeEventListener.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previousGlobals = Object.fromEntries(Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)],
  ));
  const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  const previousSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
  const previousClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval");
  const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  let server;
  let root;
  let queryClient;
  let failPendingSummary;
  const intervals = [];
  const requests = [];
  const attempts = { summary: 0, alerts: 0 };
  try {
    const appRoot = fileURLToPath(new URL("..", import.meta.url));
    server = await createServer({
      configFile: false,
      root: appRoot,
      plugins: [react()],
      resolve: { alias: { "@": path.join(appRoot, "src") }, dedupe: ["react", "react-dom"] },
      server: { middlewareMode: true, hmr: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true, entries: [] },
      logLevel: "error",
    });
    const { createRoot } = await import("react-dom/client");
    const { WorkbenchProvider } = await server.ssrLoadModule("/src/context/workbench.tsx");
    const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { Router: WouterRouter } = await import("wouter");
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });
    Object.defineProperty(globalThis, "setInterval", {
      configurable: true,
      writable: true,
      value: (callback, delay) => {
        const timer = {
          callback,
          delay,
          cleared: false,
          dashboardSchedule: callback.name === "refresh30Seconds",
        };
        intervals.push(timer);
        return timer;
      },
    });
    Object.defineProperty(globalThis, "clearInterval", {
      configurable: true,
      writable: true,
      value: (timer) => { timer.cleared = true; },
    });
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: async (input) => {
        const url = new URL(String(input), "http://localhost");
        requests.push(url.pathname + url.search);
        if (url.pathname === "/api/monitor/summary") {
          attempts.summary += 1;
          if (attempts.summary === 2) {
            return new Promise((resolve) => {
              failPendingSummary = () => resolve(new Response(
                JSON.stringify({ message: "Controlled delayed summary failure" }),
                { status: 503, headers: { "content-type": "application/json" } },
              ));
            });
          }
          if (attempts.summary === 3) {
            return new Response(
              JSON.stringify({ message: "Controlled repeated summary failure" }),
              { status: 503, headers: { "content-type": "application/json" } },
            );
          }
          const unsolvedCount = attempts.summary === 1 ? 150 : 149;
          return new Response(JSON.stringify({
            totalPuzzles: 160, solvedCount: 10, unsolvedCount,
            exposedUnsolvedCount: 0, unacknowledgedAlerts: 1, criticalAlerts: 0,
            remainingRewardBtc: "1.25", lastScan: null, nextScanAt: null,
            monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (url.pathname === "/api/monitor/alerts") {
          attempts.alerts += 1;
          return new Response(JSON.stringify([{
            id: attempts.alerts,
            puzzleNumber: 2,
            kind: "new_transaction",
            severity: "warning",
            message: `Alert refresh ${attempts.alerts}`,
            acknowledged: false,
            createdAt: "2026-12-07T12:00:00.000Z",
          }]), { status: 200, headers: { "content-type": "application/json" } });
        }
        switch (url.pathname) {
          case "/api/chain/sources":
            return new Response(JSON.stringify({
              sources: [], consensusHeight: 900001, heightsAgree: true,
              checkedAt: "2026-12-07T12:00:00.000Z",
            }), { status: 200, headers: { "content-type": "application/json" } });
          case "/api/chain/fees":
            return new Response(JSON.stringify({
              sources: [], consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
              spread: "tight", mempoolTxCount: 100, nextBlockMedianFee: 6,
              checkedAt: "2026-12-07T12:00:00.000Z",
            }), { status: 200, headers: { "content-type": "application/json" } });
          case "/api/monitor/access":
            return new Response(JSON.stringify({ authenticated: false, canOperate: false }), {
              status: 200, headers: { "content-type": "application/json" },
            });
          case "/api/puzzles":
            return new Response(JSON.stringify([]), {
              status: 200, headers: { "content-type": "application/json" },
            });
          default:
            assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
        }
      },
    });

    const waitFor = async (condition, label) => {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        if (condition()) return;
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
      }
      assert.fail(`Timed out waiting for ${label}`);
    };
    const refreshTimer = () => intervals.find((timer) =>
      !timer.cleared && timer.dashboardSchedule);
    const count = (pathname) => requests.filter((request) => request.startsWith(pathname)).length;
    const summaryQuery = () => queryClient.getQueryCache().find({
      queryKey: ["/api/monitor/summary"], exact: true,
    });
    const container = document.getElementById("root");
    root = createRoot(container);
    await act(async () => root.render(
      React.createElement(QueryClientProvider, { client: queryClient },
        React.createElement(WouterRouter, null,
          React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
        ),
      ),
    ));
    await waitFor(
      () => attempts.summary === 1 && attempts.alerts === 1
        && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle")
        && container.querySelector('[data-testid="stat-unsolved"]'),
      "the initial summary and alerts to succeed",
    );
    const timer = refreshTimer();
    assert.ok(timer, "the dashboard owns its 30-second refresh schedule");
    assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");

    await act(async () => timer.callback());
    await waitFor(
      () => attempts.summary === 2 && attempts.alerts === 2 && failPendingSummary
        && queryClient.getQueryCache().find({
          queryKey: ["/api/monitor/alerts", { unacknowledgedOnly: true, limit: 8 }],
          exact: true,
        })?.state.fetchStatus === "idle"
        && container.querySelector('[data-testid="alert-2"]')?.textContent.includes("Alert refresh 2"),
      "the scheduled summary to remain pending while alerts refresh",
    );
    assert.equal(summaryQuery()?.state.fetchStatus, "fetching",
      "the scheduled summary request remains pending");
    assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
      "the last successful summary remains visible during its refresh");
    assert.equal(container.querySelector('[data-testid="alert-2"]')?.textContent.includes("Alert refresh 2"), true,
      "the alert panel independently displays its refreshed result");

    await act(async () => timer.callback());
    await waitFor(
      () => attempts.alerts === 3
        && queryClient.getQueryState(["/api/monitor/alerts", { unacknowledgedOnly: true, limit: 8 }])
          ?.fetchStatus === "idle"
        && container.querySelector('[data-testid="alert-3"]'),
      "alerts to refresh again while the summary remains pending",
    );
    assert.equal(attempts.summary, 2,
      "the later timer tick does not duplicate the pending summary request");
    assert.equal(count("/api/monitor/summary"), 2,
      "only one summary request runs across the two timer ticks");
    assert.equal(container.querySelector('[data-testid="alert-3"]')?.textContent.includes("Alert refresh 3"), true,
      "alerts continue to refresh independently during the pending request");
    assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
      "the previous successful summary stays visible across the additional tick");

    await act(async () => failPendingSummary());
    await waitFor(
      () => summaryQuery()?.state.fetchStatus === "idle" && Boolean(summaryQuery()?.state.error),
      "the delayed server error to settle",
    );
    await waitFor(
      () => container.querySelector('[data-testid="panel-summary"]')?.textContent.includes(
        "Controlled delayed summary failure",
      ),
      "the summary panel to show the delayed refresh error",
    );
    assert.equal(attempts.summary, 2,
      "the delayed failure does not trigger an extra summary request");
    assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
      "the last successful summary remains visible after the failed refresh");
    assert.match(container.querySelector('[data-testid="panel-summary"]').textContent,
      /Controlled delayed summary failure/,
      "the summary panel reports the refresh error without discarding cached values");
    assert.ok(container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]'),
      "the failed refresh remains manually retryable");

    await act(async () => timer.callback());
    await waitFor(
      () => attempts.summary === 3 && attempts.alerts === 4
        && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle"),
      "the next scheduled recovery request to fail and alerts to refresh",
    );
    await waitFor(
      () => container.querySelector('[data-testid="panel-summary"]')?.textContent.includes(
        "Controlled repeated summary failure",
      ),
      "the summary panel to show the repeated server error",
    );
    assert.equal(count("/api/monitor/summary"), 3,
      "the first recovery tick makes exactly one summary request");
    assert.equal(count("/api/monitor/alerts?"), 4,
      "alerts make their independent request after the first summary failure");
    assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
      "the last successful summary remains visible after consecutive failures");
    assert.match(container.querySelector('[data-testid="panel-summary"]').textContent,
      /Controlled repeated summary failure/,
      "the summary panel reports the repeated failure without discarding cached values");
    assert.ok(container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]'),
      "the summary remains retryable after consecutive failures");

    await act(async () => timer.callback());
    await waitFor(
      () => attempts.summary === 4 && attempts.alerts === 5
        && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle")
        && container.querySelector('[data-testid="stat-unsolved"]')?.textContent === "149",
      "a later scheduled tick to recover the summary and refresh alerts",
    );
    assert.equal(count("/api/monitor/summary"), 4,
      "the later scheduled tick makes exactly one summary recovery request");
    assert.equal(count("/api/monitor/alerts?"), 5,
      "alerts make their independent request on the recovery tick");
    assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "149",
      "the successful recovery replaces the retained summary value");
    assert.equal(Boolean(container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]')), false,
      "the summary panel leaves its error state after recovery");
    assert.equal(refreshTimer(), timer,
      "the same scheduled timer remains active through failure and recovery");
  } finally {
    if (failPendingSummary) await act(async () => failPendingSummary());
    if (root) await act(async () => root.unmount());
    queryClient?.clear();
    await server?.close();
    if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
    else Reflect.deleteProperty(globalThis, "fetch");
    if (previousSetInterval) Object.defineProperty(globalThis, "setInterval", previousSetInterval);
    else Reflect.deleteProperty(globalThis, "setInterval");
    if (previousClearInterval) Object.defineProperty(globalThis, "clearInterval", previousClearInterval);
    else Reflect.deleteProperty(globalThis, "clearInterval");
    for (const [key, descriptor] of Object.entries(previousGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
