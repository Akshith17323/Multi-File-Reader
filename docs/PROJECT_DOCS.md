# Multi-File Reader — Project Study Guide

This guide was reconstructed from the current source on 24 October 2026. The original local document could not be recovered; this is a replacement for studying the project.

## 1. What the application does

Multi-File Reader provides a shared library and reading interface for PDF, EPUB, and plain-text documents. The browser application provides the web companion interface. Electron adds local-first access to documents and folders directly on the computer. Multiple reader tabs share navigation controls while retaining separate reading positions and display preferences.

The main responsibilities are split across three npm workspaces:

| Workspace | Responsibility | Starting point |
| --- | --- | --- |
| `apps/web` | Next.js pages, React readers, library, and bookmarks | `app/layout.tsx`, `app/reader/page.tsx` |
| `apps/server` | Express API, authentication, database, and cloud storage | `src/server.js`, `src/app.js` |
| `apps/electron` | Desktop window, native files, and IPC | `main.js`, `preload.js` |

## 2. How to run it

Install dependencies from the repository root with `npm install`. npm workspaces share the root `package-lock.json`.

Configure `apps/server/.env` and `apps/web/.env.local` using their `.env.example` files. The backend needs a PostgreSQL connection and JWT secret. Cloud documents require working Google Cloud Storage credentials and a bucket. Google login also needs the appropriate OAuth client configuration.

| Command from the repository root | Purpose |
| --- | --- |
| `npm run dev` | Start the backend and web development server |
| `npm run electron` | Start or reuse servers, then open Electron |
| `npm run start:electron` | Open Electron using servers that are already running |
| `npm run build` | Create the production web build |
| `npm run lint` | Check web source using the root ESLint configuration |
| `npm test` | Run the remaining repository regression tests |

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

### Plain text

`TextReaderAdapter.tsx` decodes the file using `utils/textReader.ts` and displays lines with React Virtual. Virtualization keeps a large document from creating a DOM element for every line at once. The reader preserves line-based progress when the font size or viewport changes.

## 5. Browser requests and desktop requests

`services/apiClient.ts` exposes the same API methods to both environments. In a browser it uses HTTP `fetch`. In Electron it invokes the `api-request` IPC channel; `services/ApiProxyService.js` performs the backend request from the main process.

Electron has separate JavaScript contexts:

- **Main process:** Creates the window, validates IPC senders, handles native actions, and registers the local document protocol.
- **Preload:** Exposes a limited `window.electronAPI` through `contextBridge`.
- **Renderer:** Runs the React web application and calls the exposed methods.

`invoke` pairs with `ipcMain.handle` for a request and reply. `send` pairs with `ipcMain.on` for an action without a reply. Main-process notifications use `webContents.send`; preload subscriptions return cleanup functions.

Local documents are read through the `mfr-local` protocol. `adapters/FileHandlerAdapter.js` handles file selection, folders, file availability, and relinking. Local library entries refer to the original disk files; deleting an entry is distinct from deleting its underlying document.

For the original Electron notes, also read `ELECTRON_REFERENCE.local.md`.

## 6. Backend routes and storage

`src/app.js` configures CORS, JSON parsing, routes, and the final error handler. Protected handlers use `src/middleware/authMiddleware.js` to verify JWTs.

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/auth/signup` | POST | Create an account |
| `/api/auth/login` | POST | Sign in with a password |
| `/api/auth/google` | POST | Verify Google sign-in |
| `/api/auth/logout` | POST | Sign out |
| `/files` | GET | List, filter, sort, and paginate the user's library |
| `/files/:id` | PATCH | Update file metadata |
| `/files/:filename` | DELETE | Delete the user's file entry |
| `/files/local` | POST | Register a local document |
| `/localUpload`, `/driveUpload` | POST | Register local or drive source metadata |
| `/api/bookmarks/all` | GET | List the user's bookmarks |
| `/api/bookmarks` | GET, POST, DELETE | Read, save, or delete a bookmark |
| `/proxy?url=...` | GET, HEAD | Stream an object from the configured storage bucket |

The server no longer exposes an endpoint that parses or stores hosted uploads. `src/gcs.js` is retained for legacy document reads and deletion; the document proxy validates bucket URLs and supports byte-range responses.

Cloud failures and renderer failures have different causes. A missing object can produce a `404`; disabled storage billing produces a `503`. A rendering fix cannot restore access to a cloud project with a closed billing account.

## 7. Database and saved state

Prisma describes PostgreSQL tables in `apps/server/prisma/schema.prisma`:

- **User:** Identity, password or authentication-provider information, and relationships to files and bookmarks.
- **File:** Owner, filename, document type, size, source, and cloud/local/drive location fields.
- **Bookmark:** Owner, document URL, reading progress, optional PDF page or EPUB CFI, and timestamps.

Bookmarks are unique per user and document URL. The optional relationship to a file allows a bookmark to retain its location information independently of a file row. Schema changes are recorded in `prisma/migrations`; previous migrations are part of the database upgrade history.

The frontend also stores sessions, local library entries, bookmarks, and annotations in browser storage. `utils/storageScope.ts` scopes local records by account. Bookmark utilities coordinate local progress with remote saves so that a delayed response does not overwrite newer reading progress.

## 8. Suggested study order

Read `package.json` first to understand the entry points, then follow `app/reader/page.tsx` into the reader factory and one adapter. Trace an API request through `apiClient.ts`, the Express router, its handler, and Prisma. Finally, follow a desktop action from React through `preload.js` into `main.js` or the file adapter.

Use `EXPECTED_FEATURES.md` as the product roadmap. It is a separate study reference; its feature descriptions should be compared with current source when deciding what is implemented.

These three study files belong on your computer and are excluded from Git. They should be preserved during future temporary-file cleanup.
