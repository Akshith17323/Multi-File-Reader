import { scopedStorageKey } from "./storageScope";
import { apiClient } from "@/services/apiClient";

// Server edits for local files are best effort: the local library stays the source of
// truth offline, so failed deletions and renames wait here and replay when the backend
// answers again.
const PENDING_KEY = "mfr_pending_file_mutations";

export interface FileUpdateChanges {
  fileName?: string;
  fileUrl?: string;
  fileSize?: string;
  fileType?: string;
}

export interface PendingFileMutation {
  id: string;
  fileId: string;
  fileUrl: string;
  kind: "delete" | "update";
  changes?: FileUpdateChanges;
}

const newId = () => `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

function readMutations(): PendingFileMutation[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(scopedStorageKey(PENDING_KEY)) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((item): item is PendingFileMutation =>
          Boolean(item) && typeof item.fileId === "string" && (item.kind === "delete" || item.kind === "update"))
      : [];
  } catch {
    return [];
  }
}

function writeMutations(mutations: PendingFileMutation[]): void {
  try {
    localStorage.setItem(scopedStorageKey(PENDING_KEY), JSON.stringify(mutations));
  } catch (err) {
    console.warn("Failed to store pending file changes:", err);
  }
}

/** A change that reached the backend replaces anything still queued for that file. */
function dropPendingMutation(fileId: string): void {
  const mutations = readMutations();
  const remaining = mutations.filter(item => item.fileId !== fileId);
  if (remaining.length !== mutations.length) writeMutations(remaining);
}

export function getPendingFileMutations(): PendingFileMutation[] {
  return readMutations();
}

export function queueFileDeletion(fileId: string, fileUrl: string): void {
  // A deletion supersedes any queued edit for the same file.
  writeMutations([...readMutations().filter(item => item.fileId !== fileId), { id: newId(), fileId, fileUrl, kind: "delete" }]);
}

export function queueFileUpdate(fileId: string, fileUrl: string, changes: FileUpdateChanges): void {
  const mutations = readMutations();
  if (mutations.some(item => item.fileId === fileId && item.kind === "delete")) return;
  const existing = mutations.find(item => item.fileId === fileId && item.kind === "update");
  writeMutations([
    ...mutations.filter(item => !(item.fileId === fileId && item.kind === "update")),
    { id: newId(), fileId, fileUrl, kind: "update", changes: { ...existing?.changes, ...changes } },
  ]);
}

/** Re-adding a file the user deleted cancels the queued server deletion. */
export function cancelPendingFileDeletion(fileUrl: string): void {
  const mutations = readMutations();
  const remaining = mutations.filter(item => !(item.kind === "delete" && item.fileUrl === fileUrl));
  if (remaining.length !== mutations.length) writeMutations(remaining);
}

/** Applied to server results so queued local changes win until they replay. */
export function applyPendingFileChanges<T extends { id: string; name: string; url: string }>(files: T[]): T[] {
  const mutations = readMutations();
  if (!mutations.length) return files;
  return files.flatMap(file => {
    const mutation = mutations.find(item => item.fileId === file.id);
    if (!mutation) return [file];
    if (mutation.kind === "delete") return [];
    const { fileName, fileUrl } = mutation.changes || {};
    return [{ ...file, ...(fileName ? { name: fileName } : {}), ...(fileUrl ? { url: fileUrl } : {}) }];
  });
}

function canSync(token: string | null): token is string {
  return Boolean(token) && typeof window !== "undefined" && localStorage.getItem("token") === token;
}

/** 4xx rejections (other than auth or throttling) will never succeed on retry. */
function isRejected(error: unknown): boolean {
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" && status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

let replaying: Promise<void> | null = null;

async function replayPendingFileMutations(token: string): Promise<void> {
  // Later passes pick up changes queued while this one runs.
  for (let pass = 0; pass < 3; pass++) {
    const snapshot = readMutations();
    if (!snapshot.length) return;
    for (const mutation of snapshot) {
      if (!canSync(token)) return;
      try {
        if (mutation.kind === "delete") await apiClient.deleteFile(token, mutation.fileId);
        else if (mutation.changes) await apiClient.updateFile(token, mutation.fileId, mutation.changes);
      } catch (error) {
        if (!isRejected(error)) {
          console.warn("File change is saved locally; cloud sync will retry:", error);
          return;
        }
        console.warn("Dropping a file change the backend rejected:", error);
      }
      writeMutations(readMutations().filter(item => item.id !== mutation.id));
    }
  }
}

export function syncPendingFileMutations(token: string | null): Promise<void> {
  if (!canSync(token)) return Promise.resolve();
  // One replay at a time; online, focus, and auth events often arrive together.
  replaying ??= replayPendingFileMutations(token).finally(() => { replaying = null; });
  return replaying;
}

/**
 * Removes the server row, or queues the deletion when the backend is unreachable.
 * Returns true when the server is already in sync with this device.
 */
export async function syncFileDeletion(token: string | null, fileId: string, fileUrl: string): Promise<boolean> {
  if (!token || fileId.startsWith("local_")) return true;
  try {
    await apiClient.deleteFile(token, fileId);
    dropPendingMutation(fileId);
    return true;
  } catch (error) {
    if (isRejected(error)) {
      console.warn("The backend rejected this deletion; the file stays local only:", error);
      dropPendingMutation(fileId);
      return true;
    }
    if (canSync(token)) {
      queueFileDeletion(fileId, fileUrl);
      void syncPendingFileMutations(token);
    }
    return false;
  }
}

/**
 * Saves a rename or relink on the server, or queues it when the backend is unreachable.
 * Returns true when the server is already in sync with this device.
 */
export async function syncFileUpdate(
  token: string | null,
  fileId: string,
  fileUrl: string,
  changes: FileUpdateChanges,
): Promise<boolean> {
  if (!token || !fileId || fileId.startsWith("local_")) return true;
  try {
    await apiClient.updateFile(token, fileId, changes);
    dropPendingMutation(fileId);
    return true;
  } catch (error) {
    if (isRejected(error)) {
      console.warn("The backend rejected this file change; it stays on this device only:", error);
      dropPendingMutation(fileId);
      return true;
    }
    if (canSync(token)) {
      queueFileUpdate(fileId, fileUrl, changes);
      void syncPendingFileMutations(token);
    }
    return false;
  }
}
