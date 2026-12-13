import { apiClient } from '@/services/apiClient';
import { isElectron } from '@/hooks/useEnvironment';
import { getLocalLibraryFiles, type LocalFileRecord } from '@/utils/localLibrary';
import { applyPendingFileChanges } from '@/utils/pendingFileMutations';
import { getDocumentUrl, normalizeFileUrl } from '@/utils/fileUrls';
import { isBrowserFileUrl } from '@/services/browserFiles';

export type LibraryFile = LocalFileRecord & { thumbnailUrl?: string };
interface LibraryQuery { search?: string; type?: string; page: number; limit: number; sortBy?: string; order?: string }

export async function loadLibraryPage(token: string | null, query: LibraryQuery) {
  // Browser-picked files live in IndexedDB, so the web app can list them without a server.
  const local = getLocalLibraryFiles().filter(file => isElectron() || isBrowserFileUrl(file.url));
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
  let cloud: LibraryFile[] = [];
  let warning = '';
  if (token) {
    try {
      if (!local.length) {
        const result = await apiClient.getAllFiles(token, params.toString());
        return {
          ...result,
          files: Array.isArray(result.files) ? applyPendingFileChanges(result.files.map((file: LibraryFile) => ({ ...file, url: normalizeFileUrl(file.url) }))) : result.files,
        };
      }
      // Merge before pagination so local entries never disappear between cloud pages.
      params.set('page', '1'); params.set('limit', '100');
      const first = await apiClient.getAllFiles(token, params.toString());
      cloud = first.files;
      for (let page = 2; page <= first.pagination.totalPages; page += 4) {
        const pages = await Promise.all(Array.from({ length: Math.min(4, first.pagination.totalPages - page + 1) }, (_, index) => {
          const next = new URLSearchParams(params); next.set('page', String(page + index));
          return apiClient.getAllFiles(token, next.toString());
        }));
        cloud.push(...pages.flatMap(result => result.files));
      }
    } catch (error) {
      if (!isElectron() || localStorage.getItem('token') !== token) throw error;
      warning = 'Cloud files are unavailable. Your local files are ready to open.';
    }
  }
  const byUrl = new Map<string, LibraryFile>();
  for (const file of [...local, ...cloud]) byUrl.set(getDocumentUrl(file.url), { ...file, url: normalizeFileUrl(file.url) });
  const types: Record<string, string> = { pdf: 'application/pdf', epub: 'application/epub+zip', txt: 'text/plain' };
  const files = applyPendingFileChanges([...byUrl.values()]).filter(file => file.name.toLowerCase().includes((query.search || '').toLowerCase()) && (!query.type || file.metadata.contentType === types[query.type]));
  const updatedTime = (file: LibraryFile) => Date.parse(file.metadata?.updated) || 0;
  files.sort((a, b) => (query.sortBy === 'name' ? a.name.localeCompare(b.name) : updatedTime(a) - updatedTime(b)) * (query.order === 'asc' ? 1 : -1));
  const totalPages = Math.max(1, Math.ceil(files.length / query.limit));
  const currentPage = Math.min(query.page, totalPages);
  return { files: files.slice((currentPage - 1) * query.limit, currentPage * query.limit), pagination: { totalPages, currentPage }, warning };
}
