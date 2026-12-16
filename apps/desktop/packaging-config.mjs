import { join } from 'node:path';

/** Paso's additions to the NSIS installer: the install folder and no kept installer copy (installer.nsh). */
export const NSIS_INCLUDE = join(import.meta.dirname, 'installer.nsh');

export function packagingConfig(platform, icon, output, electronVersion, arch = 'x64') {
  const common = {
    electronVersion, appId: 'org.paso.prototype', productName: 'Paso', electronLanguages: ['en'],
    asar: false, directories: { output }, files: ['**/*'],
  };
  if (platform === 'darwin') return {
    targets: ['dir'],
    buildOptions: { ...common, mac: { target: ['dir'], identity: null, icon } },
  };
  if (platform === 'linux') return {
    targets: ['AppImage'],
    buildOptions: {
      ...common,
      linux: {
        target: [{ target: 'AppImage', arch: [arch] }],
        icon,
        category: 'Graphics',
        executableName: 'paso',
      },
      appImage: {
        artifactName: 'Paso-${version}-${arch}.AppImage',
      },
    },
  };
  return {
    targets: ['nsis'],
    buildOptions: {
      ...common,
      win: { target: [{ target: 'nsis', arch: ['x64'] }], icon, signExecutable: false },
      nsis: {
        artifactName: 'Paso-Setup-${version}-${arch}.exe',
        perMachine: false, oneClick: true, runAfterFinish: false, deleteAppDataOnUninstall: false,
        createStartMenuShortcut: true, createDesktopShortcut: true, shortcutName: 'Paso',
        include: NSIS_INCLUDE,
      },
    },
  };
}
