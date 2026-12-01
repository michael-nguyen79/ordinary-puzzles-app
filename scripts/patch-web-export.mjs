import { createHash } from "node:crypto";
import { copyFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getWebExportConfig } from "./web-export-config.cjs";

const outputDir = path.resolve(process.env.WEB_OUTPUT_DIR || "dist-web");
const { publicPath, releaseId } = getWebExportConfig();

function prefixRootAssetReferences(html) {
  if (!publicPath) return html;
  return html
    .replaceAll('href="/', `href="${publicPath}/`)
    .replaceAll('src="/', `src="${publicPath}/`);
}

function prefixBundleAssetReferences(source) {
  if (!publicPath) return source;
  return source.replace(/(["'])\/(assets|_expo)\//g, `$1${publicPath}/$2/`);
}

async function findFiles(directory, extension) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return findFiles(entryPath, extension);
      return entry.name.endsWith(extension) ? [entryPath] : [];
    }),
  );
  return files.flat();
}

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const entryPath = path.join(directory, entry.name);
      return entry.isDirectory() ? listFiles(entryPath) : [entryPath];
    }),
  );
  return files.flat();
}

const indexPath = path.join(outputDir, "index.html");
let indexHtml = await readFile(indexPath, "utf8");
if (releaseId) {
  const manifestPath = path.join(outputDir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.start_url = "./index.html";
  manifest.scope = "./";
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  indexHtml = indexHtml.replace(
    /<script\b[^>]*src="https:\/\/stats\.ordinarypuzzles\.com\/js\/index\.js"[^>]*><\/script>/,
    "",
  );
  await rm(path.join(outputDir, "electron.js"), { force: true });
  await copyFile(
    new URL("../LICENSE.md", import.meta.url),
    path.join(outputDir, "LICENSE.txt"),
  );
}
await writeFile(indexPath, prefixRootAssetReferences(indexHtml));

const jsFiles = await findFiles(path.join(outputDir, "_expo"), ".js");
await Promise.all(
  jsFiles.map(async (filePath) => {
    const source = await readFile(filePath, "utf8");
    await writeFile(filePath, prefixBundleAssetReferences(source));
  }),
);

const serviceWorkerPath = path.join(outputDir, "service-worker.js");
const serviceWorkerSource = await readFile(serviceWorkerPath, "utf8");
const exportedFiles = (await listFiles(outputDir))
  .filter((filePath) => filePath !== serviceWorkerPath)
  .sort();
const precachePaths = exportedFiles.map(
  (filePath) =>
    `./${path.relative(outputDir, filePath).split(path.sep).join("/")}`,
);

const cacheVersionHash = createHash("sha256");
for (const filePath of exportedFiles) {
  cacheVersionHash.update(path.relative(outputDir, filePath));
  cacheVersionHash.update(await readFile(filePath));
}
const cacheVersion = cacheVersionHash.digest("hex").slice(0, 16);

const versionedServiceWorker = serviceWorkerSource.replace(
  '/* __CACHE_VERSION__ */ "development"',
  JSON.stringify(cacheVersion),
);
if (versionedServiceWorker === serviceWorkerSource) {
  throw new Error("Unable to inject the service-worker cache version");
}
const patchedServiceWorker = versionedServiceWorker.replace(
  "/* __PRECACHE_MANIFEST__ */ []",
  JSON.stringify(precachePaths, null, 2),
);
if (patchedServiceWorker === versionedServiceWorker) {
  throw new Error("Unable to inject the service-worker precache manifest");
}
await writeFile(serviceWorkerPath, patchedServiceWorker);
