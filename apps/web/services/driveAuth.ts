export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

// Memory only: the token is never persisted, so a page refresh requires reconnecting.
let driveAccessToken: string | null = null;

export function setDriveToken(token: string) {
  driveAccessToken = token;
}

export function getDriveToken() {
  return driveAccessToken;
}

export function clearDriveToken() {
  driveAccessToken = null;
}

export async function verifyDriveToken(token: string): Promise<void> {
  const response = await fetch("https://www.googleapis.com/drive/v3/files?pageSize=1&fields=files(id)", {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new Error(`Google Drive rejected the token (${response.status}).`);
  }
}
