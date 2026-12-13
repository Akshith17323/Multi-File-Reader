"use client";

import { useState, useEffect, Suspense, useRef, useCallback } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import UnifiedReaderLayout from "@/components/UnifiedReaderLayout";
import { FileTabData } from "@/components/FileTab";
import { ReaderFactory, ReaderRenderer } from "@/components/readers/ReaderFactory";
import {
    ReaderLocationState,
    ReaderHandle,
    ViewMode,
    FitMode,
    ReaderViewOptions,
    ReaderStatus,
} from "@/components/readers/types";
import { isElectron } from "@/hooks/useEnvironment";
import { saveLocalFileToLibrary, updateLocalLibraryFile } from "@/utils/localLibrary";
import { getBookmarkUnified, saveBookmarkUnified, deleteBookmarkUnified, flushBookmarkSync } from "@/utils/localBookmarks";
import { saveReaderSession, getLastReaderSession, clearReaderSession, createReaderUrl, parseReaderFiles, clampActiveIndex } from "@/utils/readerSession";
import { getFileName, normalizeFileUrl, isLocalFileUrl, isLegacyCloudUrl } from "@/utils/fileUrls";
import { getLocalLibraryFiles } from "@/utils/localLibrary";
import { apiClient } from "@/services/apiClient";
import { syncFileUpdate } from "@/utils/pendingFileMutations";
import { DocumentSearch } from "@/components/DocumentSearch";
import { migrateLocalAnnotations } from "@/utils/localAnnotations";
import { AlertTriangle, Link2 } from "lucide-react";
import InlineNotice, { type NoticeMessage } from "@/components/ui/InlineNotice";
import { CLOUD_STORAGE_UNAVAILABLE_MESSAGE } from "@/config/serviceStatus";
import ReaderFilePicker from '@/components/ReaderFilePicker';
import { hydrateBrowserFiles, openBrowserFiles } from '@/services/browserFiles';
import { DEFAULT_READER_OPTIONS, addReaderTab, getIndexAfterTabClose, readerTabId, readerPanelId } from '@/utils/readerTabs';

function localStorageSafeToken() {
    return typeof window === "undefined" ? null : localStorage.getItem("token");
}

