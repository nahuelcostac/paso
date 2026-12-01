// A hidden Electron window with the packaged page's scheme, CSP and static file handler.
import { app, BrowserWindow, net, protocol, session } from 'electron';
import { APP_SCHEME_PRIVILEGES, APP_URL, appCsp } from '../../lib/app-origin.mjs';
import { serveApp, staticPage } from '../../lib/app-protocol.mjs';

app.setPath('userData', process.env.PASO_TEST_PROFILE);
protocol.registerSchemesAsPrivileged([APP_SCHEME_PRIVILEGES]);
app.dock?.hide();
app.whenReady().then(async () => {
  const requests = [];
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    requests.push(details.url); callback({ cancel: !details.url.startsWith(APP_URL) });
  });
  serveApp({ session: session.defaultSession, net, serviceUrl: 'http://127.0.0.1:9', page: staticPage({ webRoot: process.env.PASO_TEST_WEB, csp: appCsp(9) }) });
  const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  await window.loadURL(APP_URL);
  const moduleUrl = JSON.stringify(`/assets/${process.env.PASO_TEST_EXCALIDRAW}`);
  const result = await window.webContents.executeJavaScript(`(async () => {
    const violations = [];
    document.addEventListener('securitypolicyviolation', e => violations.push({directive: e.violatedDirective, blocked: e.blockedURI}));
    const sources = [];
    const Original = window.FontFace;
    window.FontFace = class extends Original { constructor(family, source, descriptors) { sources.push(String(source)); super(family, source, descriptors); } };
    const m = await import(${moduleUrl});
    const families = [1, 2, 3, 5, 6, 7, 8, 9];
    const elements = m.restoreElements(families.map((fontFamily, i) => {
      const text = fontFamily === 5 ? 'Hello áé Δ≈² α×' : 'Hello áé';
      return { id: 'font-' + i, type: 'text', x: 0, y: i * 50, width: 200, height: 25, fontSize: 20, fontFamily, text, originalText: text, lineHeight: 1.25, version: 1, versionNonce: 1, isDeleted: false };
    }), null, { refreshDimensions: false });
    await m.exportToCanvas({ elements, files: {}, getDimensions: () => ({ width: 400, height: 500, scale: 1 }) });
    const svg = await m.exportToSvg({ elements, appState: {}, files: {} });
    const probe = document.createElement('span');
    probe.id = 'font-probe';
    probe.style.fontFamily = 'Excalifont';
    probe.textContent = 'Δ';
    document.body.append(probe);
    await document.fonts.ready;
    await new Promise(resolve => setTimeout(resolve, 250));
    const fallbackEmbedded = Array.from(svg.querySelectorAll('style')).some(style =>
      style.textContent.split('}').some(rule => rule.includes('data:font/woff2;base64,') && rule.includes('U+394')));
    return { assetPath: window.EXCALIDRAW_ASSET_PATH, violations: violations.filter(v => v.directive === 'font-src'), sources, embedded: svg.outerHTML.includes('data:font/'), remoteSvg: svg.outerHTML.includes('https://esm.sh/'), fallbackEmbedded };
  })()`);
  const debug = window.webContents.debugger;
  debug.attach('1.3');
  await debug.sendCommand('DOM.enable');
  await debug.sendCommand('CSS.enable');
  const { root } = await debug.sendCommand('DOM.getDocument');
  const { nodeId } = await debug.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#font-probe' });
  const { fonts } = await debug.sendCommand('CSS.getPlatformFontsForNode', { nodeId });
  debug.detach();
  process.stdout.write(`RESULT ${JSON.stringify({ ...result, requests, fonts })}\n`);
  app.quit();
}).catch((error) => { process.stdout.write(`ERROR ${error.stack}\n`); app.exit(1); });
