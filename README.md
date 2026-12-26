# Multi-File-Reader  
*A unified platform to read and manage multiple file types in one place.*

## Overview
Modern users work with a variety of file types — PDF, EPUB, TXT, and more.  
Each format requires a different application to read, manage, or edit, which increases **RAM usage**, **storage consumption**, and complicates the user workflow.  

**Multi-File-Reader** solves this by allowing users to view and manage multiple file types inside a **single unified interface**, powered by distinctive file readers for each file format.  

---

## Problem Statement
- Different file types require different apps to open (PDF apps, EPUB apps, text editors).  
- These apps consume resources and make file management inconvenient.  
- There is no centralized solution to read, organize, and manage files of multiple formats.  

**This project creates a unified, efficient, modern file-reading platform.**  

---

## System Architecture

### High-Level Architecture

Multi-File-Reader is **local-first**. The desktop app is the primary product: it opens PDF, EPUB, TXT, and Markdown documents straight from disk and reads them without a server, an account, or an upload. The Express backend is optional; it adds accounts, a synced library, and cross-device bookmarks, and the desktop app keeps working when it is unreachable.

```
Desktop app (Electron)
├── main process   native file dialogs, mfr-local:// document protocol, IPC
├── preload        limited window.electronAPI bridge
└── renderer       the Next.js web app, bundled and served on 127.0.0.1:17767
    ├── local library .... localStorage, scoped per account
    ├── reading progress . localStorage, synced to the API when signed in
    └── api-request IPC .. backend calls made from the main process

Web app (browser)
├── files from disk .... IndexedDB, plus blob URLs rebuilt each page load
└── fetch .............. backend calls made directly

Both talk to the optional Express API (JWT auth, Google sign-in, library
metadata, bookmarks) which stores its rows in PostgreSQL.
```

### Stack Breakdown  
- **Desktop:** Electron 44 wrapping the same Next.js interface, with native file access through a custom `mfr-local://` protocol  
- **Frontend:** Next.js 16 (React 19) with TailwindCSS v4  
- **Backend (optional):** Node.js + Express 5  
- **Database:** PostgreSQL (via Prisma), hosted on Neon  
- **Authentication:** JWT-based login & signup, plus Google sign-in  
- **Document storage:** none — documents are read from wherever they already are  
- **Hosting:**  
  - Web companion → Vercel  
  - Backend → Vercel  
  - Database → Neon.Tech  
  - Desktop → GitHub Releases (unsigned macOS build) or build from source

---

## Key Features

### Local-first reading
- Open local files in the desktop app without uploading
- Read PDF, EPUB, TXT, and Markdown files in the integrated readers
- Browser-local reading: pick a file in the web app and it stays in the browser (IndexedDB), never uploaded
- Multiple reader tabs, each with its own reading position and view preferences

### Authentication & Authorization
- User registration & login  
- JWT-secured session handling, and optional Google sign-in  
- Accounts are optional: local reading works signed out, and no hosting service holds copies of your documents

### File Management (CRUD)
- Open local files and whole folders (desktop) without uploading
- Read files within integrated readers  
- Rename or relink a document when it moves on disk  
- Remove a document from the library — this never deletes the file on disk

### User Interface Features
- Homepage, Files page, Add files page, Bookmarks page, Auth pages  
- Integrated **pagination** for long documents  
- **Search** for specific files  
- **Sort** files by name or date  
- **Filter** files by type (PDF, EPUB, TXT, etc.)  
- In-document search, themes, and single-page / two-page / continuous layouts

### Hosting
- The web companion and backend are deployed on Vercel  
- The desktop app runs entirely on the local machine

---

## Tech Stack

| Layer | Technologies |
|-------|--------------|
| **Desktop** | Electron |
| **Frontend** | Next.js, React, TypeScript, TailwindCSS |
| **Backend** | Node.js, Express.js |
| **Database** | PostgreSQL (Prisma) |
| **Authentication** | JWT / Google Sign-In |
| **Hosting** | Vercel (web + backend), local install (desktop) |

---

## API Overview

All routes below are served by the optional backend in `apps/server`. Local reading needs none of them.

