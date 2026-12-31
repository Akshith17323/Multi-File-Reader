const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const plain = value => JSON.parse(JSON.stringify(value));
const storage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
};

function browserModules(api = {}, extra = {}) {
  const localStorage = extra.localStorage || storage();
  const sessionStorage = extra.sessionStorage || storage();
  const timers = new Map();
  let timerId = 0;
  const listeners = new Map();
  const window = {
    location: { pathname: '/files', assign: () => {} },
    addEventListener: (type, handler) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(handler); },
    removeEventListener: (type, handler) => { listeners.get(type)?.delete(handler); },
    dispatchEvent: event => { for (const handler of [...(listeners.get(event.type) || [])]) handler(event); return true; },
  };
  const cache = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const requireMock = specifier => {
      if (specifier === '@/services/apiClient') return { apiClient: api };
      if (specifier === '../hooks/useEnvironment' || specifier === '@/hooks/useEnvironment') return { isElectron: () => Boolean(window.electronAPI), useEnvironment: () => ({ isElectron: Boolean(window.electronAPI) }) };
      if (specifier === 'next/navigation') return { usePathname: () => window.location.pathname, useRouter: () => ({ push() {}, replace() {} }) };
      if (specifier === 'next/dynamic') return { default: () => () => null };
      if (specifier === 'react' && extra.react) return extra.react;
      if (!specifier.startsWith('@/') && !specifier.startsWith('.')) return require(specifier);
      let destination = specifier.startsWith('@/') ? path.join(root, 'apps/web', specifier.slice(2)) : path.resolve(path.dirname(filename), specifier);
      if (!path.extname(destination)) destination += fs.existsSync(`${destination}.ts`) ? '.ts' : '.tsx';
      return load(destination);
    };
    vm.runInNewContext(source, { module, exports: module.exports, require: requireMock, localStorage, sessionStorage, window, console, URLSearchParams, URL, atob, Event, AbortSignal, FormData, Blob, process: { env: {} },
      setTimeout: callback => { const id = ++timerId; timers.set(id, callback); return id; }, clearTimeout: id => timers.delete(id), ...extra }, { filename });
    return module.exports;
  }
  return { load, localStorage, sessionStorage, window, timers, async flush() {
    const callbacks = [...timers.values()]; timers.clear(); callbacks.forEach(callback => callback());
    await new Promise(resolve => setImmediate(resolve));
  } };
}

function serverModule(relative, mocks = {}) {
  const filename = path.join(root, relative);
  const module = { exports: {} };
  const mockEnv = (mocks.globals && mocks.globals.process && mocks.globals.process.env) || {};
  const customProcess = {
    ...process,
    env: {
      JWT_SECRET: 'workflow-test-jwt-secret-placeholder',
      ...process.env,
      ...mockEnv,
    },
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, exports: module.exports, require: name => name === 'dotenv' ? { config() {} } : name in mocks ? mocks[name] : require(require.resolve(name, { paths: [path.dirname(filename)] })), console: { log() {}, warn() {}, error() {} }, process: customProcess, Buffer, URL, AbortSignal, ...mocks.globals }, { filename });
  return module.exports;
}

function response() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; }, cookie() { return this; }, clearCookie() { return this; } };
}

// A tiny hook runtime so a page component can be mounted in tests without a DOM.
function hookHarness() {
  const slots = [];
  let cursor = 0;
  let tree = null;
  let component = null;
  let pendingEffects = [];
  let rendering = false;
  let dirty = false;

  const render = () => {
    rendering = true;
    cursor = 0;
    pendingEffects = [];
    tree = component();
    const effects = pendingEffects;
    pendingEffects = [];
    for (const effect of effects) {
      if (typeof effect.slot.cleanup === 'function') effect.slot.cleanup();
      const cleanup = effect.fn();
      effect.slot.cleanup = typeof cleanup === 'function' ? cleanup : null;
      effect.slot.deps = effect.deps;
    }
    rendering = false;
  };

  const update = () => {
    if (rendering) { dirty = true; return; }
    let guard = 0;
    do { dirty = false; render(); } while (dirty && guard++ < 20);
  };

  const react = {
    useState(initial) {
      const slot = slots[cursor] ?? (slots[cursor] = { value: typeof initial === 'function' ? initial() : initial });
      const self = cursor++;
      return [slot.value, next => {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        update();
      }];
    },
    useRef(initial) {
      const slot = slots[cursor] ?? (slots[cursor] = { current: initial });
      cursor++;
      return slot;
    },
    useEffect(fn, deps) {
      const slot = slots[cursor] ?? (slots[cursor] = { deps: undefined, cleanup: null });
      cursor++;
      const previous = slot.deps;
      const changed = !deps || !previous || deps.length !== previous.length || deps.some((value, index) => !Object.is(value, previous[index]));
      if (changed) pendingEffects.push({ slot, fn, deps });
    },
  };

  return {
    react,
    mount(Component) {
      component = Component;
      update();
      return () => { for (const slot of slots) if (typeof slot.cleanup === 'function') slot.cleanup(); };
    },
    markup: () => renderToStaticMarkup(tree),
  };
}
const authenticated = (extra = {}) => ({ user: { userId: 'user-a' }, body: {}, query: {}, params: {}, ...extra });
const tokenFor = id => `header.${Buffer.from(JSON.stringify({ userId: id })).toString('base64url')}.signature`;

test('Drive import announcement replaces the upload pause regardless of legacy storage availability', () => {
  for (const enabled of [false, true]) {
    const browser = browserModules({}, { process: { env: { NEXT_PUBLIC_CLOUD_STORAGE_ENABLED: String(enabled) } } });
    const { DriveImportBanner, default: DriveImportNotice } = browser.load('apps/web/components/DriveImportNotice.tsx');
    const render = component => renderToStaticMarkup(createElement(component));
    const banner = render(DriveImportBanner);
    assert.match(banner, /Google Drive import — coming soon/);
    assert.match(banner, /Hosted cloud uploads have been retired/);
    assert.match(banner, /role="status"/);
    assert.doesNotMatch(banner, /November 30|temporarily unavailable|currently paused/);

    for (const pathname of ['/add', '/reader', '/reader/document']) {
      browser.window.location.pathname = pathname;
      assert.equal(render(DriveImportBanner), '');
      assert.match(render(DriveImportNotice), /Google Drive import — coming soon/);
    }
    browser.window.electronAPI = {};
    const desktopNotice = render(DriveImportNotice);
    assert.match(desktopNotice, /Open local files/);
  }
});

test('add-files UI keeps local opening and disables Drive connect without a Google client ID', () => {
  for (const desktop of [false, true]) {
    for (const enabled of [false, true]) {
      const browser = browserModules({}, { process: { env: { NEXT_PUBLIC_CLOUD_STORAGE_ENABLED: String(enabled) } } });
      if (desktop) browser.window.electronAPI = {};
      const AddFiles = browser.load('apps/web/app/add/page.tsx').default;
      const markup = renderToStaticMarkup(createElement(AddFiles));
      const buttons = markup.match(/<button\b[\s\S]*?<\/button>/g) || [];
      const driveButton = buttons.find(button => button.includes('Connect Google Drive'));
      assert.ok(driveButton);
      assert.match(driveButton, /disabled=""/);
      assert.match(driveButton, /aria-describedby="drive-import-notice"/);
      assert.match(markup, /Google Drive import — coming soon/);
      assert.match(markup, /connect your Google account now/);
      assert.equal(buttons.some(button => button.includes('Open local files')), desktop);
      assert.equal(buttons.some(button => button.includes('Open folder')), desktop);
      assert.doesNotMatch(markup, /<form\b|type="file"|Upload to cloud|Cloud unavailable|November 30/);
    }
  }
});

