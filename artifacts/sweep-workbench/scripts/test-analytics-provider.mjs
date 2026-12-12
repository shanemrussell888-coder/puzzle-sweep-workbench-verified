import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import React, { act } from "react";
import { JSDOM } from "jsdom";

test("provider state suppresses pending preparation events without replay", async (t) => {
  // No scripts or resources are loaded: every telemetry call stays in this spy.
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost/",
  });
  let browserOnline = true;
  const previousOnLine = Object.getOwnPropertyDescriptor(dom.window.navigator, "onLine");
  Object.defineProperty(dom.window.navigator, "onLine", {
    configurable: true,
    get: () => browserOnline,
  });
  const setBrowserOnline = async (online) => {
    await act(async () => {
      browserOnline = online;
      dom.window.dispatchEvent(new dom.window.Event(online ? "online" : "offline"));
    });
  };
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
  const previous = Object.fromEntries(Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)],
  ));
  let server;
  let root;
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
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
    // React DOM must see the browser globals when it initializes.
    const { createRoot } = await import("react-dom/client");
    const { WorkbenchProvider, useWorkbench } = await server.ssrLoadModule("/src/context/workbench.tsx");
    const { useAnalytics } = await server.ssrLoadModule("/src/hooks/use-analytics.ts");
    const { OfflinePreparation } = await server.ssrLoadModule("/src/components/offline-preparation.tsx");
    const container = document.getElementById("root");

    for (const trackerFailure of ["throws", "rejects"]) {
      await t.test(`offline preparation completes when the tracker ${trackerFailure}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const calls = [];
        const unhandledRejections = [];
        const onUnhandledRejection = (reason) => unhandledRejections.push(reason);
        process.on("unhandledRejection", onUnhandledRejection);
        dom.window.umami = {
          track: (...args) => {
            calls.push(args);
            if (trackerFailure === "throws") throw new Error("Controlled tracker failure");
            return Promise.reject(new Error("Controlled tracker rejection"));
          },
        };
        let preparationCalls = 0;
        let workbench;
        function Harness() {
          workbench = useWorkbench();
          return React.createElement(OfflinePreparation, {
            prepare: async () => { preparationCalls += 1; },
            onReset: () => {},
          });
        }

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            WorkbenchProvider, null, React.createElement(Harness),
          )));
          assert.equal(workbench.browserOnline, true);
          assert.equal(workbench.offline, false);
          assert.equal(workbench.heldKey, null);

          const button = container.querySelector('[data-testid="button-prepare-offline"]');
          assert.ok(button);
          await act(async () => button.dispatchEvent(
            new dom.window.MouseEvent("click", { bubbles: true }),
          ));

          assert.equal(preparationCalls, 1, "the user-facing preparation action must run");
          assert.match(
            container.querySelector('[data-testid="status-offline-tools"]').textContent,
            /Tools loaded/,
            "the page must show successful completion despite tracker failure",
          );
          assert.deepEqual(calls, [
            ["offline_tools_preparation", { status: "started" }],
            ["offline_tools_preparation", { status: "ready" }],
          ], "the real action must exercise analytics at both stages");

          await new Promise((resolve) => setImmediate(resolve));
          assert.deepEqual(unhandledRejections, [],
            "tracker failures must not escape as unhandled rejections");
        } finally {
          await act(async () => root.unmount());
          root = null;
          process.removeListener("unhandledRejection", onUnhandledRejection);
          dom.window.umami = undefined;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`tracker replacement reports only future events, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const originalCalls = [];
        const replacementCalls = [];
        dom.window.umami = { track: (...args) => originalCalls.push(args) };
        let track;
        function Harness() {
          track = useAnalytics();
          return null;
        }

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(WorkbenchProvider, null, React.createElement(Harness)),
          )));

          track({ name: "terms_accepted" });
          assert.deepEqual(originalCalls, [["terms_accepted", undefined]],
            "the initial tracker receives the event reported before replacement");
          assert.deepEqual(replacementCalls, []);

          dom.window.umami = { track: (...args) => replacementCalls.push(args) };
          assert.deepEqual(originalCalls, [["terms_accepted", undefined]]);
          assert.deepEqual(replacementCalls, [], "replacing the tracker must not replay prior events");

          track({ name: "puzzle_list_retry_requested" });
          assert.deepEqual(originalCalls, [["terms_accepted", undefined]],
            "the replaced tracker must not receive future events");
          assert.deepEqual(replacementCalls, [["puzzle_list_retry_requested", undefined]],
            "the replacement receives each newly requested safe event exactly once");
        } finally {
          await act(async () => root.unmount());
          root = null;
          dom.window.umami = undefined;
        }
      });
    }

    for (const strict of [false, true]) {
      for (const gate of [
        { label: "no safety restriction", activate: () => {}, recover: () => {} },
        {
          label: "held key",
          activate: (workbench) => workbench.holdKey("01".padStart(64, "0"), "Throwaway test key"),
          recover: (workbench) => workbench.wipeKey(),
        },
        {
          label: "Offline mode",
          activate: (workbench) => workbench.setOffline(true),
          recover: (workbench) => workbench.setOffline(false),
        },
      ]) {
        await t.test(`late tracker, ${gate.label}, StrictMode=${strict}`, async () => {
          dom.window.localStorage.clear();
          browserOnline = true;
          dom.window.umami = undefined;
          const calls = [];
          let workbench;
          let track;
          function Harness() {
            workbench = useWorkbench();
            track = useAnalytics();
            return null;
          }

          root = createRoot(container);
          try {
            await act(async () => root.render(React.createElement(
              strict ? React.StrictMode : React.Fragment, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Harness)),
            )));
            assert.equal(workbench.browserOnline, true);
            assert.equal(workbench.offline, false);
            assert.equal(workbench.heldKey, null);
            assert.equal(dom.window.umami, undefined);

            track({ name: "terms_accepted" });
            assert.deepEqual(calls, [], "events requested before tracker loading are dropped");

            const restricted = gate.label !== "no safety restriction";
            if (restricted) await act(async () => gate.activate(workbench));
            dom.window.umami = { track: (...args) => calls.push(args) };
            assert.deepEqual(calls, [], "installing the tracker must not replay dropped events");

            if (restricted) {
              track({ name: "puzzle_details_opened" });
              assert.deepEqual(calls, [], "events requested while the safety restriction is active are dropped");

              await act(async () => gate.recover(workbench));
              assert.deepEqual(calls, [], "recovering must not replay earlier dropped events");
            }

            track({ name: "puzzle_list_retry_requested" });
            assert.deepEqual(calls, [["puzzle_list_retry_requested", undefined]],
              "only the newly requested safe event is reported, exactly once");
          } finally {
            await act(async () => root.unmount());
            root = null;
            dom.window.umami = undefined;
          }
        });
      }
    }

    for (const strict of [false, true]) {
      for (const gate of [
        { label: "held key", heldKey: true, offline: false },
        { label: "Offline mode", heldKey: false, offline: true },
        { label: "browser disconnected", heldKey: false, offline: false, disconnected: true },
        { label: "held key and Offline mode, wipe key first", heldKey: true, offline: true, clearFirst: "key" },
        { label: "held key and Offline mode, return Online first", heldKey: true, offline: true, clearFirst: "offline" },
      ]) {
        for (const outcome of ["ready", "failed"]) {
          await t.test(`${gate.label}, ${outcome}, StrictMode=${strict}`, async () => {
            dom.window.localStorage.clear();
            browserOnline = true;
            const calls = [];
            dom.window.umami = { track: (...args) => calls.push(args) };
            const pending = [];
            const prepare = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
            let workbench;
            let track;
            let reset;
            function Harness() {
              workbench = useWorkbench();
              track = useAnalytics();
              const [attempt, setAttempt] = React.useState(0);
              reset = () => setAttempt((value) => value + 1);
              return React.createElement(OfflinePreparation, { key: attempt, prepare, onReset: reset });
            }
            const clickPrepare = async () => {
              const button = container.querySelector('[data-testid="button-prepare-offline"]');
              assert.ok(button);
              assert.equal(button.disabled, false);
              await act(async () => button.dispatchEvent(
                new dom.window.MouseEvent("click", { bubbles: true }),
              ));
            };
            const status = () => container.querySelector('[data-testid="status-offline-tools"]').textContent;
            root = createRoot(container);
            try {
              await act(async () => root.render(React.createElement(
                strict ? React.StrictMode : React.Fragment, null,
                React.createElement(WorkbenchProvider, null, React.createElement(Harness)),
              )));
              assert.equal(workbench.offline, false);
              assert.equal(workbench.browserOnline, true);
              assert.equal(workbench.heldKey, null);
              await clickPrepare();
              assert.equal(pending.length, 1);
              assert.match(status(), /Downloading/);
              const started = [["offline_tools_preparation", { status: "started" }]];
              assert.deepEqual(calls, started, "positive control: starting online reports exactly once");
              const originalTrack = track;

              await act(async () => {
                if (gate.heldKey) workbench.holdKey("01".padStart(64, "0"), "Throwaway test key");
                if (gate.offline) workbench.setOffline(true);
              });
              if (gate.disconnected) await setBrowserOnline(false);
              assert.equal(track, originalTrack, "the original callback must observe updated provider state");
              if (gate.disconnected) {
                assert.equal(navigator.onLine, false);
                assert.equal(workbench.browserOnline, false, "the offline event must update the real provider");
                assert.equal(workbench.offline, false, "disconnecting must not enable the Offline setting");
                assert.equal(workbench.heldKey, null, "no other safety gate should suppress these events");
              }
              assert.equal(Boolean(workbench.heldKey), gate.heldKey);
              assert.equal(workbench.offline, gate.offline);
              originalTrack({ name: "terms_accepted" });
              assert.deepEqual(calls, started, "new events are blocked with all requested restrictions active");

              if (gate.clearFirst) {
                await act(async () => {
                  if (gate.clearFirst === "key") workbench.wipeKey();
                  else workbench.setOffline(false);
                });
                assert.equal(Boolean(workbench.heldKey), gate.clearFirst !== "key");
                assert.equal(workbench.offline, gate.clearFirst !== "offline");
                assert.equal(track, originalTrack, "partial recovery preserves the original callback");
                assert.deepEqual(calls, started, "clearing only one restriction must not replay blocked events");
                originalTrack({ name: "terms_accepted" });
                assert.deepEqual(calls, started, "reporting stays blocked until both restrictions clear");
              }

              await act(async () => {
                if (outcome === "ready") pending[0].resolve();
                else pending[0].reject(new Error("Controlled download failure"));
              });
              assert.match(status(), outcome === "ready" ? /Tools loaded/ : /Not ready: some tools/);
              assert.deepEqual(calls, started, "the real async completion must not report after the safety state changes");
              originalTrack({ name: "terms_accepted" });
              assert.deepEqual(calls, started, "new events are also blocked while unsafe");

              await act(async () => {
                if (workbench.heldKey) workbench.wipeKey();
                if (workbench.offline) workbench.setOffline(false);
              });
              if (gate.disconnected) await setBrowserOnline(true);
              assert.equal(workbench.heldKey, null);
              assert.equal(workbench.offline, false);
              assert.equal(navigator.onLine, true);
              assert.equal(workbench.browserOnline, true, "the online event must restore the real provider");
              assert.deepEqual(calls, started, "re-enabling reporting must not replay suppressed events");
              originalTrack({ name: "terms_accepted" });
              const recovered = [...started, ["terms_accepted", undefined]];
              assert.deepEqual(calls, recovered, "the same callback permits only newly requested events after recovery");

              await act(async () => reset());
              await clickPrepare();
              assert.equal(pending.length, 2);
              await act(async () => pending[1].resolve());
              assert.match(status(), /Tools loaded/);
              assert.deepEqual(calls, [
                ...recovered,
                ["offline_tools_preparation", { status: "started" }],
                ["offline_tools_preparation", { status: "ready" }],
              ], "a fresh preparation reports normally, without any old completion or blocked event");
            } finally {
              await act(async () => root.unmount());
              root = null;
            }
          });
        }
      }
    }

    for (const strict of [false, true]) {
      await t.test(`key entry blocks an immediate event, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const calls = [];
        dom.window.umami = { track: (...args) => calls.push(args) };
        let workbench;
        let track;
        function Harness() {
          workbench = useWorkbench();
          track = useAnalytics();
          return null;
        }

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(WorkbenchProvider, null, React.createElement(Harness)),
          )));
          assert.equal(workbench.heldKey, null);
          assert.equal(calls.length, 0);

          await act(async () => {
            workbench.holdKey("01".padStart(64, "0"), "Throwaway test key");
            track({ name: "terms_accepted" });
          });

          assert.equal(Boolean(workbench.heldKey), true);
          assert.deepEqual(calls, [], "the existing callback must block events before React renders the held key");
        } finally {
          await act(async () => root.unmount());
          root = null;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`tab starts disconnected, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = false;
        const calls = [];
        dom.window.umami = { track: (...args) => calls.push(args) };
        let workbench;
        let track;
        function Harness() {
          workbench = useWorkbench();
          track = useAnalytics();
          React.useEffect(() => {
            track({ name: "terms_accepted" });
          }, [track]);
          return null;
        }

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(WorkbenchProvider, null, React.createElement(Harness)),
          )));
          assert.equal(navigator.onLine, false);
          assert.equal(workbench.browserOnline, false, "the provider must initialize from the disconnected browser");
          assert.equal(workbench.offline, false, "the Offline setting must remain disabled");
          assert.equal(workbench.heldKey, null, "no held key should be needed to suppress analytics");
          assert.deepEqual(calls, [], "mount effects must not emit telemetry while disconnected");

          track({ name: "puzzle_details_opened" });
          assert.deepEqual(calls, [], "direct events must be dropped while disconnected");

          await setBrowserOnline(true);
          assert.equal(workbench.browserOnline, true, "the provider must observe reconnection");
          assert.equal(workbench.offline, false, "reconnection must not change the Offline setting");
          assert.equal(workbench.heldKey, null);
          assert.deepEqual(calls, [], "reconnection must not replay mount or disconnected events");

          track({ name: "puzzle_list_retry_requested" });
          assert.deepEqual(calls, [["puzzle_list_retry_requested", undefined]],
            "only a fresh event requested after reconnection should be sent");
        } finally {
          await act(async () => root.unmount());
          root = null;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`public data waits for reconnection, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = false;
        const requests = [];
        const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
        Object.defineProperty(globalThis, "fetch", {
          configurable: true,
          writable: true,
          value: async (input) => {
            requests.push(String(input));
            return new Response(JSON.stringify({ status: "ok" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        });
        const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
        });
        let workbench;
        function PublicDataConsumer() {
          workbench = useWorkbench();
          useQuery({
            queryKey: ["public-data-startup-test"],
            queryFn: async () => {
              const response = await fetch("/api/public-data-startup-test");
              return response.json();
            },
          });
          return null;
        }

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(QueryClientProvider, { client: queryClient },
              React.createElement(WorkbenchProvider, null, React.createElement(PublicDataConsumer)),
            ),
          )));
          assert.equal(navigator.onLine, false);
          assert.equal(workbench.browserOnline, false, "initial connectivity must be known before data consumers mount");
          assert.deepEqual(requests, [], "public data must not be requested while the tab starts offline");

          await setBrowserOnline(true);
          await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
          assert.equal(workbench.browserOnline, true, "the provider must observe reconnection");
          assert.deepEqual(requests, ["/api/public-data-startup-test"],
            "the paused public request should run once after connectivity returns");
        } finally {
          await act(async () => root.unmount());
          root = null;
          queryClient.clear();
          if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
          else Reflect.deleteProperty(globalThis, "fetch");
          browserOnline = true;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`fresh public data does not refetch after reconnecting, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const requests = [];
        const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
        const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
        Object.defineProperty(globalThis, "fetch", {
          configurable: true,
          writable: true,
          value: async (input) => {
            requests.push(String(input));
            return new Response(JSON.stringify({ version: "cached response" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        });
        const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
        const staleTime = 15000;
        const queryKey = ["public-data-fresh-reconnect-test"];
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime } },
        });
        let workbench;
        let result;
        function PublicDataConsumer() {
          workbench = useWorkbench();
          result = useQuery({
            queryKey,
            queryFn: async () => {
              const response = await fetch("/api/public-data-fresh-reconnect-test");
              return response.json();
            },
          });
          return null;
        }
        const waitFor = async (condition, label) => {
          for (let attempt = 0; attempt < 120; attempt += 1) {
            if (condition()) return;
            await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
          }
          assert.fail(`Timed out waiting for ${label}`);
        };

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(QueryClientProvider, { client: queryClient },
              React.createElement(WorkbenchProvider, null, React.createElement(PublicDataConsumer)),
            ),
          )));
          await waitFor(
            () => queryClient.getQueryData(queryKey)?.version === "cached response",
            "the initial public response",
          );
          await waitFor(
            () => result.data?.version === "cached response",
            "the initial response to reach the mounted query",
          );
          assert.deepEqual(requests, ["/api/public-data-fresh-reconnect-test"]);
          assert.equal(result.data?.version, "cached response",
            "the initial response must be visible to the mounted query");
          assert.equal(result.isStale, false, "the cached response must remain within its freshness window");

          await setBrowserOnline(false);
          assert.equal(workbench.browserOnline, false);
          assert.equal(result.data?.version, "cached response",
            "the cached result must stay visible while disconnected");
          assert.equal(requests.length, 1, "disconnecting must not trigger another request");

          await setBrowserOnline(true);
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 0)));
          assert.equal(workbench.browserOnline, true);
          assert.equal(result.data?.version, "cached response",
            "the fresh cached result must remain visible after reconnecting");
          assert.equal(result.isStale, false, "reconnection must not age the result past its freshness window");
          assert.deepEqual(requests, ["/api/public-data-fresh-reconnect-test"],
            "reconnection must not refetch public data that is still fresh");
        } finally {
          await act(async () => root.unmount());
          root = null;
          queryClient.clear();
          if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
          else Reflect.deleteProperty(globalThis, "fetch");
          browserOnline = true;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`first public request recovers after disconnect, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const requests = [];
        let rejectInterruptedRequest;
        const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
        const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
        Object.defineProperty(globalThis, "fetch", {
          configurable: true,
          writable: true,
          value: async (input) => {
            requests.push(String(input));
            if (requests.length === 1) {
              return new Promise((_resolve, reject) => {
                rejectInterruptedRequest = reject;
              });
            }
            return new Response(JSON.stringify({ version: "first cached response" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        });
        const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
        const queryKey = ["public-data-first-request-reconnect-test"];
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
        });
        let workbench;
        let result;
        function PublicDataConsumer() {
          workbench = useWorkbench();
          result = useQuery({
            queryKey,
            queryFn: async () => {
              const response = await fetch("/api/public-data-first-request-reconnect-test");
              return response.json();
            },
          });
          return null;
        }
        const waitFor = async (condition, label) => {
          for (let attempt = 0; attempt < 120; attempt += 1) {
            if (condition()) return;
            await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
          }
          assert.fail(`Timed out waiting for ${label}`);
        };

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(QueryClientProvider, { client: queryClient },
              React.createElement(WorkbenchProvider, null, React.createElement(PublicDataConsumer)),
            ),
          )));
          await waitFor(() => requests.length === 1, "the initial public request");
          assert.deepEqual(requests, ["/api/public-data-first-request-reconnect-test"]);
          assert.equal(queryClient.getQueryData(queryKey), undefined,
            "the pending first request must not have populated the cache");

          await setBrowserOnline(false);
          assert.equal(workbench.browserOnline, false);
          rejectInterruptedRequest(new TypeError("Network disconnected"));
          await waitFor(
            () => queryClient.getQueryState(queryKey)?.status === "error"
              && queryClient.getQueryState(queryKey)?.fetchStatus === "idle",
            "the interrupted first request to fail",
          );
          assert.equal(queryClient.getQueryData(queryKey), undefined,
            "the failed first request must leave the cache empty");
          assert.equal(requests.length, 1, "the query must not retry while disconnected");

          await setBrowserOnline(true);
          await waitFor(
            () => queryClient.getQueryData(queryKey)?.version === "first cached response",
            "the first successful public response after reconnecting",
          );
          await waitFor(
            () => result.data?.version === "first cached response",
            "the first successful response to reach the active query",
          );
          assert.equal(workbench.browserOnline, true);
          assert.deepEqual(requests, [
            "/api/public-data-first-request-reconnect-test",
            "/api/public-data-first-request-reconnect-test",
          ], "reconnection must retry the failed first request exactly once");
          assert.equal(result.data.version, "first cached response",
            "the reconnect response must become the query's first cached result");
        } finally {
          await act(async () => root.unmount());
          root = null;
          queryClient.clear();
          if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
          else Reflect.deleteProperty(globalThis, "fetch");
          browserOnline = true;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`stale public data refreshes after a long disconnect, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const requests = [];
        const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
        const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
        Object.defineProperty(globalThis, "fetch", {
          configurable: true,
          writable: true,
          value: async (input) => {
            requests.push(String(input));
            const version = requests.length === 1 ? "cached response" : "refreshed response";
            return new Response(JSON.stringify({ version }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        });
        const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
        const staleTime = 15000;
        const queryKey = ["public-data-long-disconnect-test"];
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime } },
        });
        let workbench;
        let result;
        function PublicDataConsumer() {
          workbench = useWorkbench();
          result = useQuery({
            queryKey,
            queryFn: async () => {
              const response = await fetch("/api/public-data-long-disconnect-test");
              return response.json();
            },
          });
          return null;
        }
        const waitFor = async (condition, label) => {
          for (let attempt = 0; attempt < 120; attempt += 1) {
            if (condition()) return;
            await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
          }
          assert.fail(`Timed out waiting for ${label}`);
        };

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(QueryClientProvider, { client: queryClient },
              React.createElement(WorkbenchProvider, null, React.createElement(PublicDataConsumer)),
            ),
          )));
          await waitFor(
            () => queryClient.getQueryData(queryKey)?.version === "cached response",
            "the initial public response",
          );
          assert.deepEqual(requests, ["/api/public-data-long-disconnect-test"]);

          await setBrowserOnline(false);
          assert.equal(workbench.browserOnline, false);
          // Age the successful cache entry past its stale time while disconnected.
          queryClient.setQueryData(queryKey, { version: "cached response" }, {
            updatedAt: Date.now() - staleTime - 1,
          });
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 0)));
          assert.equal(result.data?.version, "cached response", "the cached response remains available offline");
          assert.equal(result.isStale, true, "the cached response becomes stale during the disconnect");
          assert.equal(requests.length, 1, "the stale public query must not request data while disconnected");

          await setBrowserOnline(true);
          await waitFor(
            () => queryClient.getQueryData(queryKey)?.version === "refreshed response",
            "the refreshed public response",
          );
          await waitFor(
            () => result.data?.version === "refreshed response",
            "the refreshed response to reach the active query",
          );
          assert.equal(workbench.browserOnline, true);
          assert.deepEqual(requests, [
            "/api/public-data-long-disconnect-test",
            "/api/public-data-long-disconnect-test",
          ], "reconnection must issue exactly one fresh request");
          assert.equal(result.data?.version, "refreshed response",
            "the refreshed response must replace the stale cached result");
        } finally {
          await act(async () => root.unmount());
          root = null;
          queryClient.clear();
          if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
          else Reflect.deleteProperty(globalThis, "fetch");
          browserOnline = true;
        }
      });
    }

    for (const strict of [false, true]) {
      await t.test(`stale public refresh resumes after another disconnect, StrictMode=${strict}`, async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const requests = [];
        let rejectInterruptedRefresh;
        const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
        const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
        Object.defineProperty(globalThis, "fetch", {
          configurable: true,
          writable: true,
          value: async (input) => {
            requests.push(String(input));
            if (requests.length === 1) {
              return new Response(JSON.stringify({ version: "cached response" }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            if (requests.length === 2) {
              return new Promise((_resolve, reject) => {
                rejectInterruptedRefresh = reject;
              });
            }
            return new Response(JSON.stringify({ version: "latest response" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        });
        const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");
        const staleTime = 15000;
        const queryKey = ["public-data-interrupted-refresh-test"];
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime } },
        });
        let workbench;
        let result;
        function PublicDataConsumer() {
          workbench = useWorkbench();
          result = useQuery({
            queryKey,
            queryFn: async () => {
              const response = await fetch("/api/public-data-interrupted-refresh-test");
              return response.json();
            },
          });
          return null;
        }
        const waitFor = async (condition, label) => {
          for (let attempt = 0; attempt < 120; attempt += 1) {
            if (condition()) return;
            await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
          }
          assert.fail(`Timed out waiting for ${label}`);
        };

        root = createRoot(container);
        try {
          await act(async () => root.render(React.createElement(
            strict ? React.StrictMode : React.Fragment, null,
            React.createElement(QueryClientProvider, { client: queryClient },
              React.createElement(WorkbenchProvider, null, React.createElement(PublicDataConsumer)),
            ),
          )));
          await waitFor(
            () => queryClient.getQueryData(queryKey)?.version === "cached response",
            "the initial public response",
          );
          assert.deepEqual(requests, ["/api/public-data-interrupted-refresh-test"]);

          await setBrowserOnline(false);
          queryClient.setQueryData(queryKey, { version: "cached response" }, {
            updatedAt: Date.now() - staleTime - 1,
          });
          await setBrowserOnline(true);
          await waitFor(() => requests.length === 2, "the stale refresh after reconnecting");
          assert.equal(queryClient.getQueryData(queryKey)?.version, "cached response",
            "the old cached response remains while the refresh is pending");

          await setBrowserOnline(false);
          assert.equal(workbench.browserOnline, false);
          rejectInterruptedRefresh(new TypeError("Network disconnected"));
          await waitFor(
            () => queryClient.getQueryState(queryKey)?.fetchStatus === "idle",
            "the interrupted refresh to stop",
          );
          assert.equal(queryClient.getQueryData(queryKey)?.version, "cached response",
            "a failed request must not replace the cached response");
          assert.equal(requests.length, 2, "no additional request may start while disconnected");

          await setBrowserOnline(true);
          await waitFor(
            () => queryClient.getQueryData(queryKey)?.version === "latest response",
            "the latest response after reconnecting again",
          );
          await waitFor(
            () => result.data?.version === "latest response",
            "the latest response to reach the active query",
          );
          assert.equal(workbench.browserOnline, true);
          assert.deepEqual(requests, [
            "/api/public-data-interrupted-refresh-test",
            "/api/public-data-interrupted-refresh-test",
            "/api/public-data-interrupted-refresh-test",
          ], "the second reconnect must resume the stale query with one fresh request");
          assert.equal(result.data?.version, "latest response",
            "the latest response must replace the stale cached result");
        } finally {
          await act(async () => root.unmount());
          root = null;
          queryClient.clear();
          if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
          else Reflect.deleteProperty(globalThis, "fetch");
          browserOnline = true;
        }
      });
    }

    await t.test("dashboard panel polling stops after unmount", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      const intervals = [];
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const previousSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
      const previousClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "setInterval", {
        configurable: true,
        writable: true,
        value: (callback, delay) => {
          const timer = { callback, delay, cleared: false };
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
          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160, solvedCount: 10, unsolvedCount: 150,
                exposedUnsolvedCount: 0, unacknowledgedAlerts: 0, criticalAlerts: 0,
                remainingRewardBtc: "1.25", lastScan: null, nextScanAt: null,
                monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [];
              break;
            case "/api/chain/sources":
              body = { sources: [], consensusHeight: 900001, heightsAgree: true, checkedAt: "2026-12-07T12:00:00.000Z" };
              break;
            case "/api/chain/fees":
              body = {
                sources: [], consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
                spread: "tight", mempoolTxCount: 100, nextBlockMedianFee: 6,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/monitor/access":
              body = { authenticated: false, canOperate: false };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const panelRequests = () => requests.filter((request) =>
        request.startsWith("/api/monitor/summary")
        || request.startsWith("/api/monitor/alerts?")
        || request === "/api/chain/sources"
        || request === "/api/chain/fees");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };

      root = createRoot(document.getElementById("root"));
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));

        await waitFor(() => panelRequests().length === 4, "the initial requests for all four live panels");
        await waitFor(
          () => document.querySelector('[data-testid="fee-fastest"]')?.textContent === "10",
          "the dashboard's initial panel data",
        );
        const activeIntervals = intervals.filter((timer) => !timer.cleared);
        assert.equal(activeIntervals.filter((timer) => timer.delay === 30000).length, 2,
          "the dashboard's 30-second panel schedule and monitor-access query stay active");
        assert.equal(activeIntervals.filter((timer) => timer.delay === 60000).length, 1,
          "the dashboard's 60-second panel schedule stays active");
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "the initial dashboard load requests each live panel once");

        await act(async () => root.unmount());
        root = null;
        assert.ok(intervals.every((timer) => timer.cleared),
          "unmount clears every dashboard-owned polling timer before it fires");

        await act(async () => {
          for (const timer of intervals.filter((entry) => !entry.cleared)) timer.callback();
        });
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 20)));
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "no live panel request runs after its polling timers are cleared");
      } finally {
        if (root) await act(async () => root.unmount());
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        if (previousSetInterval) Object.defineProperty(globalThis, "setInterval", previousSetInterval);
        else Reflect.deleteProperty(globalThis, "setInterval");
        if (previousClearInterval) Object.defineProperty(globalThis, "clearInterval", previousClearInterval);
        else Reflect.deleteProperty(globalThis, "clearInterval");
        browserOnline = true;
      }
    });

    await t.test("dashboard manual retries stay paused offline and recover online", async () => {
      dom.window.localStorage.clear();
      dom.window.localStorage.setItem("psw.offlineMode", "1");
      browserOnline = true;
      const requests = [];
      const attempts = new Map();
      const intervals = [];
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const previousSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
      const previousClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "setInterval", {
        configurable: true,
        writable: true,
        value: (callback, delay) => {
          const timer = { callback, delay, cleared: false };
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
          if (url.pathname === "/api/monitor/access") {
            return new Response(JSON.stringify({ authenticated: false, canOperate: false }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (url.pathname === "/api/puzzles") {
            return new Response(JSON.stringify([]), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }

          const panel = url.pathname;
          const attempt = (attempts.get(panel) ?? 0) + 1;
          attempts.set(panel, attempt);
          if (attempt <= 2) {
            return new Response(JSON.stringify({ message: `Controlled ${panel} failure ${attempt}` }), {
              status: 503,
              headers: { "content-type": "application/json" },
            });
          }

          let body;
          switch (panel) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160, solvedCount: 10, unsolvedCount: 150,
                exposedUnsolvedCount: 0, unacknowledgedAlerts: 0, criticalAlerts: 0,
                remainingRewardBtc: "1.25", lastScan: null, nextScanAt: null,
                monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [];
              break;
            case "/api/chain/sources":
              body = {
                sources: [], consensusHeight: 900001, heightsAgree: true,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/chain/fees":
              body = {
                sources: [], consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
                spread: "tight", mempoolTxCount: 100, nextBlockMedianFee: 6,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const OfflineModeControls = () => {
        const { setOffline } = useWorkbench();
        return React.createElement("button", {
          type: "button",
          "data-testid": "button-mode-offline",
          onClick: () => setOffline(true),
        }, "Offline");
      };
      const panelRequests = () => requests.filter((request) =>
        request.startsWith("/api/monitor/summary")
        || request.startsWith("/api/monitor/alerts?")
        || request === "/api/chain/sources"
        || request === "/api/chain/fees");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null,
                React.createElement(OfflineModeControls),
                React.createElement(Dashboard),
              ),
            ),
          ),
        ));

        assert.match(container.textContent, /Offline mode is on\./);
        assert.deepEqual(panelRequests(), [],
          "mounting in Offline mode makes no summary, alert, source, or fee requests");
        assert.equal(container.querySelectorAll('[data-testid="button-retry"]').length, 0,
          "failed-panel retry controls are not available while Offline mode is on");

        await act(async () => container.querySelector('[data-testid="button-return-online"]')
          .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
        await waitFor(
          () => panelRequests().length === 4
            && ["panel-summary", "panel-alerts", "panel-sources", "panel-fees"]
              .every((id) => container.querySelector(`[data-testid="${id}"] [data-testid="button-retry"]`)),
          "all live panel failures and retry actions",
        );
        const offlineStaleRetries = [
          "panel-summary", "panel-alerts", "panel-sources", "panel-fees",
        ].map((id) => container.querySelector(`[data-testid="${id}"] [data-testid="button-retry"]`));

        await act(async () => container.querySelector('[data-testid="button-mode-offline"]')
          .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
        assert.equal(container.querySelectorAll('[data-testid="button-retry"]').length, 0,
          "the dashboard removes failed-panel retry actions while Offline mode is on");
        for (const retry of offlineStaleRetries) {
          await act(async () => retry.dispatchEvent(
            new dom.window.MouseEvent("click", { bubbles: true }),
          ));
        }
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 0)));
        assert.equal(panelRequests().length, 4,
          "retry actions retained from the live view cannot make requests after switching Offline");
        assert.deepEqual([...attempts.values()], [1, 1, 1, 1],
          "none of the four live panel queries is retried while Offline mode is on");

        await act(async () => container.querySelector('[data-testid="button-return-online"]')
          .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
        await waitFor(
          () => panelRequests().length === 8
            && ["panel-summary", "panel-alerts", "panel-sources", "panel-fees"]
              .every((id) => container.querySelector(`[data-testid="${id}"] [data-testid="button-retry"]`)),
          "live panels to remain retryable after returning online",
        );
        assert.deepEqual([...attempts.values()], [2, 2, 2, 2],
          "returning online resumes each failed panel once");

        const liveRetries = [
          "panel-summary", "panel-alerts", "panel-sources", "panel-fees",
        ].map((id) => container.querySelector(`[data-testid="${id}"] [data-testid="button-retry"]`));
        await act(async () => {
          for (const retry of liveRetries) {
            retry.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
          }
        });
        await waitFor(
          () => panelRequests().length === 12
            && container.querySelector('[data-testid="stat-unsolved"]')?.textContent === "150"
            && container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900001"
            && container.querySelector('[data-testid="fee-fastest"]')?.textContent === "10"
            && ["panel-summary", "panel-alerts", "panel-sources", "panel-fees"]
              .every((id) => !container.querySelector(`[data-testid="${id}"] [data-testid="button-retry"]`)),
          "manual retries to recover all four live panels",
        );
        assert.deepEqual([...attempts.values()], [3, 3, 3, 3],
          "manual retry in live mode requests each failed panel exactly once");
      } finally {
        await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        if (previousSetInterval) Object.defineProperty(globalThis, "setInterval", previousSetInterval);
        else Reflect.deleteProperty(globalThis, "setInterval");
        if (previousClearInterval) Object.defineProperty(globalThis, "clearInterval", previousClearInterval);
        else Reflect.deleteProperty(globalThis, "clearInterval");
        dom.window.localStorage.clear();
        browserOnline = true;
        await setBrowserOnline(true);
      }
    });

    await t.test("dashboard live panels refresh stale cached data after reconnecting", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      const intervals = [];
      let responseVersion = "cached";
      let failFirstSourceRefresh = true;
      let failFirstFeeRefresh = false;
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const previousSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
      const previousClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "setInterval", {
        configurable: true,
        writable: true,
        value: (callback, delay) => {
          const timer = {
            callback,
            delay,
            cleared: false,
            dashboardSchedule: ["refresh30Seconds", "refresh60Seconds"].includes(callback.name),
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
          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160,
                solvedCount: 1,
                unsolvedCount: responseVersion === "refreshed" ? 159 : 150,
                exposedUnsolvedCount: 0,
                unacknowledgedAlerts: 1,
                criticalAlerts: 0,
                remainingRewardBtc: "1.25",
                lastScan: null,
                nextScanAt: null,
                monitorEnabled: true,
                intervalMinutes: 30,
                easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [{
                id: responseVersion === "refreshed" ? 2 : 1,
                puzzleNumber: 2,
                kind: "new_transaction",
                severity: "warning",
                message: responseVersion === "refreshed" ? "Fresh alert after reconnect" : "Cached alert",
                acknowledged: false,
                createdAt: "2026-12-07T12:00:00.000Z",
              }];
              break;
            case "/api/chain/sources":
              if (failFirstSourceRefresh) {
                failFirstSourceRefresh = false;
                return new Response(JSON.stringify({ message: "Controlled source failure" }), {
                  status: 503,
                  headers: { "content-type": "application/json" },
                });
              }
              body = {
                sources: [{
                  source: "test-source",
                  label: "Test source",
                  ok: true,
                  latencyMs: 12,
                  blockHeight: responseVersion === "refreshed" ? 900002 : 900001,
                }],
                consensusHeight: responseVersion === "refreshed" ? 900002 : 900001,
                heightsAgree: true,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/chain/fees":
              if (failFirstFeeRefresh) {
                failFirstFeeRefresh = false;
                return new Response(JSON.stringify({ message: "Controlled fee failure" }), {
                  status: 503,
                  headers: { "content-type": "application/json" },
                });
              }
              body = {
                sources: [],
                consensus: {
                  fastest: responseVersion === "refreshed" ? 42 : 10,
                  halfHour: responseVersion === "refreshed" ? 32 : 8,
                  hour: responseVersion === "refreshed" ? 20 : 5,
                  economy: responseVersion === "refreshed" ? 12 : 3,
                },
                spread: "tight",
                mempoolTxCount: 1234,
                nextBlockMedianFee: 27.5,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/monitor/access":
              body = { authenticated: false, canOperate: false };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 15000 } },
      });
      const staleTime = 15000;
      const cachedAt = Date.now();
      const cache = [
        ["/api/monitor/summary", {
          totalPuzzles: 160, solvedCount: 10, unsolvedCount: 150, exposedUnsolvedCount: 0,
          unacknowledgedAlerts: 1, criticalAlerts: 0, remainingRewardBtc: "1.25",
          lastScan: null, nextScanAt: null, monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
        }],
        ["/api/monitor/alerts", {
          unacknowledgedOnly: true, limit: 8,
        }, [{
          id: 1, puzzleNumber: 2, kind: "new_transaction", severity: "warning",
          message: "Cached alert", acknowledged: false, createdAt: "2026-12-07T12:00:00.000Z",
        }]],
        ["/api/chain/sources", {
          sources: [{ source: "test-source", label: "Test source", ok: true, latencyMs: 12, blockHeight: 900001 }],
          consensusHeight: 900001, heightsAgree: true, checkedAt: "2026-12-07T12:00:00.000Z",
        }],
        ["/api/chain/fees", {
          sources: [],
          consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
          spread: "tight",
          mempoolTxCount: 100,
          nextBlockMedianFee: 6,
          checkedAt: "2026-12-07T12:00:00.000Z",
        }],
      ];
      for (const [pathname, paramsOrData, maybeData] of cache) {
        const queryKey = pathname === "/api/monitor/alerts"
          ? [pathname, paramsOrData]
          : [pathname];
        const data = maybeData ?? paramsOrData;
        queryClient.setQueryData(queryKey, data, { updatedAt: cachedAt });
      }

      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const OfflineModeControls = () => {
        const { setOffline } = useWorkbench();
        return React.createElement(
          "button",
          {
            type: "button",
            "data-testid": "button-mode-offline",
            onClick: () => setOffline(true),
          },
          "Offline",
        );
      };
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const panelRequests = () => requests.filter((request) =>
        request.startsWith("/api/monitor/summary")
        || request.startsWith("/api/monitor/alerts?")
        || request === "/api/chain/sources"
        || request === "/api/chain/fees");
      const dashboardTimers = () => intervals.filter((timer) => timer.dashboardSchedule);
      const activeDashboardTimers = () => dashboardTimers().filter((timer) => !timer.cleared);
      const fireDashboardTimers = async (delay) => {
        await act(async () => {
          for (const timer of activeDashboardTimers().filter((entry) => entry.delay === delay)) {
            timer.callback();
          }
        });
      };
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null,
                React.createElement(OfflineModeControls),
                React.createElement(Dashboard),
              ),
            ),
          ),
        ));

        const initialDashboardTimers = activeDashboardTimers();
        assert.equal(initialDashboardTimers.length, 2,
          "the dashboard starts exactly one timer for each refresh schedule");
        assert.deepEqual(initialDashboardTimers.map((timer) => timer.delay), [30000, 60000],
          "the initial dashboard schedules are 30 and 60 seconds");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");
        assert.equal(container.querySelector('[data-testid="text-consensus-height"]').textContent, "900001");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Cached alert"), true);
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10");
        assert.deepEqual(panelRequests(), [], "fresh seeded data renders without a network request");

        for (const [pathname, paramsOrData] of cache) {
          const queryKey = pathname === "/api/monitor/alerts"
            ? [pathname, paramsOrData]
            : [pathname];
          queryClient.setQueryData(
            queryKey,
            queryClient.getQueryData(queryKey),
            { updatedAt: Date.now() - staleTime - 1 },
          );
        }
        await act(async () => {
          container.querySelector('[data-testid="button-mode-offline"]')
            .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        });
        assert.ok(initialDashboardTimers.every((timer) => timer.cleared),
          "entering Offline mode clears both dashboard refresh timers");
        assert.deepEqual(activeDashboardTimers(), [],
          "Offline mode does not leave an active dashboard refresh schedule");
        assert.match(container.textContent, /Offline mode is on\./,
          "the dashboard explains that live data is disabled in Offline mode");
        for (const panelId of ["panel-summary", "panel-sources", "panel-alerts", "panel-fees"]) {
          assert.ok(container.querySelector(`[data-testid="${panelId}"]`),
            `${panelId} remains visible while Offline mode is active`);
        }
        await act(async () => {
          for (const timer of initialDashboardTimers) timer.callback();
        });
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 0)));
        assert.deepEqual(panelRequests(), [],
          "stale queries and cleared dashboard timers make no panel requests in Offline mode");

        await act(async () => root.unmount());
        root = null;
        requests.length = 0;
        root = createRoot(container);
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null,
                React.createElement(OfflineModeControls),
                React.createElement(Dashboard),
              ),
            ),
          ),
        ));
        assert.equal(dom.window.localStorage.getItem("psw.offlineMode"), "1",
          "Offline mode is persisted before the dashboard is freshly mounted");
        assert.deepEqual(panelRequests(), [],
          "mounting a fresh dashboard with saved Offline mode makes no live panel requests");
        assert.deepEqual(activeDashboardTimers(), [],
          "a fresh Offline dashboard does not start polling schedules");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]')?.textContent, "150",
          "cached monitor data remains visible after the fresh Offline mount");
        assert.equal(container.querySelector('[data-testid="text-consensus-height"]')?.textContent, "900001",
          "cached source data remains visible after the fresh Offline mount");
        assert.equal(container.querySelector('[data-testid="alert-1"]')?.textContent.includes("Cached alert"), true,
          "cached alert data remains visible after the fresh Offline mount");
        assert.equal(container.querySelector('[data-testid="fee-fastest"]')?.textContent, "10",
          "cached fee data remains visible after the fresh Offline mount");

        responseVersion = "refreshed";
        failFirstSourceRefresh = false;
        failFirstFeeRefresh = false;
        await act(async () => {
          container.querySelector('[data-testid="button-return-online"]')
            .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        });
        await waitFor(() => panelRequests().length === 4,
          "all four live panels to refresh after returning Online");
        const restartedDashboardTimers = activeDashboardTimers();
        assert.equal(restartedDashboardTimers.length, 2,
          "returning Online restores exactly one active dashboard timer per schedule");
        assert.deepEqual(restartedDashboardTimers.map((timer) => timer.delay), [30000, 60000],
          "the restored dashboard schedules retain their 30- and 60-second cadences");
        assert.equal(restartedDashboardTimers.filter((timer) => timer.delay === 30000).length, 1,
          "reconnecting restores only one active 30-second schedule");
        assert.equal(restartedDashboardTimers.filter((timer) => timer.delay === 60000).length, 1,
          "reconnecting restores only one active 60-second schedule");
        await waitFor(
          () => container.querySelector('[data-testid="stat-unsolved"]')?.textContent === "159",
          "fresh monitor data to render after returning Online",
        );
        await waitFor(
          () => container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900002",
          "fresh source-health data to render after returning Online",
        );
        await waitFor(
          () => container.querySelector('[data-testid="alert-2"]')?.textContent.includes("Fresh alert after reconnect"),
          "fresh alert data to render after returning Online",
        );
        await waitFor(
          () => container.querySelector('[data-testid="fee-fastest"]')?.textContent === "42",
          "fresh fee data to render after returning Online",
        );
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "returning Online requests each live panel exactly once");

        await fireDashboardTimers(30000);
        await waitFor(() => panelRequests().length === 6,
          "one 30-second tick to refresh only the summary and alert panels");
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
          "/api/monitor/summary",
        ], "the restored 30-second timer makes one request to each configured panel");
        await fireDashboardTimers(60000);
        await waitFor(() => panelRequests().length === 8,
          "one 60-second tick to refresh only the source and fee panels");
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
          "/api/monitor/summary",
        ], "the restored 60-second timer makes one request to each configured panel");
        assert.deepEqual(activeDashboardTimers(), restartedDashboardTimers,
          "firing restored schedules does not create duplicate timers");

        for (const [pathname, paramsOrData] of cache) {
          const queryKey = pathname === "/api/monitor/alerts"
            ? [pathname, paramsOrData]
            : [pathname];
          queryClient.setQueryData(
            queryKey,
            queryClient.getQueryData(queryKey),
            { updatedAt: Date.now() - staleTime - 1 },
          );
        }
        requests.length = 0;
        await act(async () => {
          container.querySelector('[data-testid="button-mode-offline"]')
            .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        });
        assert.ok(restartedDashboardTimers.every((timer) => timer.cleared),
          "a second switch to Offline mode clears the restored refresh timers");
        await act(async () => {
          for (const timer of restartedDashboardTimers) timer.callback();
        });
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 0)));
        assert.deepEqual(panelRequests(), [],
          "old timer callbacks cannot make panel requests during a second Offline period");

        await act(async () => {
          container.querySelector('[data-testid="button-return-online"]')
            .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        });
        await waitFor(() => panelRequests().length === 4,
          "each panel to refresh once after the second return to live mode");
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "a second return to live mode makes exactly one request per panel");
        const secondRestartedTimers = activeDashboardTimers();
        assert.equal(secondRestartedTimers.length, 2,
          "a second return to live mode still has only two dashboard timers");
        assert.deepEqual(secondRestartedTimers.map((timer) => timer.delay), [30000, 60000],
          "a second return to live mode restores one timer per expected schedule");

        responseVersion = "cached";
        requests.length = 0;
        for (const [pathname, paramsOrData, maybeData] of cache) {
          const queryKey = pathname === "/api/monitor/alerts"
            ? [pathname, paramsOrData]
            : [pathname];
          queryClient.setQueryData(
            queryKey,
            maybeData ?? paramsOrData,
            { updatedAt: Date.now() - staleTime - 1 },
          );
        }

        failFirstSourceRefresh = true;
        failFirstFeeRefresh = true;
        await setBrowserOnline(false);
        assert.equal(navigator.onLine, false);
        for (const [pathname, paramsOrData] of cache) {
          const queryKey = pathname === "/api/monitor/alerts"
            ? [pathname, paramsOrData]
            : [pathname];
          const data = queryClient.getQueryData(queryKey);
          queryClient.setQueryData(queryKey, data, { updatedAt: Date.now() - staleTime - 1 });
          assert.equal(queryClient.getQueryState(queryKey).isInvalidated, false);
          assert.ok(Date.now() - queryClient.getQueryState(queryKey).dataUpdatedAt > staleTime);
        }
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 0)));
        assert.deepEqual(panelRequests(), [], "stale dashboard queries stay paused during disconnection");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
          "cached monitor values remain visible while disconnected");
        assert.equal(container.querySelector('[data-testid="text-consensus-height"]').textContent, "900001");
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10");

        responseVersion = "refreshed";
        await setBrowserOnline(true);
        await waitFor(() => panelRequests().length === 4, "fresh requests for all four dashboard panels");
        await waitFor(
          () => container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]'),
          "the failed source panel retry state",
        );
        await waitFor(
          () => container.querySelector('[data-testid="panel-fees"] [data-testid="button-retry"]'),
          "the failed fee panel retry state",
        );
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "reconnection sends one request for each dashboard live panel");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "159");
        assert.equal(container.querySelector('[data-testid="text-consensus-height"]').textContent, "900001",
          "the last successful source height remains visible after a failed refresh");
        assert.match(
          container.querySelector('[data-testid="panel-sources"]').textContent,
          /Controlled source failure/,
        );
        assert.match(
          container.querySelector('[data-testid="panel-fees"]').textContent,
          /Controlled fee failure/,
        );
        assert.equal(container.querySelector('[data-testid="alert-2"]').textContent.includes("Fresh alert after reconnect"), true);
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10",
          "the last successful fee estimate remains visible after a failed refresh");
        assert.equal(queryClient.getQueryData(["/api/monitor/summary"]).unsolvedCount, 159);

        const sourceRetry = container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]');
        await act(async () => sourceRetry.dispatchEvent(
          new dom.window.MouseEvent("click", { bubbles: true }),
        ));
        await waitFor(
          () => container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900002",
          "the source panel's refreshed value",
        );
        assert.ok(container.querySelector('[data-testid="panel-fees"] [data-testid="button-retry"]'),
          "the fee panel keeps its independent retry action");
        assert.match(container.querySelector('[data-testid="panel-fees"]').textContent, /Controlled fee failure/);
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
          "/api/chain/sources",
        ].sort(), "retrying source health requests only that panel again");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "159");
        assert.equal(container.querySelector('[data-testid="alert-2"]').textContent.includes("Fresh alert after reconnect"), true);
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10");
        assert.equal(panelRequests().filter((request) => request === "/api/chain/fees").length, 1,
          "the fee request is not repeated when source health is retried");
      } finally {
        await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        if (previousSetInterval) Object.defineProperty(globalThis, "setInterval", previousSetInterval);
        else Reflect.deleteProperty(globalThis, "setInterval");
        if (previousClearInterval) Object.defineProperty(globalThis, "clearInterval", previousClearInterval);
        else Reflect.deleteProperty(globalThis, "clearInterval");
        browserOnline = true;
        // Keep TanStack Query's shared online manager in sync for following tests.
        await setBrowserOnline(true);
      }
    });

    await t.test("dashboard retries preserve scheduled refreshes without overlapping requests", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      const intervals = [];
      let sourceAttempts = 0;
      let summaryAttempts = 0;
      let alertAttempts = 0;
      let resolvePendingSource;
      let resolvePendingScheduledSource;
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const previousSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
      const previousClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "setInterval", {
        configurable: true,
        writable: true,
        value: (callback, delay) => {
          const timer = {
            callback,
            delay,
            cleared: false,
            dashboardSchedule: ["refresh30Seconds", "refresh60Seconds"].includes(callback.name),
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
          if (url.pathname === "/api/chain/sources") {
            sourceAttempts += 1;
            if (sourceAttempts === 1) {
              return new Response(JSON.stringify({ message: "Controlled initial source failure" }), {
                status: 503,
                headers: { "content-type": "application/json" },
              });
            }
            if (sourceAttempts === 2) {
              return new Promise((resolve) => {
                resolvePendingSource = () => resolve(new Response(JSON.stringify({
                  sources: [{
                    source: "test-source",
                    label: "Test source",
                    ok: true,
                    latencyMs: 12,
                    blockHeight: 900003,
                  }],
                  consensusHeight: 900003,
                  heightsAgree: true,
                  checkedAt: "2026-12-07T12:00:00.000Z",
                }), {
                  status: 200,
                  headers: { "content-type": "application/json" },
                }));
              });
            }
            if (sourceAttempts === 3) {
              return new Promise((resolve) => {
                resolvePendingScheduledSource = () => resolve(new Response(JSON.stringify({
                  sources: [{
                    source: "test-source",
                    label: "Test source",
                    ok: true,
                    latencyMs: 14,
                    blockHeight: 900004,
                  }],
                  consensusHeight: 900004,
                  heightsAgree: true,
                  checkedAt: "2026-12-07T12:01:00.000Z",
                }), {
                  status: 200,
                  headers: { "content-type": "application/json" },
                }));
              });
            }
            if (sourceAttempts === 4) {
              return new Response(JSON.stringify({ message: "Controlled scheduled source failure" }), {
                status: 503,
                headers: { "content-type": "application/json" },
              });
            }
          }

          if (url.pathname === "/api/monitor/summary") {
            summaryAttempts += 1;
            if (summaryAttempts === 2) {
              return new Response(JSON.stringify({ message: "Controlled scheduled summary failure" }), {
                status: 503,
                headers: { "content-type": "application/json" },
              });
            }
          }
          if (url.pathname === "/api/monitor/alerts") {
            alertAttempts += 1;
            if (alertAttempts === 4) {
              return new Response(JSON.stringify({ message: "Controlled scheduled alerts failure" }), {
                status: 503,
                headers: { "content-type": "application/json" },
              });
            }
          }

          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160, solvedCount: 10, unsolvedCount: 150,
                exposedUnsolvedCount: 0, unacknowledgedAlerts: 0, criticalAlerts: 0,
                remainingRewardBtc: "1.25", lastScan: null, nextScanAt: null,
                monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [];
              break;
            case "/api/chain/sources":
              body = {
                sources: [{
                  source: "test-source", label: "Test source", ok: true,
                  latencyMs: sourceAttempts === 5 ? 16 : 12,
                  blockHeight: sourceAttempts === 5 ? 900005 : 900003,
                }],
                consensusHeight: sourceAttempts === 5 ? 900005 : 900003,
                heightsAgree: true, checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/chain/fees":
              body = {
                sources: [], consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
                spread: "tight", mempoolTxCount: 100, nextBlockMedianFee: 6,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/monitor/access":
              body = { authenticated: false, canOperate: false };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const count = (pathname) => requests.filter((request) => request.startsWith(pathname)).length;
      const fireIntervals = async (delay) => {
        await act(async () => {
          for (const timer of intervals.filter((entry) => !entry.cleared && entry.delay === delay)) {
            timer.callback();
          }
        });
      };
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));
        await waitFor(
          () => count("/api/chain/sources") === 1 && count("/api/chain/fees") === 1
            && count("/api/monitor/summary") === 1 && count("/api/monitor/alerts?") === 1
            && count("/api/monitor/access") === 1,
          "the initial dashboard requests",
        );
        await waitFor(
          () => container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]'),
          "the source panel retry control",
        );
        await waitFor(
          () => queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle"),
          "the initial dashboard requests to settle",
        );

        const scheduledTimers = intervals.filter((timer) => !timer.cleared);
        assert.equal(scheduledTimers.filter((timer) => timer.delay === 30000).length, 2,
          "the dashboard's 30-second schedule and monitor-access query stay active");
        assert.equal(scheduledTimers.filter((timer) => timer.delay === 60000).length, 1,
          "the dashboard's 60-second schedule stays active");
        const dashboardTimers = scheduledTimers.filter((timer) => timer.dashboardSchedule);
        assert.equal(dashboardTimers.length, 2,
          "the dashboard's 30-second and 60-second timers are independently controlled");
        assert.deepEqual(dashboardTimers.map((timer) => timer.delay), [30000, 60000],
          "the dashboard owns one stable timer for each panel refresh cadence");

        await act(async () => container.querySelector(
          '[data-testid="panel-sources"] [data-testid="button-retry"]',
        ).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
        await waitFor(() => sourceAttempts === 2 && resolvePendingSource,
          "the manual source retry to remain pending");
        assert.deepEqual(intervals.filter((timer) => !timer.cleared), scheduledTimers,
          "starting a manual retry does not reset the scheduled panel timers");

        await fireIntervals(30000);
        await waitFor(
          () => count("/api/monitor/summary") === 2 && count("/api/monitor/alerts?") === 2
            && count("/api/monitor/access") === 2,
          "the 30-second panels to refresh while the source retry is pending",
        );
        await waitFor(
          () => container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]'),
          "the failed scheduled summary to show its retry state",
        );
        assert.equal(summaryAttempts, 2,
          "the scheduled summary failure starts exactly one request");
        assert.equal(alertAttempts, 2,
          "the alerts panel continues refreshing on the same 30-second tick");
        assert.deepEqual(intervals.filter((timer) => !timer.cleared && timer.dashboardSchedule), dashboardTimers,
          "a scheduled summary failure does not replace either dashboard timer");
        assert.equal(count("/api/chain/sources"), 2,
          "the source panel does not refresh early on the 30-second schedule");

        await fireIntervals(60000);
        await waitFor(() => count("/api/chain/fees") === 2,
          "the fee panel to refresh on its 60-second schedule");
        assert.equal(count("/api/chain/sources"), 2,
          "the scheduled source refresh reuses the pending retry instead of opening overlapping traffic");
        assert.deepEqual(intervals.filter((timer) => !timer.cleared && timer.dashboardSchedule), dashboardTimers,
          "manual retry does not create or reset the scheduled panel timers");

        await act(async () => resolvePendingSource());
        await waitFor(
          () => container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900003",
          "the source retry to finish",
        );
        await fireIntervals(30000);
        await waitFor(
          () => count("/api/monitor/summary") === 3 && count("/api/monitor/alerts?") === 3
            && count("/api/monitor/access") === 3
            && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle")
            && !container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]'),
          "the next 30-second refresh after the retry",
        );
        assert.equal(summaryAttempts, 3,
          "the next 30-second tick makes exactly one summary recovery request");
        assert.equal(alertAttempts, 3,
          "the alerts panel keeps its own scheduled request during summary recovery");
        assert.equal(Boolean(container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]')), false,
          "the summary panel leaves its error state after the scheduled recovery");
        assert.equal(count("/api/chain/sources"), 2,
          "the 30-second refresh cycle does not add a source request");
        assert.deepEqual(intervals.filter((timer) => !timer.cleared && timer.dashboardSchedule), dashboardTimers,
          "the original timer schedule remains active after the retry completes");

        await fireIntervals(60000);
        await waitFor(
          () => sourceAttempts === 3 && resolvePendingScheduledSource && count("/api/chain/fees") === 3,
          "a scheduled source refresh to remain pending while fees refresh",
        );
        assert.equal(count("/api/chain/sources"), 3,
          "the first scheduled source refresh starts exactly one request");
        assert.equal(
          container.querySelector('[data-testid="text-consensus-height"]')?.textContent,
          "900003",
          "the previous consensus height remains visible while its scheduled refresh is pending",
        );
        assert.match(
          container.querySelector('[data-testid="panel-sources"] ul li')?.textContent ?? "",
          /900003\s·\s12ms/,
          "the previous source row remains visible while its scheduled refresh is pending",
        );

        await fireIntervals(60000);
        await waitFor(() => count("/api/chain/fees") === 4,
          "the fee panel to refresh again during the pending source request");
        assert.equal(count("/api/chain/sources"), 3,
          "a later 60-second tick does not duplicate the pending scheduled source request");
        assert.equal(
          container.querySelector('[data-testid="text-consensus-height"]')?.textContent,
          "900003",
          "the previous consensus height stays visible until the pending response completes",
        );

        await act(async () => resolvePendingScheduledSource());
        await waitFor(
          () => container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900004",
          "the scheduled source refresh to finish",
        );
        await fireIntervals(60000);
        await waitFor(
          () => sourceAttempts === 4 && count("/api/chain/fees") === 5
            && queryClient.getQueryCache().find({ queryKey: ["/api/chain/sources"], exact: true })
              ?.state.fetchStatus === "idle"
            && Boolean(queryClient.getQueryCache().find({
              queryKey: ["/api/chain/sources"], exact: true,
            })?.state.error),
          "a scheduled source refresh to fail while fees refresh",
        );
        assert.equal(count("/api/chain/sources"), 4,
          "the failed scheduled refresh starts exactly one source request");
        await waitFor(
          () => container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]')
            && container.querySelector('[data-testid="panel-sources"]')
              ?.textContent.includes("Controlled scheduled source failure"),
          "the failed source refresh to show its error and retry action",
        );
        assert.equal(
          container.querySelector('[data-testid="text-consensus-height"]')?.textContent,
          "900004",
          "the last successful source height remains visible after a failed scheduled refresh",
        );
        assert.match(
          container.querySelector('[data-testid="text-refresh-sources"]')?.textContent ?? "",
          /Latest refresh failed/,
          "a failed source refresh marks the preserved source health as stale",
        );
        assert.equal(count("/api/chain/fees"), 5,
          "the fee panel refreshes on the same 60-second tick despite the source failure");

        await fireIntervals(30000);
        await waitFor(
          () => count("/api/monitor/summary") === 4 && count("/api/monitor/alerts?") === 4
            && count("/api/monitor/access") === 4,
          "the independent 30-second dashboard panels to refresh after the source failure",
        );
        await waitFor(
          () => container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]'),
          "the failed scheduled alerts refresh to show its retry state",
        );
        assert.equal(summaryAttempts, 4,
          "the summary panel continues refreshing while the alerts request fails");
        assert.equal(alertAttempts, 4,
          "the scheduled alerts failure starts exactly one request");
        assert.equal(count("/api/chain/sources"), 4,
          "the 30-second panels do not pull the source panel off its own schedule");
        assert.equal(count("/api/chain/fees"), 5,
          "the 30-second panels do not pull fees off their own schedule");

        await fireIntervals(30000);
        await waitFor(
          () => count("/api/monitor/summary") === 5 && count("/api/monitor/alerts?") === 5
            && count("/api/monitor/access") === 5
            && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle")
            && !container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]'),
          "the next 30-second tick to recover alerts and refresh summary",
        );
        assert.equal(summaryAttempts, 5,
          "the summary panel makes exactly one scheduled request during alerts recovery");
        assert.equal(alertAttempts, 5,
          "the next 30-second tick makes exactly one alerts recovery request");
        assert.equal(Boolean(container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]')), false,
          "the alerts panel leaves its error state after the scheduled recovery");
        assert.deepEqual(intervals.filter((timer) => !timer.cleared && timer.dashboardSchedule), dashboardTimers,
          "summary and alerts failures preserve the original dashboard timers");

        await fireIntervals(60000);
        await waitFor(
          () => sourceAttempts === 5 && count("/api/chain/fees") === 6
            && container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900005",
          "the next 60-second tick to recover the source panel",
        );
        assert.equal(count("/api/chain/sources"), 5,
          "the next configured interval makes exactly one source recovery request");
        assert.equal(count("/api/chain/fees"), 6,
          "the fee panel continues refreshing independently during source recovery");
        assert.deepEqual(intervals.filter((timer) => !timer.cleared && timer.dashboardSchedule), dashboardTimers,
          "scheduled failures and recovery preserve the original dashboard timers");
      } finally {
        if (resolvePendingSource) await act(async () => resolvePendingSource());
        if (resolvePendingScheduledSource) await act(async () => resolvePendingScheduledSource());
        if (root) await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        if (previousSetInterval) Object.defineProperty(globalThis, "setInterval", previousSetInterval);
        else Reflect.deleteProperty(globalThis, "setInterval");
        if (previousClearInterval) Object.defineProperty(globalThis, "clearInterval", previousClearInterval);
        else Reflect.deleteProperty(globalThis, "clearInterval");
        browserOnline = true;
        await setBrowserOnline(true);
      }
    });

    await t.test("pending summary polls do not block alerts or duplicate requests", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      const intervals = [];
      const attempts = { summary: 0, alerts: 0 };
      let resolvePendingSummary;
      let pendingSummaryResolved = false;
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const previousSetInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
      const previousClearInterval = Object.getOwnPropertyDescriptor(globalThis, "clearInterval");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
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
                resolvePendingSummary = () => {
                  if (pendingSummaryResolved) return;
                  pendingSummaryResolved = true;
                  resolve(new Response(JSON.stringify({
                    totalPuzzles: 160, solvedCount: 11, unsolvedCount: 149,
                    exposedUnsolvedCount: 0, unacknowledgedAlerts: 1, criticalAlerts: 0,
                    remainingRewardBtc: "1.24", lastScan: null, nextScanAt: null,
                    monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
                  }), { status: 200, headers: { "content-type": "application/json" } }));
                };
              });
            }
            return new Response(JSON.stringify({
              totalPuzzles: 160, solvedCount: attempts.summary === 3 ? 12 : 10,
              unsolvedCount: attempts.summary === 3 ? 148 : 150,
              exposedUnsolvedCount: 0, unacknowledgedAlerts: 1, criticalAlerts: 0,
              remainingRewardBtc: "1.25", lastScan: null, nextScanAt: null,
              monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
            }), { status: 200, headers: { "content-type": "application/json" } });
          }
          if (url.pathname === "/api/monitor/alerts") {
            attempts.alerts += 1;
            if (attempts.alerts === 2 || attempts.alerts === 3) {
              return new Response(JSON.stringify({ message: `Controlled alerts failure ${attempts.alerts}` }), {
                status: 503,
                headers: { "content-type": "application/json" },
              });
            }
            return new Response(JSON.stringify([{
              id: 1,
              puzzleNumber: 2,
              kind: "new_transaction",
              severity: "warning",
              message: "Recovered scheduled alert",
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

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const waitForRequest = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await new Promise((resolve) => nativeSetTimeout(resolve, 5));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const count = (pathname) => requests.filter((request) => request.startsWith(pathname)).length;
      const refreshTimers = () => intervals.filter((timer) =>
        !timer.cleared && timer.dashboardSchedule);
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));
        await waitFor(
          () => attempts.summary === 1 && attempts.alerts === 1
            && container.querySelector('[data-testid="stat-unsolved"]')
            && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle"),
          "the successful initial summary and alerts requests",
        );
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");
        const originalTimer = refreshTimers();
        assert.equal(originalTimer.length, 1, "the dashboard owns one 30-second summary and alerts timer");
        assert.equal(originalTimer[0].delay, 30000, "summary and alerts use the 30-second schedule");
        assert.equal(count("/api/monitor/summary"), 1);
        assert.equal(count("/api/monitor/alerts?"), 1);

        await act(async () => originalTimer[0].callback());
        await waitFor(
          () => attempts.summary === 2 && attempts.alerts === 2 && resolvePendingSummary
            && queryClient.getQueryCache().find({ queryKey: ["/api/monitor/alerts", { unacknowledgedOnly: true, limit: 8 }], exact: true })
              ?.state.fetchStatus === "idle"
            && container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]'),
          "the summary refresh to remain pending while the alerts refresh fails",
        );
        assert.equal(count("/api/monitor/summary"), 2,
          "the first scheduled tick starts exactly one summary request");
        assert.equal(count("/api/monitor/alerts?"), 2,
          "the first scheduled tick independently requests alerts");
        assert.equal(
          queryClient.getQueryCache().find({ queryKey: ["/api/monitor/summary"], exact: true })?.state.fetchStatus,
          "fetching",
          "the summary request remains pending across the next timer tick",
        );
        assert.ok(container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]'),
          "the alerts panel reflects its own failed refresh");

        await act(async () => originalTimer[0].callback());
        await waitFor(
          () => attempts.alerts === 3
            && queryClient.getQueryCache().find({
              queryKey: ["/api/monitor/alerts", { unacknowledgedOnly: true, limit: 8 }],
              exact: true,
            })?.state.fetchStatus === "idle",
          "the next scheduled alerts refresh to finish during the pending summary request",
        );
        assert.equal(attempts.summary, 2,
          "the next timer tick does not duplicate the pending summary request");
        assert.equal(count("/api/monitor/summary"), 2,
          "only one summary request is active across both timer ticks");
        assert.equal(count("/api/monitor/alerts?"), 3,
          "alerts continue to receive one independent request on the next timer tick");
        assert.ok(container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]'),
          "the alerts panel keeps its own failure state while summary is pending");
        assert.deepEqual(refreshTimers(), originalTimer,
          "the pending request does not replace the original 30-second timer");

        await act(async () => resolvePendingSummary());
        await waitFor(
          () => attempts.summary === 2
            && queryClient.getQueryCache().find({ queryKey: ["/api/monitor/summary"], exact: true })
              ?.state.fetchStatus === "idle"
            && container.querySelector('[data-testid="stat-unsolved"]')?.textContent === "149",
          "the pending summary request to complete",
        );
        assert.equal(Boolean(container.querySelector('[data-testid="panel-summary"] [data-testid="button-retry"]')), false,
          "successful summary refresh clears its error state");

        await act(async () => originalTimer[0].callback());
        await waitFor(
          () => attempts.summary === 3 && attempts.alerts === 4
            && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle")
            && !container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]'),
          "the next timer tick to refresh both panels after summary completes",
        );
        assert.equal(count("/api/monitor/summary"), 3,
          "the next tick after completion makes exactly one new summary request");
        assert.equal(count("/api/monitor/alerts?"), 4,
          "alerts continue on their schedule while summary recovers");
        assert.equal(Boolean(container.querySelector('[data-testid="panel-alerts"] [data-testid="button-retry"]')), false,
          "successful alerts refresh clears its own error state");
        assert.deepEqual(refreshTimers(), originalTimer,
          "the dashboard preserves the same 30-second timer after completion and recovery");
      } finally {
        if (resolvePendingSummary) resolvePendingSummary();
        if (root) await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        if (previousSetInterval) Object.defineProperty(globalThis, "setInterval", previousSetInterval);
        else Reflect.deleteProperty(globalThis, "setInterval");
        if (previousClearInterval) Object.defineProperty(globalThis, "clearInterval", previousClearInterval);
        else Reflect.deleteProperty(globalThis, "clearInterval");
        browserOnline = true;
        await setBrowserOnline(true);
      }
    });

    await t.test("acknowledging an alert refreshes the dashboard list and summary", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      let acknowledged = false;
      const alert = {
        id: 1,
        puzzleNumber: 2,
        kind: "new_transaction",
        severity: "warning",
        message: "Dashboard acknowledgment regression",
        acknowledged: false,
        createdAt: "2026-12-07T12:00:00.000Z",
      };
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        writable: true,
        value: async (input, init = {}) => {
          const url = new URL(String(input), "http://localhost");
          const method = (init.method ?? "GET").toUpperCase();
          requests.push({ path: url.pathname + url.search, method });
          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160,
                solvedCount: 10,
                unsolvedCount: 150,
                exposedUnsolvedCount: 0,
                unacknowledgedAlerts: acknowledged ? 0 : 1,
                criticalAlerts: 0,
                remainingRewardBtc: "1.25",
                lastScan: null,
                nextScanAt: null,
                monitorEnabled: true,
                intervalMinutes: 30,
                easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = acknowledged ? [] : [alert];
              break;
            case "/api/monitor/alerts/1/acknowledge":
              assert.equal(method, "POST", "acknowledgment uses the server's write endpoint");
              assert.equal(new Headers(init.headers).get("x-monitor-action"), "1",
                "the acknowledgment includes the required monitor action header");
              acknowledged = true;
              body = { ...alert, acknowledged: true };
              break;
            case "/api/chain/sources":
              body = { sources: [], consensusHeight: 900001, heightsAgree: true, checkedAt: "2026-12-07T12:00:00.000Z" };
              break;
            case "/api/chain/fees":
              body = {
                sources: [], consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
                spread: "tight", mempoolTxCount: 100, nextBlockMedianFee: 6,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/monitor/access":
              body = { authenticated: true, canOperate: true };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${method} ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const count = (path, method = "GET") => requests.filter(
        (request) => request.path.startsWith(path) && request.method === method,
      ).length;
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));

        await waitFor(
          () => container.querySelector('[data-testid="alert-1"]')
            && container.querySelector('[data-testid="stat-alerts"]')?.textContent === "1"
            && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle"),
          "the initial alert and matching summary count",
        );
        assert.equal(count("/api/monitor/summary"), 1);
        assert.equal(count("/api/monitor/alerts?"), 1);
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent
          .includes("Dashboard acknowledgment regression"), true);

        await act(async () => container.querySelector('[data-testid="button-ack-1"]').dispatchEvent(
          new dom.window.MouseEvent("click", { bubbles: true }),
        ));

        await waitFor(
          () => acknowledged
            && container.querySelector('[data-testid="alert-1"]') === null
            && container.querySelector('[data-testid="stat-alerts"]')?.textContent === "0"
            && count("/api/monitor/summary") === 2
            && count("/api/monitor/alerts?") === 2
            && queryClient.getQueryCache().getAll().every((query) => query.state.fetchStatus === "idle"),
          "both dashboard panels to show the server's acknowledged state",
        );
        assert.equal(count("/api/monitor/alerts/1/acknowledge", "POST"), 1,
          "the alert is acknowledged once");
        assert.equal(count("/api/monitor/summary"), 2,
          "the summary is refetched from the server after acknowledgment");
        assert.equal(count("/api/monitor/alerts?"), 2,
          "the alert list is refetched from the server after acknowledgment");
        assert.equal(container.querySelector('[data-testid="panel-alerts"]').textContent
          .includes("No unacknowledged activity"), true,
        "the alerts panel shows the server's empty unacknowledged list");
        assert.equal(container.querySelector('[data-testid="stat-alerts"]').textContent, "0",
          "the summary count matches the refreshed alert list");
      } finally {
        if (root) await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        browserOnline = true;
        await setBrowserOnline(true);
      }
    });

    await t.test("dashboard panels keep simultaneous retries isolated", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      let sourceAttempts = 0;
      let feeAttempts = 0;
      let rejectSourceRetry;
      let resolveFeeRetry;
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        writable: true,
        value: async (input) => {
          const url = new URL(String(input), "http://localhost");
          requests.push(url.pathname + url.search);
          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160,
                solvedCount: 10,
                unsolvedCount: 150,
                exposedUnsolvedCount: 0,
                unacknowledgedAlerts: 1,
                criticalAlerts: 0,
                remainingRewardBtc: "1.25",
                lastScan: null,
                nextScanAt: null,
                monitorEnabled: true,
                intervalMinutes: 30,
                easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [{
                id: 1,
                puzzleNumber: 2,
                kind: "new_transaction",
                severity: "warning",
                message: "Dashboard control alert",
                acknowledged: false,
                createdAt: "2026-12-07T12:00:00.000Z",
              }];
              break;
            case "/api/chain/sources":
              sourceAttempts += 1;
              if (sourceAttempts === 1) {
                return new Response(JSON.stringify({ message: "Controlled initial source failure" }), {
                  status: 503,
                  headers: { "content-type": "application/json" },
                });
              }
              if (sourceAttempts === 2) {
                return new Promise((_resolve, reject) => { rejectSourceRetry = reject; });
              }
              if (sourceAttempts === 3) {
                body = {
                  sources: [{
                    source: "test-source",
                    label: "Test source",
                    ok: true,
                    latencyMs: 12,
                    blockHeight: 900004,
                  }],
                  consensusHeight: 900004,
                  heightsAgree: true,
                  checkedAt: "2026-12-07T12:00:00.000Z",
                };
                break;
              }
              assert.fail(`Unexpected source request ${sourceAttempts}`);
              break;
            case "/api/chain/fees":
              feeAttempts += 1;
              if (feeAttempts === 1) {
                return new Response(JSON.stringify({ message: "Controlled initial fee failure" }), {
                  status: 503,
                  headers: { "content-type": "application/json" },
                });
              }
              if (feeAttempts === 2) {
                return new Promise((resolve) => { resolveFeeRetry = resolve; });
              }
              assert.fail(`Unexpected fee request ${feeAttempts}`);
              break;
            case "/api/monitor/access":
              body = { authenticated: false, canOperate: false };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const panelRequests = () => requests.filter((request) =>
        request.startsWith("/api/monitor/summary")
        || request.startsWith("/api/monitor/alerts?")
        || request === "/api/chain/sources"
        || request === "/api/chain/fees");
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));

        await waitFor(
          () => sourceAttempts === 1 && feeAttempts === 1
            && container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]')
            && container.querySelector('[data-testid="panel-fees"] [data-testid="button-retry"]'),
          "both live panels to expose their initial retry controls",
        );
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "each live panel makes one initial request");

        await act(async () => {
          container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]')
            .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
          container.querySelector('[data-testid="panel-fees"] [data-testid="button-retry"]')
            .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        });
        await waitFor(
          () => sourceAttempts === 2 && feeAttempts === 2 && rejectSourceRetry && resolveFeeRetry,
          "both panel retries to be pending at the same time",
        );
        assert.equal(panelRequests().length, 6, "starting retries requests only source health and fee rates");

        await act(async () => resolveFeeRetry(new Response(JSON.stringify({
          sources: [],
          consensus: { fastest: 42, halfHour: 32, hour: 20, economy: 12 },
          spread: "tight",
          mempoolTxCount: 1234,
          nextBlockMedianFee: 27.5,
          checkedAt: "2026-12-07T12:00:00.000Z",
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })));
        await waitFor(
          () => container.querySelector('[data-testid="fee-fastest"]')?.textContent === "42",
          "the fee retry to succeed while source health remains pending",
        );
        assert.equal(queryClient.getQueryState(["/api/chain/sources"]).fetchStatus, "fetching",
          "source health remains pending after fee rates succeed");
        assert.equal(queryClient.getQueryState(["/api/chain/fees"]).status, "success",
          "fee rates complete independently of source health");
        assert.equal(Boolean(container.querySelector('[data-testid="panel-sources"] [data-testid="text-consensus-height"]')), false,
          "the pending source panel does not show a completed source result");

        await act(async () => rejectSourceRetry(new Error("Controlled source retry failure")));
        await waitFor(
          () => container.querySelector('[data-testid="panel-sources"]')
            .textContent.includes("Controlled source retry failure"),
          "the source retry to fail independently",
        );
        assert.equal(Boolean(container.querySelector('[data-testid="text-consensus-height"]')), false,
          "the failed source panel does not show success values");
        assert.ok(container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]'),
          "the source panel remains retryable after its failure");
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "42",
          "the successful fee result remains in its own panel");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
          "the monitor summary remains usable during independent panel retries");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Dashboard control alert"), true,
          "the alerts panel remains usable during independent panel retries");

        await act(async () => container.querySelector(
          '[data-testid="panel-sources"] [data-testid="button-retry"]',
        ).dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
        await waitFor(
          () => container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900004",
          "the failed source panel to recover on its own retry",
        );
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "42",
          "recovering source health leaves the successful fee result unchanged");
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/chain/sources",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ].sort(), "both simultaneous retries and source recovery stay isolated to their own panels");
      } finally {
        if (rejectSourceRetry) rejectSourceRetry(new Error("Test cleanup"));
        await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        browserOnline = true;
        await setBrowserOnline(true);
      }
    });

    await t.test("dashboard panel stays retryable after repeated failures", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      let sourceRefreshes = 0;
      const pendingSourceResponses = [];
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        writable: true,
        value: async (input) => {
          const url = new URL(String(input), "http://localhost");
          requests.push(url.pathname + url.search);
          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160,
                solvedCount: 10,
                unsolvedCount: 150,
                exposedUnsolvedCount: 0,
                unacknowledgedAlerts: 1,
                criticalAlerts: 0,
                remainingRewardBtc: "1.25",
                lastScan: null,
                nextScanAt: null,
                monitorEnabled: true,
                intervalMinutes: 30,
                easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [{
                id: 1,
                puzzleNumber: 2,
                kind: "new_transaction",
                severity: "warning",
                message: "Dashboard control alert",
                acknowledged: false,
                createdAt: "2026-12-07T12:00:00.000Z",
              }];
              break;
            case "/api/chain/sources":
              sourceRefreshes += 1;
              if (sourceRefreshes <= 2) {
                return new Response(JSON.stringify({
                  message: sourceRefreshes === 1
                    ? "Controlled initial source failure"
                    : "Controlled source retry failure",
                }), {
                  status: 503,
                  headers: { "content-type": "application/json" },
                });
              }
              if (sourceRefreshes >= 3) {
                return new Promise((resolve) => pendingSourceResponses.push(() => resolve(new Response(JSON.stringify({
                  sources: [{
                    source: "test-source",
                    label: "Test source",
                    ok: true,
                    latencyMs: 12,
                    blockHeight: 900003,
                  }],
                  consensusHeight: 900003,
                  heightsAgree: true,
                  checkedAt: "2026-12-07T12:00:00.000Z",
                }), {
                  status: 200,
                  headers: { "content-type": "application/json" },
                }))));
              }
              assert.fail(`Unexpected source request ${sourceRefreshes}`);
            case "/api/chain/fees":
              body = {
                sources: [],
                consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
                spread: "tight",
                mempoolTxCount: 100,
                nextBlockMedianFee: 6,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/monitor/access":
              body = { authenticated: false, canOperate: false };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchOnWindowFocus: false },
          mutations: { gcTime: Infinity },
        },
      });
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };
      const panelRequests = () => requests.filter((request) =>
        request.startsWith("/api/monitor/summary")
        || request.startsWith("/api/monitor/alerts?")
        || request === "/api/chain/sources"
        || request === "/api/chain/fees");
      const container = document.getElementById("root");
      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));

        await waitFor(() => panelRequests().length === 4, "the initial dashboard panel requests");
        await waitFor(
          () => container.querySelector('[data-testid="fee-fastest"]')?.textContent === "10",
          "successful initial dashboard data",
        );
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "the initial dashboard load requests each live panel once");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Dashboard control alert"), true);
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10");

        await waitFor(
          () => container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]'),
          "the failed initial source panel retry state",
        );
        assert.equal(panelRequests().length, 4, "the initial dashboard load requests each panel once");
        assert.match(
          container.querySelector('[data-testid="panel-sources"]').textContent,
          /Controlled initial source failure/,
        );
        assert.ok(container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]'),
          "the retry control is available after the initial request fails");
        const sourceFailure = container.querySelector('[data-testid="panel-sources"] [role="alert"]');
        assert.ok(sourceFailure, "the source panel failure is announced as an alert");
        assert.equal(sourceFailure.getAttribute("aria-atomic"), "true",
          "the complete source failure is announced together");
        assert.match(sourceFailure.textContent, /Source health failed.*Controlled initial source failure/,
          "the announced message identifies both the failed panel and error");
        const sourceRetry = container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]');
        assert.equal(sourceRetry.getAttribute("aria-label"), "Retry source health",
          "the retry action has a panel-specific accessible name");
        assert.equal(sourceRetry.textContent.trim(), "Retry",
          "the panel-specific accessible name retains a concise visible label");
        assert.equal(Boolean(container.querySelector('[data-testid="text-consensus-height"]')), false,
          "the failed source panel shows no stale success content");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Dashboard control alert"), true);
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10");

        await act(async () => sourceRetry.dispatchEvent(
          new dom.window.MouseEvent("click", { bubbles: true }),
        ));
        await waitFor(
          () => container.querySelector('[data-testid="panel-sources"]')
            .textContent.includes("Controlled source retry failure"),
          "the first manual retry to fail and retain its error",
        );
        assert.ok(container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]'),
          "the retry control remains available after the first manual retry fails");
        assert.match(
          container.querySelector('[data-testid="panel-sources"]').textContent,
          /Controlled source retry failure/,
          "the source panel keeps showing the second failure",
        );
        assert.equal(panelRequests().length, 5, "the first manual retry requests only source health");

        const laterSourceRetry = container.querySelector('[data-testid="panel-sources"] [data-testid="button-retry"]');
        await act(async () => {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            laterSourceRetry.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
          }
        });
        await waitFor(() => pendingSourceResponses.length >= 1, "the pending source retry");
        assert.equal(panelRequests().length, 6,
          "repeated clicks while the later retry is pending make only one source request");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150",
          "the summary panel remains available while source health retries");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Dashboard control alert"), true,
          "the alerts panel remains available while source health retries");
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10",
          "the fee panel remains available while source health retries");
        await act(async () => pendingSourceResponses.splice(0).forEach((resolve) => resolve()));
        await waitFor(
          () => container.querySelector('[data-testid="text-consensus-height"]')?.textContent === "900003",
          "the recovered source panel value",
        );
        assert.deepEqual(panelRequests().sort(), [
          "/api/chain/fees",
          "/api/chain/sources",
          "/api/chain/sources",
          "/api/chain/sources",
          "/api/monitor/alerts?unacknowledgedOnly=true&limit=8",
          "/api/monitor/summary",
        ], "initial loading and both manual retries request only the affected panel");
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Dashboard control alert"), true);
        assert.equal(container.querySelector('[data-testid="fee-fastest"]').textContent, "10");
      } finally {
        pendingSourceResponses.splice(0).forEach((resolve) => resolve());
        await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        browserOnline = true;
        await setBrowserOnline(true);
      }
    });

    await t.test("dashboard live panels pause polling while the tab is hidden", async () => {
      dom.window.localStorage.clear();
      browserOnline = true;
      const requests = [];
      const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
      const previousInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
      const previousVisibilityState = Object.getOwnPropertyDescriptor(document, "visibilityState");
      const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
      const nativeSetInterval = globalThis.setInterval.bind(globalThis);
      let visibilityState = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibilityState,
      });
      globalThis.setInterval = (callback, delay, ...args) =>
        nativeSetInterval(callback, delay === 30000 || delay === 60000 ? 150 : delay, ...args);
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        writable: true,
        value: async (input) => {
          const url = new URL(String(input), "http://localhost");
          requests.push(url.pathname + url.search);
          let body;
          switch (url.pathname) {
            case "/api/monitor/summary":
              body = {
                totalPuzzles: 160, solvedCount: 10, unsolvedCount: 150,
                exposedUnsolvedCount: 0, unacknowledgedAlerts: 1, criticalAlerts: 0,
                remainingRewardBtc: "1.25", lastScan: null, nextScanAt: null,
                monitorEnabled: true, intervalMinutes: 30, easiestUnsolved: 2,
              };
              break;
            case "/api/monitor/alerts":
              body = [{
                id: 1, puzzleNumber: 2, kind: "new_transaction", severity: "warning",
                message: "Live dashboard alert", acknowledged: false,
                createdAt: "2026-12-07T12:00:00.000Z",
              }];
              break;
            case "/api/chain/sources":
              body = {
                sources: [{ source: "test-source", label: "Test source", ok: true, latencyMs: 12, blockHeight: 900001 }],
                consensusHeight: 900001, heightsAgree: true, checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/chain/fees":
              body = {
                sources: [], consensus: { fastest: 10, halfHour: 8, hour: 5, economy: 3 },
                spread: "tight", mempoolTxCount: 100, nextBlockMedianFee: 6,
                checkedAt: "2026-12-07T12:00:00.000Z",
              };
              break;
            case "/api/monitor/access":
              body = { authenticated: false, canOperate: false };
              break;
            case "/api/puzzles":
              body = [];
              break;
            default:
              assert.fail(`Unexpected dashboard request: ${url.pathname}${url.search}`);
          }
          return new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        },
      });

      const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
      const { Router: WouterRouter } = await import("wouter");
      const { default: Dashboard } = await server.ssrLoadModule("/src/pages/dashboard.tsx");
      const queryClient = new QueryClient({
        // Prove the page gate works even when the query client allows background polling.
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchIntervalInBackground: true } },
      });
      const container = document.getElementById("root");
      const panelRequests = () => requests.filter((request) =>
        request.startsWith("/api/monitor/summary")
        || request.startsWith("/api/monitor/alerts?")
        || request === "/api/chain/sources"
        || request === "/api/chain/fees");
      const waitFor = async (condition, label) => {
        for (let attempt = 0; attempt < 120; attempt += 1) {
          if (condition()) return;
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
        }
        assert.fail(`Timed out waiting for ${label}`);
      };

      root = createRoot(container);
      try {
        await act(async () => root.render(
          React.createElement(QueryClientProvider, { client: queryClient },
            React.createElement(WouterRouter, null,
              React.createElement(WorkbenchProvider, null, React.createElement(Dashboard)),
            ),
          ),
        ));
        await waitFor(() => panelRequests().length >= 4, "initial live panel data");
        await waitFor(
          () => container.querySelector('[data-testid="fee-fastest"]')?.textContent === "10",
          "successful fee panel data",
        );
        await waitFor(
          () => requests.includes("/api/monitor/access") && requests.includes("/api/puzzles"),
          "the remaining successful dashboard data",
        );
        assert.equal(container.querySelector('[data-testid="stat-unsolved"]').textContent, "150");
        assert.equal(container.querySelector('[data-testid="text-consensus-height"]').textContent, "900001");
        assert.equal(container.querySelector('[data-testid="alert-1"]').textContent.includes("Live dashboard alert"), true);
        assert.equal(panelRequests().length, 4, "each live panel loads successfully once");

        await act(async () => {
          visibilityState = "hidden";
          document.dispatchEvent(new dom.window.Event("visibilitychange"));
        });
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 30)));
        const hiddenRequestCount = requests.length;
        await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 400)));
        assert.equal(requests.length, hiddenRequestCount,
          "scheduled dashboard intervals make no API requests while the tab is hidden");

        await act(async () => {
          visibilityState = "visible";
          document.dispatchEvent(new dom.window.Event("visibilitychange"));
        });
        await waitFor(() => panelRequests().length > 4,
          "dashboard polling to resume after the tab becomes visible");
        assert.ok(panelRequests().length > 4, "live panel requests resume after restoring visibility");
      } finally {
        await act(async () => root.unmount());
        root = null;
        queryClient.clear();
        if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
        else Reflect.deleteProperty(globalThis, "fetch");
        if (previousInterval) Object.defineProperty(globalThis, "setInterval", previousInterval);
        else Reflect.deleteProperty(globalThis, "setInterval");
        if (previousVisibilityState) Object.defineProperty(document, "visibilityState", previousVisibilityState);
        else Reflect.deleteProperty(document, "visibilityState");
        browserOnline = true;
      }
    });

    await t.test("shell health refresh pauses during disconnects", async () => {
        dom.window.localStorage.clear();
        browserOnline = true;
        const requests = [];
        const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
        const previousInterval = Object.getOwnPropertyDescriptor(globalThis, "setInterval");
        const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
        const nativeSetInterval = globalThis.setInterval.bind(globalThis);
        globalThis.setInterval = (callback, delay, ...args) =>
          nativeSetInterval(callback, delay === 60000 ? 150 : delay, ...args);
        Object.defineProperty(globalThis, "fetch", {
          configurable: true,
          writable: true,
          value: async (input) => {
            requests.push(String(input));
            return new Response(JSON.stringify({ status: "ok" }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          },
        });
        const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
        const queryClient = new QueryClient({
          defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 15000 } },
        });
        const { Router: WouterRouter } = await import("wouter");
        const { Shell } = await server.ssrLoadModule("/src/components/shell.tsx");
        const container = document.getElementById("root");
        const waitForRequests = async (count) => {
          for (let attempt = 0; attempt < 120; attempt += 1) {
            if (requests.length >= count) return;
            await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 5)));
          }
          assert.fail(`Timed out waiting for ${count} health request(s); saw ${requests.length}`);
        };

        root = createRoot(container);
        try {
          await act(async () => root.render(
            React.createElement(QueryClientProvider, { client: queryClient },
              React.createElement(WouterRouter, null,
                React.createElement(WorkbenchProvider, null,
                  React.createElement(Shell, null),
                ),
              ),
            ),
          ));
          await waitForRequests(1);
          assert.equal(requests[0], "/api/healthz", "the live shell query starts with one health request");

          await setBrowserOnline(false);
          assert.equal(navigator.onLine, false);
          assert.equal(requests.length, 1, "disconnecting does not make a duplicate request");
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 350)));
          assert.equal(requests.length, 1, "scheduled health refreshes stay paused while disconnected");

          await setBrowserOnline(true);
          await waitForRequests(2);
          assert.equal(requests.length, 2, "reconnection resumes the query with one request");
          await act(async () => new Promise((resolve) => nativeSetTimeout(resolve, 30)));
          assert.equal(requests.length, 2, "reconnection does not duplicate the resumed request");
        } finally {
          await act(async () => root.unmount());
          root = null;
          queryClient.clear();
          if (previousFetch) Object.defineProperty(globalThis, "fetch", previousFetch);
          else Reflect.deleteProperty(globalThis, "fetch");
          if (previousInterval) Object.defineProperty(globalThis, "setInterval", previousInterval);
          else Reflect.deleteProperty(globalThis, "setInterval");
          browserOnline = true;
        }
    });
  } finally {
    if (root) await act(async () => root.unmount());
    if (server) await server.close();
    if (previousOnLine) Object.defineProperty(dom.window.navigator, "onLine", previousOnLine);
    else Reflect.deleteProperty(dom.window.navigator, "onLine");
    dom.window.close();
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
