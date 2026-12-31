"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2, BookOpen, Edit2, ChevronDown, Search, FileText, Layers, Monitor, Cloud, FolderOpen } from "lucide-react";
import AppShell, { PageHeader } from "@/components/ui/AppShell";
import InlineNotice, { type NoticeMessage } from "@/components/ui/InlineNotice";
import { CLOUD_STORAGE_UNAVAILABLE_MESSAGE } from "@/config/serviceStatus";
import dynamic from "next/dynamic";
import { subscribeToAccountChanges } from "@/utils/authSession";
import { createReaderUrl, getLastReaderSession, removeFileFromReaderSession } from "@/utils/readerSession";
import { removeLocalLibraryFile, updateLocalLibraryFile } from "@/utils/localLibrary";
import { deleteBookmarkUnified, getLocalBookmark, saveLocalBookmark } from "@/utils/localBookmarks";
import { detectFileType, isLocalFileUrl, isLegacyCloudUrl, normalizeFileUrl } from "@/utils/fileUrls";
import { syncFileDeletion, syncFileUpdate } from "@/utils/pendingFileMutations";
import { deleteBrowserFile, isBrowserFileUrl, openBrowserFiles } from "@/services/browserFiles";
import { FileAdapter } from "@/services/fileAdapter";
import { loadLibraryPage } from "@/services/library";
import { useEnvironment } from "@/hooks/useEnvironment";
import { isElectron } from "@/hooks/useEnvironment";

const FilePreview = dynamic(() => import("@/components/FilePreview"), { ssr: false });

interface FileData {
  name: string;
  url: string;
  id: string;
  thumbnailUrl?: string;
  metadata: {
    size: string;
    updated: string;
    contentType: string;
  };
}

