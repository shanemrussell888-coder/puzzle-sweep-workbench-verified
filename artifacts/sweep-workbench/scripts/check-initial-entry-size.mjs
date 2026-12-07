import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(packageRoot, 'dist', 'public');
const htmlPath = path.join(outputDir, 'index.html');
const limitBytes = 500 * 1024;

let html;
try {
  html = await readFile(htmlPath, 'utf8');
} catch (error) {
  throw new Error(
    `Could not read the production HTML at ${htmlPath}. Run the production build first.`,
    { cause: error },
  );
}

const moduleEntries = [
  ...html.matchAll(
    /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']([^"']+)["'])[^>]*>/gi,
  ),
].map((match) => match[1]);

if (moduleEntries.length !== 1) {
  throw new Error(
    `Expected one initial JavaScript module entry in ${htmlPath}, found ${moduleEntries.length}.`,
  );
}

const baseUrl = new URL(process.env.BASE_PATH || '/', 'https://build.invalid/');
const entryUrl = new URL(moduleEntries[0], baseUrl);
const basePrefix = baseUrl.pathname.endsWith('/')
  ? baseUrl.pathname
  : `${baseUrl.pathname}/`;
let relativeEntryPath = entryUrl.pathname;

if (relativeEntryPath.startsWith(basePrefix)) {
  relativeEntryPath = relativeEntryPath.slice(basePrefix.length);
} else {
  relativeEntryPath = relativeEntryPath.replace(/^\/+/, '');
}

relativeEntryPath = decodeURIComponent(relativeEntryPath);
const entryPath = path.resolve(outputDir, relativeEntryPath);
const pathFromOutput = path.relative(outputDir, entryPath);

if (pathFromOutput.startsWith('..') || path.isAbsolute(pathFromOutput)) {
  throw new Error(`Initial JavaScript entry resolves outside the build output: ${moduleEntries[0]}`);
}

let entryBytes;
try {
  ({ size: entryBytes } = await stat(entryPath));
} catch (error) {
  throw new Error(
    `Could not find the initial JavaScript entry "${moduleEntries[0]}" at ${entryPath}.`,
    { cause: error },
  );
}

const entryKilobytes = entryBytes / 1024;
console.log(
  `Initial JavaScript entry: ${moduleEntries[0]} (${entryKilobytes.toFixed(1)} KB; limit ${limitBytes / 1024} KB)`,
);

if (entryBytes > limitBytes) {
  throw new Error(
    `Initial JavaScript entry exceeds the 500 KB limit by ${(entryKilobytes - limitBytes / 1024).toFixed(1)} KB. ` +
      'Keep route-only code behind lazy imports or reduce the initial bundle.',
  );
}
