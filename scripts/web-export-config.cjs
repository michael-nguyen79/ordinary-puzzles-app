function getWebExportConfig(env = process.env) {
  const { GAME_RELEASE_ID: releaseId, GAME_BASE_PATH: basePath } = env;
  const legacyPublicPath = normalizePublicPath(env.WEB_PUBLIC_PATH);
  if (!releaseId && !basePath) {
    return { publicPath: legacyPublicPath, fontProfile: "averta" };
  }

  if (!/^[a-f0-9]{40}-[1-9]\d*-[1-9]\d*$/.test(releaseId ?? "")) {
    throw new Error(
      "GAME_RELEASE_ID must be a SHA-40, run ID, and run attempt",
    );
  }
  const publicPath = `/releases/${releaseId}`;
  if (basePath !== `${publicPath}/`) {
    throw new Error(`GAME_BASE_PATH must be ${publicPath}/`);
  }
  if (legacyPublicPath && legacyPublicPath !== publicPath) {
    throw new Error("WEB_PUBLIC_PATH conflicts with GAME_BASE_PATH");
  }

  return { releaseId, publicPath, fontProfile: "public" };
}

function normalizePublicPath(value) {
  if (!value || value === "/") return "";
  if (value === ".") return ".";
  const prefixed = value.startsWith("/") ? value : `/${value}`;
  return prefixed.endsWith("/") ? prefixed.slice(0, -1) : prefixed;
}

module.exports = { getWebExportConfig };
