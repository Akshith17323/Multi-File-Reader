import { scopedStorageKey } from "./storageScope";
export interface AnnotationRecord {
  id: string;
  fileUrl: string;
  type: "highlight" | "note" | "bookmark";
  pageNumber?: number;
  cfi?: string;
  selectedText?: string;
  color?: string; // hex or CSS color
  note?: string;
  createdAt: string;
  updatedAt?: string;
}

const LOCAL_ANNOTATIONS_KEY_PREFIX = "mfr_local_annotations_";

function getStorageKey(fileUrl: string): string {
  return scopedStorageKey(`${LOCAL_ANNOTATIONS_KEY_PREFIX}${encodeURIComponent(fileUrl)}`);
}

export function getLocalAnnotations(fileUrl: string): AnnotationRecord[] {
  if (typeof window === "undefined" || !fileUrl) return [];
  try {
    const raw = localStorage.getItem(getStorageKey(fileUrl));
    return raw ? JSON.parse(raw) : [];
  } catch (err) {
    console.warn("Failed to load local annotations:", err);
    return [];
  }
}

export function migrateLocalAnnotations(oldUrl: string, newUrl: string): void {
  if (typeof window === "undefined" || !oldUrl || !newUrl) return;
  try {
    const existing = getLocalAnnotations(oldUrl);
    if (existing.length === 0) return;
    const updated = existing.map((a) => ({ ...a, fileUrl: newUrl }));
    localStorage.setItem(getStorageKey(newUrl), JSON.stringify(updated));
    localStorage.removeItem(getStorageKey(oldUrl));
  } catch (err) {
    console.warn("Failed to migrate local annotations:", err);
  }
}
