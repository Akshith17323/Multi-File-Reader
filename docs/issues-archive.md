# Resolved Issues Archive

Resolved and fixed issues moved from `docs/issues.md` and `docs/BUGS.md`.

---

### ISSUE-UI-01: Route `/fileupload` Name is Obsolete [RESOLVED]
- **Severity:** Low / UX
- **Status:** Resolved
- **Affected Components:**
  - `apps/web/app/add/page.tsx` (moved from `app/fileupload/page.tsx`)
  - `apps/web/next.config.ts` (redirect)
  - `apps/web/app/files/page.tsx`, `apps/web/app/reader/page.tsx`, `apps/web/components/ReaderFilePicker.tsx`, `apps/web/components/DriveImportNotice.tsx`
  - `tests/workflow.test.cjs`, `README.md`
- **Description:** The route folder was still named `/fileupload` although uploading was retired and the page only opens local files or points web users at the desktop app.
- **Remediation Applied:** Renamed the route folder to `/add` and updated every in-app link and the `usePathname()` check in `DriveImportNotice`. Added a `redirects()` entry in `next.config.ts` (`/fileupload` to `/add`, `permanent: false`) so old bookmarks and shared links still land on the page instead of a 404.
- **Verification:** `next build` lists `/add` and no `/fileupload` route. A production server returned `307` with `Location: /add` for `/fileupload`, preserved a query string (`/fileupload?x=1` to `/add?x=1`), and returned `200` for `/add`. All 60 tests and lint pass.
- **Known limits:** A `307` is used instead of a cached `308` so the target stays changeable. `docs/DEVELOPMENT_PLAN.md` keeps its pre-rename references because it is a historical plan. Drive import on this screen is still the disabled button tracked by `ISSUE-DRV-01`.

---

### ISSUE-LEG-02: Misleading "Upload" Module Names for Metadata Registration [RESOLVED]
- **Severity:** Low / Maintenance
- **Status:** Resolved
- **Affected Components:**
  - `apps/server/src/upload/upload.js` (deleted)
  - `apps/server/src/router/fileUpload.js` (deleted)
- **Description:** Both modules were named after file uploads but only registered document metadata (`addLocalFile`, `addDriveFile`), which hid where ingestion actually lives.
- **Remediation Applied:** Commit `91a9d3d` ("Remove old code for file upload") deleted the retired upload router and controller outright instead of renaming them, so no misleading module is left. Metadata registration now lives only in `apps/server/src/files/registerLocalFile.js`, served by `POST /files/local`; the Drive registration path was dropped with the hosted-upload code.
- **Verification:** `apps/server/src/app.js` mounts `POST /files/local` and no other registration route; `grep` finds no `addLocalFile`, `addDriveFile`, `localUpload`, or `driveUpload` references in `apps/` or `tests/`. Stale references were removed from `docs/PROJECT_DOCS.md`.
- **Known limits:** The web route `/fileupload` still carries the old name; it is tracked separately as `ISSUE-UI-01`. `docs/DEVELOPMENT_PLAN.md` still describes the pre-removal module layout because it is a historical plan.

---

### ISSUE-SEC-02: Electron `mfr-local` Protocol Permits Arbitrary Host File Access [RESOLVED]
- **Severity:** High
- **Status:** Resolved
- **Affected Components:**
  - `apps/electron/adapters/FileHandlerAdapter.js`
  - `apps/electron/main.js`
- **Description:** The custom scheme handler `mfr-local://` accepted any absolute file path and streamed the file contents back to the renderer. It never checked whether the file had been selected by the user, and it followed symlinks at read time.
- **Verification:** A probe loaded the real handler with a mocked Electron layer. A never-selected file streamed with `200`, a path-traversal URL streamed `200`, and replacing a legitimately opened file with a symlink to a secret streamed the secret with `200`.
- **Impact:** Malicious web content, XSS, or a crafted EPUB could read arbitrary sensitive local files (`~/.ssh/id_rsa`, `.env`, system files).
- **Remediation Applied:** Added an in-memory allowlist of files opened through a native dialog, persisted to `allowed-local-files.json` in `userData` so the library still loads after a restart. The protocol handler now resolves the requested path with `fs.realpath` and returns `403` unless the resolved path is in the allowlist, which also blocks symlink swaps. No IPC channel can grant access, so renderer script cannot widen the allowlist. Covered by four regression tests in `tests/workflow.test.cjs`.
- **Known limits:** File existence is still observable through `404` vs `403` responses, and a brand-new file created at a previously allowed path stays readable. Existing library files need one re-pick after upgrading.

---

### ISSUE-SEC-01: Hardcoded Insecure Default JWT Secret (`Rover`) [RESOLVED]
- **Severity:** High / Critical
- **Status:** Resolved
- **Affected Components:**
  - `apps/server/src/auth/auth.js`
  - `apps/server/src/middleware/authMiddleware.js`
  - `apps/server/.env.example`
- **Description:** If `JWT_SECRET` was not explicitly set in production environment variables, the backend fell back to the static string `"Rover"`. This allowed attackers to forge administrative or arbitrary user JWT tokens and authenticate as any user.
- **Verification (from `BUGS.md`):** Middleware accepted a forged synthetic-user token under that default configuration.
- **Impact:** Complete authentication bypass across all protected routes (`/files`, `/api/bookmarks`, `/files/local`, etc.).
- **Remediation Applied:** Throws a fatal Error on module load / startup if `JWT_SECRET` is missing or equal to `'Rover'`. Updated `.env.example` with placeholder, updated local `.env` with a secure random secret, and added automated unit tests verifying that missing and default secrets are rejected.

---

### ISSUE-SYNC-03: Multiple Reader Tabs Trigger Duplicate Bookmark Requests [RESOLVED]
- **Severity:** Medium
- **Status:** Fixed (from `BUGS.md`)
- **Affected Components:**
  - `apps/web/app/reader/page.tsx` (bookmark-loading effect)
- **Description:** Completing one bookmark load updates effect dependencies, cancels the other load callbacks, and starts new requests for tabs that are still waiting. Bookmark title updates can trigger the same restart.
- **Original Reproduction:** Open two documents with differently delayed bookmark responses. Two documents generated three bookmark GET requests.
- **Remediation Applied:** Retain each tab's bookmark request across effect reruns, scoped to its authentication token. Remove cached requests when tabs close, and ignore obsolete callbacks and responses from a previous account.
- **Verification:** Web and Electron runtime checks each produced exactly two bookmark GET requests for two documents, including staggered responses, restored titles, and tab switching. Reopening a closed tab issued one fresh request, including after closing all tabs and while the original request was still pending. Obsolete responses did not overwrite the reopened tab. All 60 tests, lint, and the production web build passed.
