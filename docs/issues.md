# Comprehensive Codebase Issues & Refactoring Backlog

Last reviewed: 2026-12-08

This document provides an exhaustive inventory of all existing issues, architectural discrepancies, legacy cloud upload dead code, security vulnerabilities, and refactoring tasks to transition **Multi-File-Reader** to the new **Local-First Desktop Reader + Google Drive Companion** architecture. Resolved issues are archived in `docs/issues-archive.md`.

---

## 1. Security & Access Control Vulnerabilities

### ISSUE-SEC-04: Local File Existence Oracle Through Desktop IPC and Protocol
- **Severity:** Low
- **Affected Components:**
  - `apps/electron/adapters/FileHandlerAdapter.js` (`check-local-files-status`, `check-file-permission`, `mfr-local` handler)
- **Description (verified in source):** The IPC checks now report only granted files, but the `mfr-local` protocol still distinguishes missing paths from ungranted paths.
- **Remediation:** Answer `403` uniformly for paths outside the allowlist.

---

### ISSUE-SEC-05: Example JWT Secret Passes the Startup Check
- **Severity:** Medium
- **Affected Components:** `apps/server/.env.example`, `apps/server/src/auth/auth.js`, `apps/server/src/middleware/authMiddleware.js`
- **Description (verified in source):** Startup rejects a missing secret and the old default, but accepts the publicly documented sample value if a deployment copies the example unchanged.

---

## 2. Legacy Cloud Storage & Uploading Dead Code

### ISSUE-LEG-01: Removed Cloud Storage SDK Still in the Lockfile and Setup Example
- **Severity:** Medium
- **Affected Components:**
  - `package-lock.json`
  - `apps/server/.env.example` (GCP credentials block)
- **Description (verified in source):** The client module and manifest dependency are gone, but the root lockfile still lists the old dependency and the server setup example still asks for unused GCP settings.
- **Remediation:** Refresh the root lockfile and remove the unused GCP settings from the setup example.

---

### ISSUE-LEG-04: Prisma Schema Still Defaults to Legacy `"CLOUD"` Source
- **Severity:** Medium
- **Affected Components:**
  - `apps/server/prisma/schema.prisma` (lines 36–37)
- **Description:**
  ```prisma
  source       String     @default("CLOUD") // "CLOUD", "LOCAL", "GOOGLE_DRIVE", "ONEDRIVE"
  fileUrl      String?    // For Cloud (GCS/S3) files
  ```
  The schema still defaults newly created files to `"CLOUD"`, and comments reference legacy cloud storage.
- **Remediation:** Update the schema default (e.g. `@default("LOCAL")`), clean up obsolete comments, and consider creating a Prisma migration to mark legacy `"CLOUD"` documents as archived or retired.

---

## 3. UI Routing & Navigation Legacy Debt

### ISSUE-UI-01: Route `/fileupload` Name is Obsolete
- **Severity:** Low / UX
- **Affected Components:**
  - `apps/web/app/fileupload/page.tsx`
  - `apps/web/components/Navbar.tsx`
  - `apps/web/components/ReaderFilePicker.tsx`
  - `apps/web/components/DriveImportNotice.tsx`
  - `apps/web/app/reader/page.tsx`
- **Description:** The folder and route are still named `/fileupload`, even though file uploading has been eliminated. The page currently functions as the "Add Files" screen (native file/folder picker for Electron, and desktop link / Drive notice for web).
- **Remediation:** Migrate the route to `/add` or `/import` and provide a Next.js redirect from `/fileupload` to avoid breaking existing bookmarks and links.

---

## 4. Google Drive Integration (The "New Project" Feature Gap)

### ISSUE-DRV-01: Google Drive Import Button is Disabled and Non-Functional
- **Severity:** High (Core product direction)
- **Affected Components:**
  - `apps/web/app/fileupload/page.tsx` (lines 79–83)
  - `apps/web/components/DriveImportNotice.tsx`
- **Description:** The Drive import button in the UI is hardcoded as `disabled` with label `"Import from Google Drive — coming soon"`. There is no frontend user flow to authenticate with Google Drive or select files.
- **Remediation:** Integrate the Google Picker API and Google Identity Services (GIS) OAuth token client to allow selecting files from Google Drive.

---

### ISSUE-DRV-03: Reader Rejects `drive://` Scheme URLs
- **Severity:** High
- **Affected Components:**
  - `apps/web/utils/readerSession.ts`
  - `apps/web/utils/fileUrls.ts`
  - `apps/web/components/readers/ReaderFactory.tsx`
