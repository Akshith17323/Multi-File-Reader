export const CLOUD_STORAGE_UNAVAILABLE_MESSAGE =
  "Hosted cloud documents are unavailable. Open the original PDF, EPUB, or TXT file in the desktop app. Google Drive import is coming soon.";

const DESKTOP_BUILD_DOCS_URL = "https://github.com/Akshith17323/Multi-File-Reader";
export const DESKTOP_APP_URL = process.env.NEXT_PUBLIC_DESKTOP_APP_URL ||
  `${DESKTOP_BUILD_DOCS_URL}#build-the-desktop-application`;
export const DESKTOP_WINDOWS_BUILD_URL = `${DESKTOP_BUILD_DOCS_URL}#build-for-windows`;

// GitHub redirects this to the newest non-prerelease release, so the link needs no
// version and keeps working after each release. The asset name has no version
// because the release workflow publishes a copy without one.
export const DESKTOP_RELEASES_URL = process.env.NEXT_PUBLIC_DESKTOP_RELEASES_URL ||
  `${DESKTOP_BUILD_DOCS_URL}/releases/latest/download/MultiReader-mac-arm64.dmg`;
