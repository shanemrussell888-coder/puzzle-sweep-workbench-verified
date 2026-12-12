import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PUZZLES } from '../../../lib/btc-core/src/puzzles.ts';
import { inspectControls, routeControls } from './route-controls.mjs';

const appDirectory = fileURLToPath(new URL('..', import.meta.url));
const routesFile = path.join(appDirectory, 'src', 'App.tsx');
const basePath = normalizeBasePath(process.env.BASE_PATH || '/');
const expectedHeadings = new Map([
  ['/', 'Sweep control'],
  ['/verify', 'Verify the key'],
  ['/build', 'Build, sign, send'],
  ['/decode', 'Read every byte'],
  ['/puzzles', 'The 160 puzzles'],
  ['/puzzles/1', 'Puzzle #1'],
  ['/puzzles/160', 'Puzzle #160'],
  ['/monitor', 'Activity monitor'],
  ['/account', 'Monitor account'],
  ['/sign-in', 'Monitor account'],
  ['/sign-in/sso-callback', 'Monitor account'],
  ['/sign-up', 'Monitor account'],
  ['/sign-up/sso-callback', 'Monitor account'],
  ['/convert', 'One address, every form'],
  ['/keys', 'Key Converter Tool'],
  ['/encrypt', 'Encrypt sensitive data'],
  ['/practice', 'Learn to sweep, safely'],
  ['/hunting', 'Private key hunting & tutorials'],
  ['/security', 'Security & front-running guide'],
  ['/legal', 'Legal'],
]);
// Select by dataset identity, not getPuzzle's positional lookup used by the page.
const expectedPuzzleIdentities = new Map([1, 160].map((number) => {
  const puzzle = PUZZLES.find((entry) => entry.number === number);
  if (!puzzle) throw new Error(`Embedded dataset is missing puzzle #${number}.`);
  return [`/puzzles/${number}`, {
    address: puzzle.address,
    rangeStartHex: puzzle.rangeStartHex,
    rangeEndHex: puzzle.rangeEndHex,
    reward: `${puzzle.rewardBtc} BTC`,
    status: puzzle.solved ? 'solved' : 'unsolved',
  }];
}));

function normalizeBasePath(value) {
  const trimmed = value.trim();
  if (!trimmed.startsWith('/')) {
    throw new Error(`BASE_PATH must start with "/"; received "${value}".`);
  }
  return trimmed === '/' ? '/' : `/${trimmed.split('/').filter(Boolean).join('/')}/`;
}

async function findAvailablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: appDirectory,
      env,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code ?? signal}.`));
    });
  });
}

function launchPreview(port) {
  const child = spawn(
    'pnpm',
    [
      'exec',
      'vite',
      'preview',
      '--config',
      'vite.config.ts',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    {
      cwd: appDirectory,
      env: {
        ...process.env,
        BASE_PATH: basePath,
        NODE_ENV: 'production',
        PORT: String(port),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
  });
  return { child, getOutput: () => output };
}

function launchBrowser(port, userDataDirectory) {
  const child = spawn(
    process.env.CHROMIUM_PATH || 'chromium',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--no-proxy-server',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${userDataDirectory}`,
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let output = '';
  let launchError;
  child.once('error', (error) => {
    launchError = error;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
  });
  return {
    child,
    getOutput: () => output,
    getLaunchError: () => launchError,
  };
}

async function waitForBrowser(port, child, getOutput, getLaunchError) {
  const url = `http://127.0.0.1:${port}/json/list`;
  const deadline = Date.now() + 15000;
  let lastError;

  while (Date.now() < deadline) {
    if (getLaunchError()) {
      throw new Error(
        `Could not start Chromium (${getLaunchError().message}). Set CHROMIUM_PATH if the executable is not on PATH.`,
      );
    }
    if (child.exitCode !== null) {
      throw new Error(`Headless browser exited before becoming ready.\n${getOutput()}`);
    }

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === 'page');
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
      lastError = new Error(`Browser readiness request returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(
    `Headless browser did not become ready: ${lastError?.message ?? 'timed out'}.\n${getOutput()}`,
  );
}

function connectToPage(debuggerUrl) {
  const socket = new WebSocket(debuggerUrl);
  let nextId = 0;
  const pending = new Map();
  let failure;
  const consoleErrors = [];
  const listeners = new Map();

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    listeners.get(message.method)?.(message.params);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      consoleErrors.push(message.params.args
        .map((argument) => argument.description ?? argument.value ?? '')
        .filter(Boolean)
        .join(' '));
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      failure = details.text || details.exception?.description || 'page script threw an exception';
    }
    if (message.id === undefined) return;

    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timeout);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });

  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('Could not connect to the browser debugging socket.')), { once: true });
  });

  function send(method, params = {}) {
    return ready.then(() => new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Browser command "${method}" timed out.`));
      }, 5000);
      pending.set(id, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id, method, params }));
    }));
  }

  return {
    send,
    on: (method, listener) => listeners.set(method, listener),
    getFailure: () => failure,
    getConsoleErrors: () => consoleErrors,
    close: () => socket.close(),
  };
}

