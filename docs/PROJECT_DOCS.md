# Multi-File Reader — Project Study Guide

This guide was reconstructed from the current source on 24 October 2026 and refreshed on 17 December 2026. The original local document could not be recovered; this is a replacement for studying the project.

## 1. What the application does

Multi-File Reader provides a shared library and reading interface for PDF, EPUB, TXT, and Markdown documents. It is **local-first**: the Electron desktop app opens files and folders directly from the computer and needs no server, account, or upload to read them. The browser application is a web companion that can also open files locally (their bytes stay in IndexedDB) and, when signed in, share a library and bookmarks through the optional backend. Multiple reader tabs share navigation controls while retaining separate reading positions and display preferences.

The main responsibilities are split across three npm workspaces:

| Workspace | Responsibility | Starting point |
| --- | --- | --- |
| `apps/web` | Next.js pages, React readers, library, and bookmarks | `app/layout.tsx`, `app/reader/page.tsx` |
| `apps/server` | Optional Express API: authentication, library metadata, bookmarks | `src/server.js`, `src/app.js` |
| `apps/electron` | Desktop window, native files, and IPC | `main.js`, `preload.js` |

## 2. How to run it

Install dependencies from the repository root with `npm install`. npm workspaces share the root `package-lock.json`.

Configuration is optional, because local reading needs no backend. To enable accounts and synced bookmarks, copy `apps/server/.env.example` to `apps/server/.env` and set `DATABASE_URL` and `JWT_SECRET`. The backend refuses to start without `JWT_SECRET`, or with the old `Rover` default. `GOOGLE_CLIENT_ID` (with `NEXT_PUBLIC_GOOGLE_CLIENT_ID` in `apps/web/.env.local`) is only needed for Google sign-in. No storage or bucket configuration exists: there is no upload or document-streaming feature to configure.

| Command from the repository root | Purpose |
| --- | --- |
| `npm run dev` | Start the backend and web development server |
| `npm run electron` | Start or reuse servers, then open Electron |
| `npm run start:electron` | Open Electron using servers that are already running |
| `npm run build:web` | Create the production web build on its own |
| `npm run build:reader` | Build only the web app the desktop shell bundles |
| `npm run build` | Build the desktop app: bundled reader, then electron-builder installers |
| `npm run package:electron` | Build the unpacked desktop app without an installer |
| `npm run lint` | Check web source using the root ESLint configuration |
| `npm test` | Run the repository regression tests |

The default frontend address is `http://localhost:3000`; the backend defaults to `http://localhost:2007`. `NEXT_PUBLIC_BACKEND_URL` configures browser API requests. Electron accepts `ELECTRON_FRONTEND_URL` and `ELECTRON_BACKEND_URL` from its process environment. The web application's `.env.local` does not automatically configure the Electron process.

## 3. Follow a reader request through the code

1. The library or file picker creates a reader URL describing the selected files.
2. `utils/readerSession.ts` parses that URL and stores the reader session.
3. `app/reader/page.tsx` owns the tabs, active reader, navigation, and view options.
4. `components/UnifiedReaderLayout.tsx` renders the common header, tabs, and controls.
5. `components/readers/ReaderFactory.tsx` selects an adapter for the document type.
6. The adapter renders the document and translates navigation into the shared reader interface.
7. Location changes are saved through `utils/localBookmarks.ts` and, when authenticated, the bookmark API.

Study `components/readers/types.ts` to understand this interface. `ReaderHandle` supplies actions such as `next`, `prev`, and format-specific jumps. `ReaderLocationState` contains the current page or EPUB CFI, progress, and boundary information. Reader status is `loading`, `ready`, or `error`.

## 4. How each document format works

### PDF

`PDFReaderAdapter.tsx` translates shared controls into PDF page numbers and passes options to `PDFRenderer.tsx`. React-PDF and its matching PDF.js worker load and render the document.

Single-page, two-page, and continuous modes reuse the document. Continuous mode uses page placeholders and an intersection observer to mount canvases near the viewport. `RetainedReaderSurface.tsx` preserves the visible canvas pixels during layout changes until the requested pages have rendered. The saved location is a page number.

### EPUB

`EPUBReaderAdapter.tsx` connects the shared reader controls to `EPUBRenderer.tsx`. EPUB.js opens the archive and displays chapter content in iframes. `utils/epubReader.ts` handles chapter display, progress, theme styling, and lazy asset replacement.

Paginated and continuous renditions are cached for the opened book. Single-page and two-page changes reflow the paginated rendition. A cached view can be prepared before switching visibility. EPUB reading positions use a CFI, which describes a location in the book independently of the displayed page count.

### Plain text and Markdown

`TextReaderAdapter.tsx` decodes the file using `utils/textReader.ts` and displays lines with React Virtual. Virtualization keeps a large document from creating a DOM element for every line at once. The reader preserves line-based progress when the font size or viewport changes.

