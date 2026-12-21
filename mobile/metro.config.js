const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// The native app has its own installation rather than a package-manager workspace.
// Watch the shared presentation contract without pulling server dependencies into the bundle.
config.watchFolders = [...config.watchFolders, path.resolve(__dirname, '../lib')];
// Shared runtime contracts resolve their validator from the native installation, including EAS
// archives which deliberately contain no root node_modules or server package manifest.
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  zod: path.resolve(__dirname, 'node_modules/zod'),
};
// A store build never offers the preview catalogue (lib/company-connection.tsx ignores it), but a static import is
// bundled whether used or not. Resolve it to an empty list so the store app does not carry the test company setup.
if (process.env.EXPO_PUBLIC_AIHR_STORE_BUILD === '1') {
  const previewCatalogue = path.resolve(__dirname, 'connections/profiles.json');
  const storeCatalogue = path.resolve(__dirname, 'connections/store-catalogue.json');
  const upstream = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    const resolved = (upstream ?? context.resolveRequest)(context, moduleName, platform);
    return resolved.type === 'sourceFile' && path.resolve(resolved.filePath) === previewCatalogue
      ? { type: 'sourceFile', filePath: storeCatalogue }
      : resolved;
  };
}
module.exports = config;
