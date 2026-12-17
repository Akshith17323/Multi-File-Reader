import { isElectron } from "@/hooks/useEnvironment";
import { saveLocalFileToLibrary } from "@/utils/localLibrary";

interface SelectedLocalFile {
  fileName: string;
  fileSize: number;
  fileType: string;
  url: string;
}

export class FileAdapter {
  static async openLocalFiles(folder = false): Promise<{ files: SelectedLocalFile[]; skipped: number } | null> {
    if (!isElectron()) throw new Error("Open local files in the desktop app.");
    const result = await window.electronAPI!.invoke(folder ? 'open-local-folder' : 'open-local-files');
    if (result.canceled) return null;
    if (result.error) throw new Error(result.error);
    if (!Array.isArray(result.files)) throw new Error("Could not open the selected files.");
    const files: SelectedLocalFile[] = result.files;
    // Save locally before any network work, so a folder is immediately available offline.
    for (const file of files) {
      await saveLocalFileToLibrary({ name: file.fileName, url: file.url, size: file.fileSize, contentType: file.fileType }, false);
    }
    return { files, skipped: result.skipped || 0 };
  }
}
