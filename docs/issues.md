# Comprehensive Codebase Issues & Refactoring Backlog

Last reviewed: 2026-12-07

This document provides an exhaustive inventory of all existing issues, architectural discrepancies, legacy cloud upload dead code, security vulnerabilities, and refactoring tasks to transition **Multi-File-Reader** to the new **Local-First Desktop Reader + Google Drive Companion** architecture. Resolved issues are archived in `docs/issues-archive.md`.

---

## 1. Security & Access Control Vulnerabilities

### ISSUE-SEC-04: Local File Existence Oracle Through Desktop IPC and Protocol
- **Severity:** Low
- **Affected Components:**
  - `apps/electron/adapters/FileHandlerAdapter.js` (`check-local-files-status`, `check-file-permission`, `mfr-local` handler)
- **Description:** `check-local-files-status` and `check-file-permission` still run `stat`/`access` on any absolute path the renderer names, and the `mfr-local` handler answers `404` for a missing file before it checks the allowlist. Script running in the renderer can therefore learn whether arbitrary paths exist and are readable, though not their contents. This matters mainly for fingerprinting and for probing before a targeted attack.
- **Remediation:** Answer `403` uniformly for paths outside the allowlist, and have the check handlers report only granted files they were asked about.

---

### ISSUE-SEC-03: Document Streaming Proxy & Cloud Uploads Lack Read-Access Controls
- **Severity:** High
- **Affected Components:**
  - `apps/server/src/router/proxy.js` (`GET /proxy`)
  - `apps/server/src/upload/upload.js` (`uploadToGCS`)
  - `apps/web/utils/fileUrls.ts` (`getDocumentUrl`)
- **Description:** Cloud uploads call `makePublic()`, and the `/proxy` endpoint accepts any document URL from the storage bucket and pipes it directly to the response with zero authentication middleware and zero ownership verification (including preview and range requests). Anyone with the URL can fetch the entire file.
- **Verification (from `BUGS.md`):** An unauthenticated request to the proxy returned a synthetic document from mocked storage.
- **Impact:** Unauthorized document exfiltration.
- **Remediation:** Keep cloud objects private and require authentication and ownership authorization on proxy/stream endpoints (including preview and range requests), or decommission `/proxy` completely if cloud bucket hosting is permanently deprecated.

---

## 2. Legacy Cloud Storage & Uploading Dead Code

### ISSUE-LEG-01: Lingering Cloud Storage SDK & Configuration Files
- **Severity:** Medium
- **Affected Components:**
  - `apps/server/src/gcs.js`
  - `apps/server/package.json` (`@google-cloud/storage` dependency)
  - `apps/server/.env.example` (GCP credentials block)
  - `apps/server/src/multi-file-reader-*.json`
- **Description:** Cloud uploads were officially removed, but the Google Cloud Storage client initialization module (`gcs.js`), package dependencies, and GCP environment configuration remain active in the codebase.
- **Remediation:** Remove `@google-cloud/storage` from `apps/server/package.json` if GCS is completely deprecated; delete `apps/server/src/gcs.js` once legacy file migration/cleanup is finalized.

---

### ISSUE-LEG-02: Misleading "Upload" Module Names for Metadata Registration
- **Severity:** Low / Maintenance
- **Affected Components:**
  - `apps/server/src/upload/upload.js`
  - `apps/server/src/router/fileUpload.js`
- **Description:** The files `apps/server/src/upload/upload.js` and `apps/server/src/router/fileUpload.js` no longer handle actual file uploads. Instead, they only register metadata (`addLocalFile` and `addDriveFile`).
- **Impact:** Misleading naming causes confusion regarding where file ingestion and metadata registration live.
- **Remediation:** Rename routes and modules to reflect their actual purpose, such as `apps/server/src/routes/libraryRoutes.js` and `apps/server/src/controllers/documentController.js`.

---

