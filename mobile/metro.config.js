// The app lives beside the website in one repository and shares its request
// and reply shapes (packages/contracts, packages/domain). Metro is told where
// they are, and that zod always comes from this app's own node_modules, so an
// install on a build server that only installs here still finds it.
const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')

const root = path.resolve(__dirname, '..')
const config = getDefaultConfig(__dirname)

config.watchFolders = [path.join(root, 'packages')]
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')]
const shared = {
  '@ipc/contracts': path.join(root, 'packages/contracts/src/index.ts'),
  '@ipc/domain': path.join(root, 'packages/domain/src/index.ts'),
}
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (shared[moduleName]) return { type: 'sourceFile', filePath: shared[moduleName] }
  if (moduleName === 'zod' || moduleName.startsWith('zod/')) {
    return context.resolveRequest({ ...context, originModulePath: path.join(__dirname, 'package.json') }, moduleName, platform)
  }
  return context.resolveRequest(context, moduleName, platform)
}

module.exports = config