test('homepage links the macOS installer to the latest GitHub release and keeps build instructions for Windows', () => {
  const links = env => {
    const Home = browserModules({}, { process: { env } }).load('apps/web/app/page.tsx').default;
    return renderToStaticMarkup(createElement(Home)).match(/<a\b[\s\S]*?<\/a>/g);
  };
  const href = (anchors, label) => anchors.find(link => link.includes(label))?.match(/href="([^"]+)"/)?.[1] || '';
  const latestInstaller = 'https://github.com/Akshith17323/Multi-File-Reader/releases/latest/download/MultiReader-mac-arm64.dmg';
  const defaults = links({});
  assert.equal(href(defaults, 'Desktop setup'), '#desktop');
  assert.equal(href(defaults, 'Download for macOS'), latestInstaller);
  assert.match(href(defaults, 'Windows build instructions'), /#build-for-windows$/);
  assert.doesNotMatch(defaults.join(''), /macOS build instructions|No installer is available/);

  const macInstaller = 'https://example.com/MultiReader.dmg';
  const overridden = links({ NEXT_PUBLIC_DESKTOP_RELEASES_URL: macInstaller });
  assert.equal(href(overridden, 'Download for macOS'), macInstaller);
  assert.match(href(overridden, 'Windows build instructions'), /#build-for-windows$/);
});

test('reader URL round-trips commas, percent signs, Unicode, query strings, and fragments', () => {
  const browser = browserModules();
  const session = browser.load('apps/web/utils/readerSession.ts');
  const urls = ['https://storage.googleapis.com/b/a,b%25.pdf?q=x,y#chapter', 'mfr-local:///books/hello%20%E4%B8%96%E7%95%8C.epub'];
  const url = session.createReaderUrl(urls, 1);
  const params = new URL(url, 'http://localhost').searchParams;
  assert.deepEqual(plain(session.parseReaderFiles(params.get('files'))), urls);
  assert.equal(params.get('active'), '1');
});

test('reader rejects empty and unsafe URLs, deduplicates tabs, and clamps invalid indexes', () => {
  const session = browserModules().load('apps/web/utils/readerSession.ts');
  assert.deepEqual(plain(session.parseReaderFiles('["", "javascript:alert(1)", "https://x/a.pdf", "https://x/a.pdf"]')), ['https://x/a.pdf']);
  assert.equal(session.clampActiveIndex(NaN, 3), 0);
  assert.equal(session.clampActiveIndex(-1, 3), 0);
  assert.equal(session.clampActiveIndex(99, 3), 2);
});

test('reader session and bookmarks stay separate between accounts', () => {
  const browser = browserModules();
  const session = browser.load('apps/web/utils/readerSession.ts');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  browser.localStorage.setItem('token', tokenFor('a'));
  session.saveReaderSession(['https://x/a.pdf'], 0);
  bookmarks.saveLocalBookmark({ fileUrl: 'https://x/a.pdf', pageNumber: 8 });
  browser.localStorage.setItem('token', tokenFor('b'));
  assert.equal(session.getLastReaderSession(), null);
  assert.equal(bookmarks.getLocalBookmark('https://x/a.pdf'), null);
  browser.localStorage.setItem('token', tokenFor('a'));
  assert.equal(session.getLastReaderSession().fileUrls[0], 'https://x/a.pdf');
  assert.equal(bookmarks.getLocalBookmark('https://x/a.pdf').pageNumber, 8);
});

test('deleting the active document removes it from the saved session', () => {
  const browser = browserModules();
  const session = browser.load('apps/web/utils/readerSession.ts');
  session.saveReaderSession(['https://x/a.pdf', 'https://x/b.pdf'], 1);
  session.removeFileFromReaderSession('https://x/b.pdf');
  assert.deepEqual(plain(session.getLastReaderSession().fileUrls), ['https://x/a.pdf']);
  assert.equal(session.getLastReaderSession().activeIndex, 0);
  session.removeFileFromReaderSession('https://x/a.pdf');
  assert.equal(session.getLastReaderSession(), null);
});

test('local URLs use direct file access and encoded extensions detect correctly', () => {
  const urls = browserModules().load('apps/web/utils/fileUrls.ts');
  assert.equal(urls.getDocumentUrl('local:///books/a b#c.pdf'), 'mfr-local://localhost/books/a%20b%23c.pdf');
  assert.equal(urls.getDocumentUrl('mfr-local:///books/a.txt'), 'mfr-local://localhost/books/a.txt');
  assert.equal(urls.getDocumentUrl('mfr-local:///Users/Alice/a%25.pdf'), 'mfr-local://localhost/Users/Alice/a%25.pdf');
  assert.equal(urls.normalizeFileUrl('mfr-local:///Users/Alice/a%25.pdf'), 'mfr-local:///Users/Alice/a%25.pdf');
  assert.equal(urls.detectFileType('https://x/a%2Epdf?token=abc'), 'pdf');
  assert.equal(urls.detectFileType('APPLICATION/EPUB+ZIP'), 'epub');
});

test('partial bookmark events preserve CFI and saved pages', () => {
  const bookmarks = browserModules().load('apps/web/utils/localBookmarks.ts');
  bookmarks.saveLocalBookmark({ fileUrl: 'https://x/a.epub', cfi: 'cfi-8', progress: 80 });
  bookmarks.saveLocalBookmark({ fileUrl: 'https://x/a.epub', cfi: undefined, progress: 0 });
  assert.equal(bookmarks.getLocalBookmark('https://x/a.epub').cfi, 'cfi-8');
  assert.equal(bookmarks.getLocalBookmark('https://x/a.epub').progress, 0);
});

test('missing remote bookmarks preserve local progress and stale remote data cannot replace it', async () => {
  const browser = browserModules({ getBookmark: async () => null });
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  bookmarks.saveLocalBookmark({ fileUrl: 'https://x/a.pdf', pageNumber: 6 });
  assert.equal((await bookmarks.getBookmarkUnified('token', 'https://x/a.pdf')).pageNumber, 6);
  const merged = bookmarks.mergeBookmarks([{ fileUrl: 'x', progress: 5, lastRead: '2020-01-01' }], { x: { fileUrl: 'x', progress: 50, lastRead: '2025-01-01', pending: true } });
  assert.equal(merged[0].progress, 50);
});

test('bookmark merge ignores skewed device clocks and uses pending edits and server versions', async () => {
  const remote = { fileUrl: 'x', progress: 80, lastRead: '2020-01-01T00:00:00.000Z', version: 3 };
  const cleanLocal = { fileUrl: 'x', progress: 20, lastRead: '2030-01-01T00:00:00.000Z', version: 2, pending: false };
  const pendingLocal = { fileUrl: 'x', progress: 60, lastRead: '2000-01-01T00:00:00.000Z', pending: true };
  const browser = browserModules({ getBookmark: async () => remote });
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  assert.equal(bookmarks.mergeBookmarks([remote], { x: cleanLocal })[0].progress, 80);
  assert.equal(bookmarks.mergeBookmarks([remote], { x: pendingLocal })[0].progress, 60);
  assert.equal(bookmarks.mergeBookmarks([remote], { x: { ...cleanLocal, version: 4 } })[0].progress, 20);

  bookmarks.saveLocalBookmark(cleanLocal, true);
  assert.equal((await bookmarks.getBookmarkUnified('token', 'x')).progress, 80);
  assert.equal(bookmarks.getLocalBookmark('x').progress, 80);
  assert.equal(bookmarks.getLocalBookmark('x').version, 3);
  assert.equal(bookmarks.getLocalBookmark('x').pending, false);

  bookmarks.saveLocalBookmark({ fileUrl: 'x', progress: 60 });
  assert.equal((await bookmarks.getBookmarkUnified('token', 'x')).progress, 60);
});

test('successful bookmark sync stores the server version and clears pending state', async () => {
  const browser = browserModules({ upsertBookmark: async (_token, data) => ({ fileUrl: data.fileUrl, progress: data.progress, version: 4, lastRead: '2026-01-01T00:00:00.000Z' }) });
  browser.localStorage.setItem('token', 'token');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 40 });
  assert.equal(bookmarks.getLocalBookmark('x').pending, true);
  await browser.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bookmarks.getLocalBookmark('x').pending, false);
  assert.equal(bookmarks.getLocalBookmark('x').version, 4);
  assert.equal(bookmarks.getLocalBookmark('x').lastRead, '2026-01-01T00:00:00.000Z');
});

test('a late bookmark save response cannot clear a newer pending edit', async () => {
  let finish;
  const browser = browserModules({ upsertBookmark: async (_token, data) => {
    if (data.progress === 20) await new Promise(resolve => { finish = resolve; });
    return { fileUrl: data.fileUrl, progress: data.progress, version: 9, lastRead: '2026-01-01T00:00:00.000Z' };
  } });
  browser.localStorage.setItem('token', 'token');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 20 });
  await browser.flush();
  await new Promise(resolve => setImmediate(resolve));
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 50 });
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bookmarks.getLocalBookmark('x').progress, 50);
  assert.equal(bookmarks.getLocalBookmark('x').pending, true);
  await browser.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bookmarks.getLocalBookmark('x').pending, false);
  assert.equal(bookmarks.getLocalBookmark('x').version, 9);
});

test('metadata-only bookmark updates keep a pending local edit', async () => {
  const remote = { fileUrl: 'x', progress: 80, lastRead: '2020-01-01T00:00:00.000Z', version: 5 };
  const browser = browserModules({ getBookmark: async () => remote });
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  bookmarks.saveLocalBookmark({ fileUrl: 'x', progress: 60 });
  const pending = bookmarks.getLocalBookmark('x');
  bookmarks.saveLocalBookmark({ ...pending, fileName: 'Renamed.pdf' }, true);
  assert.equal(bookmarks.getLocalBookmark('x').pending, true);
  assert.equal(bookmarks.getLocalBookmark('x').localRevision, pending.localRevision);
  assert.equal((await bookmarks.getBookmarkUnified('token', 'x')).progress, 60);
});

test('a late bookmark save response cannot overwrite another account', async () => {
  let finish;
  const browser = browserModules({ upsertBookmark: async (_token, data) => {
    await new Promise(resolve => { finish = resolve; });
    return { fileUrl: data.fileUrl, progress: data.progress, version: 9, lastRead: '2026-01-01T00:00:00.000Z' };
  } });
  const tokenA = tokenFor('a');
  const tokenB = tokenFor('b');
  browser.localStorage.setItem('token', tokenA);
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  await bookmarks.saveBookmarkUnified(tokenA, { fileUrl: 'x', progress: 20 });
  await browser.flush();
  await new Promise(resolve => setImmediate(resolve));
  browser.localStorage.setItem('token', tokenB);
  bookmarks.saveLocalBookmark({ fileUrl: 'x', progress: 10 });
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bookmarks.getLocalBookmark('x').progress, 10);
  assert.equal(bookmarks.getLocalBookmark('x').pending, true);
  browser.localStorage.setItem('token', tokenA);
  assert.equal(bookmarks.getLocalBookmark('x').progress, 20);
  assert.equal(bookmarks.getLocalBookmark('x').pending, true);
});

