/** What the desktop app's preload exposes to the page. The browser version has none of it. */
export type DesktopBridge = {
  token?: string;
  /** The service's event stream. The desktop page is at `paso://app`, which cannot carry a WebSocket itself. */
  events?: string;
  /** The system's folder dialog. Resolves to the folder the person picked, or null when they cancelled. */
  chooseFolder?: (near?: string) => Promise<string | null>;
  /**
   * The system's save dialog for an exported file. Resolves to where it was saved, or null when cancelled. Only PDF and
   * PowerPoint files, and the desktop app writes only where the person chose.
   */
  saveFile?: (file: { name: string; kind: 'pdf' | 'pptx'; data: Uint8Array }) => Promise<string | null>;
  openPresenter?: (id: string) => Promise<boolean>;
  closePresenter?: (id: string) => Promise<void>;
  onPresenterClosed?: (listener: (id: string) => void) => () => void;
  /** “mac” when macOS draws the window's close, minimise and zoom buttons over the page, at the top of the activity bar. */
  windowControls?: 'mac';
};

const bridge = () => (window as Window & { pasoDesktop?: DesktopBridge }).pasoDesktop;

/** The native folder dialog when Paso runs as the desktop app, or null in a browser, which uses the in-app explorer. */
export function nativeFolderChooser(): ((near?: string) => Promise<string | null>) | null {
  const choose = bridge()?.chooseFolder;
  return typeof choose === 'function' ? choose : null;
}

/** The native save dialog when Paso runs as the desktop app, or null in a browser, which downloads instead. */
export function nativeFileSaver(): NonNullable<DesktopBridge['saveFile']> | null {
  const save = bridge()?.saveFile;
  return typeof save === 'function' ? save : null;
}

export function nativePresenter() {
  const { openPresenter: open, closePresenter: close, onPresenterClosed: onClose } = bridge() ?? {};
  return open && close && onClose ? { open, close, onClose } : null;
}

/**
 * Marks the page when the window's own buttons sit over it, so the activity bar leaves them room
 * (`--window-controls-w` in tokens.css). The browser version has none.
 */
export function markWindowControls(root: HTMLElement = document.documentElement) {
  if (bridge()?.windowControls === 'mac') root.dataset.windowControls = 'mac';
}
