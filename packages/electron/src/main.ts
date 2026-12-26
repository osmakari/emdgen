import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startEmdgenMcpRuntime } from '@emdgen/mcp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MCP_HTTP_PORT = Number(process.env.EMDGEN_MCP_PORT ?? 3456);
const MCP_WS_PORT = Number(process.env.EMDGEN_WS_PORT ?? 3457);

let mainWindow: BrowserWindow | null = null;
let mcpRuntime: Awaited<ReturnType<typeof startEmdgenMcpRuntime>> | null = null;

async function createWindow() {
  const preloadPath = path.resolve(__dirname, '../src/preload.cjs');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#090d14',
    title: 'emdgen — Electromagnetic Device Studio',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Enable Web Serial API for USB coil winders inside Electron
  mainWindow.webContents.session.on('select-serial-port', (event, portList, _webContents, callback) => {
    event.preventDefault();
    if (portList && portList.length > 0) {
      callback(portList[0].portId);
    } else {
      callback('');
    }
  });

  mainWindow.webContents.session.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'serial') return true;
    return false;
  });

  mainWindow.webContents.session.setDevicePermissionHandler((details) => {
    if (details.deviceType === 'serial') return true;
    return false;
  });

  const devUrl = process.env.EMDGEN_DEV_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    const webDistIndex = path.resolve(__dirname, '../../web/dist/index.html');
    await mainWindow.loadFile(webDistIndex);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('emdgen:mcp-status', async () => ({
  running: Boolean(mcpRuntime),
  mcpUrl: `http://127.0.0.1:${MCP_HTTP_PORT}/mcp`,
  wsUrl: `ws://127.0.0.1:${MCP_WS_PORT}`,
}));

ipcMain.handle(
  'emdgen:save-file',
  async (
    _event,
    options: { filename: string; data: string | Uint8Array; binary?: boolean }
  ) => {
    const result = await dialog.showSaveDialog({
      defaultPath: options.filename,
    });
    if (result.canceled || !result.filePath) {
      return { saved: false };
    }
    const payload =
      options.binary || options.data instanceof Uint8Array
        ? Buffer.from(options.data)
        : Buffer.from(String(options.data), 'utf-8');
    await writeFile(result.filePath, payload);
    return { saved: true, path: result.filePath };
  }
);

app.whenReady().then(async () => {
  try {
    mcpRuntime = await startEmdgenMcpRuntime({
      mode: 'http',
      host: '127.0.0.1',
      httpPort: MCP_HTTP_PORT,
      wsPort: MCP_WS_PORT,
    });
  } catch (err) {
    console.error('[emdgen-electron] Embedded MCP server skipped (port may already be in use):', err);
  }

  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', async () => {
  if (mcpRuntime) {
    await mcpRuntime.close();
    mcpRuntime = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
