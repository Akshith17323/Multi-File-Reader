import { saveLocalFileToLibrary } from "@/utils/localLibrary";

// Browsers cannot reopen a file from disk, so bytes picked in the web app live in
// IndexedDB under a stable browser:// id. Blob URLs are rebuilt per page load.
const DB_NAME = "mfr-browser-files";
const STORE_NAME = "files";
const PREFIX = "browser://";

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  epub: "application/epub+zip",
  txt: "text/plain",
  md: "text/markdown",
};

interface BrowserFileRecord {
  id: string;
  name: string;
  type: string;
  size: number;
  lastModified: number;
  blob: Blob;
}

const objectUrls = new Map<string, string>();
let hydration: Promise<void> | null = null;

export function isBrowserFileUrl(url: string): boolean {
  return url.startsWith(PREFIX);
}

export function browserObjectUrl(url: string): string | undefined {
  return objectUrls.get(url);
}

function extension(name: string): string {
  return name.toLowerCase().split(".").pop() || "";
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open browser storage"));
  });
}

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(db => new Promise<T>((resolve, reject) => {
    const request = action(db.transaction(STORE_NAME, mode).objectStore(STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Browser storage request failed"));
  }));
}

/** Rebuilds blob URLs for saved files. Safe to call repeatedly; runs once per page load. */
export function hydrateBrowserFiles(): Promise<void> {
  hydration ??= run<BrowserFileRecord[]>("readonly", store => store.getAll())
    .then(records => {
      for (const record of records) {
        if (!objectUrls.has(record.id)) objectUrls.set(record.id, URL.createObjectURL(record.blob));
      }
    })
    .catch(error => {
      // Private mode or a blocked database leaves the app usable without saved files.
      console.warn("Could not restore browser files:", error);
    });
  return hydration;
}

export function pickBrowserFiles(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = Object.keys(CONTENT_TYPES).map(ext => `.${ext}`).join(",");
    input.addEventListener("change", () => resolve(Array.from(input.files ?? [])));
    (input as HTMLInputElement & { oncancel: (() => void) | null }).oncancel = () => resolve([]);
    input.click();
  });
}

export async function saveBrowserFiles(files: File[]): Promise<{ urls: string[]; skipped: number }> {
  const urls: string[] = [];
  let skipped = 0;
  for (const file of files) {
    const format = extension(file.name);
    if (!CONTENT_TYPES[format]) { skipped++; continue; }
    const id = `${PREFIX}${crypto.randomUUID()}`;
    try {
      await run("readwrite", store => store.put({
        id, name: file.name, type: file.type, size: file.size, lastModified: file.lastModified, blob: file,
      } satisfies BrowserFileRecord));
    } catch (error) {
      if (error instanceof DOMException && error.name === "QuotaExceededError") {
        throw new Error(`Not enough browser storage for "${file.name}". Remove a document and try again.`);
      }
      throw error;
    }
    objectUrls.set(id, URL.createObjectURL(file));
    await saveLocalFileToLibrary({ name: file.name, url: id, size: file.size, contentType: CONTENT_TYPES[format] }, false);
    urls.push(id);
  }
  return { urls, skipped };
}

export async function openBrowserFiles(): Promise<{ urls: string[]; skipped: number }> {
  return saveBrowserFiles(await pickBrowserFiles());
}

/** Removes the stored copy only; the library record is removed by the caller. */
export async function deleteBrowserFile(url: string): Promise<void> {
  const objectUrl = objectUrls.get(url);
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrls.delete(url); }
  await run("readwrite", store => store.delete(url)).catch(error => console.warn("Could not delete browser file:", error));
}