| Endpoint | Method | Description | Access |
|---------|--------|-------------|--------|
| `/api/auth/signup` | POST | Register new user | Public |
| `/api/auth/login` | POST | Authenticate user | Public |
| `/api/auth/google` | POST | Verify a Google sign-in token | Public |
| `/api/auth/logout` | POST | Clear the session cookie | Public |
| `/files` | GET | List the user’s library (search, filter, sort, paginate) | Authenticated |
| `/files/:id` | PATCH | Rename a file or relink its local path | Authenticated |
| `/files/:filename` | DELETE | Remove a file entry from the library | Authenticated |
| `/files/local` | POST | Register a local document’s metadata | Authenticated |
| `/api/bookmarks/all` | GET | List the user’s bookmarks | Authenticated |
| `/api/bookmarks` | GET, POST, DELETE | Read, save, or delete a bookmark | Authenticated |

There is no upload endpoint and no document streaming endpoint: documents are read from disk by the desktop app, or from browser storage in the web app, and never pass through the server.

---

## Memory Benchmark (macOS arm64)

Measured with the same PDF, EPUB, and TXT files open simultaneously (`top -l 1 -stats pid,mem,command`, December 1, 2026):

| Setup | Total Memory | Notes |
| --- | --- | --- |
| **MultiReader (Packaged Electron + Next.js)** | **~418 MB** | 5 processes (Main 69 MB, Renderer 162 MB, GPU 136 MB, Web Server 43 MB, Network 8.2 MB) |
| **Native macOS Apps (Books + Preview + TextEdit)** | **585 MB** | Books 374 MB (+10 MB thumbnailer), Preview 161 MB, TextEdit 40 MB |
| **Google Chrome (3 Separate Tabs)** | **~707 MB** | 3 tab renderer processes only (549 MB + 143 MB + 15 MB, excluding main/GPU) |

> **Note:** On macOS, consolidating all 3 formats into MultiReader used ~29% less RAM than opening the same files across Apple Books, Preview, and TextEdit, and ~41% less than 3 separate Chrome tabs. Results are specific to this macOS test; lightweight Windows native viewers (such as Notepad or SumatraPDF) have lower baseline footprints than Chromium/Electron.

### Reproduce the benchmark

Run on macOS with the same PDF, EPUB, and TXT files open in each setup. The script samples resident memory once a second for 10 seconds and reports the median and peak per process:

```sh
npm run benchmark:memory -- --preset multireader --wait
npm run benchmark:memory -- --preset native --wait
npm run benchmark:memory -- --preset chrome --wait
```

`--wait` pauses until you press Enter, so open the files in each app first. Use `--match <regex>` to measure a development Electron build or other processes, and `--samples` / `--interval` to change the sampling window. Values are per-process resident memory (RSS), so shared memory is counted in each process, like `top` snapshots.

---

## Planned features

**Google Drive import — coming soon.** The UI shows a disabled preview of this feature; it does not authorize or read Drive files yet. The step-by-step local-first/Google Drive refactor plan lives in `docs/DEVELOPMENT_PLAN.md`.

**Browser-local reading is available now.** Open PDF, EPUB, TXT, and Markdown files in the browser without uploading them to a server.

### Other unscheduled ideas
- AI-powered text summarization for files  
- Notes & bookmarking inside readers  
- Sharing & collaboration features  
- Markdown in the desktop file dialogs (Markdown already reads in the browser; the Electron **Open local files** / **Open folder** pickers still list only PDF, EPUB, and TXT)
- Support for audio and HTML formats  

---

## Installation & Setup

Install dependencies from the repository root with `npm install` (npm workspaces share the root lockfile). Then pick a mode:

**Read local files (no backend, no account).** Build and open the desktop app — see [Build the desktop application](#build-the-desktop-application) — then use **Open local files** or **Open folder** on the Add files page. Nothing else needs to be configured, and the app keeps working offline.

**Develop with the web app.** Copy `apps/web/.env.example` to `apps/web/.env.local`. Run `npm run web` for the web app alone, or `npm run dev` to start the backend and web app together. The web companion can open files from this computer without a backend; signing in and syncing a library needs one.

**Run the optional backend.** Copy `apps/server/.env.example` to `apps/server/.env` and fill in `DATABASE_URL` and `JWT_SECRET`. `JWT_SECRET` is mandatory — the server refuses to start without it or with the old `Rover` default. Add `GOOGLE_CLIENT_ID` (plus `NEXT_PUBLIC_GOOGLE_CLIENT_ID` in the web app) only if you want Google sign-in. No storage credentials are needed: the backend has no upload or document-streaming feature.

Run `npm run electron` to start the backend, frontend, and desktop app together. The launcher reuses healthy servers already running on the configured ports and starts missing servers. It reports an unhealthy server or an existing project server on a different port instead of starting a duplicate. Quitting Electron stops only servers started by that launcher. Use `npm run start:electron` to open only the desktop window. Electron waits for the frontend during startup and displays a Retry button if it cannot connect.

The desktop entry points remain `apps/electron/main.js` and `apps/electron/preload.js`. By default they connect to the frontend on port 3000 and the backend on port 2007. To use different ports or hosted servers:

```bash
ELECTRON_FRONTEND_URL=https://your-frontend.example \
ELECTRON_BACKEND_URL=https://your-backend.example \
npm run start:electron
```

Set `NEXT_PUBLIC_BACKEND_URL` for browser builds. Electron also uses it as a fallback when `ELECTRON_BACKEND_URL` is unset. These variables must be exported to the desktop process; Next.js's `.env.local` does not configure Electron automatically. The desktop window loads the configured web app, so that server must remain available when you point Electron at one.

For local Electron development, copy `apps/electron/.env.local.example` to
`apps/electron/.env.local`. For a packaged build, copy
`apps/electron/.env.production.example` to `apps/electron/.env.production`.
That file holds a single public value, the backend URL the packaged app talks to. Database, JWT, and OAuth secrets belong in the server deployment and must never be added there.

## Build the desktop application

Build on the operating system where you plan to run the app. Install Git and Node.js 22 first, then clone the repository and install its dependencies:

```sh
git clone https://github.com/Akshith17323/Multi-File-Reader.git
cd Multi-File-Reader
npm ci
```

### Build for macOS

From the repository root on a Mac:

```sh
npm run build -- --mac
```

When the build finishes, open the `.dmg` in `release/`, drag **MultiReader** to **Applications**, and launch it there. This local build is unsigned; a public macOS installer requires signing and notarization.

### Build for Windows

From the repository root on Windows:

```powershell
npm run build -- --win
```

The configured NSIS target writes a setup `.exe` to `release/` if the build succeeds. This is a build-from-source option; no Windows installer is published yet.

### Packaging and website links

Use `npm run package:electron` to produce only the unpacked application or `npm run build:web` for the web application alone. `npm start` opens Electron with the configured development servers already running.

The packaged application includes the production Next.js reader and starts it on `127.0.0.1:17767`. You do not need to start development servers to read local documents. The stable address preserves local library entries and bookmarks between launches.

The website links **Download for macOS** to `https://github.com/Akshith17323/Multi-File-Reader/releases/latest/download/MultiReader-mac-arm64.dmg`. GitHub redirects that address to the newest release that is not a pre-release, so the link never needs a version in it. The `Release Desktop App` workflow (`.github/workflows/release.yml`) publishes each installer twice: once as `MultiReader-<version>-mac-arm64.dmg` and once as `MultiReader-mac-arm64.dmg`, which is the name the website uses. Until a non-pre-release exists, that link returns 404; the *test build* input creates a pre-release, which the link ignores. Set `NEXT_PUBLIC_DESKTOP_RELEASES_URL` to point the button somewhere else, and `NEXT_PUBLIC_DESKTOP_APP_URL` to override the general **Desktop app setup** link.

### File sources and cloud upload retirement

Hosted cloud uploads have been retired to remove the extra upload step and avoid duplicate copies of documents. MultiReader is a reader, not a file-hosting service. Use the desktop app's **Open local files** or **Open folder** actions to read PDF, EPUB, and TXT documents without uploading or signing in.

Google Drive import is planned so users can read documents where they already keep them, without copying them to application-owned storage. It is not implemented yet.

The hosted upload endpoint, browser upload form, native upload actions, Google Cloud Storage client, and document streaming proxy have all been removed. `/add` is the **Add files** page for local files and folders, and `/fileupload` redirects to it so existing links keep working. Removing these features did not delete storage objects or saved bookmarks; a document whose URL is no longer local shows a "hosted cloud document unavailable" notice instead of a dead reader.

`NEXT_PUBLIC_CLOUD_STORAGE_ENABLED` is no longer read by application code. Hosted-document checks are now driven by the document's URL, so the old flag cannot re-enable uploads or activate the upcoming Drive import.

Cloud features use `https://multi-file-reader-server.vercel.app` by default. To package the app for another backend, set its public address during the build:

```bash
ELECTRON_BACKEND_URL=https://your-backend.example npm run build
```

The backend service and its database credentials are not bundled.