test('rapid bookmark saves coalesce and deletion cancels pending writes', async () => {
  const writes = [];
  const deletes = [];
  const browser = browserModules({ upsertBookmark: async (token, data) => writes.push(data.progress), deleteBookmark: async (token, url) => deletes.push(url) });
  browser.localStorage.setItem('token', 'token');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 20 });
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 40 });
  await browser.flush();
  assert.deepEqual(writes, [40]);
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 60 });
  await bookmarks.deleteBookmarkUnified('token', 'x');
  await browser.flush();
  assert.deepEqual(writes, [40]);
  assert.deepEqual(deletes, ['x']);
  assert.equal(bookmarks.getLocalBookmark('x'), null);
});

test('bookmark deletion completes locally while cloud cleanup is stalled or offline', async () => {
  let fail;
  const browser = browserModules({ deleteBookmark: () => new Promise((_, reject) => { fail = reject; }) }, { console: { ...console, warn() {} } });
  const token = tokenFor('a');
  const url = 'https://storage.googleapis.com/books/a.txt';
  browser.localStorage.setItem('token', token);
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  bookmarks.saveLocalBookmark({ fileUrl: url, progress: 70 });
  const oldLocal = bookmarks.getLocalBookmarksMap();
  let settled = false, failure;
  const deletion = bookmarks.deleteBookmarkUnified(token, url).then(() => { settled = true; }, error => { failure = error; });
  await new Promise(resolve => setImmediate(resolve));
  const immediate = { settled, bookmark: bookmarks.getLocalBookmark(url) };
  fail(new Error('Backend offline'));
  await deletion;
  await browser.flush();
  assert.equal(immediate.settled, true);
  assert.equal(immediate.bookmark, null);
  assert.equal(failure, undefined);
  assert.deepEqual(plain(bookmarks.mergeBookmarks(Object.values(oldLocal), oldLocal)), []);
});

test('offline bookmark deletions survive reload and retry without reviving deleted progress', async () => {
  const browser = browserModules({ deleteBookmark: async () => { throw new Error('Backend offline'); } }, { console: { ...console, warn() {} } });
  const token = tokenFor('a');
  const url = 'https://storage.googleapis.com/books/a.txt';
  browser.localStorage.setItem('token', token);
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  const oldBookmark = { fileUrl: url, progress: 70, lastRead: '2020-01-01' };
  bookmarks.saveLocalBookmark(oldBookmark);
  await bookmarks.deleteBookmarkUnified(token, url);
  await browser.flush();
  const deletes = [];
  const restarted = browserModules({ deleteBookmark: async (token, url) => deletes.push({ token, url }) }, { localStorage: browser.localStorage });
  const restored = restarted.load('apps/web/utils/localBookmarks.ts');
  assert.deepEqual(plain(restored.mergeBookmarks([oldBookmark], restored.getLocalBookmarksMap())), []);
  await restored.syncBookmarkDeletions(token);
  await restored.syncBookmarkDeletions(token);
  assert.deepEqual(deletes, [{ token, url }]);
  assert.equal(restored.getLocalBookmark(url), null);
  assert.deepEqual(plain(restored.mergeBookmarks([oldBookmark], {})), []);
  restored.saveLocalBookmark({ fileUrl: url, progress: 5 });
  assert.equal(restored.mergeBookmarks([oldBookmark], restored.getLocalBookmarksMap())[0].progress, 5);
});

test('bookmark deletion follows in-flight saves and precedes progress from reopening the document', async () => {
  let finish;
  const calls = [];
  const browser = browserModules({
    upsertBookmark: async (_token, data) => {
      calls.push({ operation: 'save', ...plain(data) });
      if (calls.length === 1) await new Promise(resolve => { finish = resolve; });
    },
    deleteBookmark: async () => calls.push({ operation: 'delete' }),
  });
  browser.localStorage.setItem('token', 'token');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 20, cfi: 'old-position' });
  await browser.flush();
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 30 });
  const deletion = bookmarks.deleteBookmarkUnified('token', 'x');
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'x', progress: 5 });
  await browser.flush();
  assert.equal(calls.length, 1);
  finish();
  await deletion;
  await browser.flush();
  assert.deepEqual(calls.map(call => call.operation === 'save' ? call.progress : call.operation), [20, 'delete', 5]);
  assert.equal(calls[2].cfi, undefined);
  assert.equal(bookmarks.getLocalBookmark('x').progress, 5);
});

test('a late bookmark read cannot restore progress after deletion has synced', async () => {
  let finish;
  const writes = [];
  const browser = browserModules({ getBookmark: () => new Promise(resolve => { finish = resolve; }), deleteBookmark: async () => {}, upsertBookmark: async (_token, data) => writes.push(data) });
  browser.localStorage.setItem('token', 'token');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  bookmarks.saveLocalBookmark({ fileUrl: 'x', progress: 70 });
  const reading = bookmarks.getBookmarkUnified('token', 'x');
  await bookmarks.deleteBookmarkUnified('token', 'x');
  await bookmarks.syncBookmarkDeletions('token');
  finish({ fileUrl: 'x', progress: 70, lastRead: new Date().toISOString() });
  assert.equal(await reading, null);
  assert.equal(bookmarks.getLocalBookmark('x'), null);
  await bookmarks.flushBookmarkSync('token', 'x');
  assert.equal(bookmarks.getLocalBookmark('x'), null);
  assert.deepEqual(writes, []);
});

test('bookmark deletion retries stay scoped to the account that requested them', async () => {
  const deletes = [];
  let offline = true;
  const browser = browserModules({ deleteBookmark: async (token, url) => {
    if (offline) throw new Error('Backend offline');
    deletes.push({ token, url });
  } }, { console: { ...console, warn() {} } });
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  browser.localStorage.setItem('token', tokenFor('a'));
  bookmarks.saveLocalBookmark({ fileUrl: 'x', progress: 70 });
  await bookmarks.deleteBookmarkUnified(tokenFor('a'), 'x');
  await browser.flush();
  browser.localStorage.setItem('token', tokenFor('b'));
  bookmarks.saveLocalBookmark({ fileUrl: 'x', progress: 10 });
  offline = false;
  await bookmarks.syncBookmarkDeletions(tokenFor('a'));
  await bookmarks.syncBookmarkDeletions(tokenFor('b'));
  assert.deepEqual(deletes, []);
  assert.equal(bookmarks.getLocalBookmark('x').progress, 10);
  browser.localStorage.setItem('token', tokenFor('a'));
  await bookmarks.syncBookmarkDeletions(tokenFor('a'));
  assert.deepEqual(deletes, [{ token: tokenFor('a'), url: 'x' }]);
  assert.equal(bookmarks.getLocalBookmark('x'), null);
});

test('the library page clears the previous account when the session changes', async () => {
  const cloud = {
    [tokenFor('a')]: [{ id: 'a-1', name: 'alice.pdf', url: 'https://x/alice.pdf', metadata: { size: '1 KB', updated: '2026-01-01', contentType: 'application/pdf' } }],
    [tokenFor('b')]: [{ id: 'b-1', name: 'bob.pdf', url: 'https://x/bob.pdf', metadata: { size: '1 KB', updated: '2026-01-01', contentType: 'application/pdf' } }],
  };
  const settle = async browser => {
    await browser.flush();
    await new Promise(resolve => setImmediate(resolve));
  };

  const harness = hookHarness();
  const browser = browserModules({
    getAllFiles: async token => ({ files: cloud[token] || [], pagination: { totalPages: 1, currentPage: 1 } }),
  }, { react: harness.react });
  browser.localStorage.setItem('token', tokenFor('a'));
  browser.localStorage.setItem('user', 'Alice');
  const FilesPage = browser.load('apps/web/app/files/page.tsx').default;
  const unmount = harness.mount(FilesPage);
  await settle(browser);
  assert.match(harness.markup(), /alice\.pdf/);

  // Another tab signs in as Bob: only a cross-tab storage event reaches this tab.
  browser.localStorage.setItem('token', tokenFor('b'));
  browser.localStorage.setItem('user', 'Bob');
  browser.window.dispatchEvent({ type: 'storage' });
  assert.doesNotMatch(harness.markup(), /alice\.pdf/);
  await settle(browser);
  assert.match(harness.markup(), /bob\.pdf/);

  // Signing out in this tab must not leave Bob's library behind either.
  browser.load('apps/web/utils/authSession.ts').clearAuthSession();
  assert.doesNotMatch(harness.markup(), /bob\.pdf/);
  await settle(browser);
  assert.doesNotMatch(harness.markup(), /bob\.pdf|alice\.pdf/);
  unmount();
});