Markdown files use this same adapter: `utils/fileUrls.ts` maps `.md`/`.markdown` (and `text/markdown`) to `md`, and `ReaderFactory.tsx` routes `md`, `markdown`, and a set of code extensions to the text reader. In the browser, the picker accepts `.pdf`, `.epub`, `.txt`, and `.md`. The Electron **Open local files** and **Open folder** dialogs still offer only `pdf`, `epub`, and `txt`, because `apps/server/src/utils/fileTypes.js` defines those three types — so on the desktop app Markdown has to be opened through the browser companion for now.

## 5. Browser requests and desktop requests

`services/apiClient.ts` exposes the same API methods to both environments. In a browser it uses HTTP `fetch`. In Electron it invokes the `api-request` IPC channel; `services/ApiProxyService.js` performs the backend request from the main process.

Electron has separate JavaScript contexts:

- **Main process:** Creates the window, validates IPC senders, handles native actions, and registers the local document protocol.
- **Preload:** Exposes a limited `window.electronAPI` through `contextBridge`.
- **Renderer:** Runs the React web application and calls the exposed methods.

`invoke` pairs with `ipcMain.handle` for a request and reply. `send` pairs with `ipcMain.on` for an action without a reply. Main-process notifications use `webContents.send`; preload subscriptions return cleanup functions.

Local documents are read through the `mfr-local` protocol. `adapters/FileHandlerAdapter.js` handles file selection, folders, file availability, and relinking. Local library entries refer to the original disk files; deleting an entry is distinct from deleting its underlying document.

The packaged app has no development servers: `services/PackagedWebServer.js` starts the bundled Next.js server on `127.0.0.1:17767`, and the window loads that address so saved library entries and bookmarks keep matching between launches. In development, `services/DevLauncher.js` starts or reuses the backend and web servers and passes their addresses to the Electron process.

## 6. Backend routes

`src/app.js` configures CORS, JSON parsing, routes, and the final error handler. Protected handlers use `src/middleware/authMiddleware.js` to verify JWTs.

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/auth/signup` | POST | Create an account |
| `/api/auth/login` | POST | Sign in with a password |
| `/api/auth/google` | POST | Verify Google sign-in (needs `GOOGLE_CLIENT_ID`, else `503`) |
| `/api/auth/logout` | POST | Sign out |
| `/files` | GET | List, search, filter, sort, and paginate the user's library |
| `/files/:id` | PATCH | Rename a file, or relink a local file's path |
| `/files/:filename` | DELETE | Delete the user's file entry (matches an id or a filename) |
| `/files/local` | POST | Register metadata for a local document |
| `/api/bookmarks/all` | GET | List the user's bookmarks |
| `/api/bookmarks` | GET, POST, DELETE | Read, save, or delete a bookmark |

The server has no upload endpoint, no document streaming endpoint, and no storage credentials. Google Cloud Storage support was removed: `src/gcs.js`, the document proxy, and the upload modules no longer exist, and `@google-cloud/storage` is no longer a dependency. `PATCH /files/:id` only relinks a file that already has `source: "LOCAL"`; a non-local URL is rejected with `400`.

A document saved before the removal keeps its old URL. `utils/fileUrls.ts` classifies such a URL with `isLegacyCloudUrl`, and the files, bookmarks, and reader pages show the shared "hosted cloud document unavailable" notice from `config/serviceStatus.ts` instead of attempting to load it. Legacy rows are not deleted.

## 7. Database and saved state

Prisma describes PostgreSQL tables in `apps/server/prisma/schema.prisma`:

- **User:** Identity, password or authentication-provider information, and relationships to files and bookmarks.
- **File:** Owner, filename, document type, size, source, and location fields (`fileUrl` for local paths or Drive references, `localId` for browser files, `driveId` for Drive). `source` defaults to `"LOCAL"`; the other values are `"GOOGLE_DRIVE"` and `"ONEDRIVE"`.
- **Bookmark:** Owner, document URL, reading progress, optional PDF page or EPUB CFI, and timestamps.

Bookmarks are unique per user and document URL. The optional relationship to a file allows a bookmark to retain its location information independently of a file row. Schema changes are recorded in `prisma/migrations`; previous migrations are part of the database upgrade history.

The frontend also stores sessions, local library entries, bookmarks, and annotations in browser storage. `utils/storageScope.ts` scopes local records by account. Bookmark utilities coordinate local progress with remote saves so that a delayed response does not overwrite newer reading progress. `utils/pendingFileMutations.ts` queues file deletions and renames that the backend has not accepted yet, so the library stays usable while offline.

## 8. Suggested study order

Read `package.json` first to understand the entry points, then follow `app/reader/page.tsx` into the reader factory and one adapter. Trace an API request through `apiClient.ts`, the Express router, its handler, and Prisma. Finally, follow a desktop action from React through `preload.js` into `main.js` or the file adapter.

For the product direction, read `docs/DEVELOPMENT_PLAN.md`, which is the local-first and Google Drive refactor plan. It is a plan, not a description of shipped behavior, so compare it with the current source when deciding what exists.

This guide and `docs/DEVELOPMENT_PLAN.md` are tracked in Git. The local reference files that earlier versions of this guide pointed at (`ELECTRON_REFERENCE.local.md`, `EXPECTED_FEATURES.md`) are not in the repository, and `*.local.md` is git-ignored, so treat the source as the authority for anything they used to cover.
