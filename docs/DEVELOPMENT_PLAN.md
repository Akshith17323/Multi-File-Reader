# Development & Refactoring Plan: local-first reader with Drive imports

Status: planning only, written on 18 November 2026 (merged with refactoring plan 2026-11-28). No application refactor has been implemented by adding this document.

- Development branch: `local_first_drive_reader`
- Base branch: `Electron_Js_Application`
- Starting commit: `f6efe13`
- Related documents: [docs/issues.md](file:///Users/akshith/Personal_Projects/Multi-File-Reader/docs/issues.md), [docs/issues-archive.md](file:///Users/akshith/Personal_Projects/Multi-File-Reader/docs/issues-archive.md)

## 1. Product direction

MultiReader is a reader, not a file-hosting service. Users open documents they already own; the app does not upload copies to its own storage.

| Platform | First refactor release |
| --- | --- |
| Electron desktop | Local PDF, EPUB, and TXT files/folders; offline reading; optional Google Drive imports |
| Web | A Google Drive-focused companion: open previously selected/authorized Drive files without installing an app |
| Mobile | A possible future native client, not an implementation task for this branch |

**Cloud import** means reading an existing file from the user's Drive into device memory or a device-local cache. **Hosted cloud upload** means storing a copy in an application-owned bucket. Only cloud import is in scope for this release.

Local reading must not require app registration, Google sign-in, a running backend, or GCS credentials. Drive reading requires the user's Google authorization, not a mandatory MultiReader account. Drive files need a connection unless a usable local copy has been downloaded.

Library removal and label changes must not delete or rename the user's original local/Drive document. New source metadata and reading positions stay on the user's device for the MVP; this branch must not introduce a new cross-device sync service. Existing accounts and bookmark APIs are not automatically deleted: preserve their data and review their legacy callers before retiring anything.

### Architecture Transformation

```mermaid
flowchart TD
    subgraph Legacy Architecture (Deprecated)
        L1[Browser / Desktop] -->|POST /fileUpload| L2[Express Server]
        L2 -->|Upload blob| L3[(Google Cloud Storage)]
        L1 -->|GET /proxy?url=...| L2
        L2 -->|Stream bytes| L3
    end

    subgraph New Target Architecture
        D1[Desktop Client / Electron] -->|mfr-local:// protocol| D2[(Local Disk Storage)]
        W1[Web Companion / Browser] -->|Google Picker & GIS Token| W2[(User Google Drive)]
        W1 -.->|Metadata & Bookmarks| B1[Optional Sync Backend / Prisma DB]
        D1 -.->|Metadata & Bookmarks| B1
    end
```

## 2. Planned features, deferred beyond this release

| Feature | Status | Smallest future version / prerequisite |
| --- | --- | --- |
| Web local-file reading | Planned, deferred | Browser file selection followed by temporary local reading, without server upload. Preserve a stable reading-position key; request reselection after reload unless persistent browser storage is deliberately added. |
| Hosted cloud uploads | Planned, deferred | A separate decision to operate storage. Requires working provider access, private objects, authenticated owner-only reads, upload validation, quotas/cost controls, and an existing-data migration plan. Do not automatically re-enable it when Google verification completes. |

Full-Drive discovery, extra providers, live folder watchers, native mobile development, and Google Docs/Sheets export are outside this branch. For automatic desktop discovery, remember explicitly selected folders and rescan on launch or manual refresh; continuous background synchronization is unnecessary for the first release.

## 3. What exists today

| Area | Current implementation and implication |
| --- | --- |
| Desktop file opening | `apps/electron/adapters/FileHandlerAdapter.js` and `apps/web/services/fileAdapter.ts` already support local files and recursive folder import without uploading. Folder import is a snapshot, not an automatic watcher. |
| Local-file security | The `mfr-local` handler accepts arbitrary readable absolute paths. Restrict it to approved documents and trusted requests before public release. |
| Offline library management | Some cached local entries have backend IDs. Rename/delete/relink can still wait for a backend mutation; local operations must work offline for those entries too. |
| Drive imports | `/driveUpload` in `apps/server/src/upload/upload.js` only registers metadata. It does not authorize, fetch, or render Drive content. |
| Document addressing | `apps/web/utils/fileUrls.ts` sends non-local URLs to the GCS proxy; `apps/web/utils/readerSession.ts` rejects `drive://` references. Reader tabs/bookmarks also use URLs as identities. |
| Availability checks | `CLOUD_STORAGE_ENABLED` currently disables every non-local source, including potential Drive/blob content. GCS availability cannot remain a gate for all external files. |
| Hosted uploads | Disabled in the UI by default, but `/fileUpload`, native upload IPC, and GCS upload/delete/proxy code still exist. Uploads call `makePublic()`; removing the UI does not revoke old public links. |
| CI | `.github/workflows/test.yml` currently runs on pushes to `Testing` and PRs targeting `main` or `Testing`, not this branch's intended integration base. |

Reuse the current readers, file adapter, library, storage utilities, and `node:test` harness. Do not introduce a generic storage/plugin framework, a new shared package, or a new test framework for this refactor.

## 4. Branch and development workflow

The branch already exists as `local_first_drive_reader`, based on `Electron_Js_Application`. In a fresh checkout where it does not exist, create it from a clean `Electron_Js_Application` working tree using:

```bash
git switch -c local_first_drive_reader
```

To resume work later, inspect `git status --short` before switching to `local_first_drive_reader`. Do not discard unrelated changes, force-push, or rewrite historical Prisma migrations. Commit each completed step separately and stage only its intended files.

Before editing web code, read `apps/web/AGENTS.md` and the relevant guide shipped with the installed Next.js version. Open the implementation PR against `Electron_Js_Application`, unless the repository owner chooses another integration base; align CI with that choice first.

## 5. Step-by-step implementation

### Step 0 — Establish the baseline and preserve existing data

**Reach:** `.github/workflows/test.yml`, `tests/workflow.test.cjs`, `tests/migrations.test.cjs`, `apps/server/prisma/schema.prisma`, local storage/session/annotation utilities.

1. Run the baseline checks in section 6 and record existing failures separately from this refactor.
2. Make CI run for the refactor branch and PRs to its integration base. Keep the existing test/lint/build checks; a new platform matrix is not required yet.
3. Inventory old GCS records, locally cached files with server IDs, bookmarks, annotations, account/guest storage scopes, and reader sessions. Back up existing database metadata and relevant local state before a migration; never commit real user exports or credentials.
4. Decide how old hosted documents will be recovered or retained. If billing/access prevents recovery, mark them as legacy/unavailable; do not delete records or pretend the file bytes have been migrated.
5. Confirm separate web/desktop OAuth and Picker access with authorized test accounts before promising Drive milestones. Pending GCS verification does not establish whether Drive authorization is available. If it is blocked, retain a usable desktop-local release and mark Drive work blocked rather than claiming working imports.

**Proof:** Synthetic fixtures cover legacy cloud records, local server-ID records, PDF positions, EPUB CFIs, and special-character paths. Existing data-preservation tests pass. No original files or buckets are deleted.

### Step 1 — Stop new hosted uploads without deleting old files

**Reach:** `apps/server/src/router/fileUpload.js`, `apps/server/src/upload/upload.js`, `apps/web/app/fileupload/page.tsx`, `apps/web/services/fileAdapter.ts`, `tests/workflow.test.cjs`.

1. Reject retired `/fileUpload` requests before multipart parsing or storage work, with a clear retired-feature response for old clients. Hiding controls alone is insufficient.
2. Remove hosted upload actions from the active UI. Keep desktop **Open local files** and **Open folder** working; show web's intended Drive companion/setup state rather than a misleading upload form.
3. Do not yet remove legacy records, object deletion safeguards, or a legacy read/export path that users still need. Removing old public access is a separate migration task requiring actual bucket access.

**Proof:** Calling the upload endpoint cannot write to GCS or invoke the upload handler. Local opening still works without login. Existing file/bookmark rows remain unchanged.

### Step 2 — Make desktop local reading secure and genuinely offline

**Reach:** `apps/electron/adapters/FileHandlerAdapter.js`, `apps/electron/main.js`, `apps/electron/preload.js`, `apps/web/services/fileAdapter.ts`, `apps/web/services/library.ts`, `apps/web/utils/localLibrary.ts`, `apps/web/utils/localBookmarks.ts`, `apps/web/components/BookmarkSync.tsx`, storage/session/annotation utilities, `apps/web/app/files/page.tsx`, `apps/web/app/reader/page.tsx`, `tests/workflow.test.cjs`.

1. Establish main-process approvals from native file/folder selection. Allow only approved documents, validate actual paths and trusted request initiators, and prevent traversal/symlink escapes. Prefer opaque document handles over arbitrary renderer-supplied disk paths; the existing trusted IPC wrapper remains mandatory.
2. Persist enough approved source information to reopen documents after a restart. Legacy cached paths are not proof of authorization: request reselection where necessary, while preserving bookmarks/annotations through an explicit old-to-new identity mapping.
3. Save new local metadata/progress locally. Remove automatic path registration and ensure bookmark APIs cannot leak new absolute disk paths. Seed available legacy metadata/progress during migration without requiring a network request on every open.
4. Rename/delete/relink must apply locally without awaiting the backend, including entries carrying old server IDs. Preserve legacy remote records, but do not repeatedly merge them back into the active catalogue and resurrect locally removed entries; no new remote-sync queue is needed for the local-only MVP.
5. Remember explicitly selected folders and rescan them on launch/manual refresh. Deduplicate documents, retain valid saved positions, respect local removals until an explicit re-add, and report missing/unreadable files. Do not follow symlinks outside the approved folder or silently authorize new locations.

**Proof:** Unselected files and untrusted requests are denied; approved files reopen after restart. All local management actions work with the backend unavailable. Removing an entry leaves its disk file intact and does not reappear on library refresh. Folder rescans add new supported documents without duplicates or network requests.

### Step 3 — Separate source identity from the URL used to render bytes

**Reach:** `apps/web/components/readers/types.ts`, `apps/web/components/readers/ReaderFactory.tsx`, `apps/web/services/fileAdapter.ts`, `apps/web/services/library.ts`, `apps/web/utils/fileUrls.ts`, `apps/web/utils/readerSession.ts`, `apps/web/utils/readerTabs.ts`, local bookmark/annotation utilities, reader adapters/renderers, `apps/server/src/files/allFiles.js`, `apps/web/config/serviceStatus.ts`, reader/library/bookmark/preview/picker callers, `tests/workflow.test.cjs`.

1. Retain source information through the library and reader. Reuse existing `source`, local identifier, Drive file ID, and metadata concepts; return source fields from legacy APIs where needed. A new Prisma schema is not automatically necessary.
2. Keep a stable document identity distinct from its current readable URL. Drive identity must include its connected account and file ID; native local identity must survive a relink. Do not use a filename alone, an access token, a temporary blob URL, or an expiring download link as a bookmark key.
3. Resolve an approved source to readable bytes immediately before rendering. Determine format from validated filename/MIME metadata, not a blob URL's extension. Keep the current PDF/EPUB/TXT renderers rather than rewriting them.
4. Update reader-session parsing/restoration, tabs, previews, search, bookmarks, annotations, and relinking together. Revoke temporary URLs only after their readers are finished. Migrate old saved identities explicitly and retain recovery data; do not silently orphan progress.
5. Replace the global GCS pause with source-specific states: local ready/missing, Drive disconnected/loading/denied, and legacy hosted unavailable. Remove the blanket notice that blocks every non-local source.

**Proof:** Changing a runtime URL or relinking a file does not lose reading progress. Two same-named documents remain distinct. Drive/blob rendering is not blocked by GCS status; unapproved desktop paths and unsupported source references still fail validation.

### Step 4 — Implement Google Drive imports in the web companion

**Reach:** `apps/web/services/fileAdapter.ts`, a small Drive service under `apps/web/services/` (new), file-source UI/library/picker callers, storage scopes, `apps/web/.env.example`, `apps/web/.env.production.example`, `tests/workflow.test.cjs`.

1. Configure the Drive and Picker APIs, a web OAuth client, authorized origins, and appropriately restricted public Picker configuration. This uses a Google project for API authorization, not a GCS bucket or a service-account key.
2. Reuse the installed `@react-oauth/google` integration where appropriate. Request Drive access only when **Open from Google Drive** is chosen, separately from existing app login. Use Picker with `drive.file`; filter to PDF, EPUB, and TXT and do not enable uploading or file-management actions.
3. Store selected file IDs and display metadata scoped to the connected Drive account. Reopen/list only files already granted to this app; this permission does not authorize automatic discovery of the whole Drive or all children of a selected folder.
4. Fetch validated metadata and download content on open, not while listing every file. Check download permission/type/size and use bounded downloads; the existing 50 MB limit is a reasonable initial Drive-download guard, not a new restriction on native local reading.
5. Keep browser access tokens in memory. Fetch directly through the authenticated provider API; do not store refresh tokens in localStorage, expose tokens in URLs/logs, or forward document bytes to the app backend. Handle cancellation, expired/revoked access, deleted files, rate limits, and retryable network errors without losing progress.
6. Clear/cancel the previous account's mounted content and requests on disconnect/account changes. Drive connection may need renewing; do not promise permanent silent authorization. Browser local-file selection remains deferred.

**Proof:** A private selected document renders in each supported format; refresh preserves its source reference and reading position. Reconnection and account switching cannot expose stale content. Network assertions show no GCS requests, app-server file uploads, or Drive write/delete calls.

### Step 5 — Add optional Google Drive imports to Electron

**Reach:** `apps/electron/main.js`, `apps/electron/preload.js`, a focused Drive service under `apps/electron/services/` (new), `apps/electron/adapters/FileHandlerAdapter.js`, `apps/web/types/electron.d.ts`, `apps/web/services/fileAdapter.ts`, Electron environment examples, root `package.json`, `apps/electron/scripts/build.js`, `tests/workflow.test.cjs`.

1. Use a separate desktop OAuth client and the system-browser authorization/Picker flow, not an embedded Electron OAuth window. Follow the current native Picker requirements (`drive.file`, `prompt=consent`, `trigger_onepick=true`); do not combine this Picker request with unrelated login scopes.
2. Validate OAuth state/callbacks, use PKCE and a supported desktop redirect, and exchange codes in the main process. Treat returned file IDs as untrusted inputs and verify metadata/download access with the authorized connection. No privileged service-account credentials belong in the package.
3. Expose only specific, allowlisted Drive actions through the existing trusted IPC bridge. Do not expose an arbitrary URL-fetch API or provider tokens to the renderer. Keep tokens in memory for the MVP; persistent credentials are a separate decision requiring secure OS-backed storage.
4. Download chosen files to a bounded app-controlled temporary cache, clean up partial/cancelled downloads, and register completed files with the hardened local document protocol. Keep the logical Drive identity separate from the cached path so bookmarks survive a fresh download.
5. Keep local files/folders as the primary desktop actions. Include every new main-process service in the Electron Builder file whitelist and verify the packaged app, not just development mode.

**Proof:** Authorization opens in the external browser; cancellation, forged callbacks, and expired tokens fail safely. The packaged app reads a selected Drive file without GCS credentials and still opens local documents offline. Library removal does not modify the user's Drive file.

### Step 6 — Remove obsolete upload/GCS wiring after the compatibility decision

**Reach:** `apps/web/app/fileupload/page.tsx`, `apps/web/services/fileAdapter.ts`, `apps/web/services/apiClient.ts`, upload-only Electron handlers/preload channels/types, `apps/server/src/app.js`, `apps/server/src/router/fileUpload.js`, `apps/server/src/upload/upload.js`, `apps/server/src/router/proxy.js`, `apps/server/src/files/deleteFile.js`, `apps/server/src/gcs.js`, server `package.json`, root `package-lock.json`, environment examples, tests and documentation.

1. Grep every caller before removing upload methods, handlers, exports, routes, or flags. Review `addLocalBook`, backend-registering native dialogs, `/localUpload`, `/files/local`, and `/driveUpload` separately: metadata registration and file upload are not the same operation.
2. Remove native upload actions and browser multipart/progress code. Keep old `/fileupload` navigation compatible by reusing it as an add-source entry or redirecting it after updating all internal links; a route rename is not the purpose of this refactor.
3. Retire GCS upload/proxy/deletion code only after legacy data/read/export needs have an explicit resolution. Do not turn the old proxy into an arbitrary external URL proxy. If legacy GCS reading is retained temporarily, isolate it, require ownership-checked private reads, and accurately document the remaining dependency.
4. Remove `@google-cloud/storage`, `multer`, storage environment variables, and their fixtures only when no supported runtime callers remain. Update the root lockfile using workspace tooling. Keep the shared local helpers in `apps/server/src/utils/fileTypes.js`: Electron imports that file and includes it in its package.
5. Preserve old Prisma migration history and existing users/bookmarks. Do not delete the entire backend merely because file hosting has been removed. Existing account/metadata API retirement requires a separate caller/data review; new local/Drive content reading must work without that backend.

**Proof:** Fresh desktop reading requires no storage credentials. No active import reaches hosted upload code. Removed dependencies/channels have no live callers. Supported legacy records remain recoverable, and old clients receive a clear retirement response rather than accepting a file upload.

### Step 7 — Finish product copy, regression coverage, and release checks

**Reach:** `README.md`, this plan, source notices, navigation/home/library empty states, environment examples, `.github/workflows/test.yml`, existing tests, Electron packaging configuration.

1. Replace upload/storage-service promises with **Open files**, **Open folder**, and **Open from Google Drive**. Web should describe itself as a Drive companion, not a broken upload service. Keep browser-local reading and hosted uploads visibly planned, not implemented.
2. Run the full automated checks and packaged desktop smoke test. Inspect packaged resources for missing Drive services and leaked credentials/config. Do not assume Windows/Linux behavior from a macOS development run; record which platforms were actually tested.
3. Verify Google production/OAuth requirements for the chosen scopes before promising public Drive access. If the legacy auth backend remains deployed, require a non-default JWT secret and retain owner/account isolation. Signing/notarization is also a public macOS distribution requirement.
4. Update this checklist with completed milestones, test evidence, and remaining limits. Merge only tested changes; do not automatically re-enable hosted uploads as part of release.

**Proof:** Section 6's acceptance checklist passes, the README describes actual behavior, and deferred features are not presented as available.

## 6. Checks and completion criteria

Run from the repository root before the first implementation change and again at the final integration milestone:

```bash
npm test
npm run lint
npm run build:web
node --check apps/server/src/server.js
node --check apps/electron/main.js
node --check apps/electron/preload.js
git diff --check
```

Run focused `node:test` checks while implementing each step. After desktop source/packaging changes, run `npm run package:electron` and open the resulting packaged app; use `npm run build` when installer validation is needed. Local-only development can use the existing web server plus `npm run start:electron`; do not add a mandatory backend just to read a local file.

- [x] Create the refactor branch and document the scope/backlog.
- [ ] Align CI and record baseline checks.
- [ ] Stop new hosted uploads server-side without deleting existing data.
- [ ] Secure approved local-file access, including restart/relink/folder-rescan behavior.
- [ ] Open, rename, remove, relink, and resume local documents with no backend/sign-in.
- [ ] Preserve legacy bookmark/annotation/session data across source-identity changes.
- [ ] Read selected PDF/EPUB/TXT Drive files in web and packaged Electron.
- [ ] Test cancellation, account changes, token expiry/revocation, missing files, and download limits.
- [ ] Confirm library operations never modify original local/Drive documents.
- [ ] Resolve legacy GCS compatibility before removing its final runtime dependencies.
- [ ] Confirm no app-server document uploads, provider write calls, or packaged credentials.
- [ ] Test the supported release platforms and document the ones not checked.
- [ ] Update product copy while keeping browser-local reading and hosted uploads deferred.

## 7. Google access and cost constraints

Google API permission rules apply even when this app stores no files on a server. Standard Drive API use currently has no additional cost within documented limits, not an unlimited or permanent pricing guarantee. Whole-Drive read/list scopes are restricted and require stronger verification for public apps; `drive.file` narrows access to user-granted files and still has applicable OAuth setup/verification requirements.

- [Drive OAuth scope guidance](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [Web Picker integration](https://developers.google.com/workspace/drive/picker/guides/web-picker)
- [Desktop/mobile Picker integration](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker)
- [Downloading Drive documents](https://developers.google.com/workspace/drive/api/guides/manage-downloads)
- [Drive quotas and pricing](https://developers.google.com/workspace/drive/api/guides/limits)

These are implementation gates, not evidence that this project's live Google account or production access has already been verified.

## 8. Work Breakdown & Traceability Matrix

| Step | Core Deliverable | Associated Issues in `docs/issues.md` | Risk Level |
|---|---|---|---|
| **Step 0–1** | Baseline, CI alignment, reject `/fileUpload` without deleting legacy data | `ISSUE-SEC-01` (archived), `ISSUE-SEC-03` | Low |
| **Step 2** | Secure `mfr-local` protocol & offline-first desktop local management | `ISSUE-SEC-02`, `ISSUE-OFF-01`, `ISSUE-OFF-02` | Medium |
| **Step 3** | Source-agnostic reader engine, `drive://` support, retire `CLOUD_STORAGE_ENABLED` | `ISSUE-LEG-05`, `ISSUE-DRV-03`, `ISSUE-SYNC-01`, `ISSUE-SYNC-02` | Medium |
| **Step 4–5** | Google Drive Picker & client-side stream reader (Web + Electron) | `ISSUE-DRV-01`, `ISSUE-DRV-02` | High (External API dependency) |
| **Step 6** | Purge obsolete GCS/upload wiring after compatibility decision | `ISSUE-LEG-01`, `ISSUE-LEG-02`, `ISSUE-LEG-03`, `ISSUE-LEG-04`, `ISSUE-LEG-06`, `ISSUE-UI-01` | Low |
| **Step 7** | Product copy, documentation, and test suite expansion | `ISSUE-DOC-01`, `ISSUE-DOC-02` | Low |