test('a library response for a previous account is dropped after the session changes', async () => {
  let releaseAlice;
  const alicePending = new Promise(resolve => { releaseAlice = resolve; });
  const harness = hookHarness();
  const browser = browserModules({
    getAllFiles: async token => {
      if (token === tokenFor('a')) await alicePending;
      return {
        files: [{ id: token, name: token === tokenFor('a') ? 'alice.pdf' : 'bob.pdf', url: `https://x/${token}.pdf`, metadata: { size: '1 KB', updated: '2026-01-01', contentType: 'application/pdf' } }],
        pagination: { totalPages: 1, currentPage: 1 },
      };
    },
  }, { react: harness.react });
  browser.localStorage.setItem('token', tokenFor('a'));
  browser.localStorage.setItem('user', 'Alice');
  const FilesPage = browser.load('apps/web/app/files/page.tsx').default;
  const unmount = harness.mount(FilesPage);
  await browser.flush();

  browser.localStorage.setItem('token', tokenFor('b'));
  browser.localStorage.setItem('user', 'Bob');
  browser.window.dispatchEvent({ type: 'storage' });
  await browser.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(harness.markup(), /bob\.pdf/);

  releaseAlice();
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(harness.markup(), /alice\.pdf/);
  assert.match(harness.markup(), /bob\.pdf/);
  unmount();
});

test('auth session rejects missing tokens and clears reader tabs on sign-out', () => {
  const browser = browserModules();
  const auth = browser.load('apps/web/utils/authSession.ts');
  assert.throws(() => auth.setAuthSession({ user: 'Alice' }), /valid session/);
  auth.setAuthSession({ token: 'token', user: 'Alice' });
  browser.sessionStorage.setItem('readerFiles', 'private');
  auth.clearAuthSession();
  assert.equal(browser.localStorage.getItem('token'), null);
  assert.equal(browser.sessionStorage.getItem('readerFiles'), null);
});

test('expired authenticated API requests clear the session and redirect to login', async () => {
  for (const desktop of [false, true]) {
    for (const header of ['Authorization', 'authorization']) {
      const browser = browserModules({}, { fetch: async () => ({ ok: false, status: 401, json: async () => ({ message: 'Expired' }) }) });
      if (desktop) browser.window.electronAPI = { invoke: async () => ({ ok: false, status: 401, error: 'Expired' }) };
      browser.localStorage.setItem('token', 'expired');
      let destination;
      browser.window.location.assign = url => { destination = url; };
      const { ApiAdapter } = browser.load('apps/web/services/apiClient.ts');
      await assert.rejects(ApiAdapter.fetch('/files', { headers: { [header]: 'Bearer expired' } }), /Expired/);
      assert.equal(destination, '/auth/login');
      assert.equal(browser.localStorage.getItem('token'), null);
    }
  }
});

test('unauthenticated API failures leave the current session intact', async () => {
  const browser = browserModules({}, { fetch: async () => ({ ok: false, status: 401, json: async () => ({ message: 'Invalid credentials' }) }) });
  browser.load('apps/web/utils/authSession.ts').setAuthSession({ token: tokenFor('a'), user: 'Alice' });
  const { ApiAdapter } = browser.load('apps/web/services/apiClient.ts');
  browser.window.location.assign = () => assert.fail('Anonymous failures must not redirect');
  await assert.rejects(ApiAdapter.fetch('/api/auth/login', { method: 'POST' }), /Invalid credentials/);
  assert.equal(browser.localStorage.getItem('token'), tokenFor('a'));
  assert.equal(browser.localStorage.getItem('user'), 'Alice');
});

for (const desktop of [false, true]) {
  test(`late ${desktop ? 'desktop' : 'web'} API failures preserve a newly signed-in account`, async () => {
    let finish;
    const response = new Promise(resolve => { finish = resolve; });
    const browser = browserModules({}, { fetch: () => response });
    if (desktop) browser.window.electronAPI = { invoke: () => response };
    const auth = browser.load('apps/web/utils/authSession.ts');
    const { ApiAdapter } = browser.load('apps/web/services/apiClient.ts');
    auth.setAuthSession({ token: tokenFor('a'), user: 'Alice' });
    const request = ApiAdapter.fetch('/files', { headers: { Authorization: `Bearer ${tokenFor('a')}` } });
    const rejected = assert.rejects(request, { name: 'ApiError', status: 401, message: 'Old session expired' });
    auth.setAuthSession({ token: tokenFor('b'), user: 'Bob' });
    browser.sessionStorage.setItem('readerFiles', 'new-account-tabs');
    const effects = [];
    browser.window.dispatchEvent = event => effects.push(event.type);
    browser.window.location.assign = url => effects.push(url);
    finish(desktop
      ? { ok: false, status: 401, error: 'Old session expired' }
      : { ok: false, status: 401, json: async () => ({ message: 'Old session expired' }) });
    await rejected;
    assert.equal(browser.localStorage.getItem('token'), tokenFor('b'));
    assert.equal(browser.localStorage.getItem('user'), 'Bob');
    assert.equal(browser.sessionStorage.getItem('readerFiles'), 'new-account-tabs');
    assert.deepEqual(effects, []);
  });
}

test('file adapter has no upload or legacy registration methods and opens local files without a backend or sign-in', async () => {
  const browser = browserModules({}, { fetch: () => assert.fail('Local opening must not contact a server') });
  const channels = [];
  let result = { canceled: false, files: [{ fileName: 'a.pdf', fileSize: 1, fileType: 'application/pdf', url: 'mfr-local:///a.pdf' }], skipped: 0 };
  browser.window.electronAPI = { invoke: async channel => { channels.push(channel); return result; } };
  const { FileAdapter } = browser.load('apps/web/services/fileAdapter.ts');
  assert.equal(FileAdapter.uploadFile, undefined);
  assert.equal(FileAdapter.addLocalBook, undefined);
  assert.equal((await FileAdapter.openLocalFiles()).files[0].url, 'mfr-local:///a.pdf');
  assert.equal(browser.load('apps/web/utils/localLibrary.ts').getLocalLibraryFiles().length, 1);
  result = { canceled: true, files: [], skipped: 0 };
  assert.equal(await FileAdapter.openLocalFiles(true), null);
  assert.deepEqual(channels, ['open-local-files', 'open-local-folder']);
});

test('sign-up validates whitespace, malformed email, and short passwords before database writes', async () => {
  let queried = false;
  const auth = serverModule('apps/server/src/auth/auth.js', {
    '../prisma': { user: { findUnique: async () => { queried = true; } } },
    globals: { process: { env: { JWT_SECRET: 'test-secret' } } },
  });
  for (const body of [{ name: ' ', email: 'a@b.com', password: 'abcdef' }, { name: 'A', email: 'invalid', password: 'abcdef' }, { name: 'A', email: 'a@b.com', password: 'short' }]) {
    const res = response(); await auth.signup({ body }, res); assert.equal(res.statusCode, 400);
  }
  assert.equal(queried, false);
});

test('Google-only accounts show a usable sign-in error instead of bcrypt crashing', async () => {
  const auth = serverModule('apps/server/src/auth/auth.js', {
    '../prisma': { user: { findUnique: async () => ({ password: null }) } },
    globals: { process: { env: { JWT_SECRET: 'test-secret' } } },
  });
  const res = response(); await auth.login({ body: { email: 'a@b.com', password: 'anything' } }, res);
  assert.equal(res.statusCode, 401);
  assert.match(res.body.message, /Google/);
});

test('file listing rejects invalid pagination and sorting', async () => {
  const handler = serverModule('apps/server/src/files/allFiles.js', { '../prisma': {} }).get_all_files;
  for (const query of [{ page: '0' }, { limit: '1000' }, { order: 'invalid' }, { page: 'NaN' }, { search: ['a', 'b'] }]) {
    const res = response(); await handler(authenticated({ query }), res); assert.equal(res.statusCode, 400);
  }
});

test('file listing clamps deleted final pages and returns readable local URLs', async () => {
  let args;
  const handler = serverModule('apps/server/src/files/allFiles.js', { '../prisma': { file: { count: async () => 1, findMany: async value => {
    args = value; return [{ id: 'local', source: 'LOCAL', localId: '/a b.pdf', fileUrl: null, fileName: 'a b.pdf', fileSize: '1 KB', fileType: 'application/pdf' }];
  } } } }).get_all_files;
  const res = response(); await handler(authenticated({ query: { page: '8', limit: '24' } }), res);
  assert.equal(res.body.pagination.currentPage, 1);
  assert.equal(args.skip, 0);
  assert.equal(res.body.files[0].url, 'mfr-local://localhost/a%20b.pdf');
});

test('bookmark API returns null for absent progress and updates lastRead on saves', async () => {
  let args;
  const handlers = serverModule('apps/server/src/bookmarks/bookmarks.js', { '../prisma': { bookmark: { findUnique: async () => null, upsert: async data => { args = data; return data; }, deleteMany: async () => ({ count: 0 }) } } });
  const missing = response(); await handlers.getBookmark(authenticated({ query: { fileUrl: 'x' } }), missing); assert.equal(missing.body, null);
  const saved = response(); await handlers.upsertBookmark(authenticated({ body: { fileUrl: 'x', progress: 0 } }), saved);
  assert.ok(args.update.lastRead);
  assert.deepEqual(plain(args.update.version), { increment: 1 });
  assert.equal(args.update.progress, 0);
  const removed = response(); await handlers.deleteBookmark(authenticated({ query: { fileUrl: 'x' } }), removed); assert.equal(removed.statusCode, 200);
});

