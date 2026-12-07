import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { analyzeLazyPageSizes, assertLazyPageSizeBudgets } from './lazy-page-size-check.mjs';

const fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), 'lazy-page-size-'));

async function writeChunk(file, bytes) {
  const chunkPath = path.join(fixtureDirectory, file);
  await mkdir(path.dirname(chunkPath), { recursive: true });
  await writeFile(chunkPath, Buffer.alloc(bytes));
  return chunkPath;
}

function manifestForRoute(sharedImports = ['assets/shared.js']) {
  return {
    'index.html': {
      file: 'index.html',
      imports: ['assets/entry.js', 'src/pages/reports.tsx'],
    },
    'assets/entry.js': {
      file: 'assets/entry.js',
      isEntry: true,
      imports: ['assets/entry-vendor.js'],
    },
    'assets/entry-vendor.js': {
      file: 'assets/entry-vendor.js',
    },
    'src/pages/reports.tsx': {
      file: 'assets/reports.js',
      isDynamicEntry: true,
      imports: sharedImports,
    },
    'assets/shared.js': {
      file: 'assets/shared.js',
    },
  };
}

test.after(async () => {
  await rm(fixtureDirectory, { recursive: true, force: true });
});

test('fails the route budget and names the route and oversized shared dependency', async () => {
  await writeChunk('assets/reports.js', 100 * 1024);
  await writeChunk('assets/shared.js', 450 * 1024);

  const { failures } = await analyzeLazyPageSizes({
    manifest: manifestForRoute(),
    outputDir: fixtureDirectory,
  });

  assert.throws(
    () => assertLazyPageSizeBudgets(failures),
    /Lazy route "reports".*exceeding the 500 KB route limit.*largest shared dependency is "assets\/shared\.js"/,
  );
});

test('does not count the initial entry or its dependencies toward a lazy route total', async () => {
  await writeChunk('assets/entry.js', 700 * 1024);
  await writeChunk('assets/entry-vendor.js', 200 * 1024);
  await writeChunk('assets/reports.js', 100 * 1024);
  await writeChunk('assets/shared.js', 100 * 1024);

  const result = await analyzeLazyPageSizes({
    manifest: manifestForRoute(['assets/entry.js', 'assets/shared.js']),
    outputDir: fixtureDirectory,
  });

  assert.equal(result.failures.length, 0);
  assert.equal(result.measuredRoutes[0].totalBytes, 200 * 1024);
  assert.doesNotThrow(() => assertLazyPageSizeBudgets(result.failures));
});
