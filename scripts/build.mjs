// Builds into the repository, which is itself a marketplace: `marketplace.json` at the root lists
// one plugin, `plugins/zcode-pet`, and that is built in place and committed. ZCode installs a
// plugin from a marketplace as it finds it, with nothing to build on the user's machine, so what
// is committed here is what runs: the extension, and the app it starts (`app/`, with the pet's
// assets). The one thing not carried, the Electron the app runs on, the plugin fetches itself
// (src/plugin/runtime.ts).
//
// After changing the sources, `npm run build` rewrites these files: commit them with the change.
import { build } from "esbuild";
import { chmodSync, copyFileSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const PLUGIN = "plugins/zcode-pet";
const APP = `${PLUGIN}/app`;

const common = { bundle: true, platform: "node", target: "node20", logLevel: "info" };

// For whoever works on the plugin (src/cli/index.ts): registers it in ZCode, starts the app by
// hand. Not published, so it stays out of the marketplace.
rmSync("dist", { recursive: true, force: true });
await build({
  ...common,
  entryPoints: ["src/cli/index.ts"],
  outfile: "dist/cli.js",
  format: "esm",
});

// The app's main process, run by its own Electron.
rmSync(APP, { recursive: true, force: true });
await build({
  ...common,
  entryPoints: ["src/app/main.ts"],
  outfile: `${APP}/main.cjs`,
  format: "cjs",
  external: ["electron"],
});
// The pet page's preload (sandboxed: one self-contained file, only `electron` may be required) and
// its page script, a plain browser script without any electron access.
await build({
  ...common,
  entryPoints: ["src/app/pet-desktop-preload.ts"],
  outfile: `${APP}/pet-desktop-preload.cjs`,
  format: "cjs",
  platform: "browser",
  external: ["electron"],
});
await build({
  ...common,
  entryPoints: ["src/app/pet-desktop-page.ts"],
  outfile: `${APP}/pet-desktop.js`,
  format: "iife",
  platform: "browser",
});
await build({
  ...common,
  entryPoints: ["src/cli/report.ts"],
  outfile: `${APP}/report.cjs`,
  format: "cjs",
});
for (const [name, format] of [["preferences-preload","cjs"], ["preferences-page","iife"]]) {
  await build({
    ...common, entryPoints: [`src/app/${name}.ts`], platform:"browser", format,
    outfile: `${APP}/${name}.${format==="cjs"?"cjs":"js"}`, external:["electron"],
  });
}
for(const ext of ["html","css"])copyFileSync(`src/app/preferences.${ext}`,`${APP}/preferences.${ext}`);
copyFileSync("src/app/pet-desktop.html", `${APP}/pet-desktop.html`);
cpSync("pets", `${APP}/pets`, { recursive: true });

// The extension, bundled into one ES module: ZCode's extension host imports `main`; it has Node
// but no node_modules of ours. It finds the app beside itself (plugins/zcode-pet/app).
await build({
  ...common,
  entryPoints: ["src/plugin/extension.ts"],
  outfile: `${PLUGIN}/extension.js`,
  format: "esm",
});

// Both manifests say the version of this repository.
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const manifestFile = `${PLUGIN}/.zcode-plugin/plugin.json`;
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
writeFileSync(manifestFile, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
const marketplaceFile = "marketplace.json";
const marketplace = JSON.parse(readFileSync(marketplaceFile, "utf8"));
const listed = marketplace.plugins.map((plugin) => (plugin.name === "zcode-pet" ? { ...plugin, version } : plugin));
writeFileSync(marketplaceFile, `${JSON.stringify({ ...marketplace, plugins: listed }, null, 2)}\n`);

// For one-time migration from an already running, pre-bridge extension.
await build({
  ...common,
  entryPoints: ["src/plugin/legacy-relay.ts"],
  outfile: "dist/legacy-relay.cjs",
  format: "cjs",
  external: ["electron"],
});
