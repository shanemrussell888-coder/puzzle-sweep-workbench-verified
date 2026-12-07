import assert from 'node:assert/strict';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

const appRoot = path.resolve(new URL('..', import.meta.url).pathname);
const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});
const globals = {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: dom.window.MutationObserver,
  DocumentFragment: dom.window.DocumentFragment,
  Node: dom.window.Node,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const previousGlobals = Object.fromEntries(
  Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
);
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
dom.window.localStorage.setItem('psw.offlineMode', '1');

const pending = [];
globalThis.__keyWipeTestParse = (text, options) => new Promise((resolve, reject) => {
  pending.push({ text, options, resolve, reject });
});
const server = await createServer({
  configFile: false,
  root: appRoot,
  plugins: [
    {
      name: 'delayed-key-decryption',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/src/components/key-input.tsx')) return null;
        assert.ok(code.includes('await parsePrivateKey('));
        // Only the expensive parser is controlled; mount the real input and provider.
        return code.replace('await parsePrivateKey(', 'await globalThis.__keyWipeTestParse(');
      },
    },
    react(),
  ],
  resolve: { alias: { '@': path.join(appRoot, 'src') }, dedupe: ['react', 'react-dom'] },
  server: { middlewareMode: true },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, entries: [] },
  logLevel: 'error',
});

let root;
try {
  const { createRoot } = await import('react-dom/client');
  const { KeyInput } = await server.ssrLoadModule('/src/components/key-input.tsx');
  const { WorkbenchProvider, useWorkbench } = await server.ssrLoadModule('/src/context/workbench.tsx');
  const container = dom.window.document.getElementById('root');
  let workbench;
  let calls;
  function Harness() {
    workbench = useWorkbench();
    const [result, setResult] = React.useState(null);
    const [error, setError] = React.useState(null);
    return React.createElement(React.Fragment, null,
      React.createElement(KeyInput, { onResult: (r, e) => {
        calls.push({ result: r, error: e });
        setResult(r);
        setError(e);
      } }),
      React.createElement('output', { 'data-testid': 'parsed' }, result ? 'parsed' : 'empty'),
      React.createElement('output', { 'data-testid': 'error' }, error),
      result && React.createElement('button', {
        'data-testid': 'load',
        onClick: () => workbench.holdKey(result.privateKeyHex, 'Test'),
      }, 'Load key'),
    );
  }
  const get = (id) => container.querySelector(`[data-testid="${id}"]`);
  const click = async (element) => act(async () => {
    element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  });
  const fill = async (element, value) => act(async () => {
    const prototype = element.tagName === 'TEXTAREA'
      ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
    element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  const start = async () => {
    await fill(get('input-private-key'), '6PRVWUbkzzsbcVac2qwfssoUJAN1Xhrg6bNk8J7Nzm5H7kxEbn2Nh2ZoGg');
    await fill(get('input-bip38-passphrase'), 'TestingOneTwoThree');
    await click(get('button-verify-key'));
    assert.equal(get('button-verify-key').disabled, true, 'decryption is busy');
    const operation = pending.at(-1);
    assert.equal(operation.options.bip38Passphrase, 'TestingOneTwoThree');
    return operation;
  };
  const assertEmpty = () => {
    assert.equal(get('parsed').textContent, 'empty');
    assert.equal(get('error').textContent, '');
    assert.equal(get('load'), null, 'a stale key cannot be loaded into held state');
    assert.equal(workbench.heldKey, null);
  };
  const result = { privateKeyHex: '01'.padStart(64, '0') };

  // Run every lifecycle case in StrictMode too, including effect setup/cleanup replay.
  for (const strict of [false, true]) {
    for (const outcome of ['resolve', 'reject']) {
      calls = [];
      root = createRoot(container);
      await act(async () => root.render(React.createElement(
        strict ? React.StrictMode : React.Fragment, null,
        React.createElement(WorkbenchProvider, null, React.createElement(Harness)),
      )));
      const old = await start();
      await click(get('button-toggle-key-visibility'));
      await act(async () => workbench.wipeKey());
      assert.equal(get('input-private-key').value, '', 'wipe clears key text');
      assert.equal(get('input-bip38-passphrase'), null, 'wipe clears passphrase entry');
      assert.equal(get('button-toggle-key-visibility').textContent, 'Show', 'wipe masks keys');
      assertEmpty();
      assert.equal(container.querySelector('.animate-spin'), null, 'wipe clears busy state immediately');
      const wipedCount = calls.length;
      await act(async () => old[outcome](outcome === 'resolve' ? result : new Error('Late failure')));
      assert.equal(calls.length, wipedCount, 'wipe alone invalidates pending results and errors');
      assertEmpty();

      // Also leave an old operation pending while starting a fresh one after wipe.
      const superseded = await start();
      await act(async () => workbench.wipeKey());
      const fresh = await start();
      assert.equal(get('input-bip38-passphrase').value, 'TestingOneTwoThree');
      const count = calls.length;
      await act(async () => superseded[outcome](outcome === 'resolve' ? result : new Error('Late failure')));
      assert.equal(calls.length, count, 'wiped operation cannot publish success or errors');
      assertEmpty();
      assert.equal(get('button-verify-key').disabled, true, 'stale finally cannot clear new busy state');
      await act(async () => fresh.resolve(result));
      assert.equal(get('parsed').textContent, 'parsed', 'fresh decryption still works');
      assert.equal(get('button-verify-key').disabled, false, 'fresh completion clears busy state');
      await click(get('load'));
      assert.equal(workbench.heldKey.privateKeyHex, result.privateKeyHex);

      await act(async () => workbench.wipeKey());
      const leaving = await start();
      await act(async () => root.unmount());
      root = null;
      const unmountedCount = calls.length;
      await act(async () => leaving[outcome](outcome === 'resolve' ? result : new Error('Late failure')));
      assert.equal(calls.length, unmountedCount, 'unmounted input cannot publish results or errors');
      assert.equal(workbench.heldKey, null);
    }
  }
  console.log('Delayed decryption cannot restore wiped/unmounted keys; fresh attempts recover safely (including StrictMode).');
} finally {
  if (root) await act(async () => root.unmount());
  await server.close();
  delete globalThis.__keyWipeTestParse;
  dom.window.close();
  for (const [key, descriptor] of Object.entries(previousGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}