### ISSUE-LEG-03: Redundant Duplicate Local File Registration Endpoints
- **Severity:** Medium
- **Affected Components:**
  - `POST /localUpload` in `apps/server/src/router/fileUpload.js` -> `apps/server/src/upload/upload.js::addLocalFile`
  - `POST /files/local` in `apps/server/src/app.js` -> `apps/server/src/files/registerLocalFile.js::registerLocalFile`
- **Description:** The backend has two separate, nearly identical endpoints for registering local document metadata into the database. They parse fields slightly differently, use different error responses, and create maintenance divergence.
- **Remediation:** Consolidate into a single canonical endpoint (e.g., `POST /api/documents/local` or `POST /files/local`) and remove `/localUpload`.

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

### ISSUE-LEG-05: Global `CLOUD_STORAGE_ENABLED` Status Flag Blocks Valid External Sources
- **Severity:** Medium
- **Affected Components:**
  - `apps/web/config/serviceStatus.ts`
  - `apps/web/app/reader/page.tsx`
  - `apps/web/app/files/page.tsx`
  - `apps/web/app/bookmarks/page.tsx`
  - `apps/web/components/FilePreview.tsx`
  - `apps/web/components/ReaderFilePicker.tsx`
- **Description:** `CLOUD_STORAGE_ENABLED` was introduced as a kill-switch when GCS billing/verification was paused. However, UI checks throughout the web application use `!CLOUD_STORAGE_ENABLED && !isLocalFileUrl(...)` to block documents. This indiscriminately blocks future Google Drive files (`drive://...`) and external blob/data URLs as well.
- **Remediation:** Replace the monolithic cloud storage flag with granular source checks:
  - `source === 'LOCAL'` -> Ready on desktop, guide to desktop on web.
  - `source === 'GOOGLE_DRIVE'` -> Check Drive auth and fetch via Drive API.
  - `source === 'CLOUD'` -> Display legacy archived/read-only notice.

---

### ISSUE-LEG-06: GCS Deletion Callbacks in `deleteFile.js`
- **Severity:** Low
- **Affected Components:**
  - `apps/server/src/files/deleteFile.js` (lines 30–35)
- **Description:** `deleteFile` still imports `bucket` and `bucketName` and calls `bucket.file(objectPath).delete(...)`. If GCP credentials expire or bucket billing is closed, deleting local or legacy files can trigger unhandled storage errors.
- **Remediation:** Guard storage deletion with explicit feature flags or decouple legacy bucket cleanup from primary database document deletion.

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

### ISSUE-DRV-02: Backend Drive Metadata Registration Lacks Verification
- **Severity:** Medium
- **Affected Components:**
  - `apps/server/src/upload/upload.js` (`addDriveFile`)
- **Description:** `addDriveFile` accepts arbitrary `driveId` and `driveType` strings from client payloads without validating access tokens against the Google Drive API.
- **Remediation:** Verify that the incoming Drive ID is accessible to the user using OAuth credentials or handle Drive authorization entirely client-side for privacy and zero server storage overhead.

---

### ISSUE-DRV-03: Reader Rejects `drive://` Scheme URLs
- **Severity:** High
- **Affected Components:**
  - `apps/web/utils/readerSession.ts`
  - `apps/web/utils/fileUrls.ts`
  - `apps/web/components/readers/ReaderFactory.tsx`
- **Description:** When a file with source `GOOGLE_DRIVE` has a URL like `drive://GOOGLE_DRIVE/<fileId>`, reader session validation rejects it as an unsupported or unsafe URL. Furthermore, `getDocumentUrl()` attempts to send it to the legacy GCS `/proxy` endpoint.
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
- **Description:** Existing test suite thoroughly verifies that cloud upload routes are rejected, but contains no unit or integration tests for Google Drive URL parsing, Drive token resolution, or Drive reader session handling.
- **Remediation:** Add test suites covering Drive URL formats, Drive stream error handling, and Drive session lifecycles.
