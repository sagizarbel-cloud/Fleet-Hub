import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BackupInfo,
  ImportAction,
  ImportBody,
  ImportTarget,
  LaptopCopyState,
  LookupBody,
  LookupKind,
  Role,
  UserBody,
} from '@fleet-hub/shared';
import { LAPTOP_COPY_PART } from '@fleet-hub/shared';
import { api, ApiError } from '@/lib/api';

const enc = encodeURIComponent;

// ---------- Settings lists ----------

export interface AdminLookup {
  id: string;
  code: string;
  nameEn: string;
  nameHe: string;
  active: boolean;
  sortOrder: number;
  inUse: number;
  category?: 'ROAD' | 'EQUIPMENT';
  usageUnit?: 'KM' | 'HOURS';
}
export type AdminLookups = Record<LookupKind, AdminLookup[]>;

const LISTS = ['settings', 'lookups'] as const;

export const useAdminLookups = () =>
  useQuery({ queryKey: LISTS, queryFn: () => api<AdminLookups>('/settings/lookups') });

/** After a list change: the editor's copy and the lists every picker uses. */
function useRefreshLists() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: LISTS }),
      qc.invalidateQueries({ queryKey: ['lookups'] }),
    ]);
}

export function useSaveLookup(kind: LookupKind) {
  const qc = useQueryClient();
  const refresh = useRefreshLists();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: LookupBody }) =>
      api<AdminLookup>(`/settings/lookups/${kind}${id ? `/${enc(id)}` : ''}`, {
        method: id ? 'PUT' : 'POST',
        json: body,
      }),
    // An edit (e.g. hiding a value) shows at once.
    onMutate: ({ id, body }) => {
      const lists = qc.getQueryData<AdminLookups>(LISTS);
      if (!id || !lists) return;
      qc.setQueryData(LISTS, {
        ...lists,
        [kind]: lists[kind].map((l) => (l.id === id ? { ...l, ...body } : l)),
      });
    },
    onSettled: refresh,
  });
}

