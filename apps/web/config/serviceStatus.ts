// This flag only controls legacy hosted-document reads, not uploads or Drive imports.
export const CLOUD_STORAGE_ENABLED = process.env.NEXT_PUBLIC_CLOUD_STORAGE_ENABLED === "true";

export const CLOUD_STORAGE_UNAVAILABLE_MESSAGE =
  "Hosted cloud documents are unavailable. Open the original PDF, EPUB, or TXT file in the desktop app. Google Drive import is coming soon.";

const DESKTOP_BUILD_DOCS_URL = "https://github.com/Akshith17323/Multi-File-Reader";
export const DESKTOP_APP_URL = process.env.NEXT_PUBLIC_DESKTOP_APP_URL ||
  `${DESKTOP_BUILD_DOCS_URL}#build-the-desktop-application`;
export const DESKTOP_MACOS_BUILD_URL = `${DESKTOP_BUILD_DOCS_URL}#build-for-macos`;
export const DESKTOP_WINDOWS_BUILD_URL = `${DESKTOP_BUILD_DOCS_URL}#build-for-windows`;
export const DESKTOP_RELEASES_URL = process.env.NEXT_PUBLIC_DESKTOP_RELEASES_URL;
