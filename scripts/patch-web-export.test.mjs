import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const releaseA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-12-1";
const releaseB = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-12-2";
const origin = "https://ordinary-puzzles.example";

function releaseEnvironment(releaseId) {
  return {
    ...process.env,
    WEB_PUBLIC_PATH: "",
    GAME_RELEASE_ID: releaseId,
    GAME_BASE_PATH: `/releases/${releaseId}/`,
  };
}

function runScript(script, args, env) {
  const result = spawnSync(process.execPath, [script, ...args], {
    env,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

async function exportFixture(
  t,
  releaseId,
  env = releaseEnvironment(releaseId),
) {
  const outputDir = await mkdtemp(
    path.join(tmpdir(), "ordinary-puzzles-export-"),
  );
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  await mkdir(path.join(outputDir, "_expo"));
  await mkdir(path.join(outputDir, "assets"));
  await writeFile(path.join(outputDir, "assets/button.wav"), "puzzle audio");
  await writeFile(
    path.join(outputDir, "index.html"),
    [
      '<link rel="manifest" href="/manifest.json">',
      '<script src="/_expo/main.js"></script>',
      '<script async src="https://stats.ordinarypuzzles.com/js/index.js"></script>',
    ].join("\n"),
  );
  await writeFile(
    path.join(outputDir, "_expo/main.js"),
    'const audio = "/assets/button.wav"; const chunk = "/_expo/lazy.js";',
  );
  await writeFile(path.join(outputDir, "electron.js"), "Desktop launcher");
  await copyFile("public/manifest.json", path.join(outputDir, "manifest.json"));
  await copyFile(
    "public/service-worker.js",
    path.join(outputDir, "service-worker.js"),
  );
  const result = runScript("scripts/patch-web-export.mjs", [], {
    ...env,
    WEB_OUTPUT_DIR: outputDir,
  });
  return { outputDir, result };
}

function createStorage() {
  const contents = new Map();
  return {
    keys: async () => [...contents.keys()],
    delete: async (name) => contents.delete(name),
    open: async (name) => {
      if (!contents.has(name)) contents.set(name, new Map());
      const cache = contents.get(name);
      return {
        addAll: async (urls, scope, files) => {
          for (const url of urls) {
            const href = new URL(url, scope).href;
            if (!files.has(href)) throw new Error(`HTTP 404 for ${href}`);
            cache.set(href, files.get(href));
          }
        },
        match: async (url) => cache.get(String(url)),
      };
    },
  };
}

async function loadWorker(t, releaseId, storage) {
  const { outputDir, result } = await exportFixture(t, releaseId);
  assert.equal(result.status, 0, result.stderr);
  const scope = `${origin}/releases/${releaseId}/`;
  const files = new Map(
    [
      "index.html",
      "manifest.json",
      "assets/button.wav",
      "_expo/main.js",
      "LICENSE.txt",
    ].map((filename) => [
      new URL(filename, scope).href,
      `${releaseId}/${filename}`,
    ]),
  );
  const handlers = new Map();
  runInNewContext(
    await readFile(path.join(outputDir, "service-worker.js"), "utf8"),
    {
      URL,
      caches: {
        ...storage,
        open: async (name) => {
          const cache = await storage.open(name);
          return {
            ...cache,
            addAll: (urls) => cache.addAll(urls, scope, files),
          };
        },
      },
      self: {
        location: new URL("./service-worker.js", scope),
        registration: { scope },
        clients: { claim: async () => {} },
        addEventListener: (type, listener) => handlers.set(type, listener),
      },
    },
  );
  return {
    lifecycle: (name) => {
      let finished;
      handlers.get(name)({ waitUntil: (promise) => (finished = promise) });
      return finished;
    },
    navigate: (url) => {
      let response;
      handlers.get("fetch")({
        request: { url, method: "GET", mode: "navigate" },
        respondWith: (promise) => (response = promise),
      });
      return response;
    },
  };
}

test("a release worker installs on a host serving exact objects", async (t) => {
  const worker = await loadWorker(t, releaseA, createStorage());
  await worker.lifecycle("install");
  await worker.lifecycle("activate");
  assert.equal(
    await worker.navigate(`${origin}/releases/${releaseA}/index.html`),
    `${releaseA}/index.html`,
  );
  assert.equal(worker.navigate(`${origin}/releases/${releaseA}/`), undefined);
});

test("activating release B leaves release A's offline entry point available", async (t) => {
  const storage = createStorage();
  const a = await loadWorker(t, releaseA, storage);
  const b = await loadWorker(t, releaseB, storage);

  // Run B's activation with the two cache generations already populated.
  await a.lifecycle("install");
  await b.lifecycle("install");
  await b.lifecycle("activate");

  const names = await storage.keys();
  assert.equal(names.length, 2);
  assert.ok(names.some((name) => name.includes(releaseA)));
  assert.ok(names.some((name) => name.includes(releaseB)));
  assert.equal(
    await a.navigate(`${origin}/releases/${releaseA}/index.html`),
    `${releaseA}/index.html`,
  );
  assert.equal(
    await b.navigate(`${origin}/releases/${releaseB}/index.html`),
    `${releaseB}/index.html`,
  );
  assert.equal(
    b.navigate(`${origin}/releases/${releaseA}/index.html`),
    undefined,
  );
});

test("a release export resolves its assets and install manifest below the release directory", async (t) => {
  const { outputDir, result } = await exportFixture(t, releaseA);
  assert.equal(result.status, 0, result.stderr);
  const html = await readFile(path.join(outputDir, "index.html"), "utf8");
  const bundle = await readFile(path.join(outputDir, "_expo/main.js"), "utf8");
  const prefix = `/releases/${releaseA}/`;
  assert.ok(html.includes(`href="${prefix}manifest.json"`));
  assert.ok(html.includes(`src="${prefix}_expo/main.js"`));
  assert.ok(bundle.includes(`"${prefix}assets/button.wav"`));
  assert.ok(bundle.includes(`"${prefix}_expo/lazy.js"`));
  const manifest = JSON.parse(
    await readFile(path.join(outputDir, "manifest.json"), "utf8"),
  );
  const manifestUrl = new URL(`${prefix}manifest.json`, origin);
  assert.equal(
    new URL(manifest.start_url, manifestUrl).pathname,
    `${prefix}index.html`,
  );
  assert.equal(new URL(manifest.scope, manifestUrl).pathname, prefix);
});

for (const publicPath of ["", "/play"]) {
  test(`a legacy ${publicPath || "root"} export keeps its installed app identity`, async (t) => {
    const { outputDir, result } = await exportFixture(t, undefined, {
      ...process.env,
      GAME_RELEASE_ID: "",
      GAME_BASE_PATH: "",
      WEB_PUBLIC_PATH: publicPath,
    });
    assert.equal(result.status, 0, result.stderr);
    const html = await readFile(path.join(outputDir, "index.html"), "utf8");
    assert.ok(html.includes(`href="${publicPath}/manifest.json"`));
    const manifest = JSON.parse(
      await readFile(path.join(outputDir, "manifest.json"), "utf8"),
    );
    const manifestUrl = new URL(`${publicPath}/manifest.json`, origin);
    const startUrl = new URL(manifest.start_url, manifestUrl);
    const id = manifest.id ? new URL(manifest.id, origin) : startUrl;
    assert.equal(startUrl.pathname, `${publicPath}/`);
    assert.equal(id.pathname, `${publicPath}/`);
    assert.equal(manifest.scope, undefined);
  });
}

test("a public release carries the source notice and omits the desktop launcher and tracker", async (t) => {
  const { outputDir, result } = await exportFixture(t, releaseA);
  assert.equal(result.status, 0, result.stderr);
  const html = await readFile(path.join(outputDir, "index.html"), "utf8");
  assert.ok(!html.includes("stats.ordinarypuzzles.com"));
  await assert.rejects(readFile(path.join(outputDir, "electron.js")), {
    code: "ENOENT",
  });
  const license = await readFile(path.join(outputDir, "LICENSE.txt"), "utf8");
  assert.equal(license, await readFile("LICENSE.md", "utf8"));
});

test("mismatched release ID and base path stop the export", async (t) => {
  const { result } = await exportFixture(t, releaseA, {
    ...releaseEnvironment(releaseA),
    GAME_BASE_PATH: `/releases/${releaseB}/`,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /GAME_BASE_PATH/);
});

test("the web release font profile needs no private asset directory", () => {
  const env = releaseEnvironment(releaseA);
  delete env.ALLOW_FONT_FALLBACK;
  env.ORDINARY_PUZZLES_ASSETS_DIR = "/ordinary-puzzles-test-assets-unavailable";
  const web = runScript("scripts/prepare-fonts.mjs", ["--web"], env);
  assert.equal(web.status, 0, web.stderr);
  const native = runScript("scripts/prepare-fonts.mjs", [], env);
  assert.equal(native.status, 1);
  assert.match(native.stderr, /Missing .*Averta/);
});
