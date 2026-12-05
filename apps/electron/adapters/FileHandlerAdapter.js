const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const { getDocumentType, toLocalUrl } = require('../../server/src/utils/fileTypes');
const { net, BrowserWindow } = require('electron');

let isRegistered = false;

// Enough for a large personal library without the store growing without bound.
const MAX_ALLOWED_FILES = 5000;

function extractPathFromLocalUrl(rawUrl, platform = process.platform) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let filePath = rawUrl;
  if (filePath.startsWith('mfr-local://')) {
    filePath = decodeURIComponent(filePath.replace(/^mfr-local:\/\//, ''));
    if (filePath.startsWith('localhost/')) filePath = filePath.slice('localhost'.length);
    // Older URLs without an explicit host are rewritten by Chromium as host/path.
    if (!filePath.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(filePath)) filePath = `/${filePath}`;
  } else if (filePath.startsWith('file://')) {
    filePath = fileURLToPath(filePath, { windows: platform === 'win32' });
  } else if (filePath.startsWith('local://')) {
    filePath = filePath.slice(8);
  }
  if (platform === 'win32' && filePath.startsWith('/') && filePath[2] === ':') {
    filePath = filePath.slice(1);
  }
  return platform === 'win32' ? path.win32.normalize(filePath) : filePath;
}

function registerFileHandlers(ipcMain, protocol, dialog, maybeWindowOrBackend, maybeBackend, { storePath } = {}) {
  if (isRegistered) return;
  isRegistered = true;

  const BACKEND_URL = typeof maybeWindowOrBackend === 'string' ? maybeWindowOrBackend : maybeBackend;
  const targetWindow = typeof maybeWindowOrBackend === 'object' ? maybeWindowOrBackend : null;
  const getWindow = (event) => (event?.sender ? BrowserWindow.fromWebContents(event.sender) : null) || BrowserWindow.getFocusedWindow() || targetWindow;
  const handle = (channel, handler) => ipcMain.handle(channel, async (event, ...args) => {
    try { return await handler(event, ...args); }
    catch (error) {
      console.error(`Desktop action failed (${channel}):`, error.message);
      return { ok: false, canceled: false, error: error.message || 'The desktop action failed' };
    }
  });
  // A file is readable through mfr-local only after the user opened it in a native
  // dialog. Paths are stored resolved, so a symlink swapped in later is denied.
  // short: a new file created at an allowed path stays readable, and existing
  // library files need one re-pick after upgrading, when to revisit grants by inode.
  const allowedFiles = new Set();
  if (storePath) {
    try {
      const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      if (Array.isArray(saved)) saved.forEach(entry => { if (typeof entry === 'string') allowedFiles.add(entry); });
    } catch {
      // First run, or an unreadable store: start with nothing allowed.
    }
  }
  const allowFile = async filePath => {
    let canonical;
    try { canonical = await fs.promises.realpath(filePath); }
    catch { return; } // The caller reports unreadable picks.
    allowedFiles.delete(canonical);
    allowedFiles.add(canonical);
    while (allowedFiles.size > MAX_ALLOWED_FILES) allowedFiles.delete(allowedFiles.values().next().value);
    if (!storePath) return;
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify([...allowedFiles]));
    } catch (err) {
      console.error('[mfr-local] Could not save allowed files:', err.message);
    }
  };
  const readableFile = async filePath => {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('Choose a file on your computer');
    await fs.promises.access(filePath, fs.constants.R_OK);
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) throw new Error('The selected location is not a file');
    return stat;
  };

  const describeFile = async filePath => {
    const stat = await readableFile(filePath);
    const fileName = path.basename(filePath);
    const fileType = getDocumentType(fileName);
    if (!fileType) throw new Error('Choose a PDF, EPUB, or TXT file');
    await allowFile(filePath);
    return { fileName, fileSize: stat.size, fileType, url: toLocalUrl(filePath) };
  };

  for (const folder of [false, true]) {
    handle(folder ? 'open-local-folder' : 'open-local-files', async event => {
      const win = getWindow(event);
      const options = folder
        ? { title: 'Open folder', properties: ['openDirectory'] }
        : { title: 'Open local files', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Documents', extensions: ['pdf', 'epub', 'txt'] }] };
      const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      if (canceled || !filePaths.length) return { canceled: true, files: [] };
      const files = [];
      let skipped = 0;
      const addFile = async filePath => {
        try { files.push(await describeFile(filePath)); }
        catch { skipped++; }
      };
      const visit = async directory => {
        let entries;
        try { entries = await fs.promises.readdir(directory, { withFileTypes: true }); }
        catch { skipped++; return; }
        for (const entry of entries) {
          // Do not follow symlinks out of the chosen folder or into cycles.
          if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
          const location = path.join(directory, entry.name);
          if (entry.isDirectory()) await visit(location);
          else if (entry.isFile() && getDocumentType(entry.name)) await addFile(location);
        }
      };
      if (folder) await visit(filePaths[0]);
      else for (const filePath of filePaths) await addFile(filePath);
      files.sort((a, b) => a.fileName.localeCompare(b.fileName));
      return { canceled: false, files, skipped };
    });
  }

  // Local File Picker (Saves metadata via /localUpload instead of uploading blob)
  handle('open-local-file-dialog', async (event, token) => {
    const win = getWindow(event);
    const dialogOptions = {
      title: 'Open local file',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['pdf', 'epub', 'txt'] }
      ]
    };
    const { canceled, filePaths } = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (canceled || filePaths.length === 0) return { ok: false, error: "Canceled" };

    const filePath = filePaths[0];
    const fileName = path.basename(filePath);

    try {
      const stat = await readableFile(filePath);
      const fileType = getDocumentType(fileName);
      if (!fileType) return { ok: false, error: 'Choose a PDF, EPUB, or TXT file' };
      await allowFile(filePath);
      // Send metadata to the backend to register the local file
      const response = await fetch(`${BACKEND_URL}/localUpload`, {
        signal: AbortSignal.timeout(15000),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          fileName,
          fileType,
          fileSize: stat.size,
          localId: filePath,
          fileUrl: toLocalUrl(filePath)
        })
      });

      const data = await response.json().catch(() => null);
      if (!response.ok) return { ok: false, status: response.status, error: data?.error || data?.message || 'Failed to register local file' };
      if (!data?.file?.fileUrl) return { ok: false, error: 'The server returned no local file location' };

      return { ok: true, data };
    } catch (err) {
      console.error('Local File Error:', err);
      return { ok: false, error: err.message };
    }
  });

  // Explicit native file picker for local files (prompts OS dialog & grants file access)
  handle('open-local-file', async (event) => {
    const win = getWindow(event);
    const dialogOptions = {
      title: 'Open local file',
      properties: ['openFile'],
      filters: [
        { name: 'Documents', extensions: ['pdf', 'epub', 'txt'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    };
    const { canceled, filePaths } = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (canceled || filePaths.length === 0) {
      return { canceled: true };
    }

    const filePath = filePaths[0];
    const fileName = path.basename(filePath);

    try {
      const stat = await readableFile(filePath);
      const fileType = getDocumentType(fileName) || 'application/octet-stream';
      await allowFile(filePath);

      return {
        canceled: false,
        filePath,
        fileName,
        fileSize: stat.size,
        fileType,
        url: toLocalUrl(filePath)
      };
    } catch (err) {
      console.error('Permission check failed for selected file:', err);
      if (win) {
        dialog.showErrorBox(
          'File Permission Error',
          `Could not read ${fileName}: ${err.message}. Please check file permissions.`
        );
      }
      return { canceled: false, error: err.message };
    }
  });

  // Check file permission IPC handler
  handle('check-file-permission', async (event, filePath) => {
    try {
      await readableFile(extractPathFromLocalUrl(filePath));
      return { hasPermission: true };
    } catch (err) {
      return { hasPermission: false, error: err.message };
    }
  });

  // Batch check status (existence & permissions) for local file URLs
  handle('check-local-files-status', async (event, urls) => {
    if (!Array.isArray(urls)) return {};
    const results = {};
    for (const url of urls) {
      if (!url || typeof url !== 'string') continue;
      const isLocal =
        url.startsWith('mfr-local://') ||
        url.startsWith('local://') ||
        url.startsWith('file://') ||
        url.startsWith('/') ||
        /^[a-zA-Z]:[\\/]/.test(url) ||
        url.startsWith('\\\\');

      if (!isLocal) {
        results[url] = { exists: true, isLocal: false, readable: true, path: url };
        continue;
      }

      let filePath = url;
      try {
        filePath = extractPathFromLocalUrl(url);
        await readableFile(filePath);
        results[url] = { exists: true, isLocal: true, readable: true, path: filePath };
      } catch (err) {
        results[url] = {
          exists: err.code !== 'ENOENT' && err.code !== 'ENOTDIR',
          isLocal: true,
          readable: false,
          path: filePath,
          error: err.message,
        };
      }
    }
    return results;
  });

  // Relink a missing local file via native OS open dialog
  handle('relink-local-file', async (event, { oldUrl, originalFileName } = {}) => {
    const win = getWindow(event);
    let oldPath;
    try { oldPath = extractPathFromLocalUrl(oldUrl || ''); }
    catch { return { canceled: false, error: 'The original file location is invalid' }; }
    const ext = path.extname(oldPath || originalFileName || '').toLowerCase().replace(/^\./, '');

    const filters = [];
    if (ext === 'pdf') {
      filters.push({ name: 'PDF Documents (*.pdf)', extensions: ['pdf'] });
    } else if (ext === 'epub') {
      filters.push({ name: 'EPUB Books (*.epub)', extensions: ['epub'] });
    } else if (ext === 'txt') {
      filters.push({ name: 'Text Documents (*.txt)', extensions: ['txt'] });
    }
    filters.push(
      { name: 'Documents', extensions: ['pdf', 'epub', 'txt'] },
      { name: 'All Files', extensions: ['*'] }
    );

    const dialogTitle = originalFileName
      ? `Find "${originalFileName}"`
      : 'Find local file';

    const dialogOptions = {
      title: dialogTitle,
      properties: ['openFile'],
      filters,
    };

    const { canceled, filePaths } = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (canceled || filePaths.length === 0) {
      return { canceled: true };
    }

    const newPath = filePaths[0];
    const newFileName = path.basename(newPath);

    try {
      const stat = await readableFile(newPath);
      const newExt = path.extname(newPath).toLowerCase();
      if (ext && newExt !== `.${ext}`) return { canceled: false, error: 'Choose a file with the same format as the original document' };
      const fileType = getDocumentType(newFileName) || 'application/octet-stream';
      await allowFile(newPath);

      const formatSize = (bytes) => {
        if (!bytes || bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(k))));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
      };

      return {
        canceled: false,
        oldUrl,
        newUrl: toLocalUrl(newPath),
        newPath,
        fileName: newFileName,
        fileSize: formatSize(stat.size),
        rawSize: stat.size,
        fileType,
      };
    } catch (err) {
      console.error('Permission check failed for relinked file:', err);
      if (win) {
        dialog.showErrorBox(
          'File Permission Error',
          `Could not read ${newFileName}: ${err.message}. Please check file permissions.`
        );
      }
      return { canceled: false, error: err.message };
    }
  });

  // Register secure protocol to read local files natively via absolute path.
  // Only paths the user opened through a native dialog are served.
  protocol.handle('mfr-local', async (request) => {
    let filePath;
    try {
      filePath = extractPathFromLocalUrl(request.url);
      if (!path.isAbsolute(filePath) || filePath.includes('\0')) throw new Error('Invalid path');
    } catch {
      return new Response('Invalid local file URL', { status: 400 });
    }

    // Resolve links before checking, so a symlink cannot redirect an allowed path.
    let realPath;
    try {
      realPath = await fs.promises.realpath(filePath);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        return new Response('File not found on your computer', { status: 404 });
      }
      console.error('[mfr-local] Could not resolve path:', filePath, err);
      return new Response('File read permission denied', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

    if (!allowedFiles.has(realPath)) {
      return new Response('This file was not opened in MultiReader', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

    try {
      const stat = await fs.promises.stat(realPath);
      if (!stat.isFile()) return new Response('The location is not a file', { status: 400 });
      await fs.promises.access(realPath, fs.constants.R_OK);
      return await net.fetch(pathToFileURL(realPath).href, { method: request.method, headers: request.headers });
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
        return new Response('File not found on your computer', { status: 404 });
      }
      console.error('[mfr-local] File permission error for path:', realPath, err);
      return new Response('File read permission denied', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

  });
}

module.exports = { registerFileHandlers, extractPathFromLocalUrl };