- **Description (verified in source):** Reader session validation still rejects `drive://` URLs, and there is no Drive document resolver. The legacy GCS proxy is gone.
- **Remediation:** Implement a Drive document resolver in `fileUrls.ts` or a dedicated Drive reader adapter in `ReaderFactory.tsx` that fetches file byte streams using the user's active Drive OAuth token.

---

## 5. Offline & Desktop Independence Issues

### ISSUE-OFF-01: Synced Local Files Cannot Be Managed Offline
- **Severity:** Medium
- **Affected Components:**
  - `apps/web/app/files/page.tsx` (`confirmDelete`)
  - `apps/web/app/reader/page.tsx` (`handleRelinkActiveFile`)
  - `apps/web/services/library.ts`
- **Description:** Local files that have already been synced to the Express backend (and received a server ID) require a successful backend HTTP response to delete or relink. If the user is running the Electron desktop app offline without a network connection or without the backend running, deleting or relinking fails.
- **Verification (from `BUGS.md`):** With a mocked unavailable backend, a cached local file remained in the library after deletion, and choosing its moved copy failed to update the path or reopen it.
- **Remediation:** Apply local removals and relinking immediately to local state and localStorage cache. Queue server synchronization mutations in an offline queue that replays when the backend becomes reachable.

---

### ISSUE-OFF-02: Desktop Client Coupled to Packaged Express Web Server
- **Severity:** Medium
- **Affected Components:**
  - `apps/electron/services/PackagedWebServer.js`
  - `apps/electron/services/DevLauncher.js`
  - `apps/electron/main.js`
- **Description:** The Electron desktop application runs alongside a packaged web server and expects a backend URL (`https://multi-file-reader-server.vercel.app` or `http://localhost:2007`). However, for a true local-first desktop reader, reading local files requires no backend at all.
- **Remediation:** Ensure all reader, bookmark, and file operations degrade gracefully to 100% offline local storage (`localStorage` / IndexedDB / local SQLite) when the backend is unreachable.

---

## 6. State Synchronization & Multi-Account Integrity

### ISSUE-SYNC-01: Web Account Switching Leaves Previous User's Library Visible
- **Severity:** Medium
- **Affected Components:**
  - `apps/web/app/files/page.tsx`
  - `apps/web/utils/authSession.ts`
- **Description:** When a user logs out or switches accounts in another browser tab, the active `/files` page does not clear its loaded state or cancel pending library requests. The previous user's documents remain visible until a manual page refresh.
- **Verification (from `BUGS.md`):** Signing in as another account in a second tab updated the original tab's navbar while leaving the previous account's collection visible. Signing out also left the collection visible.
- **Remediation:** Listen for `auth-changed` and storage events; clear the active document list and re-fetch or redirect immediately upon account change.

---

### ISSUE-SYNC-02: Bookmark Deletion Tombstones Permanently Suppress Newer Remote Progress
- **Severity:** Medium
- **Affected Components:**
  - `apps/web/utils/localBookmarks.ts` (`getBookmarkUnified`, `mergeBookmarks`)
- **Description:** When a bookmark is deleted, a tombstone marker is stored locally. This marker indefinitely suppresses all future remote bookmark syncs for that file URL, even if newer progress is subsequently made on another device.
- **Verification (from `BUGS.md`):** After a deletion synced, a newer synthetic remote bookmark was omitted from the bookmark list and `getBookmarkUnified` returned `null` without requesting it.
- **Remediation:** Add timestamp/version comparison to tombstone markers so that updates with `updatedAt > deletionTimestamp` can successfully synchronize.

---

## 7. Outdated Documentation & Test Suite Gaps

### ISSUE-DOC-01: Outdated Configuration Guides & Documentation
- **Severity:** Low
- **Affected Components:**
  - `README.md`
  - `docs/PROJECT_DOCS.md`
  - `apps/electron/.env.production.example`
  - `apps/server/.env.example`
- **Description:** Documentation still mentions cloud upload requirements, GCS bucket setups, and obsolete architecture diagrams.
- **Remediation:** Update documentation to highlight the Local-First Desktop + Google Drive Web Companion architecture.

---

### ISSUE-DOC-02: Test Suite Lacks Google Drive Flow Coverage
- **Severity:** Medium
- **Affected Components:**
  - `tests/workflow.test.cjs`
- **Description:** Existing tests cover the disabled Drive import UI, but not Drive URL parsing, token resolution, or reader sessions.
- **Remediation:** Add test suites covering Drive URL formats, Drive stream error handling, and Drive session lifecycles.
