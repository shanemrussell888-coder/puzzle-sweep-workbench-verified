// These are the controls available on a fresh direct load in embedded-data mode.
// Monitor has no controls in that mode; security and legal are read-only pages.
export const routeControls = new Map([
  ['/', [{ name: 'Verify quick link', selector: 'a[data-testid="link-quick-verify"]' }]],
  ['/verify', [{ name: 'Private key input', selector: 'textarea[data-testid="input-private-key"]' }]],
  ['/build', [
    { name: 'Signing key input', selector: 'textarea[data-testid="input-private-key"]' },
    { name: 'Receiving address input', selector: 'input[data-testid="input-destination"]' },
  ]],
  ['/decode', [{ name: 'Raw transaction hex input', selector: 'textarea[data-testid="input-raw-hex"]' }]],
  ['/puzzles', [{ name: 'Puzzle search input', selector: 'input[data-testid="input-search-puzzles"]' }]],
  ['/puzzles/1', [{ name: 'All puzzles back link', selector: 'a[data-testid="link-back-puzzles"]' }]],
  ['/puzzles/160', [{ name: 'All puzzles back link', selector: 'a[data-testid="link-back-puzzles"]' }]],
  ['/monitor', []],
  ['/account', [{ name: 'Return to monitor', selector: 'a[href$="/monitor"]' }]],
  ['/sign-in', [{ name: 'Return to monitor', selector: 'a[href$="/monitor"]' }]],
  ['/sign-in/sso-callback', [{ name: 'Return to monitor', selector: 'a[href$="/monitor"]' }]],
  ['/sign-up', [{ name: 'Return to monitor', selector: 'a[href$="/monitor"]' }]],
  ['/sign-up/sso-callback', [{ name: 'Return to monitor', selector: 'a[href$="/monitor"]' }]],
  ['/convert', [{ name: 'Address conversion input', selector: 'textarea[data-testid="input-convert"]' }]],
  ['/keys', [{ name: 'Key conversion input', selector: 'textarea[data-testid="input-private-key"]' }]],
  ['/encrypt', [{ name: 'Local encryption input', selector: 'textarea[data-testid="input-encryption-data"]' }]],
  ['/practice', [{ name: 'Start practice button', selector: 'button[data-testid="button-start-practice"]' }]],
  ['/hunting', [{ name: 'Key hunting overview tab', selector: 'button[data-testid="tab-hunt-overview"]' }]],
  ['/security', []],
  ['/legal', []],
]);

// Runs inside Chromium. Keep it self-contained so the check uses the rendered DOM.
export function inspectControls(controls) {
  return controls.flatMap(({ name, selector }) => {
    const element = document.querySelector(`main ${selector}`);
    if (!element) return [`${name} (${selector}): missing`];
    if (!element.getClientRects().length ||
        element.closest('[hidden], [inert], [aria-hidden="true"]')) {
      return [`${name} (${selector}): hidden`];
    }
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.visibility !== 'visible' || Number(style.opacity) === 0) {
        return [`${name} (${selector}): hidden`];
      }
    }
    if (element.matches(':disabled, [aria-disabled="true"], [readonly]')) {
      return [`${name} (${selector}): not enabled for use`];
    }
    if (element.tagName === 'A' && !element.getAttribute('href')) {
      return [`${name} (${selector}): missing link destination`];
    }
    return [];
  });
}