test('bookmark API rejects percentages outside 0–100 and invalid pages', async () => {
  const handlers = serverModule('apps/server/src/bookmarks/bookmarks.js', { '../prisma': {} });
  for (const body of [{ fileUrl: 'x', progress: 101 }, { fileUrl: 'x', progress: -1 }, { fileUrl: 'x', pageNumber: 0 }]) {
    const res = response(); await handlers.upsertBookmark(authenticated({ body }), res); assert.equal(res.statusCode, 400);
  }
});

test('bookmark API rejects device-local file URLs', async () => {
  const handlers = serverModule('apps/server/src/bookmarks/bookmarks.js', { '../prisma': {} });
  for (const fileUrl of ['mfr-local:///a.pdf', 'browser://abc', 'local:///a.pdf', 'file:///a.pdf', '/home/a.pdf', 'C:\\books\\a.pdf', '\\\\server\\a.pdf']) {
    const res = response(); await handlers.upsertBookmark(authenticated({ body: { fileUrl, progress: 10 } }), res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /device only/);
  }
});

test('renaming preserves document extensions and updates bookmark names transactionally', async () => {
  let fileUpdate, bookmarkUpdate;
  const file = { id: 'file', fileName: 'original.pdf', fileUrl: 'https://x/a.pdf', source: 'CLOUD' };
  const prisma = { file: { findFirst: async () => file }, $transaction: async callback => callback({ file: { update: async args => { fileUpdate = args; return { ...file, ...args.data }; } }, bookmark: { updateMany: async args => { bookmarkUpdate = args; } } }) };
  const handler = serverModule('apps/server/src/files/updateFile.js', { '../prisma': prisma }).updateFile;
  const res = response(); await handler(authenticated({ params: { id: 'file' }, body: { fileName: 'Renamed' } }), res);
  assert.equal(fileUpdate.data.fileName, 'Renamed.pdf');
  assert.equal(bookmarkUpdate.data.fileName, 'Renamed.pdf');
  assert.equal(bookmarkUpdate.where.userId, 'user-a');
});

