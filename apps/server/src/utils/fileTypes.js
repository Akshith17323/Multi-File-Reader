const path = require('path');
const DOCUMENT_TYPES = { '.pdf': 'application/pdf', '.epub': 'application/epub+zip', '.txt': 'text/plain' };

function getDocumentType(name) {
  return typeof name === 'string' ? DOCUMENT_TYPES[path.extname(name).toLowerCase()] : undefined;
}

function toLocalUrl(filePath) {
  const normalized = /^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith('\\\\') ? filePath.replace(/\\/g, '/') : filePath;
  const pathname = normalized.startsWith('/') ? normalized : `/${normalized}`;
  // An explicit host prevents Chromium from treating the first path segment as a hostname.
  return `mfr-local://localhost${encodeURI(pathname).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${Number((bytes / 1024 ** index).toFixed(2))} ${units[index]}`;
}

module.exports = { getDocumentType, toLocalUrl, formatBytes };