async function waitForPreview(url, child, getOutput) {
  const deadline = Date.now() + 15000;
  let lastError;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Production preview exited before becoming ready.\n${getOutput()}`);
    }

    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
      lastError = new Error(`Preview readiness request returned HTTP ${response.status}.`);
    } catch (error) {
      lastError = error;
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  throw new Error(
    `Production preview did not become ready: ${lastError?.message ?? 'timed out'}.\n${getOutput()}`,
  );
}

function routeSamples(source) {
  const declaredRoutes = [...source.matchAll(/<Route\s+path=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .flatMap((route) => route.endsWith('/*?')
      ? [route.slice(0, -3), `${route.slice(0, -3)}/sso-callback`]
      : [route])
    .flatMap((route) => route === '/puzzles/:number'
      ? ['/puzzles/1', '/puzzles/160']
      : [route.replace(/:([^/]+)/g, '1')]);

  if (declaredRoutes.length === 0) {
    throw new Error(`No declared routes were found in ${routesFile}.`);
  }
  return [...new Set(declaredRoutes)];
}

function routeUrl(previewUrl, route) {
  const relativeRoute = route.replace(/^\/+/, '');
  const requestPath = basePath === '/' ? `/${relativeRoute}` : `${basePath}${relativeRoute}`;
  return new URL(requestPath, previewUrl);
}

async function checkRoute(url, route) {
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error(`received HTTP ${response.status}.`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    const html = await response.text();
    if (!contentType.includes('text/html') || !/<div\s+id=["']root["']\s*>/i.test(html)) {
      throw new Error('response was not the client app shell.');
    }
  } catch (error) {
    throw new Error(`Direct route check failed for "${route}": ${error.message}`);
  }
}

export async function checkRenderedRoute(page, url, route, expectedHeading, { reload = false, timeoutMs = 15000, apiEvent, apiError = false } = {}) {
  let lastHeading = null;
  let lastBodyText = '';
  const expectedIdentity = expectedPuzzleIdentities.get(route);
  let identityMismatches = [];
  let lastControlFailures = [];
  const controls = routeControls.get(route);
  if (!controls) {
    throw new Error(`No primary control expectations are configured for declared route "${route}".`);
  }
  let lastError;
  const deadline = Date.now() + timeoutMs;

  try {
    // The marker prevents a matching heading in the old document from passing
    // the refresh check before the new document has loaded.
    if (reload) {
      await page.send('Runtime.evaluate', {
        expression: 'window.__routeCheckBeforeReload = true',
      });
    }
    const navigation = reload
      ? await page.send('Page.reload', { ignoreCache: true })
      : await page.send('Page.navigate', { url: url.href });
    if (navigation.errorText) throw new Error(navigation.errorText);

    while (Date.now() < deadline) {
      if (page.getFailure()) throw new Error(page.getFailure());
      let result;
      try {
        result = await page.send('Runtime.evaluate', {
          expression: `(() => {
            const address = document.querySelector('main [data-testid="text-puzzle-address"]');
            const rangeValue = (testId) =>
              document.querySelector('main [data-testid="' + testId + '"]')?.innerText?.trim() ?? null;
            const identityPanel = address?.closest('section');
            const heading = document.querySelector('main h1');
            const pageHeader = heading?.parentElement?.parentElement;
            const identityValue = (label) => {
              const labelElement = [...(identityPanel?.querySelectorAll('div') ?? [])]
                .find((element) => element.children.length === 0 && element.textContent.trim() === label);
              return labelElement?.parentElement?.nextElementSibling?.innerText?.trim() ?? null;
            };
            const eventLogPanel = ${apiError ? `[...document.querySelectorAll('main section')].find((section) => section.querySelector('h2')?.textContent?.trim() === 'Event log')` : 'null'};
            return JSON.stringify({
              beforeReload: window.__routeCheckBeforeReload === true,
              heading: heading?.textContent?.trim() ?? null,
              body: document.body?.innerText?.slice(0, 240) ?? '',
              controlFailures: (${inspectControls.toString()})(${JSON.stringify(controls)}),
              identity: {
                address: address?.innerText?.trim() ?? null,
                rangeStartHex: rangeValue('text-range-start'),
                rangeEndHex: rangeValue('text-range-end'),
                reward: identityValue('Reward'),
                // Read the status pill specifically, not matching text elsewhere.
                status: pageHeader?.querySelector('span')?.textContent?.trim() ?? null,
              },
              apiEvent: ${apiEvent ? `document.querySelector('[data-testid="event-${apiEvent.id}"]')?.textContent?.includes(${JSON.stringify(apiEvent.message)}) === true` : 'true'},
              apiErrorSettled: ${apiError ? `Boolean(eventLogPanel && eventLogPanel.textContent?.includes('No events recorded') && !eventLogPanel.querySelector('.animate-pulse') && !eventLogPanel.querySelector('[data-testid^="event-"]'))` : 'true'},
            });
          })()`,
          returnByValue: true,
        });
      } catch (error) {
        if (!/execution context.*(destroyed|not found)|cannot find context/i.test(error.message)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100));
        continue;
      }
      const renderedPage = JSON.parse(result.result?.value ?? '{}');
      lastHeading = renderedPage.heading;
      lastBodyText = renderedPage.body;
      identityMismatches = expectedIdentity
        ? Object.entries(expectedIdentity)
          .filter(([field, expected]) => renderedPage.identity?.[field] !== expected)
          .map(([field, expected]) => `${field}: expected "${expected}", last saw ${JSON.stringify(renderedPage.identity?.[field] ?? null)}`)
        : [];
      lastControlFailures = renderedPage.controlFailures;
      if (lastHeading === expectedHeading && identityMismatches.length === 0 && renderedPage.apiEvent && renderedPage.apiErrorSettled && lastControlFailures.length === 0 &&
          (!reload || !renderedPage.beforeReload)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    lastError = new Error(
      `expected page heading "${expectedHeading}", last saw ${lastHeading === null ? 'none' : `"${lastHeading}"`}.${identityMismatches.length ? ` Puzzle identity mismatch: ${identityMismatches.join('; ')}.` : ''}${apiEvent ? ` Required API event: "${apiEvent.message}".` : ''}${apiError ? ' Required online API error state to settle.' : ''} Primary control failures: ${lastControlFailures.length ? lastControlFailures.join('; ') : 'none'}. Browser text: "${lastBodyText}". Browser errors: "${page.getConsoleErrors().slice(-3).join(' | ')}".`,
    );
  } catch (error) {
    lastError = error;
  }

  throw new Error(`Browser route check failed for "${route}"${reload ? ' after refresh' : ''}: ${lastError.message}`);
}

async function checkOnlinePuzzleRoutes(page, previewUrl) {
  const requests = [];
  const interceptionErrors = [];
  let fixture;
  // Intercept all API calls: no real backend or external data is needed.
  page.on('Fetch.requestPaused', ({ requestId, request }) => {
    void (async () => {
      const pathname = new URL(request.url).pathname;
      const health = pathname === '/api/healthz' && request.method === 'GET';
      const matches = health || (pathname === fixture?.pathname && request.method === 'GET');
      if (!matches) interceptionErrors.push(`Unexpected online API request: ${request.method} ${pathname}`);
      const responseCode = health ? 200 : matches ? (fixture.status ?? 200) : 500;
      requests.push({ pathname, method: request.method, status: responseCode });
      await page.send('Fetch.fulfillRequest', {
        requestId,
        responseCode,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(health ? { status: 'ok' } : matches ? fixture.body : { error: 'Unexpected test request' })).toString('base64'),
      });
    })().catch((error) => interceptionErrors.push(error.message));
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  await page.send('Runtime.evaluate', {
    expression: "localStorage.setItem('psw.offlineMode', '0')",
  });

  try {
    for (const number of [1, 160]) {
      const route = `/puzzles/${number}`;
      const puzzle = PUZZLES.find((entry) => entry.number === number);
      for (const reload of [false, true]) {
        const action = reload ? 'refresh' : 'direct load';
        // A different event per document proves that this response, not just
        // the identical embedded identity or a previous response, was rendered.
        const apiEvent = {
          id: number * 10 + Number(reload),
          puzzleNumber: number,
          kind: 'test',
          severity: 'info',
          message: `Controlled online puzzle ${number} ${action}`,
          createdAt: '2026-01-01T00:00:00.000Z',
        };
        fixture = {
          pathname: `/api/puzzles/${number}`,
          status: 200,
          body: {
            puzzle: {
              ...expectedPuzzleIdentities.get(route),
              number,
              bits: number,
              rewardBtc: puzzle.rewardBtc,
              solved: puzzle.solved,
              pubkeyExposed: false,
              balanceSats: '0',
              mempoolActivity: false,
              riskLevel: puzzle.solved ? 'solved' : 'normal',
            },
            events: [apiEvent],
          },
        };
        const requestCount = requests.length;
        await checkRenderedRoute(page, routeUrl(previewUrl, route), route, expectedHeadings.get(route), { reload, apiEvent });
        const actionRequests = requests.slice(requestCount);
        if (!actionRequests.some((request) => request.pathname === fixture.pathname && request.method === 'GET' && request.status === 200)) {
          throw new Error(`Online ${action} of ${route} did not request ${fixture.pathname}.`);
        }
        if (interceptionErrors.length) throw new Error(interceptionErrors.join('; '));
        console.log(`Online browser ${action} OK: ${route} (API address and both range endpoints)`);
      }
    }

    for (const number of [1, 160]) {
      const route = `/puzzles/${number}`;
      for (const reload of [false, true]) {
        const action = reload ? 'refresh' : 'direct load';
        fixture = {
          pathname: `/api/puzzles/${number}`,
          status: 500,
          body: { error: `Controlled online puzzle ${number} ${action} failure` },
        };
        const requestCount = requests.length;
        await checkRenderedRoute(page, routeUrl(previewUrl, route), route, expectedHeadings.get(route), { reload, apiError: true });
        const actionRequests = requests.slice(requestCount);
        if (!actionRequests.some((request) => request.pathname === fixture.pathname && request.method === 'GET' && request.status === 500)) {
          throw new Error(`Online error ${action} of ${route} did not receive HTTP 500 from ${fixture.pathname}.`);
        }
        if (interceptionErrors.length) throw new Error(interceptionErrors.join('; '));
        console.log(`Online browser error ${action} OK: ${route} (retained embedded address and both range endpoints after HTTP 500)`);
      }
    }
  } finally {
    await page.send('Fetch.disable');
  }
}

async function stopPreview(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function stopBrowser(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

async function main() {
  const appSource = await readFile(routesFile, 'utf8');
  const routes = routeSamples(appSource);
  for (const route of routes) {
    if (!expectedHeadings.has(route)) {
      throw new Error(`No expected page heading is configured for declared route "${route}".`);
    }
    if (!routeControls.has(route)) {
      throw new Error(`No primary control expectations are configured for declared route "${route}".`);
    }
  }

  const buildPort = await findAvailablePort();
  await run(
    'pnpm',
    ['run', 'build'],
    {
      ...process.env,
      BASE_PATH: basePath,
      NODE_ENV: 'production',
      PORT: String(buildPort),
    },
  );

  const previewPort = await findAvailablePort();
  const previewUrl = `http://127.0.0.1:${previewPort}`;
  const { child, getOutput } = launchPreview(previewPort);
  const browserPort = await findAvailablePort();
  const userDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'sweep-workbench-chromium-'));
  const browser = launchBrowser(browserPort, userDataDirectory);
  let page;

  try {
    await waitForPreview(`${previewUrl}${basePath}`, child, getOutput);
    page = connectToPage(await waitForBrowser(
      browserPort,
      browser.child,
      browser.getOutput,
      browser.getLaunchError,
    ));
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    const bootstrapUrl = routeUrl(previewUrl, '/verify');
    await checkRenderedRoute(page, bootstrapUrl, '/verify', expectedHeadings.get('/verify'));
    await page.send('Runtime.evaluate', {
      expression: "localStorage.setItem('psw.offlineMode', '1')",
    });
    await page.send('Page.reload', { ignoreCache: true });
    await checkRenderedRoute(page, bootstrapUrl, '/verify', expectedHeadings.get('/verify'));

    for (const route of routes) {
      const url = routeUrl(previewUrl, route);
      await checkRoute(url, route);
      await checkRenderedRoute(page, url, route, expectedHeadings.get(route));
      console.log(`Direct browser route OK: ${route} (heading; primary controls: ${routeControls.get(route).map(({ name }) => name).join(', ') || 'none in offline mode'})`);
      if (route === '/puzzles/1' || route === '/puzzles/160') {
        await checkRenderedRoute(page, url, route, expectedHeadings.get(route), { reload: true });
        console.log(`Refreshed browser route OK: ${route}`);
      }
    }
    console.log(`Rendered ${routes.length} production routes directly in Chromium in offline mode under ${basePath}`);
    await checkOnlinePuzzleRoutes(page, previewUrl);
  } finally {
    page?.close();
    try {
      await stopBrowser(browser.child);
      // Chromium subprocesses can briefly keep writing after the launcher exits.
      await rm(userDataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } finally {
      await stopPreview(child);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
