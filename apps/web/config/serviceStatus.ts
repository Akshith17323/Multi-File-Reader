export const CLOUD_STORAGE_UNAVAILABLE_MESSAGE =
  "Hosted cloud documents are unavailable. Open the original PDF, EPUB, or TXT file in the desktop app. Google Drive import is coming soon.";

export const DESKTOP_APP_URL = process.env.NEXT_PUBLIC_DESKTOP_APP_URL ||
  "https://github.com/Akshith17323/Multi-File-Reader#build-the-desktop-application";

// Published installers. Falls back to the README build steps until a release exists.
export const DESKTOP_RELEASES_URL = process.env.NEXT_PUBLIC_DESKTOP_RELEASES_URL ||
  "https://github.com/Akshith17323/Multi-File-Reader/releases/latest";
