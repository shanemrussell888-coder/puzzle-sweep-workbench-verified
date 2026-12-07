import { stat } from 'node:fs/promises';
import path from 'node:path';

export async function analyzeLazyPageSizes({
  manifest,
  outputDir,
  pageChunkLimitBytes = 300 * 1024,
  routeTotalLimitBytes = 500 * 1024,
}) {
  const lazyPages = Object.entries(manifest)
    .filter(([source, chunk]) => source.startsWith('src/pages/') && chunk.isDynamicEntry)
    .map(([source, chunk]) => ({
      page: source.slice('src/pages/'.length).replace(/\.[^.]+$/, ''),
      source,
      chunk,
    }));

  if (lazyPages.length === 0) {
    throw new Error('No lazy page chunks were found in the production build manifest.');
  }

  const sizeCache = new Map();
  const measureChunk = async (file, routeName) => {
    if (sizeCache.has(file)) return sizeCache.get(file);

    const chunkPath = path.resolve(outputDir, file);
    const pathFromOutput = path.relative(outputDir, chunkPath);

    if (pathFromOutput.startsWith('..') || path.isAbsolute(pathFromOutput)) {
      throw new Error(`Chunk loaded by lazy route "${routeName}" resolves outside the build output: ${file}`);
    }

    const sizePromise = stat(chunkPath)
      .then(({ size }) => size)
      .catch((error) => {
        throw new Error(
          `Could not find chunk "${file}" loaded by lazy route "${routeName}" at ${chunkPath}.`,
          { cause: error },
        );
      });
    sizeCache.set(file, sizePromise);
    return sizePromise;
  };

  const collectRouteChunks = async ({ page, source, chunk }) => {
    const visited = new Set();
    const chunks = [];

    const visit = async (manifestKey, manifestChunk) => {
      if (visited.has(manifestKey)) return;
      visited.add(manifestKey);

      // The HTML entry is listed in Vite's imports but is not a JavaScript chunk.
      if (typeof manifestChunk.file !== 'string' || !manifestChunk.file.endsWith('.js')) return;
      // The initial entry has its own budget and is already present before route navigation.
      if (manifestChunk.isEntry && manifestKey !== source) return;

      chunks.push({
        source: manifestKey,
        file: manifestChunk.file,
        bytes: await measureChunk(manifestChunk.file, page),
        isPageChunk: manifestKey === source,
      });

      for (const importedKey of manifestChunk.imports ?? []) {
        const importedChunk = manifest[importedKey];
        if (!importedChunk) {
          throw new Error(
            `Lazy route "${page}" imports "${importedKey}", which is missing from the build manifest.`,
          );
        }
        await visit(importedKey, importedChunk);
      }
    };

    await visit(source, chunk);
    return {
      page,
      chunks,
      pageChunk: chunks.find(({ isPageChunk }) => isPageChunk),
      totalBytes: chunks.reduce((total, { bytes }) => total + bytes, 0),
    };
  };

  const measuredRoutes = await Promise.all(lazyPages.map(collectRouteChunks));
  const failures = [];

  for (const { page, chunks, pageChunk, totalBytes } of measuredRoutes) {
    const pageChunkKilobytes = (pageChunk.bytes / 1024).toFixed(1);
    const totalKilobytes = (totalBytes / 1024).toFixed(1);

    if (pageChunk.bytes > pageChunkLimitBytes) {
      failures.push(
        `Lazy page chunk for route "${page}" (${pageChunk.file}) is ${pageChunkKilobytes} KB, ` +
          `exceeding the ${pageChunkLimitBytes / 1024} KB per-page limit.`,
      );
    }

    if (totalBytes > routeTotalLimitBytes) {
      const largestDependency = chunks
        .filter(({ isPageChunk }) => !isPageChunk)
        .sort((a, b) => b.bytes - a.bytes)[0];
      const oversizedFile = largestDependency?.file ?? pageChunk.file;
      const oversizedLabel = largestDependency ? 'largest shared dependency' : 'page chunk';
      failures.push(
        `Lazy route "${page}" downloads ${totalKilobytes} KB total, exceeding the ` +
          `${routeTotalLimitBytes / 1024} KB route limit. Its ${oversizedLabel} is "${oversizedFile}".`,
      );
    }
  }

  return { measuredRoutes, failures };
}

export function assertLazyPageSizeBudgets(failures) {
  if (failures.length > 0) {
    throw new Error(failures.join('\n'));
  }
}
