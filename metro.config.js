// Metro configuration.
//
// This extends Expo's defaults. Expo does merge a bare config object over them,
// so the previous plain object worked, but it read like a React Native CLI file
// and hid what the project actually changes. Start from getDefaultConfig and
// state the difference.
const path = require("node:path");
const { getWebExportConfig } = require("./scripts/web-export-config.cjs");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Expo turns experimentalImportSupport on by default. This project turns it
// off, because the Hermes bundle measures smaller that way:
//
//   experimentalImportSupport: false -> 1,961,770 bytes
//   experimentalImportSupport: true  -> 2,029,905 bytes  (+68 KB, +3.5%)
//
// Measured on SDK 57 with "expo export --platform android". SDK 56 showed the
// same gap (+3.2%), so it is not a one-release accident. Build time is the same
// either way.
//
// Measure again at the next SDK upgrade. Expo keeps the flag on by default, and
// the setting that wins today may not keep winning.
config.transformer.getTransformOptions = async () => ({
  transform: {
    experimentalImportSupport: false,
    inlineRequires: false,
  },
});

// Select the public module before Metro resolves the licensed font assets.
const publicFontProfile = getWebExportConfig().fontProfile === "public";
const fontProfile = path.join(__dirname, "src/op-design/fontProfile");
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web" && publicFontProfile) {
    const profileImport =
      moduleName === "op-design/fontProfile" ||
      (moduleName.startsWith(".") &&
        path.resolve(path.dirname(context.originModulePath), moduleName) ===
          fontProfile);
    if (profileImport) moduleName = `${fontProfile}.public.ts`;
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
