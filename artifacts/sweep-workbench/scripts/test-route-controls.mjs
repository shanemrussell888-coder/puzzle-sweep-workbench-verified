import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { checkRenderedRoute } from './check-direct-routes.mjs';

// Exercise the actual browser expression with the correct heading already present.
function fixture(state) {
  // Minimal DOM doubles for failure diagnostics; real DOM/layout is covered by Chromium.
  const element = {
    tagName: 'TEXTAREA',
    parentElement: null,
    getClientRects: () => state === 'hidden' ? [] : [{}],
    closest: () => null,
    matches: () => ['disabled', 'read-only'].includes(state),
  };
  const document = {
    querySelector: (selector) => selector === 'main h1'
      ? { textContent: 'Verify the key' }
      : ['missing', 'outside main'].includes(state) ? null : element,
    body: { innerText: 'Verify the key' },
  };
  return {
    send: async (method, params) => method === 'Runtime.evaluate'
      ? { result: { value: runInNewContext(params.expression, {
        document,
        window: {},
        getComputedStyle: () => ({ visibility: 'visible', opacity: '1' }),
      }) } }
      : {},
    getFailure: () => null,
    getConsoleErrors: () => [],
  };
}

test('a heading and usable primary input pass', async () => {
  const page = fixture('usable');
  await checkRenderedRoute(page, new URL('https://example.test/verify'), '/verify', 'Verify the key');
});

for (const [name, reason] of [
  ['missing', 'missing'],
  ['hidden', 'hidden'],
  ['disabled', 'not enabled for use'],
  ['read-only', 'not enabled for use'],
  ['outside main', 'missing'],
]) {
  test(`a correct heading does not hide a ${name} control`, async () => {
    const page = fixture(name);
    await assert.rejects(
        checkRenderedRoute(page, new URL('https://example.test/verify'), '/verify', 'Verify the key', { timeoutMs: 150 }),
      (error) => {
        assert.match(error.message, /Browser route check failed for "\/verify"/);
        assert.ok(error.message.includes(`Private key input (textarea[data-testid="input-private-key"]): ${reason}`));
        return true;
      },
    );
  });
}
