const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'apps/web/services/driveAuth.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const driveModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(driveModule, driveModule.exports, require);
const driveAuth = driveModule.exports;

test('Drive auth requests only the drive.file scope and never persists the token', () => {
  assert.equal(driveAuth.DRIVE_FILE_SCOPE, 'https://www.googleapis.com/auth/drive.file');
  assert.doesNotMatch(source, /localStorage|sessionStorage|document\.cookie/);
});

test('Drive token is kept in memory and cleared on disconnect', () => {
  driveAuth.setDriveToken('token-123');
  assert.equal(driveAuth.getDriveToken(), 'token-123');
  driveAuth.clearDriveToken();
  assert.equal(driveAuth.getDriveToken(), null);
});

test('Drive token verification rejects a rejected token', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401 });
  try {
    await assert.rejects(() => driveAuth.verifyDriveToken('bad-token'), /401/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
