"use client";
import { useRef, useState } from "react";
import { FileText, Monitor, FolderOpen, CloudDownload, BookOpen, ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useGoogleLogin } from "@react-oauth/google";
import { useEnvironment } from "@/hooks/useEnvironment";
import { FileAdapter } from "@/services/fileAdapter";
import { DRIVE_FILE_SCOPE, clearDriveToken, setDriveToken, verifyDriveToken } from "@/services/driveAuth";
import AppShell, { PageHeader } from "@/components/ui/AppShell";
import { FormatCard } from "@/components/ui/FormatShowcase";
import { createReaderUrl } from "@/utils/readerSession";
import DriveImportNotice from "@/components/DriveImportNotice";
import DesktopAppLink from "@/components/DesktopAppLink";
import InlineNotice from "@/components/ui/InlineNotice";

function DriveConnectButton() {
  const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const googleLogin = useGoogleLogin({
    scope: DRIVE_FILE_SCOPE,
    onSuccess: async (response) => {
      const token = response.access_token;
      if (!token) {
        setStatus("error");
        setError("Google did not return an access token.");
        return;
      }
      try {
        await verifyDriveToken(token);
        setDriveToken(token);
        setStatus("connected");
      } catch (err) {
        clearDriveToken();
        setStatus("error");
        setError(err instanceof Error ? err.message : "Could not connect to Google Drive.");
      }
    },
    onError: () => {
      setStatus("error");
      setError("Google Drive connection was cancelled or failed.");
    },
  });

  const connect = () => {
    setError(null);
    setStatus("connecting");
    googleLogin();
  };

  if (status === "connected") {
    return (
      <div className="space-y-2">
        <p role="status" className="text-xs text-foreground-muted">Google Drive connected.</p>
        <button type="button" onClick={() => { clearDriveToken(); setStatus("idle"); }} className="mfr-button-secondary w-full">
          Disconnect Google Drive
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <button type="button" disabled={status === "connecting"} onClick={connect} className="mfr-button-secondary w-full">
        <CloudDownload size={16} aria-hidden="true" />
        {status === "connecting" ? "Connecting to Google Drive…" : "Connect Google Drive"}
      </button>
      {error && <InlineNotice tone="error" className="text-left">{error}</InlineNotice>}
    </div>
  );
}

export default function AddFiles() {
  const { isElectron: isDesktop } = useEnvironment();
  const [openingLocal, setOpeningLocal] = useState(false);
  const localPickerBusy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const openLocal = async (folder = false) => {
    if (localPickerBusy.current) return;
    localPickerBusy.current = true; setOpeningLocal(true); setError(null);
    try {
      const result = await FileAdapter.openLocalFiles(folder);
      if (!result) return;
      if (!result.files.length) { setError("No readable PDF, EPUB, or TXT files found."); return; }
      router.push(folder ? '/files' : createReaderUrl(result.files.map(file => file.url)));
    } catch (error) { setError(error instanceof Error ? error.message : "Could not open local files"); }
    finally { localPickerBusy.current = false; setOpeningLocal(false); }
  };

  return (
    <AppShell className="flex items-center" contentClassName="max-w-2xl">
        <button
          onClick={() => router.push('/files')}
          className="mb-4 inline-flex items-center gap-1.5 text-xs text-foreground-muted hover:text-foreground transition-colors"
        >
          <ArrowLeft size={16} strokeWidth={1.5} />
          Back to library
        </button>

        <PageHeader
          eyebrow="Room for the whole stack"
          title="Add files"
          description={isDesktop ? "A PDF, a book, a folder full of plot twists. Open them right from this computer." : "A whole folder of PDFs, books, and notes? The desktop app can open it in one go."}
          className="mb-6"
        />

        <DriveImportNotice id="drive-import-notice" className="mb-6" showAction={false} />

        <div className="mfr-panel rounded-xl p-5 sm:p-7">
          {isDesktop ? <div className="space-y-4 py-2 text-center">
            <Monitor size={36} className="mx-auto text-foreground-muted" aria-hidden="true" />
            <h2 className="text-lg font-medium text-foreground">Read from your computer</h2>
            <p className="text-xs text-foreground-muted">Your files stay on your computer. No upload or sign-in needed.</p>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <button disabled={openingLocal} onClick={() => openLocal()} className="mfr-button-primary flex-1"><FileText size={16} />Open local files</button>
              <button disabled={openingLocal} onClick={() => openLocal(true)} className="mfr-button-secondary flex-1"><FolderOpen size={16} />Open folder</button>
            </div>
            <p className="text-xs text-foreground-muted">PDF, EPUB, and TXT · Folders include files in subfolders.</p>
            {openingLocal && <p role="status" className="text-xs text-foreground-muted">Adding your files…</p>}
            {error && <InlineNotice tone="error" className="text-left">{error}</InlineNotice>}
          </div> : (
            <div className="space-y-4 py-2 text-center">
              <Monitor size={36} className="mx-auto text-foreground-muted" aria-hidden="true" />
              <h2 className="text-lg font-medium text-foreground">Yes, the whole folder</h2>
              <p className="text-xs leading-relaxed text-foreground-muted">Open local files or an entire folder in the desktop app. Your documents stay on your computer, with no upload or sign-in needed.</p>
              <DesktopAppLink className="mfr-button-primary" />
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <FormatCard icon={<FileText size={16} />} label="PDF" detail="Documents" color="text-foreground" />
                <FormatCard icon={<BookOpen size={16} />} label="EPUB" detail="Books" color="text-foreground" />
                <FormatCard icon={<FileText size={16} />} label="TXT" detail="Plain text" color="text-foreground" />
              </div>
              <p className="text-xs leading-relaxed text-foreground-muted">Already have the desktop app? Open it and choose <strong className="font-medium text-foreground">Open local files</strong> or <strong className="font-medium text-foreground">Open folder</strong>.</p>
            </div>
          )}
          <div className="mt-5 border-t border-border-subtle pt-4 text-center">
            {process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ? (
              <DriveConnectButton />
            ) : (
              <button type="button" disabled aria-describedby="drive-import-notice" className="mfr-button-secondary w-full">
                <CloudDownload size={16} aria-hidden="true" />Connect Google Drive
              </button>
            )}
          </div>
        </div>
    </AppShell>
  );
}