function ReaderContent() {
    const searchParams = useSearchParams();
    const router = useRouter();

    // Parse file URLs and active index from query params
    const filesParam = searchParams.get("files");
    const activeParam = searchParams.get("active");
    const accountScope = useRef(localStorageSafeToken());
    const appliedUrl = useRef<string | null>(null);
    const pendingNavigation = useRef<string | null>(null);

    const [openFiles, setOpenFiles] = useState<FileTabData[]>([]);
    const [activeFileIndex, setActiveFileIndex] = useState(0);
    const [isInitialized, setIsInitialized] = useState(false);
    const [offlineFiles, setOfflineFiles] = useState<
        Record<string, { exists: boolean; path: string; error?: string; readable?: boolean; isLocal?: boolean }>
    >({});
    const [isRelinking, setIsRelinking] = useState(false);
    const [notice, setNotice] = useState<NoticeMessage | null>(null);
    const [loadedBookmarks, setLoadedBookmarks] = useState<Record<string, boolean>>({});
    const bookmarkRequests = useRef(new Map<string, {
        token: string | null;
        promise: ReturnType<typeof getBookmarkUnified>;
    }>());
    const [initialLocations, setInitialLocations] = useState<Record<string, ReaderLocationState>>({});
    const [tabOptions, setTabOptions] = useState<Record<string, ReaderViewOptions>>({});
    const [readerStatuses, setReaderStatuses] = useState<Record<string, ReaderStatus>>({});
    const [startedTabs, setStartedTabs] = useState<Record<string, boolean>>({});
    const [retryCounts, setRetryCounts] = useState<Record<string, number>>({});
    const [isPickerOpen, setIsPickerOpen] = useState(false);
    const openingLocal = useRef(false);

    useEffect(() => {
        const checkAccount = () => {
            if (localStorage.getItem("token") !== accountScope.current) router.replace("/auth/login");
        };
        window.addEventListener("auth-change", checkAccount);
        window.addEventListener("storage", checkAccount);
        return () => { window.removeEventListener("auth-change", checkAccount); window.removeEventListener("storage", checkAccount); };
    }, [router]);

    // Common view options
    const activeOptions = tabOptions[openFiles[activeFileIndex]?.id] || DEFAULT_READER_OPTIONS;
    const { viewMode, fitMode, zoom, fontSize } = activeOptions;
    const updateViewOptions = (changes: Partial<ReaderViewOptions>) => {
        const id = openFiles[activeFileIndex]?.id;
        if (id) setTabOptions(prev => ({ ...prev, [id]: { ...(prev[id] || DEFAULT_READER_OPTIONS), ...changes } }));
    };

    // Multi-tab location state dictionary (keyed by tab file ID)
    const [tabStates, setTabStates] = useState<Record<string, ReaderLocationState>>({});

    // Polymorphic handles for each active reader instance
    const readerRefs = useRef<Record<string, ReaderHandle | null>>({});

    // Extensibility State (Search & Annotations)
    const [isSearchOpen, setIsSearchOpen] = useState(false);

    // Initialize files from URL params or restore last session
    useEffect(() => {
        let canceled = false;
        const initialize = async () => {
        // Saved browser files need their blob URLs rebuilt before any tab renders.
        await hydrateBrowserFiles();
        if (canceled) return;
        if (!filesParam) {
            const lastSession = getLastReaderSession();
            if (lastSession && lastSession.fileUrls.length > 0) {
                router.replace(createReaderUrl(lastSession.fileUrls, lastSession.activeIndex));
                return;
            }
            router.push("/files");
            return;
        }

        try {
            const fileUrls = parseReaderFiles(filesParam);
            if (!fileUrls.length && filesParam !== '[]') { router.replace("/files"); return; }
            const incomingUrl = createReaderUrl(fileUrls, Number(activeParam));
            if (appliedUrl.current === incomingUrl) return;
            appliedUrl.current = incomingUrl;
            pendingNavigation.current = incomingUrl;

            const files: FileTabData[] = fileUrls.map((url) => {
                const record = getLocalLibraryFiles().find(file => file.url === url);
                const fileName = record?.name || getFileName(url);
                // browser:// URLs carry no extension, so the saved content type names the format.
                const fileType = ReaderFactory.detectFileType(record?.metadata.contentType || url);

                return {
                    id: url,
                    url,
                    name: fileName,
                    type: fileType,
                };
            });

            setOpenFiles(prev => files.map(file => prev.find(existing => existing.url === file.url) || file));
            const retain = <T,>(values: Record<string, T>) => Object.fromEntries(Object.entries(values).filter(([id]) => files.some(file => file.id === id)));
            setLoadedBookmarks(retain); setInitialLocations(retain); setStartedTabs(retain); setReaderStatuses(retain); setTabStates(retain);
            setActiveFileIndex(clampActiveIndex(Number(activeParam), files.length));
            setIsInitialized(true);

        } catch (error) {
            console.error("Error parsing files:", error);
            router.push("/files");
        }
        };
        void initialize();
        return () => { canceled = true; };
    }, [filesParam, activeParam, router]);

    // Update URL and persist session when tabs or active file changes
    useEffect(() => {
        if (!isInitialized || openFiles.length === 0) return;

        const fileUrls = openFiles.map((f) => f.url);
        const newUrl = createReaderUrl(fileUrls, activeFileIndex);
        // Wait for externally navigated tabs to render before persisting their state.
        if (pendingNavigation.current && pendingNavigation.current !== newUrl) return;
        pendingNavigation.current = null;
        appliedUrl.current = newUrl;
        sessionStorage.setItem("readerFiles", JSON.stringify(fileUrls));
        saveReaderSession(fileUrls, activeFileIndex);
        if (`${window.location.pathname}${window.location.search}` !== newUrl) window.history.replaceState(null, "", newUrl);
    }, [openFiles, activeFileIndex, isInitialized]);

    // Share each open tab's bookmark request across effect reruns.
    useEffect(() => {
        const requests = bookmarkRequests.current;
        const openIds = new Set(openFiles.map(file => file.id));
        for (const id of requests.keys()) {
            if (!openIds.has(id)) requests.delete(id);
        }
        if (!isInitialized || openFiles.length === 0) return;

        let canceled = false;
        const token = localStorage.getItem("token");
        const load = async () => {
            await Promise.all(openFiles.filter(file => !loadedBookmarks[file.id]).map(async file => {
                let request = requests.get(file.id);
                if (!request || request.token !== token) {
                    request = { token, promise: getBookmarkUnified(token, file.url) };
                    requests.set(file.id, request);
                }
                const data = await request.promise;
                if (canceled || localStorage.getItem("token") !== token) return;
                const location = { pageNumber: data?.pageNumber, totalPages: data?.totalPages, cfi: data?.cfi, progress: data?.progress };
                setInitialLocations(prev => ({ ...prev, [file.id]: location }));
                setTabStates(prev => ({ ...prev, [file.id]: location }));
                setLoadedBookmarks(prev => ({ ...prev, [file.id]: true }));
                if (data?.fileName && data.fileName !== 'Unknown') setOpenFiles(prev => prev.map(item => item.id === file.id ? { ...item, name: data.fileName! } : item));
            }));
        };
        void load();
        return () => { canceled = true; };
    }, [openFiles, isInitialized, loadedBookmarks]);

    // Save bookmark for specific file tab
    const saveBookmark = useCallback(async (fileId: string, location: ReaderLocationState) => {
        const file = openFiles.find((f) => f.id === fileId);
        if (!file || !loadedBookmarks[file.id]) return;

        try {
            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            await saveBookmarkUnified(token, {
                fileUrl: file.url,
                fileName: file.name,
                pageNumber: location.pageNumber,
                totalPages: location.totalPages,
                cfi: location.cfi,
                progress: location.progress,
            });
        } catch (err) {
            console.error("Failed to save bookmark", err);
        }
    }, [openFiles, loadedBookmarks]);

    // Check if active local file is missing/moved on disk
    useEffect(() => {
        if (!isInitialized || openFiles.length === 0) return;
        if (!isElectron() || !(window as any).electronAPI?.invoke) return;

        const currentActive = openFiles[activeFileIndex];
        if (!currentActive) return;

        const isLocal = isLocalFileUrl(currentActive.url);

        if (!isLocal) return;

        (window as any).electronAPI
            .invoke("check-local-files-status", [currentActive.url])
            .then((statusMap: Record<string, { exists: boolean; path: string; error?: string }>) => {
                if (statusMap) {
                    setOfflineFiles((prev) => ({ ...prev, ...statusMap }));
                }
            })
            .catch((err: any) => console.warn("Failed to check active file status:", err));
    }, [activeFileIndex, openFiles, isInitialized]);

    const activeFile = openFiles[activeFileIndex];
    const cloudUnavailable = !!activeFile && isLegacyCloudUrl(activeFile.url);
    const activeLocation = activeFile ? tabStates[activeFile.id] : undefined;
    const activeStatus = activeFile ? readerStatuses[activeFile.id] || 'loading' : 'loading';
    useEffect(() => {
        if (activeFile) setStartedTabs(prev => prev[activeFile.id] ? prev : { ...prev, [activeFile.id]: true });
    }, [activeFile]);
    const addFile = (file: FileTabData) => {
        const next = addReaderTab(openFiles, file);
        setOpenFiles(next.files); setActiveFileIndex(next.activeIndex); setIsPickerOpen(false); setIsSearchOpen(false);
    };
    const isOffline = activeFile ? offlineFiles[activeFile.url]?.exists === false || offlineFiles[activeFile.url]?.readable === false : false;
    const offlinePath = activeFile ? offlineFiles[activeFile.url]?.path || activeFile.url : "";

    const handleRelinkActiveFile = async () => {
        if (!activeFile) return;
        setNotice(null);
        try {
            if (!(window as any).electronAPI?.invoke) {
                setNotice({ tone: "info", message: "Find local files in the desktop app." });
                return;
            }

            setIsRelinking(true);
            const result = await (window as any).electronAPI.invoke("relink-local-file", {
                oldUrl: activeFile.url,
                originalFileName: activeFile.name,
            });

            if (!result || result.canceled) {
                setIsRelinking(false);
                return;
            }

            if (result.error) {
                setNotice({ tone: "error", message: `Could not open file: ${result.error}` });
                setIsRelinking(false);
                return;
            }

            const oldUrl = activeFile.url;
            const newUrl = normalizeFileUrl(result.newUrl);
            if (newUrl === oldUrl) {
                setOfflineFiles(prev => ({ ...prev, [newUrl]: { exists: true, readable: true, path: result.newPath } }));
                setNotice({ tone: "success", message: "File is available again." });
                return;
            }
            const localFile = getLocalLibraryFiles().find(file => normalizeFileUrl(file.url) === oldUrl);
            let libraryFile = localFile;
            const currentToken = localStorage.getItem("token");
            await flushBookmarkSync(currentToken, oldUrl);
            const oldBookmark = await getBookmarkUnified(currentToken, oldUrl);
            if (!libraryFile && currentToken) {
                try {
                    const remote = await apiClient.getAllFiles(currentToken, `search=${encodeURIComponent(activeFile.name)}&limit=100`);
                    libraryFile = remote.files?.find((file: { url: string }) => normalizeFileUrl(file.url) === oldUrl);
                } catch (err) {
                    // The local copy can be relinked without the backend; the cloud row waits for the queue.
                    console.warn("Could not look up this file in the cloud:", err);
                }
            }
            if (libraryFile) {
                void syncFileUpdate(currentToken, libraryFile.id, oldUrl, { fileUrl: newUrl, fileName: result.fileName, fileSize: result.fileSize, fileType: result.fileType });
            }
            if (localFile) updateLocalLibraryFile(localFile.url, { url: newUrl, name: result.fileName });
            else await saveLocalFileToLibrary({ name: result.fileName, url: newUrl, size: result.fileSize, contentType: result.fileType });
            const newName = result.fileName;

            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            try {
                if (oldBookmark) {
                    await saveBookmarkUnified(token, {
                        ...oldBookmark,
                        fileUrl: newUrl,
                        fileName: newName,
                    });
                    await deleteBookmarkUnified(token, oldUrl);
                }
            } catch (bErr) {
                console.warn("Could not migrate bookmark on relink:", bErr);
            }

            migrateLocalAnnotations(oldUrl, newUrl);

            const updatedFiles = openFiles.map((file, index) => {
                if (index === activeFileIndex) {
                    const fileType = ReaderFactory.detectFileType(newUrl);
                    return {
                        ...file,
                        id: newUrl,
                        url: newUrl,
                        name: newName,
                        type: fileType,
                    };
                }
                return file;
            });

            const restoredLocation = activeLocation || oldBookmark || {};
            setInitialLocations(prev => ({ ...prev, [newUrl]: restoredLocation }));
            setTabStates(prev => ({ ...prev, [newUrl]: restoredLocation }));
            setLoadedBookmarks(prev => ({ ...prev, [newUrl]: true }));
            setTabOptions(prev => ({...prev, [newUrl]: prev[oldUrl] || DEFAULT_READER_OPTIONS}));
            setStartedTabs(prev => ({...prev, [newUrl]: true}));
            const uniqueFiles = updatedFiles.filter((file, index, files) => files.findIndex(item => item.url === file.url) === index);
            setOpenFiles(uniqueFiles);
            setActiveFileIndex(uniqueFiles.findIndex(file => file.url === newUrl));

            setOfflineFiles((prev) => {
                const next = { ...prev };
                delete next[oldUrl];
                next[newUrl] = { exists: true, readable: true, path: result.newPath };
                return next;
            });

            setNotice({ tone: "success", message: `File found: "${newName}"` });
        } catch (err: any) {
            setNotice({ tone: "error", message: err.message || "Could not find file" });
        } finally {
            setIsRelinking(false);
        }
    };

    const handleOpenLocalFile = async () => {
        if (openingLocal.current) return;
        openingLocal.current = true;
        setNotice(null);
        try {
            if (!(window as any).electronAPI?.invoke) {
                const result = await openBrowserFiles();
                if (!result.urls.length) {
                    if (result.skipped) setNotice({ tone: "warning", message: "Only PDF, EPUB, TXT, and Markdown files can be opened." });
                    return;
                }
                const tabs: FileTabData[] = result.urls.map(url => {
                    const record = getLocalLibraryFiles().find(file => file.url === url);
                    return { id: url, url, name: record?.name || getFileName(url), type: ReaderFactory.detectFileType(record?.metadata.contentType || url) };
                });
                setOpenFiles(prev => tabs.reduce((files, tab) => addReaderTab(files, tab).files, prev));
                setActiveFileIndex(openFiles.length + tabs.length - 1);
                setIsPickerOpen(false);
                setIsSearchOpen(false);
                setNotice({
                    tone: "success",
                    message: `Opened ${tabs.length} ${tabs.length === 1 ? "document" : "documents"} from this computer.`,
                });
                return;
            }

            const result = await (window as any).electronAPI.invoke("open-local-file");
            if (!result || result.canceled) return;

            if (result.error) {
                setNotice({ tone: "error", message: `Could not access file: ${result.error}` });
                return;
            }
            if (!result.url) return;

            await saveLocalFileToLibrary({
                name: result.fileName,
                url: result.url,
                size: result.fileSize,
                contentType: result.fileType,
            });

            const existingIndex = openFiles.findIndex((f) => f.url === result.url);
            if (existingIndex >= 0) {
                setActiveFileIndex(existingIndex);
                setIsPickerOpen(false);
                setNotice({ tone: "info", message: `Switched to "${result.fileName}"` });
                return;
            }

            const fileType = ReaderFactory.detectFileType(result.url);

            const newTabData: FileTabData = {
                id: result.url,
                url: result.url,
                name: result.fileName,
                type: fileType,
            };

            addFile(newTabData);
            setNotice({ tone: "success", message: `Opened "${result.fileName}" in a new tab.` });
        } catch (err: any) {
            setNotice({ tone: "error", message: err.message || "Failed to open local file" });
        } finally {
            openingLocal.current = false;
        }
    };

    const handleTabLocationChange = useCallback((fileId: string, location: ReaderLocationState) => {
        setTabStates((prev) => ({
            ...prev,
            [fileId]: {
                ...prev[fileId],
                ...location,
            },
        }));
        saveBookmark(fileId, location);
    }, [saveBookmark]);

    const handleTabChange = (index: number) => {
        setActiveFileIndex(clampActiveIndex(index, openFiles.length));
    };

    const handleTabClose = (index: number) => {
        const closedFile = openFiles[index];
        if (!closedFile) return;
        const newFiles = openFiles.filter((_, i) => i !== index);

        if (closedFile) {
            delete readerRefs.current[closedFile.id];
            setLoadedBookmarks(prev => {
                const updated = { ...prev };
                delete updated[closedFile.id];
                return updated;
            });
            setInitialLocations(prev => {
                const updated = { ...prev };
                delete updated[closedFile.id];
                return updated;
            });
            setTabStates((prev) => {
                const updated = { ...prev };
                delete updated[closedFile.id];
                return updated;
            });
        }

        const remove = <T,>(values: Record<string,T>) => { const next = {...values}; delete next[closedFile.id]; return next; };
        setStartedTabs(remove); setReaderStatuses(remove); setRetryCounts(remove); setTabOptions(remove);
        void flushBookmarkSync(localStorage.getItem('token'), closedFile.url);
        if (newFiles.length === 0) {
            setOpenFiles([]);
            clearReaderSession();
            sessionStorage.removeItem("readerFiles");
            setActiveFileIndex(0);
            const emptyUrl = createReaderUrl([]);
            appliedUrl.current = emptyUrl;
            pendingNavigation.current = null;
            window.history.replaceState(null, '', emptyUrl);
            setIsSearchOpen(false);
            return;
        }

        setOpenFiles(newFiles);

        const nextIndex = getIndexAfterTabClose(activeFileIndex, index, openFiles.length);
        setActiveFileIndex(nextIndex);
        requestAnimationFrame(() => document.getElementById(readerTabId(newFiles[nextIndex].id))?.focus());
    };

    // Polymorphic Next/Prev Page Actions
    const handleNextPage = useCallback(() => {
        if (!activeFile || activeStatus !== 'ready' || isOffline || cloudUnavailable) return;
        readerRefs.current[activeFile.id]?.next();
    }, [activeFile, activeStatus, isOffline, cloudUnavailable]);

    const handlePrevPage = useCallback(() => {
        if (!activeFile || activeStatus !== 'ready' || isOffline || cloudUnavailable) return;
        readerRefs.current[activeFile.id]?.prev();
    }, [activeFile, activeStatus, isOffline, cloudUnavailable]);

    // Keyboard navigation & search shortcut
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (e.defaultPrevented || isPickerOpen || target?.closest('dialog, [role="tablist"]')) return;
            if (e.key === "Escape") { setIsSearchOpen(false); return; }
            if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
                e.preventDefault();
                if (activeStatus === 'ready' && !isOffline && !cloudUnavailable) setIsSearchOpen(true);
                return;
            }
            if (e.key === "ArrowRight") {
                e.preventDefault();
                handleNextPage();
            } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                handlePrevPage();
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [handleNextPage, handlePrevPage, isPickerOpen, activeStatus, isOffline, cloudUnavailable]);

    if (!isInitialized) {
        return (
            <div className="h-[calc(100svh-var(--titlebar-height))] bg-background flex items-center justify-center text-foreground">
                <p>Loading...</p>
            </div>
        );
    }

    return (
        <UnifiedReaderLayout
            openFiles={openFiles}
            activeFileIndex={activeFileIndex}
            onTabChange={handleTabChange}
            onTabClose={handleTabClose}
            onAddFile={() => { setNotice(null); setIsPickerOpen(true); }}
            currentPage={activeLocation?.pageNumber}
            totalPages={activeLocation?.totalPages}
            progress={activeLocation?.progress}
            atStart={activeLocation?.atStart}
            atEnd={activeLocation?.atEnd}
            status={isOffline || cloudUnavailable ? 'error' : activeStatus}
            onGoToPage={page => activeFile && readerRefs.current[activeFile.id]?.goToPage?.(page)}
            onNextPage={handleNextPage}
            onPrevPage={handlePrevPage}
            viewMode={viewMode}
            onViewModeChange={(mode: ViewMode) => updateViewOptions({ viewMode: mode })}
            fitMode={fitMode}
            onFitModeChange={(mode: FitMode) => updateViewOptions({ fitMode: mode })}
            zoom={zoom}
            onZoomIn={() => updateViewOptions({ zoom: Math.min(2, Math.round((zoom + .1) * 10) / 10) })}
            onZoomOut={() => updateViewOptions({ zoom: Math.max(.5, Math.round((zoom - .1) * 10) / 10) })}
            fontSize={fontSize}
            onFontSizeIncrease={() => updateViewOptions({ fontSize: Math.min(200, fontSize + 20) })}
            onFontSizeDecrease={() => updateViewOptions({ fontSize: Math.max(50, fontSize - 20) })}
            isSearchOpen={isSearchOpen}
            onToggleSearch={() => setIsSearchOpen((prev) => !prev)}
        >
            <div className="flex h-full min-h-0 flex-col">
            {notice && !isPickerOpen && <InlineNotice tone={notice.tone} className="m-3 shrink-0" onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}
            {isSearchOpen && !isOffline && !cloudUnavailable && activeFile && <DocumentSearch key={activeFile.id} file={activeFile} onClose={() => setIsSearchOpen(false)} onGoToPage={(page) => readerRefs.current[activeFile.id]?.goToPage?.(page)} onGoToCfi={(cfi) => readerRefs.current[activeFile.id]?.goToCfi?.(cfi)} onGoToLine={line => readerRefs.current[activeFile.id]?.goToLine?.(line)} />}
            <div className="min-h-0 flex-1">
            {openFiles.length === 0 ? <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center"><p className="text-lg font-medium">No tabs. Not even a preface.</p><p className="text-sm text-foreground-muted">Open a document and it gets a tab, not another window.</p><button type="button" className="mfr-button-primary" onClick={() => setIsPickerOpen(true)}>Open a document</button></div> : (
                <div className="relative h-full w-full">
                {cloudUnavailable && <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto bg-background p-4 sm:p-6"><InlineNotice tone="warning" title="Hosted cloud document unavailable" className="max-w-2xl" action={<Link href="/fileupload" className="mfr-button-secondary">Add files</Link>}>{CLOUD_STORAGE_UNAVAILABLE_MESSAGE}</InlineNotice></div>}
                {isOffline && <div className="absolute inset-0 z-30 flex h-full w-full items-center justify-center overflow-y-auto bg-background p-4 text-foreground sm:p-6">
                    <div className="mfr-panel relative z-10 max-w-xl w-full mx-auto rounded-2xl p-5 sm:p-8 flex flex-col items-center text-center">
                        <div className="w-12 h-12 rounded-xl bg-surface-hover border border-border-subtle flex items-center justify-center text-foreground-muted mb-4">
                            <AlertTriangle size={24} strokeWidth={1.5} />
                        </div>

                        <h2 className="text-2xl font-medium tracking-tight text-foreground mb-2">
                            File unavailable
                        </h2>

                        <p className="text-foreground-muted text-sm max-w-md mb-6 leading-relaxed">
                            This file could not be found on your computer. It may have been moved, renamed, or deleted.
                        </p>

                        <div className="w-full bg-background border border-border-subtle rounded-xl p-4 mb-6 text-left">
                            <span className="text-xs font-medium text-foreground-muted block mb-1.5">
                                Last file location
                            </span>
                            <p className="font-mono text-xs sm:text-sm text-foreground break-all select-text bg-surface p-2.5 rounded-lg border border-border-subtle">
                                {offlinePath}
                            </p>
                        </div>

                        <div className="flex flex-col sm:flex-row items-center gap-3 w-full justify-center">
                            <button
                                onClick={handleRelinkActiveFile}
                                disabled={isRelinking}
                                className="mfr-button-primary w-full sm:w-auto"
                            >
                                <Link2 size={18} />
                                <span>{isRelinking ? "Opening…" : "Find file"}</span>
                            </button>

                            <button
                                onClick={() => router.push("/files")}
                                className="mfr-button-secondary w-full sm:w-auto"
                            >
                                Return to Library
                            </button>
                        </div>
                    </div>
                </div>
                }
                {/* Multi-Tab Polymorphic Reader Container */}
                <div className="relative w-full h-full overflow-hidden">
                    {activeFile && !cloudUnavailable && !loadedBookmarks[activeFile.id] && <div role="status" className="flex h-full items-center justify-center text-sm text-foreground-muted">Restoring reading position…</div>}
                    {openFiles.filter(file => loadedBookmarks[file.id] && startedTabs[file.id] && !isLegacyCloudUrl(file.url)).map((file) => {
                        const index = openFiles.findIndex(item => item.id === file.id);
                        const isActive = index === activeFileIndex;
                        return (
                            <div
                                key={file.url}
                                role="tabpanel" id={readerPanelId(file.id)} aria-labelledby={readerTabId(file.id)} hidden={!isActive || isOffline}
                                className={`w-full h-full ${isActive && !isOffline ? "block" : "hidden"}`}
                            >
                                <ReaderRenderer
                                    key={retryCounts[file.id] || 0}
                                    onStatusChange={status => setReaderStatuses(prev => prev[file.id] === status ? prev : { ...prev, [file.id]: status })}
                                    ref={(handle) => {
                                        readerRefs.current[file.id] = handle;
                                    }}
                                    file={file}
                                    isActive={isActive && !isOffline}
                                    viewOptions={tabOptions[file.id] || DEFAULT_READER_OPTIONS}
                                    initialLocation={retryCounts[file.id] ? tabStates[file.id] : initialLocations[file.id]}
                                    onLocationChange={(loc) => handleTabLocationChange(file.id, loc)}
                                />
                            </div>
                        );
                    })}
                </div>
                </div>
            )}
            </div>
            </div>
            {activeFile && !isOffline && !cloudUnavailable && activeStatus === 'error' && <button type="button" className="mfr-button-secondary fixed bottom-6 left-1/2 z-20 -translate-x-1/2" onClick={() => { setReaderStatuses(prev => ({...prev, [activeFile.id]: 'loading'})); setRetryCounts(prev => ({...prev, [activeFile.id]: (prev[activeFile.id] || 0) + 1})); }}>Retry loading document</button>}
            {isPickerOpen && <ReaderFilePicker onClose={() => setIsPickerOpen(false)} onOpen={addFile} onOpenLocal={handleOpenLocalFile} openUrls={openFiles.map(file => file.url)} feedback={notice && <InlineNotice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>} />}
        </UnifiedReaderLayout>
    );
}

export default function ReaderPage() {
    return (
        <Suspense
            fallback={
                <div className="h-[calc(100svh-var(--titlebar-height))] bg-background flex items-center justify-center text-foreground">
                    Loading Reader...
                </div>
            }
        >
            <ReaderContent />
        </Suspense>
    );
}
