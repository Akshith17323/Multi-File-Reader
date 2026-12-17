"use client";

import { useEffect } from "react";
import { syncBookmarkDeletions } from "@/utils/localBookmarks";
import { syncPendingFileMutations } from "@/utils/pendingFileMutations";

export default function BookmarkSync() {
  useEffect(() => {
    const sync = () => {
      const token = localStorage.getItem("token");
      void syncBookmarkDeletions(token);
      void syncPendingFileMutations(token);
    };
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("auth-change", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("auth-change", sync);
    };
  }, []);
  return null;
}