export default function FilesPage() {
  const { isElectron: isDesktop } = useEnvironment();
  const [openingLocal, setOpeningLocal] = useState(false);
  const localPickerBusy = useRef(false);
  const [warning, setWarning] = useState("");
  const [notice, setNotice] = useState<NoticeMessage | null>(null);
  const [files, setFiles] = useState<FileData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState("");
  const [fileToDelete, setFileToDelete] = useState<{ id: string; name: string } | null>(null);

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [sortBy, setSortBy] = useState("createdAt");
  const [sortOrder, setSortOrder] = useState("desc");
  const [accountRevision, setAccountRevision] = useState(0);

  const router = useRouter();
  const requestVersion = useRef(0);
  const mutationInFlight = useRef(false);
  const [mutating, setMutating] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [search, typeFilter, sortBy, sortOrder]);

  const fetchFiles = async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError(null);
    try {
      const token = localStorage.getItem("token");
      const data = await loadLibraryPage(token, { page, limit: 24, sortBy, order: sortOrder, search, type: typeFilter });
      if (version !== requestVersion.current) return;
      if (!Array.isArray(data?.files)) throw new Error("Invalid file list returned by server");
      setWarning(data.warning || "");
      setFiles(data.files.map((file: FileData) => ({ ...file, url: normalizeFileUrl(file.url) })));
      setTotalPages(Math.max(1, data.pagination?.totalPages || 1));
      if (data.pagination?.currentPage && data.pagination.currentPage !== page) setPage(data.pagination.currentPage);
    } catch (error) {
      if (version === requestVersion.current) setError(error instanceof Error ? error.message : "Failed to load files");
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  };

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      fetchFiles();
    }, 500);
    const requests = requestVersion;
    return () => { clearTimeout(timeoutId); requests.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, typeFilter, page, sortBy, sortOrder, accountRevision]);

  // Signing in as someone else, or signing out, must not leave the previous
  // account's library on screen, whether it happens in this tab or another one.
  useEffect(() => subscribeToAccountChanges(() => {
    requestVersion.current++;
    setFiles([]);
    setTotalPages(1);
    setPage(1);
    setEditingFileId(null);
    setNewFileName("");
    setFileToDelete(null);
    setNotice(null);
    setWarning("");
    setError(null);
    setLoading(true);
    setAccountRevision(revision => revision + 1);
  }), []);

  const openLocal = async (folder = false) => {
    if (localPickerBusy.current) return;
    localPickerBusy.current = true; setOpeningLocal(true);
    setNotice(null);
    try {
      if (!isDesktop) {
        const result = await openBrowserFiles();
        if (result.urls.length) await fetchFiles();
        setNotice({
          tone: result.skipped ? "warning" : result.urls.length ? "success" : "info",
          message: result.urls.length
            ? `${result.urls.length} local ${result.urls.length === 1 ? "file" : "files"} added.`
            : "No readable PDF, EPUB, TXT, or Markdown files found.",
        });
        return;
      }
      const result = await FileAdapter.openLocalFiles(folder);
      if (!result) return;
      if (result.files.length) await fetchFiles();
      const message = result.files.length
        ? `${result.files.length} local ${result.files.length === 1 ? 'file' : 'files'} added.`
        : "No readable PDF, EPUB, or TXT files found.";
      setNotice({
        tone: result.skipped ? "warning" : result.files.length ? "success" : "info",
        message: message + (result.skipped ? ` ${result.skipped} ${result.skipped === 1 ? 'file or folder' : 'files or folders'} could not be read.` : ""),
      });
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Could not open local files" }); }
    finally { localPickerBusy.current = false; setOpeningLocal(false); }
  };

  const handleDelete = (filename: string, fileId: string) => {
    setFileToDelete({ id: fileId, name: filename });
  };

  const confirmDelete = async () => {
    if (!fileToDelete || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setMutating(true);
    setNotice(null);
    const deletingFile = files.find(file => file.id === fileToDelete.id);
    setFileToDelete(null);
    try {
      const token = localStorage.getItem("token");
      if (!token && !isElectron()) throw new Error("Please sign in again");
      if (!deletingFile) return;
      await deleteBookmarkUnified(token, deletingFile.url);
      if (localStorage.getItem("token") !== token) return;
      removeLocalLibraryFile(deletingFile.url);
      removeFileFromReaderSession(deletingFile.url);
      if (isBrowserFileUrl(deletingFile.url)) await deleteBrowserFile(deletingFile.url);
      setFiles(prev => prev.filter(file => file.id !== deletingFile.id));
      const synced = await syncFileDeletion(token, deletingFile.id, deletingFile.url);
      await fetchFiles();
      setNotice({ tone: "success", message: synced ? "File deleted." : "File deleted on this device. Cloud sync resumes when the backend is reachable." });
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Could not delete file" }); }
    finally { mutationInFlight.current = false; setMutating(false); }
  };

  const handleRename = async (fileId: string) => {
    if (mutationInFlight.current) return;
    if (!newFileName.trim()) { setNotice({ tone: "error", message: "File name cannot be empty." }); return; }
    mutationInFlight.current = true;
    setMutating(true);
    setNotice(null);
    try {
      const token = localStorage.getItem("token");
      if (!token && !isElectron()) throw new Error("Please sign in again");
      const original = files.find(file => file.id === fileId);
      if (!original) { setEditingFileId(null); setNewFileName(""); return; }
      const extension = original.name.includes(".") ? original.name.slice(original.name.lastIndexOf(".")) : "";
      const requestedName = newFileName.trim().toLowerCase().endsWith(extension.toLowerCase()) ? newFileName.trim() : newFileName.trim() + extension;
      updateLocalLibraryFile(original.url, { name: requestedName });
      const bookmark = getLocalBookmark(original.url);
      if (bookmark) saveLocalBookmark({ ...bookmark, fileName: requestedName }, true);
      setFiles(prev => prev.map(file => file.id === fileId ? { ...file, name: requestedName } : file));
      setEditingFileId(null);
      setNewFileName("");
      const synced = await syncFileUpdate(token, fileId, original.url, { fileName: requestedName });
      setNotice({ tone: "success", message: synced ? "File renamed." : "File renamed on this device. Cloud sync resumes when the backend is reachable." });
    } catch (error) { setNotice({ tone: "error", message: error instanceof Error ? error.message : "Could not rename file" }); }
    finally { mutationInFlight.current = false; setMutating(false); }
  };

  const handleRead = (file: FileData) => {
    if (isLegacyCloudUrl(file.url)) { setNotice({ tone: "warning", message: CLOUD_STORAGE_UNAVAILABLE_MESSAGE }); return; }
    if (isLocalFileUrl(file.url) && !isBrowserFileUrl(file.url) && !isElectron()) { setNotice({ tone: "info", message: "Open this local file in the desktop app." }); return; }
    router.push(createReaderUrl([file.url]));
  };

  const handleOpenInNewTab = (file: FileData) => {
    if (isLegacyCloudUrl(file.url)) { setNotice({ tone: "warning", message: CLOUD_STORAGE_UNAVAILABLE_MESSAGE }); return; }
    if (isLocalFileUrl(file.url) && !isBrowserFileUrl(file.url) && !isElectron()) { setNotice({ tone: "info", message: "Open this local file in the desktop app." }); return; }
    const urls = getLastReaderSession()?.fileUrls || [];
    const existing = urls.indexOf(file.url);
    if (existing >= 0) router.push(createReaderUrl(urls, existing));
    else router.push(createReaderUrl([...urls, file.url], urls.length));
  };

  const getFileBadge = (name: string) => {
    const format = detectFileType(name);
    return {
      label: format === "pdf" ? "PDF" : format === "epub" ? "EPUB" : format === "md" ? "MD" : format === "code" ? "CODE" : "TXT",
      color: "text-foreground",
      bg: "bg-surface-hover/95 border-border-subtle",
    };
  };

  const handleSortChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    if (value === "newest") { setSortBy("createdAt"); setSortOrder("desc"); }
    else if (value === "oldest") { setSortBy("createdAt"); setSortOrder("asc"); }
    else if (value === "a-z") { setSortBy("name"); setSortOrder("asc"); }
    else if (value === "z-a") { setSortBy("name"); setSortOrder("desc"); }
  };

  return (
    <AppShell contentClassName="space-y-7">
        <PageHeader
          title="Library"
          description="The PDF, the EPUB, and that one notes file finally have the same address. Find them all here."
          action={<div className="flex flex-wrap gap-2">
            <button disabled={openingLocal} onClick={() => openLocal()} className="mfr-button-primary"><Monitor size={16} />{openingLocal ? 'Opening…' : isDesktop ? 'Open local files' : 'Open files'}</button>
            {isDesktop && <>
              <button disabled={openingLocal} onClick={() => openLocal(true)} className="mfr-button-secondary"><FolderOpen size={16} />Open folder</button>
              <button onClick={() => router.push("/add")} className="mfr-button-secondary"><FolderOpen size={16} />Add files</button>
            </>}
          </div>}
        />

        {notice && <InlineNotice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}

        {/* Controls Bar */}
        <div className="mfr-panel p-3 sm:p-4 rounded-xl flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-muted pointer-events-none" />
            <input
              type="search"
              aria-label="Search library by title"
              placeholder="Search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="mfr-input pl-10"
            />
          </div>

          <div className="flex flex-wrap gap-2.5">
            <div className="relative">
              <select
                aria-label="Filter by file format"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="mfr-input pr-8 font-medium cursor-pointer appearance-none min-w-28"
              >
                <option value="">All formats</option>
                <option value="pdf">PDF</option>
                <option value="epub">EPUB</option>
                <option value="txt">TXT</option>
              </select>
              <ChevronDown size={14} strokeWidth={1.5} className="absolute right-3 top-1/2 -translate-y-1/2 text-foreground-muted pointer-events-none" />
            </div>

            <div className="relative">
              <select
                aria-label="Sort files"
                onChange={handleSortChange}
                className="mfr-input pr-8 font-medium cursor-pointer appearance-none min-w-32"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="a-z">Name (A–Z)</option>
                <option value="z-a">Name (Z–A)</option>
              </select>
              <ChevronDown size={14} strokeWidth={1.5} className="absolute right-3 top-1/2 -translate-y-1/2 text-foreground-muted pointer-events-none" />
            </div>
          </div>
        </div>

        {warning && <InlineNotice tone="warning">{warning}</InlineNotice>}

        {/* Error State */}
        {error && !loading && (
          <InlineNotice tone="error" title="Could not load your collection" action={<button type="button" onClick={fetchFiles} className="mfr-button-secondary">Try again</button>}>{error}</InlineNotice>
        )}

        {/* Loading State */}
        {loading ? (
          <div className="flex justify-center items-center h-80">
            <div className="relative">
              <div className="w-12 h-12 border-3 border-border-subtle border-t-primary rounded-full animate-spin" />
            </div>
          </div>
        ) : error ? null : files.length === 0 ? (
          /* Empty State */
          <div className="mfr-panel text-center py-12 px-6 rounded-xl space-y-5">
            <div className="flex h-12 w-12 mx-auto items-center justify-center rounded-lg bg-surface-hover text-foreground-muted border border-border-subtle">
              <BookOpen size={24} />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xl font-medium text-foreground tracking-tight">
                {search || typeFilter ? "No matching files" : "Not even a pamphlet yet"}
              </h3>
              <p className="text-foreground-muted text-xs sm:text-sm max-w-md mx-auto leading-relaxed">
                {search || typeFilter
                  ? "Nothing turned up on this part of the shelf. Try clearing the search or format filter."
                  : isDesktop ? "Open local files or a folder to give the shelf something to do." : "Open a PDF, EPUB, TXT, or Markdown file from this computer. It stays in the browser and never gets uploaded."}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 max-w-lg mx-auto pt-1">
              <div className="flex items-center gap-2 rounded-lg bg-surface-hover/50 border border-border-subtle p-2 text-left">
                <FileText size={15} className="text-foreground-muted shrink-0" />
                <span className="text-xs font-medium text-foreground">PDF</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg bg-surface-hover/50 border border-border-subtle p-2 text-left">
                <BookOpen size={15} className="text-foreground-muted shrink-0" />
                <span className="text-xs font-medium text-foreground">EPUB</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg bg-surface-hover/50 border border-border-subtle p-2 text-left">
                <FileText size={15} className="text-foreground-muted shrink-0" />
                <span className="text-xs font-medium text-foreground">TXT</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg bg-surface-hover/50 border border-border-subtle p-2 text-left">
                <Layers size={15} className="text-foreground-muted shrink-0" />
                <span className="text-xs font-medium text-foreground">Multi-tab</span>
              </div>
            </div>

            <div className="pt-1">
              <button
                onClick={() => openLocal()}
                className="mfr-button-primary"
              >
                <span>{isDesktop ? "Add your first files" : "Open your first file"}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* File Cards Grid */}
            <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5 pb-4">
              {files.map((file) => {
                const badge = getFileBadge(file.name);

                return (
                  <div
                    key={file.id}
                    className="mfr-panel group relative rounded-xl overflow-hidden flex flex-col border border-border-subtle bg-surface transition-colors hover:border-primary/30"
                  >
                    {/* Cover Preview Area */}
                    <div className="aspect-[3/4] relative bg-surface-hover/30 overflow-hidden">
                      <div className="w-full h-full">
                        <FilePreview url={file.url} type={file.metadata.contentType} thumbnailUrl={file.thumbnailUrl} />
                      </div>

                      <span title={isLocalFileUrl(file.url) ? "Local file · on your computer" : "Legacy hosted file"}
                        className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-border-subtle bg-surface/90 text-foreground-muted">
                        {isLocalFileUrl(file.url) ? <Monitor size={14} aria-hidden="true" /> : <Cloud size={14} aria-hidden="true" />}
                        <span className="sr-only">{isLocalFileUrl(file.url) ? 'Local file' : 'Legacy hosted file'}</span>
                      </span>
                      {/* Format Badge */}
                      <div className="absolute top-2 left-2 z-10">
                        <span className={`text-xs font-mono font-medium px-1.5 py-0.5 rounded border ${badge.bg} ${badge.color}`}>
                          {badge.label}
                        </span>
                      </div>

                      {/* Hover Overlay with Quick Actions */}
                      <div className="absolute inset-x-0 bottom-0 bg-surface/95 border-t border-border-subtle opacity-100 sm:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 flex items-center justify-center gap-2 p-2">
                        <button
                          onClick={() => handleRead(file)}
                          className="bg-primary hover:bg-primary-hover text-on-primary px-3 py-1 rounded-md font-medium text-xs transition-colors cursor-pointer"
                        >
                          Open
                        </button>
                        <button
                          onClick={() => handleOpenInNewTab(file)}
                          className="bg-surface hover:bg-surface-hover text-foreground border border-border-subtle px-2.5 py-1 rounded-md font-medium text-xs transition-colors cursor-pointer"
                        >
                          + Tab
                        </button>
                      </div>
                    </div>

                    {/* Card Footer Info */}
                    <div className="p-3 flex-1 flex flex-col justify-between bg-surface">
                      <div className="flex justify-between items-start gap-1.5">
                        <div className="flex-1 min-w-0">
                          {editingFileId === file.id ? (
                            <div className="space-y-1.5">
                              <input
                                type="text"
                                value={newFileName}
                                onChange={(e) => setNewFileName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleRename(file.id);
                                  if (e.key === "Escape") {
                                    setEditingFileId(null);
                                    setNewFileName("");
                                  }
                                }}
                                className="w-full px-2 py-1 bg-background border border-primary rounded-lg text-foreground text-xs focus:outline-none"
                                autoFocus
                              />
                              <div className="flex gap-1.5">
                                <button
                                  disabled={mutating}
                                  onClick={() => handleRename(file.id)}
                                  className="flex-1 px-2 py-1 bg-primary hover:bg-primary-hover text-on-primary rounded-md text-xs font-medium transition-colors"
                                >
                                  Save
                                </button>
                                <button
                                  onClick={() => {
                                    setEditingFileId(null);
                                    setNewFileName("");
                                  }}
                                  className="flex-1 px-2 py-1 bg-border-subtle text-foreground rounded-md text-xs font-medium transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <h3
                                className="font-medium text-xs sm:text-sm text-foreground line-clamp-1 leading-tight mb-0.5 group-hover:text-primary transition-colors"
                                title={file.name}
                              >
                                {file.name}
                              </h3>
                              <p className="text-xs text-foreground-muted flex items-center gap-1.5 truncate">
                                <span>{file.metadata.size}</span>
                                {file.metadata.updated && (
                                  <>
                                    <span className="w-1 h-1 rounded-full bg-border-subtle shrink-0" />
                                    <span className="truncate">
                                      {new Date(file.metadata.updated).toLocaleDateString()}
                                    </span>
                                  </>
                                )}
                              </p>
                            </>
                          )}
                        </div>

                        {editingFileId !== file.id && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingFileId(file.id);
                                setNewFileName(file.name);
                              }}
                              className="text-foreground-muted hover:text-primary transition-colors p-1 rounded-md hover:bg-surface-hover"
                              title="Rename file"
                            >
                              <Edit2 size={14} strokeWidth={1.5} />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDelete(file.name, file.id);
                              }}
                              className="text-foreground-muted hover:text-foreground transition-colors p-1 rounded-md hover:bg-foreground/10"
                              title="Delete file"
                            >
                              <Trash2 size={14} strokeWidth={1.5} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex justify-center items-center gap-2.5 pb-8">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="mfr-button-secondary min-h-8 px-3 py-1.5 text-xs"
                >
                  Previous
                </button>
                <div className="px-3 py-1.5 bg-surface border border-border-subtle rounded-lg text-foreground-muted text-xs font-mono tabular-nums">
                  Page <span className="text-foreground font-medium">{page}</span> of{" "}
                  <span className="text-foreground font-medium">{totalPages}</span>
                </div>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="mfr-button-secondary min-h-8 px-3 py-1.5 text-xs"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      {/* Delete Confirmation Modal */}
      {fileToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-surface border border-border-subtle rounded-xl p-6 max-w-sm w-full space-y-4">
            <div className="w-10 h-10 rounded-lg bg-surface-hover border border-border-subtle text-foreground flex items-center justify-center">
              <Trash2 size={20} />
            </div>
            <div>
              <h3 className="text-base font-medium text-foreground mb-1">Delete document</h3>
              <p className="text-foreground-muted text-xs leading-relaxed">
                Are you sure you want to delete{" "}
                <span className="font-medium text-foreground">&quot;{fileToDelete.name}&quot;</span>? This action cannot be undone.
              </p>
            </div>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setFileToDelete(null)}
                className="mfr-button-secondary flex-1 min-h-9 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                className="mfr-button-primary flex-1 min-h-9 py-1.5 text-xs"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
