const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

let mainWindow = null;

// Single-instance lock prevents duplicate orphaned desktop processes
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#141311',
    title: 'VHDL Studio',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Route external links (online docs) safely to OS default browser instead of dead popup windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  // Automatic renderer crash recovery
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit' && mainWindow && !mainWindow.isDestroyed()) {
      const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
      if (fs.existsSync(distIndex)) {
        mainWindow.loadFile(distIndex);
      } else {
        mainWindow.loadURL('http://127.0.0.1:5173');
      }
    }
  });

  let unresponsivePromptOpen = false;
  mainWindow.on('unresponsive', async () => {
    if (unresponsivePromptOpen || !mainWindow || mainWindow.isDestroyed()) return;
    unresponsivePromptOpen = true;
    try {
      const res = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'VHDL Studio is busy',
        message: 'The window stopped responding (for example, during a very heavy simulation).',
        detail: 'You can keep waiting or reload the window. Recent edits are autosaved.',
        buttons: ['Keep Waiting', 'Reload Window'],
        defaultId: 0,
        cancelId: 0,
      });
      if (res.response === 1 && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.reloadIgnoringCache();
      }
    } finally {
      unresponsivePromptOpen = false;
    }
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isLocalFile = url.startsWith('file://');
    const isDevServer = url.startsWith('http://127.0.0.1:5173');
    if (!isLocalFile && !isDevServer) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url).catch(() => {});
      }
    }
  });

  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
  if (fs.existsSync(distIndex)) {
    mainWindow.loadFile(distIndex);
  } else {
    mainWindow.loadURL('http://127.0.0.1:5173');
  }

  const menuTemplate = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open VHDL File...',
          accelerator: 'CmdOrCtrl+O',
          click: () => mainWindow?.webContents.send('menu-open-vhd'),
        },
        {
          label: 'Save VHDL File...',
          accelerator: 'CmdOrCtrl+S',
          click: () => mainWindow?.webContents.send('menu-save-vhd'),
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Build',
      submenu: [
        {
          label: 'Compile & Simulate',
          accelerator: 'F5',
          click: () => mainWindow?.webContents.send('menu-compile'),
        },
        {
          label: 'Compile (Ctrl+Enter)',
          accelerator: 'CmdOrCtrl+Enter',
          click: () => mainWindow?.webContents.send('menu-compile'),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Examples Library',
          accelerator: 'CmdOrCtrl+B',
          click: () => mainWindow?.webContents.send('menu-toggle-examples'),
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('dialog:openVhd', async () => {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Open VHDL Source File',
      filters: [{ name: 'VHDL Files', extensions: ['vhd', 'vhdl', 'txt'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    return {
      filePath,
      name: path.basename(filePath),
      content: fs.readFileSync(filePath, 'utf8'),
    };
  } catch {
    return null;
  }
});

ipcMain.handle('dialog:saveVhd', async (_evt, payload) => {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Main window unavailable.' };
    }
    if (!payload || typeof payload.content !== 'string') {
      return { ok: false, error: 'Invalid file content.' };
    }
    const defaultName =
      typeof payload.defaultName === 'string' && payload.defaultName.trim()
        ? path.basename(payload.defaultName.trim())
        : 'circuit.vhd';
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save VHDL Source File',
      defaultPath: defaultName,
      filters: [{ name: 'VHDL Files', extensions: ['vhd', 'vhdl'] }],
    });
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }
    fs.writeFileSync(res.filePath, payload.content, 'utf8');
    return { ok: true, filePath: res.filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to write file.',
    };
  }
});

app.whenReady().then(() => {
  if (!gotLock) return;
  // Apply CSP only to packaged file:// loads so Vite dev-mode HMR keeps working
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.url.startsWith('file://')) {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'",
          ],
        },
      });
      return;
    }
    callback({ responseHeaders: details.responseHeaders });
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
