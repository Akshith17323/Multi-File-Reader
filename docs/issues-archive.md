# Resolved Issues Archive

Resolved and fixed issues moved from `docs/issues.md` and `docs/BUGS.md`.

---

### ISSUE-SEC-03: Document Streaming Proxy & Cloud Uploads Lack Read-Access Controls [RESOLVED IN CODE]
- **Severity:** High
- **Description:** `apps/server/src/router/proxy.js` served hosted documents without authorization, and `apps/server/src/upload/upload.js` made uploads public. A prior check confirmed unauthenticated access with mocked storage.
- **Remediation Applied:** `91a9d3d` removed both code paths and the frontend proxy caller. The access settings of previously uploaded objects were not checked.

### ISSUE-LEG-02: Misleading Upload Module Names for Metadata Registration [RESOLVED]
- **Severity:** Low
- **Remediation Applied:** `91a9d3d` removed `apps/server/src/upload/upload.js` and `apps/server/src/router/fileUpload.js`.

### ISSUE-LEG-03: Duplicate Local File Registration Endpoints [RESOLVED]
- **Severity:** Medium
- **Remediation Applied:** `91a9d3d` removed `/localUpload` and its Electron caller; `/files/local` remains in `apps/server/src/app.js`.

### ISSUE-LEG-05: Global Cloud Flag Blocks Non-Legacy Sources [RESOLVED]
- **Severity:** Medium
- **Remediation Applied:** `91a9d3d` removed `CLOUD_STORAGE_ENABLED` and replaced it with the legacy URL check in `apps/web/utils/fileUrls.ts`. Drive reading itself is still tracked in ISSUE-DRV-03.

### ISSUE-LEG-06: GCS Deletion Callbacks [RESOLVED]
- **Severity:** Low
- **Remediation Applied:** `91a9d3d` removed GCS calls from `apps/server/src/files/deleteFile.js`.

### ISSUE-DRV-02: Drive Metadata Registration Lacks Verification [REMOVED]
- **Severity:** Medium
- **Remediation Applied:** `91a9d3d` removed `addDriveFile` and its route. A future registration flow still needs to verify access.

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
