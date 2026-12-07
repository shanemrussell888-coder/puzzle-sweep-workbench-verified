import assert from 'node:assert/strict';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const appRoot = path.resolve(new URL('..', import.meta.url).pathname);
// Match the dashboard loader with or without the router's retry import branch.
const dashboardImport =
  /Dashboard:\s*\(\)\s*=>[^\n]*import\(['"]@\/pages\/dashboard['"]\)[^\n]*,/;
const controlledDashboardImport =
  'Dashboard: () => globalThis.__retryTestDashboardLoader(),';

const server = await createServer({
  configFile: false,
  root: appRoot,
  plugins: [
    {
      name: 'controlled-dashboard-load',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/src/App.tsx')) return null;
        assert.ok(
          dashboardImport.test(code),
          'the dashboard lazy import is available for controlled testing',
        );
        return code.replace(dashboardImport, controlledDashboardImport);
      },
    },
    react(),
  ],
  resolve: {
    alias: { '@': path.join(appRoot, 'src') },
    dedupe: ['react', 'react-dom'],
  },
  server: { middlewareMode: true },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, entries: [] },
  logLevel: 'error',
});

try {
  const { ErrorBoundary } = await server.ssrLoadModule(
    '/src/components/error-boundary.tsx',
  );

  function findButton(node) {
    if (Array.isArray(node)) {
      for (const child of node) {
        const button = findButton(child);
        if (button) return button;
      }
      return null;
    }
    if (!React.isValidElement(node)) return null;
    if (node.type === 'button') return node;
    return findButton(node.props.children);
  }

  function textContent(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textContent).join('');
    if (!React.isValidElement(node)) return '';
    return textContent(node.props.children);
  }

  for (const browserOnline of [true, false]) {
    let retryCount = 0;
    const boundary = new ErrorBoundary({
      children: null,
      browserOnline,
      onRetry: () => {
        retryCount += 1;
      },
    });
    boundary.state = { error: new Error('Page failed to load') };
    boundary.setState = (update) => {
      const nextState =
        typeof update === 'function' ? update(boundary.state, boundary.props) : update;
      boundary.state = { ...boundary.state, ...nextState };
    };

    const fallbackElement = boundary.render();
    const fallback = fallbackElement.type(fallbackElement.props);
    assert.ok(
      textContent(fallback).includes(
        browserOnline
          ? 'Your browser reports that it is online. You can retry the page.'
          : 'Your browser is offline. Reconnect to the internet, then retry the page.',
      ),
      'fallback reflects the reported browser connection state',
    );
    const button = findButton(fallback);
    assert.ok(button, 'fallback renders a Retry page button');
    assert.equal(button.props.children, 'Retry page');
    assert.equal(button.props.type, 'button', 'retry uses native button semantics');
    assert.equal(button.props.tabIndex, undefined, 'retry remains in the natural tab order');
    assert.notEqual(button.props.disabled, true, 'retry remains enabled');
    assert.match(
      button.props.className,
      /focus-visible:outline/,
      'retry has a visible keyboard focus indicator',
    );
    assert.equal(
      button.props.onKeyDown,
      undefined,
      'keyboard activation is handled by native button behavior, not duplicate key handlers',
    );

    // Browsers turn Enter and Space activation of a native button into one click.
    // Verify each resulting activation takes the same single-click retry path.
    for (const key of ['Enter', 'Space']) {
      const previousRetryCount = retryCount;
      button.props.onClick();
      assert.equal(
        retryCount,
        previousRetryCount + 1,
        `${key} activation invokes the retry callback once`,
      );
    }
    assert.equal(boundary.state.error, null, 'retry clears the boundary error');
  }

  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const globalValues = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    localStorage: dom.window.localStorage,
    location: dom.window.location,
    history: dom.window.history,
    addEventListener: dom.window.addEventListener.bind(dom.window),
    removeEventListener: dom.window.removeEventListener.bind(dom.window),
    dispatchEvent: dom.window.dispatchEvent.bind(dom.window),
    Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previousGlobals = Object.fromEntries(
    Object.keys(globalValues).map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  for (const [key, value] of Object.entries(globalValues)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }

  const originalConsoleError = console.error;
  const capturedErrors = [];
  let root;
  let queryClient;
  try {
    // Wouter patches browser history at import time, after the DOM globals exist.
    const { Router: WouterRouter } = await import('wouter');
    console.error = (...args) => capturedErrors.push(args);
    let dashboardLoadAttempts = 0;
    globalThis.__retryTestDashboardLoader = () => {
      dashboardLoadAttempts += 1;
      if (dashboardLoadAttempts === 1) {
        return Promise.reject(new Error('Controlled dashboard chunk failure'));
      }
      return Promise.resolve({
        default: function RecoveredDashboard() {
          return React.createElement(
            'main',
            null,
            'Recovered dashboard content',
          );
        },
      });
    };

    const [{ Router }, { WorkbenchProvider }, { Shell }] = await Promise.all([
      server.ssrLoadModule('/src/App.tsx'),
      server.ssrLoadModule('/src/context/workbench.tsx'),
      server.ssrLoadModule('/src/components/shell.tsx'),
    ]);
    const container = dom.window.document.getElementById('root');
    root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          WouterRouter,
          null,
          React.createElement(
            WorkbenchProvider,
            null,
            React.createElement(Router),
          ),
        ),
      );
    });

    const waitForText = async (text) => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (container.textContent.includes(text)) return;
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      assert.fail(
        `Timed out waiting for "${text}". Found: ${container.textContent}`,
      );
    };

    await waitForText('This page couldn’t load');
    assert.ok(
      capturedErrors.some((args) =>
        args.map(String).join(' ').includes('Controlled dashboard chunk failure'),
      ),
      'the controlled lazy page failure reaches the error boundary',
    );
    assert.equal(
      dashboardLoadAttempts,
      1,
      'the controlled dashboard page load fails once',
    );
    const retryButton = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Retry page',
    );
    assert.ok(retryButton, 'the failed page fallback offers Retry page');

    await act(async () => {
      retryButton.dispatchEvent(
        new dom.window.MouseEvent('click', { bubbles: true }),
      );
    });
    await waitForText('Recovered dashboard content');

    assert.equal(
      dashboardLoadAttempts,
      2,
      'retry starts a fresh lazy page load',
    );
    assert.equal(
      container.textContent.includes('This page couldn’t load'),
      false,
      'the fallback disappears after the page recovers',
    );

    // Start a separate failure so navigation cannot pass because Retry recovered it.
    await act(async () => root.unmount());
    root = createRoot(container);
    dashboardLoadAttempts = 0;
    capturedErrors.length = 0;
    // The shell's health query is irrelevant here; keep this regression network-free.
    dom.window.localStorage.setItem('psw.offlineMode', '1');
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(
            WouterRouter,
            null,
            React.createElement(
              WorkbenchProvider,
              null,
              React.createElement(Shell, null, React.createElement(Router)),
            ),
          ),
        ),
      );
    });
    await waitForText('This page couldn’t load');
    assert.equal(dashboardLoadAttempts, 1, 'the fresh dashboard load fails once');
    assert.ok(
      capturedErrors.some((args) =>
        args.map(String).join(' ').includes('Controlled dashboard chunk failure'),
      ),
      'the navigation scenario starts with a controlled lazy page failure',
    );
    const securityLink = container.querySelector('[data-testid="nav-security"]');
    assert.ok(securityLink, 'shell navigation remains mounted outside the failed page');
    assert.equal(securityLink.getAttribute('href'), '/security');
    await act(async () => {
      securityLink.dispatchEvent(
        new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
      );
    });
    await waitForText('Security & front-running guide');
    assert.equal(dom.window.location.pathname, '/security', 'shell link changes the route');
    assert.equal(
      container.textContent.includes('This page couldn’t load'),
      false,
      'navigating to a healthy page clears the failed-page fallback',
    );
    assert.equal(
      [...container.querySelectorAll('button')].some(
        (button) => button.textContent === 'Retry page',
      ),
      false,
      'the retry action is removed with the fallback',
    );
    assert.equal(
      dashboardLoadAttempts,
      1,
      'leaving the failed route does not retry its lazy page load',
    );
  } finally {
    if (root) {
      await act(async () => root.unmount());
    }
    queryClient?.clear();
    console.error = originalConsoleError;
    delete globalThis.__retryTestDashboardLoader;
    dom.window.close();
    for (const [key, descriptor] of Object.entries(previousGlobals)) {
      if (descriptor === undefined) {
        delete globalThis[key];
      } else {
        Object.defineProperty(globalThis, key, descriptor);
      }
    }
  }

  console.log('Error boundary retry restores a failed lazy page; shell navigation clears the fallback.');
} finally {
  await server.close();
}
