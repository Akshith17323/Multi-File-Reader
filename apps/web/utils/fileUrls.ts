import { browserObjectUrl, isBrowserFileUrl } from "@/services/browserFiles";

export function normalizeFileUrl(url: string): string {
  const localUrl = (filePath: string) => {
    const normalized = /^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith('\\\\') ? filePath.replace(/\\/g, '/') : filePath;
    const pathname = normalized.startsWith('/') ? normalized : `/${normalized}`;
    return `mfr-local://localhost${encodeURI(pathname).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
  };
  if (url.startsWith("local://")) return localUrl(url.slice(8));
  if (url.startsWith("file://")) {
    try {
      const parsed = new URL(url);
      return localUrl(decodeURIComponent((parsed.hostname && parsed.hostname !== 'localhost' ? `//${parsed.hostname}` : '') + parsed.pathname));
    } catch { return url; }
  }
  if (url.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(url) || url.startsWith('\\\\')) return localUrl(url);
  if (/^mfr-local:\/\/[a-zA-Z]:/.test(url)) {
    try { return localUrl(decodeURIComponent(url.slice(12))); } catch { return url; }
  }
  return url;
}

export function isLocalFileUrl(url: string): boolean {
  return isBrowserFileUrl(url) || /^(mfr-local|local|file):\/\//.test(url) || url.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(url) || url.startsWith('\\\\');
}

export function getDocumentUrl(url: string): string {
  const normalized = normalizeFileUrl(url);
  // Browser files are opened from IndexedDB; the blob URL exists only for this page load.
  if (isBrowserFileUrl(normalized)) return browserObjectUrl(normalized) ?? normalized;
  // Preserve saved URL identities while avoiding Chromium lowercasing legacy
  // first path segments (for example /Users) as if they were hostnames.
  if (normalized.startsWith("mfr-local:///")) return `mfr-local://localhost${normalized.slice(12)}`;
  if (/^(mfr-local|blob|data):/.test(normalized)) return normalized;
  const backendUrl = (typeof window !== "undefined" && window.electronAPI?.backendUrl) || process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:2007";
  return `${backendUrl.replace(/\/$/, "")}/proxy?url=${encodeURIComponent(normalized)}`;
}

export function getFileName(url: string): string {
  const segment = url.split(/[?#]/)[0].split("/").pop() || "Untitled document";
  try { return decodeURIComponent(segment).replace(/^(?:\d{10,14}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})-/i, ""); }
  catch { return segment; }
}

export function detectFileType(input: string): string {
  if (!input) return "unsupported";
  const mime = input.toLowerCase().split(";")[0];
  if (mime === "application/pdf") return "pdf";
  if (mime === "application/epub+zip") return "epub";
  if (mime === "text/plain") return "txt";
  if (mime === "text/markdown") return "md";
  const extension = getFileName(input).toLowerCase().split(".").pop();
  if (extension === "pdf" || extension === "epub") return extension;
  if (["txt", "log", "csv", "tsv"].includes(extension || "")) return "txt";
  if (["md", "markdown"].includes(extension || "")) return "md";
  if (["json", "js", "jsx", "ts", "tsx", "py", "html", "css", "yaml", "yml", "sh", "sql"].includes(extension || "")) return "code";
  return "unsupported";
}
