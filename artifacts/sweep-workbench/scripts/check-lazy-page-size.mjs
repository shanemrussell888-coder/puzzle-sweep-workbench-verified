import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeLazyPageSizes, assertLazyPageSizeBudgets } from './lazy-page-size-check.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(packageRoot, 'dist', 'public');
const manifestPath = path.join(outputDir, '.vite', 'manifest.json');
const pageChunkLimitBytes = 300 * 1024;
const routeTotalLimitBytes = 500 * 1024;

let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
} catch (error) {
  throw new Error(
    `Could not read the production build manifest at ${manifestPath}. Run the production build first.`,
    { cause: error },
  );
}

const { measuredRoutes, failures } = await analyzeLazyPageSizes({
  manifest,
  outputDir,
  pageChunkLimitBytes,
  routeTotalLimitBytes,
});
measuredRoutes.sort((a, b) => b.totalBytes - a.totalBytes);
const largest = measuredRoutes[0];
console.log(
  `Largest lazy route total: ${largest.page} (${(largest.totalBytes / 1024).toFixed(1)} KB; ` +
    `limit ${routeTotalLimitBytes / 1024} KB)`,
);

for (const { page, chunks, totalBytes } of measuredRoutes) {
  const totalKilobytes = (totalBytes / 1024).toFixed(1);
  console.log(
    `Lazy route total: ${page} — ${totalKilobytes} KB ` +
      `(own chunk limit ${pageChunkLimitBytes / 1024} KB; route limit ${routeTotalLimitBytes / 1024} KB)`,
  );

  for (const { file, bytes, isPageChunk } of chunks) {
    const kilobytes = (bytes / 1024).toFixed(1);
    console.log(`  ${isPageChunk ? 'Page chunk' : 'Shared dependency'}: ${file} (${kilobytes} KB)`);
  }
}

assertLazyPageSizeBudgets(failures);