export function useDeleteLookup(kind: LookupKind) {
  const refresh = useRefreshLists();
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(`/settings/lookups/${kind}/${enc(id)}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
}

export function useReorderLookups(kind: LookupKind) {
  const qc = useQueryClient();
  const refresh = useRefreshLists();
  return useMutation({
    mutationFn: (ids: string[]) =>
      api<{ ok: true }>(`/settings/lookups/${kind}/order`, { method: 'PUT', json: { ids } }),
    // The new order shows at once.
    onMutate: (ids) => {
      const lists = qc.getQueryData<AdminLookups>(LISTS);
      if (!lists) return;
      const byId = new Map(lists[kind].map((l) => [l.id, l]));
      qc.setQueryData(LISTS, {
        ...lists,
        [kind]: ids.map((id) => byId.get(id)).filter(Boolean),
      });
    },
    onSettled: refresh,
  });
}

// ---------- Users ----------

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  canViewStartCodes: boolean;
  active: boolean;
  createdAt: string;
}
export interface ResetLink {
  path: string;
  expiresAt: string;
}

const USERS = ['users'] as const;

export const useUsers = () =>
  useQuery({ queryKey: USERS, queryFn: () => api<{ items: AdminUser[] }>('/users') });

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UserBody) =>
      api<{ user: AdminUser; link: ResetLink }>('/users', { method: 'POST', json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: USERS }),
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<Omit<AdminUser, 'id' | 'email'>> }) =>
      api<AdminUser>(`/users/${enc(id)}`, { method: 'PUT', json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: USERS }),
  });
}

export const useResetLink = () =>
  useMutation({
    mutationFn: (id: string) => api<ResetLink>(`/users/${enc(id)}/reset-link`, { method: 'POST' }),
  });

export const useChangePassword = () =>
  useMutation({
    mutationFn: (body: { current: string; next: string }) =>
      api<{ ok: true }>('/auth/password', { method: 'POST', json: body }),
  });

// ---------- Excel import ----------

export interface ImportRow {
  row: number;
  action: ImportAction;
  key: string | null;
  errors: { field: string; code: string; value?: string }[];
  changes?: string[];
}
export interface ImportResult {
  runId: string | null;
  counts: { created: number; updated: number; skipped: number; errors: number };
  results: ImportRow[];
  /** List values the sheet brought that the lists lacked, added by the import. */
  newValues?: { list: 'departments' | 'locations' | 'fluidTypes' | 'fuelTypes'; name: string }[];
}

export const fetchSavedMapping = (target: ImportTarget, signature: string) =>
  api<{ mapping: ImportBody['mapping'] | null }>(
    `/import/mapping?target=${target}&signature=${enc(signature)}`,
  ).then((r) => r.mapping);

export function useRunImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      target,
      body,
      commit,
    }: {
      target: ImportTarget;
      body: ImportBody;
      commit: boolean;
    }) =>
      api<ImportResult>(`/import/${target}/${commit ? 'commit' : 'preview'}`, {
        method: 'POST',
        json: body,
      }),
    onSuccess: (_r, { commit }) => {
      if (!commit) return;
      // An import can touch any vehicle and list.
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    },
  });
}

// ---------- Backups ----------

const BACKUPS = ['backups'] as const;

export const useBackups = () =>
  useQuery({
    queryKey: BACKUPS,
    queryFn: () =>
      api<{
        enabled: boolean;
        canApprove: boolean;
        importNeedsPassword: boolean;
        items: BackupInfo[];
      }>('/backups'),
  });

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ name: string }>('/backups', { method: 'POST', json: {} }),
    onSettled: () => qc.invalidateQueries({ queryKey: BACKUPS }),
  });
}

export const useRestoreBackup = () =>
  useMutation({
    mutationFn: ({ name, password }: { name: string; password: string }) =>
      api<{ ok: true }>(`/backups/${enc(name)}/restore`, { method: 'POST', json: { password } }),
  });

// ---------- The laptop's data ----------

const LAPTOP_COPY = ['laptop-copy'] as const;

export const useLaptopCopy = () =>
  useQuery({
    queryKey: LAPTOP_COPY,
    queryFn: () => api<LaptopCopyState>('/laptop-copy'),
    // Comparing reads the whole fleet; the page asks again when it is opened.
    refetchOnWindowFocus: false,
  });

/** Saves everything on this install as one file in the browser's downloads. */
export const useExportLaptopCopy = () =>
  useMutation({
    mutationFn: async (codesPassword: string | undefined) => {
      const res = await fetch('/api/laptop-copy/export', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codesPassword }),
      });
      if (!res.ok) throw new ApiError(res.status, 'export_failed');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `fleet-hub-${new Date().toLocaleDateString('en-CA')}.fleethub`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  });

/** Sends the file in parts, since Cloudflare takes at most 100 MB in one request. */
export function useUploadLaptopCopy(onPercent: (percent: number) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      if (!file.size) throw new ApiError(400, 'not_a_copy');
      for (let offset = 0; offset < file.size; offset += LAPTOP_COPY_PART) {
        const part = file.slice(offset, offset + LAPTOP_COPY_PART);
        const last = offset + part.size >= file.size;
        if (last) onPercent(100);
        await api(`/laptop-copy/upload?offset=${offset}&size=${file.size}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: part,
        });
        if (!last) onPercent(Math.min(99, Math.round(((offset + part.size) / file.size) * 100)));
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: LAPTOP_COPY }),
  });
}

export function useDiscardLaptopCopy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>('/laptop-copy', { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: LAPTOP_COPY }),
  });
}

export const useApplyLaptopCopy = () =>
  useMutation({
    mutationFn: (json: {
      how: 'laptop' | 'merge';
      password: string;
      codesPassword?: string;
      copyId: string;
    }) => api<{ ok: true }>('/laptop-copy/apply', { method: 'POST', json }),
  });