test('deleting a local file never deletes other users bookmarks', async () => {
  let bookmarkWhere;
  const prisma = { file: { findFirst: async () => ({ id: 'file', source: 'LOCAL', fileUrl: 'mfr-local:///a.pdf' }) }, $transaction: async callback => callback({ file: { delete: async () => {} }, bookmark: { deleteMany: async args => { bookmarkWhere = args.where; } } }) };
  const handler = serverModule('apps/server/src/files/deleteFile.js', { '../prisma': prisma }).deleteFile;
  const res = response(); await handler(authenticated({ params: { filename: 'file' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(bookmarkWhere.userId, 'user-a');
});

test('googleLogin returns lowercase message when token is missing', async () => {
  const auth = serverModule('apps/server/src/auth/auth.js', {
    '../prisma': {},
    globals: { process: { env: { JWT_SECRET: 'test-secret' } } },
  });
  const res = response(); await auth.googleLogin({ body: {} }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, 'Token required');
  assert.equal(res.body.Message, undefined);
});

test('updateFile rejects invalid metadata and non-document local URLs', async () => {
  const file = { id: 'file', fileName: 'original.pdf', fileUrl: 'mfr-local:///a.pdf', source: 'LOCAL' };
  const handler = serverModule('apps/server/src/files/updateFile.js', {
    '../prisma': { file: { findFirst: async () => file } },
  }).updateFile;
  for (const body of [
    { fileName: '../evil.pdf' },
    { fileSize: 'huge' },
    { fileType: 'text/html' },
    { fileUrl: 'mfr-local:///not-a-doc.exe' },
  ]) {
    const res = response(); await handler(authenticated({ params: { id: 'file' }, body }), res);
    assert.equal(res.statusCode, 400);
  }
});

test('deleteFile and registerLocalFile hide internal error text on 500 responses', async () => {
  const failingPrisma = { file: { findFirst: async () => { throw new Error('secret-db-detail'); } } };
  const { deleteFile } = serverModule('apps/server/src/files/deleteFile.js', { '../prisma': failingPrisma });
  const { registerLocalFile } = serverModule('apps/server/src/files/registerLocalFile.js', { '../prisma': failingPrisma });

  const delRes = response(); await deleteFile(authenticated({ params: { filename: 'file' } }), delRes);
  assert.equal(delRes.statusCode, 500);
  assert.equal(delRes.body.error, undefined);

  const regRes = response(); await registerLocalFile(authenticated({ body: { fileName: 'a.pdf', fileUrl: 'mfr-local:///a.pdf', fileSize: '1 KB' } }), regRes);
  assert.equal(regRes.statusCode, 500);
  assert.equal(regRes.body.error, undefined);
});

test('local URLs preserve literal percent signs and special characters', () => {
  const { toLocalUrl } = require('../apps/server/src/utils/fileTypes');
  assert.equal(toLocalUrl('/a #?%.pdf'), 'mfr-local://localhost/a%20%23%3F%25.pdf');
});

test('desktop protocol round-trips raw and encoded paths', () => {
  const { extractPathFromLocalUrl } = serverModule('apps/electron/adapters/FileHandlerAdapter.js', { electron: {} });
  assert.equal(extractPathFromLocalUrl('/a%book.pdf'), '/a%book.pdf');
  assert.equal(extractPathFromLocalUrl('mfr-local:///a%20%23%3F%25.pdf'), '/a #?%.pdf');
});

test('PDF renderer and worker use the same PDF.js version', () => {
  const reactPdf = require('react-pdf/package.json');
  const pdfjs = require('pdfjs-dist/package.json');
  assert.equal(pdfjs.version, reactPdf.dependencies['pdfjs-dist']);
});

test('desktop bridge exposes local reading channels and rejects retired upload actions', async () => {
  let bridge;
  const calls = [];
  serverModule('apps/electron/preload.js', {
    electron: { contextBridge: { exposeInMainWorld: (name, api) => { bridge = api; } }, ipcRenderer: { invoke: async (...args) => calls.push(args), send() {} } },
    globals: { window: { addEventListener() {} } },
  });
  for (const channel of ['open-local-file', 'open-local-files', 'open-local-folder', 'check-file-permission', 'check-local-files-status', 'relink-local-file']) await bridge.invoke(channel);
  assert.equal(calls.length, 6);
  assert.equal(bridge.getFilePath, undefined);
  for (const channel of ['select-and-upload-file', 'upload-dropped-file', 'invalid']) await assert.rejects(bridge.invoke(channel), /Unsupported/);
});

test('relink drains queued bookmark sync without resurrecting the old URL', async () => {
  const writes = [];
  const browser = browserModules({ upsertBookmark: async (token, data) => writes.push(data.fileUrl), deleteBookmark: async () => {} });
  browser.localStorage.setItem('token', 'token');
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  await bookmarks.saveBookmarkUnified('token', { fileUrl: 'old', progress: 70 });
  await bookmarks.flushBookmarkSync('token', 'old');
  await bookmarks.saveBookmarkUnified('token', { ...bookmarks.getLocalBookmark('old'), fileUrl: 'new' });
  await bookmarks.deleteBookmarkUnified('token', 'old');
  await browser.flush();
  assert.deepEqual(writes, ['old', 'new']);
  assert.equal(bookmarks.getLocalBookmark('old'), null);
  assert.equal(bookmarks.getLocalBookmark('new').progress, 70);
});

test('an account switch while fetching progress cannot contaminate the new account', async () => {
  let finish;
  const browser = browserModules({ getBookmark: () => new Promise(resolve => { finish = resolve; }) });
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  browser.localStorage.setItem('token', tokenFor('a'));
  const request = bookmarks.getBookmarkUnified(tokenFor('a'), 'x');
  browser.localStorage.setItem('token', tokenFor('b'));
  finish({ fileUrl: 'x', progress: 80 });
  assert.equal(await request, null);
  assert.equal(bookmarks.getLocalBookmark('x'), null);
});

test('local library and local bookmarks never call the backend even when signed in', async () => {
  const calls = [];
  const browser = browserModules({
    registerLocalFile: async () => { calls.push('register'); },
    getBookmark: async () => { calls.push('get'); return { fileUrl: 'mfr-local:///a.pdf', progress: 10 }; },
    upsertBookmark: async () => { calls.push('upsert'); },
    deleteBookmark: async () => { calls.push('delete'); },
  });
  const token = tokenFor('a');
  browser.localStorage.setItem('token', token);

  const local = browser.load('apps/web/utils/localLibrary.ts');
  await local.saveLocalFileToLibrary({ name: 'a.pdf', url: 'mfr-local:///a.pdf', contentType: 'application/pdf' });
  assert.equal(local.getLocalLibraryFiles().length, 1);

  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  for (const fileUrl of ['mfr-local:///a.pdf', 'browser://abc']) {
    await bookmarks.saveBookmarkUnified(token, { fileUrl, progress: 50 });
    assert.equal((await bookmarks.getBookmarkUnified(token, fileUrl)).progress, 50);
    await browser.flush();
    await bookmarks.flushBookmarkSync(token, fileUrl);
    await bookmarks.deleteBookmarkUnified(token, fileUrl);
    await bookmarks.syncBookmarkDeletions(token);
    await browser.flush();
  }
  assert.deepEqual(calls, []);
});

test('login and signup rate limit repeated attempts per IP', async () => {
  const auth = serverModule('apps/server/src/auth/auth.js', {
    '../prisma': { user: { findUnique: async () => null } },
    globals: { process: { env: { JWT_SECRET: 'test-secret' } } },
  });
  for (const [handler, body] of [['login', { email: 'a@b.com', password: 'anything' }], ['signup', { name: 'A', email: 'a@b.com', password: 'short' }]]) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const res = response(); await auth[handler]({ ip: '10.0.0.1', body }, res);
      assert.notEqual(res.statusCode, 429);
    }
    const limited = response(); await auth[handler]({ ip: '10.0.0.1', body }, limited);
    assert.equal(limited.statusCode, 429);
    const other = response(); await auth[handler]({ ip: '10.0.0.2', body }, other);
    assert.notEqual(other.statusCode, 429);
  }
});

test('authentication middleware rejects a token supplied only by a cookie', async () => {
  const jwt = require('jsonwebtoken');
  const middleware = serverModule('apps/server/src/middleware/authMiddleware.js', {
    globals: { process: { env: { JWT_SECRET: 'test-secret' } } },
  });
  const valid = jwt.sign({ userId: 'test' }, 'test-secret');
  const res = response();
  await middleware({ headers: {}, cookies: { token: valid } }, res, () => assert.fail('Cookie auth must not continue'));
  assert.equal(res.statusCode, 401);
});

test('registering the same local file twice returns the existing row even under a race', async () => {
  let lookups = 0;
  const winner = { id: 'winner', fileName: 'a.pdf', fileUrl: 'mfr-local:///a.pdf', fileSize: '1 KB', fileType: 'application/pdf', createdAt: '2026-01-01' };
  const { registerLocalFile } = serverModule('apps/server/src/files/registerLocalFile.js', {
    '../prisma': { file: {
      findFirst: async () => (++lookups === 1 ? null : winner),
      create: async () => { throw Object.assign(new Error('duplicate'), { code: 'P2002' }); },
    } },
  });
  const res = response();
  await registerLocalFile(authenticated({ body: { fileName: 'a.pdf', fileUrl: 'mfr-local:///a.pdf', fileSize: '1 KB' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(lookups, 2);
  assert.equal(res.body.file.id, 'winner');
  assert.equal(res.body.file.url, 'mfr-local:///a.pdf');
});

test('progress saved during a cloud read wins over the older response', async () => {
  let finish;
  const browser = browserModules({ getBookmark: () => new Promise(resolve => { finish = resolve; }) });
  const bookmarks = browser.load('apps/web/utils/localBookmarks.ts');
  const request = bookmarks.getBookmarkUnified('token', 'x');
  bookmarks.saveLocalBookmark({fileUrl:'x',progress:90});
  finish({fileUrl:'x',progress:10,lastRead:'2020-01-01'});
  assert.equal((await request).progress,90);
  assert.equal(bookmarks.getLocalBookmark('x').progress,90);
});

test('closing reader tabs preserves the selected document and selects a neighbor for an active close', () => {
  const tabs = browserModules().load('apps/web/utils/readerTabs.ts');
  assert.equal(tabs.getIndexAfterTabClose(2, 0, 4), 1);
  assert.equal(tabs.getIndexAfterTabClose(1, 3, 4), 1);
  assert.equal(tabs.getIndexAfterTabClose(1, 1, 4), 1);
  assert.equal(tabs.getIndexAfterTabClose(3, 3, 4), 2);
  assert.equal(tabs.getIndexAfterTabClose(0, 0, 1), 0);
});

test('opening an existing reader file switches tabs without duplicating or replacing its identity', () => {
  const { addReaderTab, addReaderTabs } = browserModules().load('apps/web/utils/readerTabs.ts');
  const files = [{id:'a',url:'https://x/a.pdf',name:'A.pdf',type:'pdf'}];
  const existing = addReaderTab(files,{...files[0],name:'Duplicate.pdf'});
  assert.equal(existing.files,files);
  assert.equal(existing.activeIndex,0);
  const added = addReaderTab(files,{id:'b',url:'https://x/b.pdf',name:'B.pdf',type:'pdf'});
  assert.equal(added.files.length,2);
  assert.equal(added.activeIndex,1);
  assert.equal(files.length,1);

  const open = [files[0], {id:'b',url:'https://x/b.pdf',name:'B.pdf',type:'pdf'}];
  const repicked = addReaderTabs(open, [{...files[0], name: 'A again.pdf'}]);
  assert.equal(repicked.files, open);
  assert.equal(repicked.files.length, 2);
  assert.equal(repicked.activeIndex, 0);
  const multiple = addReaderTabs(open, [{...open[1]}, {id:'c',url:'https://x/c.pdf',name:'C.pdf',type:'pdf'}]);
  assert.deepEqual(plain(multiple.files.map(file => file.id)), ['a', 'b', 'c']);
  assert.equal(multiple.activeIndex, 2);
});

test('desktop local URLs preserve Windows drives, network shares, Unicode, and literal percent signs', () => {
  const { toLocalUrl } = require('../apps/server/src/utils/fileTypes');
  const { extractPathFromLocalUrl } = serverModule('apps/electron/adapters/FileHandlerAdapter.js', { electron: {} });
  const urls = browserModules().load('apps/web/utils/fileUrls.ts');
  const windowsPath = String.raw`C:\Books\hello 世界 #?%.pdf`;
  const networkPath = String.raw`\\server\books\a b.pdf`;
  for (const [filePath, platform] of [[windowsPath, 'win32'], [networkPath, 'win32'], ['/books/hello 世界 #?%.pdf', 'darwin']]) {
    const url = toLocalUrl(filePath);
    assert.equal(new URL(url).hostname, 'localhost');
    assert.equal(extractPathFromLocalUrl(url, platform), filePath);
    assert.equal(urls.normalizeFileUrl(filePath), url);
  }
  assert.equal(extractPathFromLocalUrl('mfr-local://private/tmp/a%20b.pdf', 'darwin'), '/private/tmp/a b.pdf');
  assert.equal(extractPathFromLocalUrl('file://server/books/a%20b.pdf', 'win32'), String.raw`\\server\books\a b.pdf`);
  assert.equal(urls.normalizeFileUrl('file:///C:/Books/a%25.pdf'), 'mfr-local://localhost/C:/Books/a%25.pdf');
  assert.equal(urls.normalizeFileUrl('mfr-local://C:%5CBooks%5Ca.pdf'), 'mfr-local://localhost/C:/Books/a.pdf');
  assert.equal(urls.isLocalFileUrl(networkPath), true);
});

test('auth modules fail fast when JWT_SECRET is missing', () => {
  assert.throws(() => serverModule('apps/server/src/auth/auth.js', { '../prisma': {}, globals: { process: { env: {} } } }), /JWT_SECRET/);
  assert.throws(() => serverModule('apps/server/src/middleware/authMiddleware.js', { globals: { process: { env: {} } } }), /JWT_SECRET/);
});

test('desktop event subscriptions strip IPC events and return working cleanup functions', () => {
  let bridge;
  const ipc = new EventEmitter();
  serverModule('apps/electron/preload.js', {
    electron: { contextBridge: { exposeInMainWorld: (_name, api) => { bridge = api; } }, ipcRenderer: ipc },
  });
  const values = [];
  const listener = value => values.push(value);
  const unsubscribe = bridge.on('window-state-changed', listener);
  bridge.on('unsafe-channel', listener);
  assert.equal(ipc.listenerCount('window-state-changed'), 1);
  assert.equal(ipc.listenerCount('unsafe-channel'), 0);
  ipc.emit('window-state-changed', { sender: 'private' }, { maximized: true });
  assert.deepEqual(plain(values), [{ maximized: true }]);
  unsubscribe();
  assert.equal(ipc.listenerCount('window-state-changed'), 0);
});

function desktopFileHandlers({ picker } = {}) {
  const handlers = new Map();
  let protocolHandler;
  let fetches = 0;
  serverModule('apps/electron/adapters/FileHandlerAdapter.js', {
    electron: { BrowserWindow: { fromWebContents: () => null, getFocusedWindow: () => null }, net: {} },
    globals: { fetch: async () => { fetches++; }, FormData, Blob, Response },
  }).registerFileHandlers(
    { handle: (channel, callback) => handlers.set(channel, callback) },
    { handle: (_scheme, callback) => { protocolHandler = callback; } },
    { showOpenDialog: picker || (async () => ({ canceled: true, filePaths: [] })) },
    'http://localhost:2007',
  );
  return { handlers, protocolHandler, fetchCount: () => fetches };
}

function desktopProtocol({ storePath, picker } = {}) {
  const handlers = new Map();
  let protocolHandler;
  let reads = 0;
  serverModule('apps/electron/adapters/FileHandlerAdapter.js', {
    electron: {
      BrowserWindow: { fromWebContents: () => null, getFocusedWindow: () => null },
      net: {
        fetch: async url => {
          reads++;
          return new Response(fs.readFileSync(require('node:url').fileURLToPath(url)), { status: 200 });
        },
      },
    },
    globals: { Response, Headers },
  }).registerFileHandlers(
    { handle: (channel, callback) => handlers.set(channel, callback) },
    { handle: (scheme, callback) => { protocolHandler = callback; } },
    { showOpenDialog: picker || (async () => ({ canceled: true, filePaths: [] })) },
    'http://localhost:2007',
    undefined,
    { storePath },
  );
  const toLocalUrl = require('../apps/server/src/utils/fileTypes').toLocalUrl;
  return {
    handlers,
    reads: () => reads,
    open: () => handlers.get('open-local-file')({}),
    request: filePath => protocolHandler({ url: toLocalUrl(filePath), method: 'GET', headers: new Headers() }),
  };
}

test('mfr-local denies files the user never opened', async () => {
  const os = require('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mfr-grant-'));
  const secret = path.join(directory, 'id_rsa');
  fs.writeFileSync(secret, 'private key material');
  try {
    const desktop = desktopProtocol();
    const denied = await desktop.request(secret);
    assert.equal(denied.status, 403);
    assert.equal(desktop.reads(), 0);

    // Merely checking a path must not grant it.
    await desktop.handlers.get('check-file-permission')({}, secret);
    assert.equal((await desktop.request(secret)).status, 403);

    // Traversal resolves outside the picker and stays denied.
    const traversal = await desktop.request('/../../../../etc/hosts');
    assert.equal(traversal.status, 403);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('mfr-local serves files the picker returned', async () => {
  const os = require('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mfr-grant-'));
  const filePath = path.join(directory, 'a.txt');
  fs.writeFileSync(filePath, 'sample text');
  try {
    const desktop = desktopProtocol({ picker: async () => ({ canceled: false, filePaths: [filePath] }) });
    await desktop.open();
    const allowed = await desktop.request(filePath);
    assert.equal(allowed.status, 200);
    assert.equal(await allowed.text(), 'sample text');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('mfr-local denies an allowed path replaced by a symlink', async () => {
  const os = require('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mfr-grant-'));
  const filePath = path.join(directory, 'a.txt');
  const secret = path.join(directory, 'id_rsa');
  fs.writeFileSync(filePath, 'sample text');
  fs.writeFileSync(secret, 'private key material');
  try {
    const desktop = desktopProtocol({ picker: async () => ({ canceled: false, filePaths: [filePath] }) });
    await desktop.open();
    assert.equal((await desktop.request(filePath)).status, 200);

    fs.rmSync(filePath);
    fs.symlinkSync(secret, filePath);
    assert.equal((await desktop.request(filePath)).status, 403);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('opened files stay readable after a restart through the saved grant store', async () => {
  const os = require('node:os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mfr-grant-'));
  const storeDirectory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mfr-store-'));
  const filePath = path.join(directory, 'a.txt');
  const storePath = path.join(storeDirectory, 'nested', 'allowed.json');
  fs.writeFileSync(filePath, 'sample text');
  try {
    await desktopProtocol({ storePath, picker: async () => ({ canceled: false, filePaths: [filePath] }) }).open();

    const restarted = desktopProtocol({ storePath });
    assert.equal((await restarted.request(filePath)).status, 200);

    const other = desktopProtocol({ storePath: path.join(storeDirectory, 'other.json') });
    assert.equal((await other.request(filePath)).status, 403);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
    fs.rmSync(storeDirectory, { recursive: true, force: true });
  }
});

test('native dialogs report failures and malformed requests without rejecting IPC', async () => {
  const { handlers } = desktopFileHandlers({ picker: async () => { throw new Error('Dialog unavailable'); } });
  assert.match((await handlers.get('open-local-file')({})).error, /Dialog unavailable/);
  const malformed = await handlers.get('relink-local-file')({}, { oldUrl: 'mfr-local:///%bad' });
  assert.match(malformed.error, /invalid/);
  const result = await handlers.get('relink-local-file')({}, null);
  assert.equal(result.ok, false);
  assert.equal(result.canceled, false);
});

test('native cloud upload handlers are not registered', () => {
  const desktop = desktopFileHandlers();
  assert.equal(desktop.handlers.has('select-and-upload-file'), false);
  assert.equal(desktop.handlers.has('upload-dropped-file'), false);
  assert.equal(desktop.handlers.has('open-local-file-dialog'), false);
  assert.equal(desktop.fetchCount(), 0);
});

test('mfr-local protocol and permission checks reject paths not opened by the user', async () => {
  const desktop = desktopFileHandlers();
  const res = await desktop.protocolHandler({ url: 'mfr-local:///etc/passwd' });
  assert.equal(res.status, 403);
  const perm = await desktop.handlers.get('check-file-permission')({}, '/etc/passwd');
  assert.equal(perm.hasPermission, false);
});

test('desktop API proxy rejects malformed endpoints and preserves backend statuses', async () => {
  const handlers = new Map();
  const requests = [];
  serverModule('apps/electron/services/ApiProxyService.js', {
    globals: { fetch: async (url, options) => { requests.push({ url, options }); return { ok: false, status: 401, json: async () => ({ message: 'Expired' }) }; } },
  }).registerApiProxy({ handle: (channel, callback) => handlers.set(channel, callback) }, 'https://api.example');
  const request = handlers.get('api-request');
  for (const options of [undefined, null, { endpoint: '//evil.example' }, { endpoint: 'https://evil.example' }, { endpoint: 5 }]) {
    assert.equal((await request({}, options)).status, 400);
  }
  assert.equal(requests.length, 0);
  const result = await request({}, { endpoint: '/files?q=a%20b', headers: { Authorization: 'Bearer token' } });
  assert.equal(requests[0].url, 'https://api.example/files?q=a%20b');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer token');
  assert.equal(result.status, 401);
});

test('authentication middleware returns 401 for invalid and expired JWTs', async () => {
  const jwt = require('jsonwebtoken');
  const middleware = serverModule('apps/server/src/middleware/authMiddleware.js', {
    globals: { process: { env: { JWT_SECRET: 'test-secret' } } },
  });
  const expired = jwt.sign({ userId: 'test' }, 'test-secret', { expiresIn: -1 });
  const future = jwt.sign({ userId: 'test' }, 'test-secret', { notBefore: 3600 });
  for (const token of ['invalid-token', expired, future]) {
    const res = response();
    await middleware({ headers: { authorization: 'Bearer ' + token } }, res, () => assert.fail('Invalid token must not continue'));
    assert.equal(res.statusCode, 401);
  }
  const valid = jwt.sign({ userId: 'test' }, 'test-secret');
  const req = { headers: { authorization: 'Bearer ' + valid } };
  let called = false;
  await middleware(req, response(), () => { called = true; });
  assert.equal(called, true);
  assert.equal(req.user.userId, 'test');
});

test('auth and middleware throw if JWT_SECRET is missing or set to Rover', () => {
  for (const insecureSecret of [undefined, '', 'Rover']) {
    assert.throws(
      () => serverModule('apps/server/src/auth/auth.js', { globals: { process: { env: { JWT_SECRET: insecureSecret } } } }),
      /JWT_SECRET environment variable is missing or set to insecure default/
    );
    assert.throws(
      () => serverModule('apps/server/src/middleware/authMiddleware.js', { globals: { process: { env: { JWT_SECRET: insecureSecret } } } }),
      /JWT_SECRET environment variable is missing or set to insecure default/
    );
  }
});

test('folder import finds supported documents in subfolders without uploads or symlink cycles', async () => {
  const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mfr-folder-test-'));
  fs.mkdirSync(path.join(directory, 'nested'));
  fs.mkdirSync(path.join(directory, '.hidden'));
  fs.writeFileSync(path.join(directory, 'hello 世界 #%.PDF'), 'sample pdf');
  fs.writeFileSync(path.join(directory, 'nested', 'notes.txt'), 'sample text');
  fs.writeFileSync(path.join(directory, 'image.png'), 'unsupported');
  fs.writeFileSync(path.join(directory, '.hidden', 'private.txt'), 'hidden');
  fs.symlinkSync(directory, path.join(directory, 'nested', 'cycle'), 'dir');
  try {
    const desktop = desktopFileHandlers({ picker: async () => ({ canceled: false, filePaths: [directory] }) });
    const result = await desktop.handlers.get('open-local-folder')({});
    assert.equal(result.canceled, false);
    assert.equal(result.files.length, 2);
    assert.equal(result.skipped, 0);
    assert.equal(result.files[0].fileType, 'application/pdf');
    assert.match(result.files[0].url, /%23%25\.PDF$/);
    assert.equal(result.files[1].fileName, 'notes.txt');
    assert.equal(desktop.fetchCount(), 0);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('local multi-selection handles cancellation and skips missing files', async () => {
  const canceled = desktopFileHandlers();
  assert.equal((await canceled.handlers.get('open-local-folder')({})).canceled, true);
  const directory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mfr-selection-test-'));
  const valid = path.join(directory, 'a.txt');
  fs.writeFileSync(valid, 'hello');
  try {
    const desktop = desktopFileHandlers({ picker: async () => ({ canceled: false, filePaths: [valid, path.join(directory, 'missing.pdf')] }) });
    const result = await desktop.handlers.get('open-local-files')({});
    assert.equal(result.files.length, 1);
    assert.equal(result.skipped, 1);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('desktop library merges local files before sorting and pagination and remains readable offline', async () => {
  const file = (name, url) => ({ id: name, name, url, metadata: { size: '1 KB', updated: '2026-01-01', contentType: 'text/plain' } });
  const cloud = [file('b.txt', 'https://example.com/b.txt'), file('a.txt', 'mfr-local://localhost/a.txt')];
  let offline = false;
  const browser = browserModules({ getAllFiles: async () => {
    if (offline) throw new Error('offline');
    return { files: cloud, pagination: { totalPages: 1 } };
  }});
  browser.window.electronAPI = {};
  const local = browser.load('apps/web/utils/localLibrary.ts');
  browser.localStorage.setItem('token', tokenFor('a'));
  await local.saveLocalFileToLibrary({ name: 'a.txt', url: 'mfr-local:///a.txt', contentType: 'text/plain' }, false);
  await local.saveLocalFileToLibrary({ name: 'c.txt', url: 'mfr-local:///c.txt', contentType: 'text/plain' }, false);
  const { loadLibraryPage } = browser.load('apps/web/services/library.ts');
  const query = { page: 1, limit: 2, sortBy: 'name', order: 'asc' };
  const result = await loadLibraryPage(tokenFor('a'), query);
  assert.deepEqual(plain(result.files.map(file => file.name)), ['a.txt', 'b.txt']);
  assert.equal(result.pagination.totalPages, 2);
  assert.equal((await loadLibraryPage(tokenFor('a'), { ...query, page: 2 })).files[0].name, 'c.txt');
  offline = true;
  const fallback = await loadLibraryPage(tokenFor('a'), query);
  assert.deepEqual(plain(fallback.files.map(file => file.name)), ['a.txt', 'c.txt']);
  assert.match(fallback.warning, /Cloud files are unavailable/);
  local.removeLocalLibraryFile('mfr-local:///a.txt');
  local.removeLocalLibraryFile('mfr-local:///c.txt');
  const empty = await loadLibraryPage(tokenFor('a'), { ...query, page: 2 });
  assert.deepEqual(plain(empty.files), []);
  assert.equal(empty.pagination.currentPage, 1);
  assert.equal(empty.pagination.totalPages, 1);
  assert.match(empty.warning, /Cloud files are unavailable/);
});

test('web library loading still reports backend failures', async () => {
  const browser = browserModules({ getAllFiles: async () => { throw new Error('Backend offline'); } });
  browser.localStorage.setItem('token', tokenFor('a'));
  const { loadLibraryPage } = browser.load('apps/web/services/library.ts');
  await assert.rejects(loadLibraryPage(tokenFor('a'), { page: 1, limit: 24 }), /Backend offline/);
});

test('library normalizes cloud URLs without local files and sorts missing dates cleanly', async () => {
  const cloud = [
    { id: '1', name: 'a.pdf', url: 'local:///a.pdf', metadata: { size: '1 KB', updated: '2026-01-01', contentType: 'application/pdf' } },
    { id: '2', name: 'bad.txt', url: 'mfr-local:///bad.txt', metadata: { size: '1 KB', updated: 'not-a-date', contentType: 'text/plain' } },
  ];
  const browser = browserModules({
    getAllFiles: async () => ({ files: cloud, pagination: { totalPages: 1, currentPage: 1 } }),
  });
  const { loadLibraryPage } = browser.load('apps/web/services/library.ts');
  const cloudOnly = await loadLibraryPage(tokenFor('a'), { page: 1, limit: 24 });
  assert.equal(cloudOnly.files[0].url, 'mfr-local://localhost/a.pdf');

  browser.window.electronAPI = {};
  const local = browser.load('apps/web/utils/localLibrary.ts');
  browser.localStorage.setItem('token', tokenFor('a'));
  await local.saveLocalFileToLibrary({ name: 'c.txt', url: 'mfr-local:///c.txt', contentType: 'text/plain' }, false);
  const merged = await loadLibraryPage(tokenFor('a'), { page: 1, limit: 24, sortBy: 'createdAt', order: 'desc' });
  assert.deepEqual(plain(merged.files.map(f => f.name)), ['c.txt', 'a.pdf', 'bad.txt']);
});

test('offline file deletions and renames apply locally and replay when the backend returns', async () => {
  let online = false;
  const deletes = [];
  const updates = [];
  const api = {
    deleteFile: async (_token, id) => { if (!online) throw new Error('Backend offline'); deletes.push(id); },
    updateFile: async (_token, id, changes) => { if (!online) throw new Error('Backend offline'); updates.push({ id, changes }); },
  };
  const browser = browserModules(api, { console: { ...console, warn() {} } });
  const token = tokenFor('a');
  browser.localStorage.setItem('token', token);
  const queue = browser.load('apps/web/utils/pendingFileMutations.ts');
  const local = browser.load('apps/web/utils/localLibrary.ts');

  assert.equal(await queue.syncFileDeletion(token, 'srv-delete', 'mfr-local:///delete.pdf'), false);
  assert.equal(await queue.syncFileUpdate(token, 'srv-rename', 'mfr-local:///rename.pdf', { fileName: 'renamed.pdf' }), false);

  const files = [
    { id: 'srv-delete', name: 'delete.pdf', url: 'mfr-local:///delete.pdf' },
    { id: 'srv-rename', name: 'rename.pdf', url: 'mfr-local:///rename.pdf' },
  ];
  assert.deepEqual(plain(queue.applyPendingFileChanges(files)), [
    { id: 'srv-rename', name: 'renamed.pdf', url: 'mfr-local:///rename.pdf' },
  ]);

  // Re-saving a file cancels its queued deletion before it reaches the backend.
  await local.saveLocalFileToLibrary({ name: 'keep.pdf', url: 'mfr-local:///keep.pdf', contentType: 'application/pdf' }, false);
  queue.queueFileDeletion('srv-keep', 'mfr-local:///keep.pdf');
  await local.saveLocalFileToLibrary({ name: 'keep.pdf', url: 'mfr-local:///keep.pdf', contentType: 'application/pdf' }, false);
  assert.equal(queue.getPendingFileMutations().some(item => item.fileId === 'srv-keep'), false);

  online = true;
  await new Promise(resolve => setImmediate(resolve));
  await queue.syncPendingFileMutations(token);
  assert.deepEqual(plain(deletes), ['srv-delete']);
  assert.deepEqual(plain(updates), [{ id: 'srv-rename', changes: { fileName: 'renamed.pdf' } }]);
  assert.deepEqual(plain(queue.getPendingFileMutations()), []);
  local.removeLocalLibraryFile('mfr-local:///keep.pdf');
});

test('file mutations the backend rejects permanently are dropped instead of retried', async () => {
  let calls = 0;
  let failure = () => Object.assign(new Error('Backend unavailable'), { status: 503 });
  const browser = browserModules({
    deleteFile: async () => { calls++; throw failure(); },
    updateFile: async () => { calls++; throw failure(); },
  }, { console: { ...console, warn() {} } });
  const token = tokenFor('a');
  browser.localStorage.setItem('token', token);
  const queue = browser.load('apps/web/utils/pendingFileMutations.ts');

  assert.equal(await queue.syncFileDeletion(token, 'srv-1', 'mfr-local:///a.pdf'), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.getPendingFileMutations().length, 1);

  failure = () => Object.assign(new Error('Not found'), { status: 404 });
  calls = 0;
  await queue.syncPendingFileMutations(token);
  assert.equal(calls, 1);
  assert.deepEqual(plain(queue.getPendingFileMutations()), []);

  assert.equal(await queue.syncFileDeletion(token, 'srv-2', 'mfr-local:///b.pdf'), true);
  assert.deepEqual(plain(queue.getPendingFileMutations()), []);
});

test('desktop library applies pending offline deletions and renames', async () => {
  const file = (id, name, url) => ({ id, name, url, metadata: { size: '1 KB', updated: '2026-01-01', contentType: 'text/plain' } });
  const cloud = [file('srv-1', 'a.txt', 'mfr-local:///a.txt'), file('srv-2', 'b.txt', 'mfr-local:///b.txt')];
  const browser = browserModules({
    getAllFiles: async () => ({ files: cloud, pagination: { totalPages: 1, currentPage: 1 } }),
  });
  browser.window.electronAPI = {};
  const token = tokenFor('a');
  browser.localStorage.setItem('token', token);
  const queue = browser.load('apps/web/utils/pendingFileMutations.ts');
  queue.queueFileDeletion('srv-1', 'mfr-local:///a.txt');
  queue.queueFileUpdate('srv-2', 'mfr-local:///b.txt', { fileName: 'b-renamed.txt' });
  const { loadLibraryPage } = browser.load('apps/web/services/library.ts');
  const result = await loadLibraryPage(token, { page: 1, limit: 24, sortBy: 'name', order: 'asc' });
  assert.deepEqual(plain(result.files.map(item => item.name)), ['b-renamed.txt']);
  assert.equal(result.pagination.totalPages, 1);
});
