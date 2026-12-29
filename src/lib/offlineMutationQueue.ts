import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Database,
  OvertimeCompensationMode,
  OvertimeEntryType,
  PersonalNoteCategory,
  PersonalNoteTag,
} from '@/types/database';
import { isMissingSchemaError } from '@/lib/services/organizationService';
import {
  mapMedLogErrorMessage,
  validateQuickMedLogInput,
} from '@/lib/validation/medications';
import { overtimeEntrySchema, overtimeOrgIdSchema } from '@/lib/validation/overtime';
import { personalNoteSchema } from '@/lib/validation/personalNotes';

export const OFFLINE_QUEUE_UPDATED_EVENT = 'daybook:offline-queue-updated';
export const MAX_OFFLINE_QUEUE_ITEMS = 100;

const DB_NAME = 'daybook-offline-v1';
const DB_VERSION = 1;
const STORE_NAME = 'mutations';
const SESSION_STORAGE_KEY = 'daybook:offline-med-queue:v1';

export interface OfflineMedLogMutation {
  id: string; // Clave natural: `${userId}|${medicationId}|${logDate}|${scheduledTime}`
  kind: 'med_log';
  userId: string;
  medicationId: string;
  logDate: string; // YYYY-MM-DD
  scheduledTime: string; // HH:MM
  taken: boolean;
  takenAt: string | null;
  queuedAt: string; // ISO-8601
}

export interface OfflineOvertimeMutation {
  id: string; // `${userId}|overtime|${entryDate}|${entryType}|${eventId ?? 'none'}|${minutes}|${compensationMode}`
  kind: 'overtime_entry';
  userId: string;
  entryDate: string; // YYYY-MM-DD
  entryType: OvertimeEntryType;
  minutes: number;
  compensationMode: OvertimeCompensationMode;
  eventId: string | null;
  organizationId: string | null;
  status: 'approved' | 'pending';
  notes: string | null;
  queuedAt: string; // ISO-8601
}

export interface OfflinePersonalNoteMutation {
  id: string; // `${userId}|note|${noteDate}|${category}|${title}`
  kind: 'personal_note';
  userId: string;
  noteDate: string; // YYYY-MM-DD
  category: PersonalNoteCategory;
  noteTag: PersonalNoteTag;
  title: string;
  content: string | null;
  queuedAt: string; // ISO-8601
}

export interface OfflineTimeClockMutation {
  id: string; // `${userId}|time_clock|${action}|${clientTimestamp}`
  kind: 'time_clock';
  userId: string;
  action: 'clock_in' | 'clock_out';
  organizationId: string | null;
  shiftId: string | null;
  entryId: string | null;
  notes: string | null;
  clientTimestamp: string; // ISO-8601 real del clic
  queuedAt: string;
}

export type OfflineMutationItem =
  | OfflineMedLogMutation
  | OfflineOvertimeMutation
  | OfflinePersonalNoteMutation
  | OfflineTimeClockMutation;

export interface OfflineQueueStorageAdapter<T = OfflineMutationItem> {
  getAll(): Promise<T[]>;
  put(item: T): Promise<void>;
  delete(id: string): Promise<void>;
  clearUser?(userId: string): Promise<void>;
}

export interface FlushOfflineMedResult {
  syncedCount: number;
  remainingCount: number;
  authError: boolean;
  networkError: boolean;
  errorMessage: string | null;
}

const memoryFallbackStore = new Map<string, OfflineMutationItem>();

function readSessionStorageItems(): OfflineMutationItem[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return null;
  }
}

function writeSessionStorageItems(items: OfflineMutationItem[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

const fallbackAdapter: OfflineQueueStorageAdapter = {
  async getAll() {
    const sessionItems = readSessionStorageItems();
    if (sessionItems !== null) return sessionItems;
    return Array.from(memoryFallbackStore.values());
  },
  async put(item) {
    const sessionItems = readSessionStorageItems();
    if (sessionItems !== null) {
      const next = sessionItems.filter((existing) => existing.id !== item.id);
      next.push(item);
      if (writeSessionStorageItems(next)) return;
    }
    memoryFallbackStore.set(item.id, item);
  },
  async delete(id) {
    const sessionItems = readSessionStorageItems();
    if (sessionItems !== null) {
      const next = sessionItems.filter((existing) => existing.id !== id);
      if (writeSessionStorageItems(next)) return;
    }
    memoryFallbackStore.delete(id);
  },
  async clearUser(userId) {
    const sessionItems = readSessionStorageItems();
    if (sessionItems !== null) {
      const next = sessionItems.filter((existing) => existing.userId !== userId);
      if (writeSessionStorageItems(next)) return;
    }
    for (const [key, value] of memoryFallbackStore.entries()) {
      if (value.userId === userId) {
        memoryFallbackStore.delete(key);
      }
    }
  },
};

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

function getDefaultStorageAdapter(): OfflineQueueStorageAdapter {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return fallbackAdapter;
  }

  return {
    async getAll() {
      try {
        const db = await openIndexedDb();
        return await new Promise<OfflineMutationItem[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => resolve((req.result as OfflineMutationItem[]) ?? []);
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => db.close();
        });
      } catch {
        return fallbackAdapter.getAll();
      }
    },
    async put(item) {
      try {
        const db = await openIndexedDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const req = store.put(item);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => db.close();
        });
      } catch {
        await fallbackAdapter.put(item);
      }
    },
    async delete(id) {
      try {
        const db = await openIndexedDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const req = store.delete(id);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
          tx.oncomplete = () => db.close();
        });
      } catch {
        await fallbackAdapter.delete(id);
      }
    },
    async clearUser(userId) {
      const all = await this.getAll();
      const own = all.filter((item) => item.userId === userId);
      for (const item of own) {
        await this.delete(item.id);
      }
    },
  };
}

function emitQueueUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_UPDATED_EVENT));
  }
}

export function buildMedLogMutationId(input: {
  userId: string;
  medicationId: string;
  logDate: string;
  scheduledTime: string;
}): string {
  return `${input.userId}|${input.medicationId}|${input.logDate}|${input.scheduledTime}`;
}

export function isOfflineNetworkError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const errObj = error as { status?: unknown; code?: unknown; message?: unknown };
    const status = typeof errObj.status === 'number' ? errObj.status : null;
    const code = typeof errObj.code === 'string' ? errObj.code.toUpperCase() : '';
    const message = typeof errObj.message === 'string' ? errObj.message.toLowerCase() : '';

    // Excluir explícitamente errores de autenticación, RLS o negocio
    if (status === 400 || status === 401 || status === 403 || status === 409 || status === 422) {
      return false;
    }
    if (code === '42501' || code === 'PGRST301' || code === '23503' || code === '23505') {
      return false;
    }
    if (
      message.includes('jwt') ||
      message.includes('expired') ||
      message.includes('unauthorized') ||
      message.includes('row-level security') ||
      message.includes('aal2') ||
      message.includes('check_mfa_aal')
    ) {
      return false;
    }

    if (
      message.includes('failed to fetch') ||
      message.includes('networkerror') ||
      message.includes('network request failed') ||
      message.includes('load failed') ||
      message.includes('err_internet_disconnected') ||
      message.includes('fetcherror')
    ) {
      return true;
    }
  }

  if (error instanceof TypeError) {
    return true;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }

  return false;
}

function isAuthOrRlsError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { status?: unknown; code?: unknown; message?: unknown };
  const status = typeof errObj.status === 'number' ? errObj.status : null;
  const code = typeof errObj.code === 'string' ? errObj.code.toUpperCase() : '';
  const message = typeof errObj.message === 'string' ? errObj.message.toLowerCase() : '';

  if (status === 401 || status === 403) return true;
  if (code === '42501' || code === 'PGRST301') return true;
  return (
    message.includes('jwt') ||
    message.includes('expired') ||
    message.includes('unauthorized') ||
    message.includes('row-level security') ||
    message.includes('aal2') ||
    message.includes('check_mfa_aal')
  );
}

function isPermanentIntegrityError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as { code?: unknown };
  const code = typeof errObj.code === 'string' ? errObj.code.toUpperCase() : '';
  return code === '23503';
}

export function buildOvertimeMutationId(input: {
  userId: string;
  entryDate: string;
  entryType: OvertimeEntryType;
  eventId: string | null;
  minutes: number;
  compensationMode: OvertimeCompensationMode;
}): string {
  return `${input.userId}|overtime|${input.entryDate}|${input.entryType}|${input.eventId ?? 'none'}|${input.minutes}|${input.compensationMode}`;
}

export async function listPendingOfflineMutations(
  userId: string,
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<OfflineMutationItem[]> {
  if (!userId) return [];
  const all = await storage.getAll();
  return all
    .filter((item) => item.userId === userId)
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
}

export async function listPendingOfflineMedMutations(
  userId: string,
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<OfflineMedLogMutation[]> {
  const all = await listPendingOfflineMutations(userId, storage);
  return all.filter((item): item is OfflineMedLogMutation => item.kind === 'med_log');
}

export function buildPersonalNoteMutationId(params: {
  userId: string;
  noteDate: string;
  category: PersonalNoteCategory;
  title: string;
}): string {
  return `${params.userId}|note|${params.noteDate}|${params.category}|${params.title.trim().toLowerCase()}`;
}

export async function enqueueOfflinePersonalNote(
  params: {
    userId: string;
    note_date: string;
    category: PersonalNoteCategory;
    note_tag?: PersonalNoteTag;
    title: string;
    content?: string | null;
  },
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<{ ok: true; item: OfflinePersonalNoteMutation } | { ok: false; error: string }> {
  if (!params.userId) {
    return { ok: false, error: 'Sesión de usuario inválida.' };
  }

  const parsed = personalNoteSchema.safeParse({
    note_date: params.note_date,
    category: params.category,
    note_tag: params.note_tag ?? 'general',
    title: params.title,
    content: params.content ?? null,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Datos del apunte inválidos.',
    };
  }

  const existingAll = await storage.getAll();
  const userPendingCount = existingAll.filter((item) => item.userId === params.userId).length;
  const id = buildPersonalNoteMutationId({
    userId: params.userId,
    noteDate: parsed.data.note_date,
    category: parsed.data.category,
    title: parsed.data.title,
  });

  const alreadyQueued = existingAll.some((item) => item.id === id);
  if (!alreadyQueued && userPendingCount >= MAX_OFFLINE_QUEUE_ITEMS) {
    return {
      ok: false,
      error: 'Has alcanzado el límite de elementos pendientes sin conexión.',
    };
  }

  const item: OfflinePersonalNoteMutation = {
    id,
    kind: 'personal_note',
    userId: params.userId,
    noteDate: parsed.data.note_date,
    category: parsed.data.category,
    noteTag: parsed.data.note_tag ?? 'general',
    title: parsed.data.title,
    content: parsed.data.content,
    queuedAt: new Date().toISOString(),
  };

  await storage.put(item);
  emitQueueUpdated();
  return { ok: true, item };
}

export async function enqueueOfflineOvertimeMutation(
  input: {
    userId: string;
    entryDate: string;
    entryType: OvertimeEntryType;
    minutes: number;
    compensationMode: OvertimeCompensationMode;
    eventId: string | null;
    organizationId: string | null;
    status: 'approved' | 'pending';
    notes: string | null;
  },
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<
  | { ok: true; item: OfflineOvertimeMutation; pendingCount: number }
  | { ok: false; error: string }
> {
  if (!input.userId || !input.userId.trim()) {
    return { ok: false, error: 'Usuario no autenticado.' };
  }
  if (input.status !== 'approved' && input.status !== 'pending') {
    return { ok: false, error: 'Estado de horas extras inválido.' };
  }

  const parsedEntry = overtimeEntrySchema.safeParse({
    entry_date: input.entryDate,
    entry_type: input.entryType,
    minutes: input.minutes,
    compensation_mode: input.compensationMode,
    event_id: input.eventId,
    notes: input.notes,
  });
  if (!parsedEntry.success) {
    return { ok: false, error: parsedEntry.error.issues[0]?.message ?? 'Datos inválidos.' };
  }

  const parsedOrg = overtimeOrgIdSchema.safeParse(input.organizationId);
  if (!parsedOrg.success) {
    return { ok: false, error: 'Organización inválida.' };
  }

  const id = buildOvertimeMutationId({
    userId: input.userId,
    entryDate: parsedEntry.data.entry_date,
    entryType: parsedEntry.data.entry_type,
    eventId: parsedEntry.data.event_id ?? null,
    minutes: parsedEntry.data.minutes,
    compensationMode: parsedEntry.data.compensation_mode,
  });

  const all = await storage.getAll();
  const exists = all.some((existing) => existing.id === id);

  if (!exists && all.length >= MAX_OFFLINE_QUEUE_ITEMS) {
    const sorted = [...all].sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
    const toRemove = sorted.slice(0, all.length - MAX_OFFLINE_QUEUE_ITEMS + 1);
    for (const stale of toRemove) {
      await storage.delete(stale.id);
    }
  }

  const item: OfflineOvertimeMutation = {
    id,
    kind: 'overtime_entry',
    userId: input.userId,
    entryDate: parsedEntry.data.entry_date,
    entryType: parsedEntry.data.entry_type,
    minutes: parsedEntry.data.minutes,
    compensationMode: parsedEntry.data.compensation_mode,
    eventId: parsedEntry.data.event_id ?? null,
    organizationId: parsedOrg.data ?? null,
    status: input.status,
    notes: parsedEntry.data.notes ?? null,
    queuedAt: new Date().toISOString(),
  };

  await storage.put(item);
  emitQueueUpdated();

  const pending = await listPendingOfflineMutations(input.userId, storage);
  return {
    ok: true,
    item,
    pendingCount: pending.length,
  };
}

export async function enqueueOfflineMedMutation(
  input: {
    userId: string;
    medicationId: string;
    logDate: string;
    scheduledTime: string;
    taken: boolean;
    takenAt: string | null;
  },
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<
  | { ok: true; item: OfflineMedLogMutation; pendingCount: number }
  | { ok: false; error: string }
> {
  const validation = validateQuickMedLogInput({
    userId: input.userId,
    medicationId: input.medicationId,
    logDate: input.logDate,
    scheduledTime: input.scheduledTime,
  });
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const id = buildMedLogMutationId({
    userId: input.userId,
    medicationId: input.medicationId,
    logDate: input.logDate,
    scheduledTime: input.scheduledTime,
  });

  const all = await storage.getAll();
  const exists = all.some((existing) => existing.id === id);

  if (!exists && all.length >= MAX_OFFLINE_QUEUE_ITEMS) {
    const sorted = [...all].sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
    const toRemove = sorted.slice(0, all.length - MAX_OFFLINE_QUEUE_ITEMS + 1);
    for (const stale of toRemove) {
      await storage.delete(stale.id);
    }
  }

  const item: OfflineMedLogMutation = {
    id,
    kind: 'med_log',
    userId: input.userId,
    medicationId: input.medicationId,
    logDate: input.logDate,
    scheduledTime: input.scheduledTime,
    taken: input.taken,
    takenAt: input.takenAt,
    queuedAt: new Date().toISOString(),
  };

  await storage.put(item);
  emitQueueUpdated();

  const pending = await listPendingOfflineMedMutations(input.userId, storage);
  return {
    ok: true,
    item,
    pendingCount: pending.length,
  };
}

export async function flushOfflineMedMutations(params: {
  supabase: SupabaseClient<Database>;
  currentUserId: string;
  storage?: OfflineQueueStorageAdapter;
}): Promise<FlushOfflineMedResult> {
  return flushOfflineMutations(params);
}

export async function flushOfflineMutations(params: {
  supabase: SupabaseClient<Database>;
  currentUserId: string;
  storage?: OfflineQueueStorageAdapter;
}): Promise<FlushOfflineMedResult> {
  const storage = params.storage ?? getDefaultStorageAdapter();
  if (!params.currentUserId) {
    return {
      syncedCount: 0,
      remainingCount: 0,
      authError: false,
      networkError: false,
      errorMessage: null,
    };
  }

  const pendingRaw = await listPendingOfflineMutations(params.currentUserId, storage);
  if (pendingRaw.length === 0) {
    return {
      syncedCount: 0,
      remainingCount: 0,
      authError: false,
      networkError: false,
      errorMessage: null,
    };
  }

  const pending = [...pendingRaw].sort((a, b) => {
    if (a.kind === 'time_clock' && b.kind === 'time_clock') {
      const diff = Date.parse(a.clientTimestamp) - Date.parse(b.clientTimestamp);
      if (diff !== 0) return diff;
      if (a.action === b.action) return 0;
      return a.action === 'clock_in' ? -1 : 1;
    }
    return 0;
  });

  let syncedCount = 0;
  let mutatedQueue = false;

  for (let i = 0; i < pending.length; i += 1) {
    const item = pending[i];
    if (item.kind === 'time_clock') {
      try {
        if (item.action === 'clock_in') {
          let { error } = await params.supabase.rpc('clock_in_shift', {
            p_organization_id: item.organizationId,
            p_shift_id: item.shiftId,
            p_notes: item.notes,
            p_recorded_at: item.clientTimestamp,
          });

          if (error && error.code === 'PGRST202') {
            const fallback = await params.supabase.rpc('clock_in_shift', {
              p_organization_id: item.organizationId,
              p_shift_id: item.shiftId,
              p_notes: item.notes,
            });
            error = fallback.error;
          }

          if (error) {
            if (error.code === '23505') {
              const { data: openEntry } = await params.supabase
                .from('time_clock_entries')
                .select('id, clock_in')
                .eq('user_id', item.userId)
                .is('clock_out', null)
                .order('clock_in', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (
                openEntry &&
                Math.abs(Date.parse(openEntry.clock_in) - Date.parse(item.clientTimestamp)) <= 60_000
              ) {
                await storage.delete(item.id);
                syncedCount += 1;
                mutatedQueue = true;
                continue;
              }
            }

            if (isAuthOrRlsError(error)) {
              if (mutatedQueue) emitQueueUpdated();
              const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
              return {
                syncedCount,
                remainingCount: remaining.length,
                authError: true,
                networkError: false,
                errorMessage: 'Tu sesión caducó o requiere verificación MFA para sincronizar fichajes.',
              };
            }

            if (isOfflineNetworkError(error)) {
              if (mutatedQueue) emitQueueUpdated();
              const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
              return {
                syncedCount,
                remainingCount: remaining.length,
                authError: false,
                networkError: true,
                errorMessage: 'Sin conexión para sincronizar el fichaje.',
              };
            }

            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: false,
              networkError: false,
              errorMessage: error.message ?? 'No se pudo sincronizar el fichaje de entrada.',
            };
          }

          await storage.delete(item.id);
          syncedCount += 1;
          mutatedQueue = true;
          continue;
        }

        let { error } = await params.supabase.rpc('clock_out_shift', {
          p_entry_id: item.entryId,
          p_notes: item.notes,
          p_recorded_at: item.clientTimestamp,
        });

        if (error && error.code === 'PGRST202') {
          const fallback = await params.supabase.rpc('clock_out_shift', {
            p_entry_id: item.entryId,
            p_notes: item.notes,
          });
          error = fallback.error;
        }

        if (error) {
          if (isAuthOrRlsError(error)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: true,
              networkError: false,
              errorMessage: 'Tu sesión caducó o requiere verificación MFA para sincronizar fichajes.',
            };
          }

          if (isOfflineNetworkError(error)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: false,
              networkError: true,
              errorMessage: 'Sin conexión para sincronizar el fichaje.',
            };
          }

          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: false,
            networkError: false,
            errorMessage: error.message ?? 'No se pudo sincronizar el fichaje de salida.',
          };
        }

        await storage.delete(item.id);
        syncedCount += 1;
        mutatedQueue = true;
        continue;
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: false,
            networkError: true,
            errorMessage: 'Sin conexión para sincronizar el fichaje.',
          };
        }
        throw err;
      }
    }

    if (item.kind === 'personal_note') {
      const parsedNote = personalNoteSchema.safeParse({
        note_date: item.noteDate,
        category: item.category,
        note_tag: item.noteTag,
        title: item.title,
        content: item.content,
      });

      if (!parsedNote.success) {
        await storage.delete(item.id);
        mutatedQueue = true;
        continue;
      }

      try {
        const { data: existingNotes, error: dupError } = await params.supabase
          .from('personal_notes')
          .select('id')
          .eq('user_id', params.currentUserId)
          .eq('note_date', parsedNote.data.note_date)
          .eq('category', parsedNote.data.category)
          .eq('title', parsedNote.data.title)
          .limit(1);

        if (dupError) {
          if (isAuthOrRlsError(dupError)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: true,
              networkError: false,
              errorMessage: 'Tu sesión caducó. Inicia sesión de nuevo para sincronizar.',
            };
          }
          if (isOfflineNetworkError(dupError)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: false,
              networkError: true,
              errorMessage: null,
            };
          }
        }

        if (existingNotes && existingNotes.length > 0) {
          await storage.delete(item.id);
          mutatedQueue = true;
          syncedCount += 1;
          continue;
        }

        let { error: insertError } = await params.supabase.from('personal_notes').insert({
          user_id: params.currentUserId,
          note_date: parsedNote.data.note_date,
          category: parsedNote.data.category,
          note_tag: parsedNote.data.note_tag ?? 'general',
          title: parsedNote.data.title,
          content: parsedNote.data.content,
        });

        if (insertError && isMissingSchemaError(insertError)) {
          const retry = await params.supabase.from('personal_notes').insert({
            user_id: params.currentUserId,
            note_date: parsedNote.data.note_date,
            category: parsedNote.data.category,
            title: parsedNote.data.title,
            content: parsedNote.data.content,
          });
          insertError = retry.error;
        }

        if (insertError) {
          if (isAuthOrRlsError(insertError)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: true,
              networkError: false,
              errorMessage: 'Tu sesión caducó. Inicia sesión de nuevo para sincronizar.',
            };
          }
          if (isOfflineNetworkError(insertError)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: false,
              networkError: true,
              errorMessage: null,
            };
          }
          continue;
        }

        await storage.delete(item.id);
        mutatedQueue = true;
        syncedCount += 1;
        continue;
      } catch (err) {
        if (isOfflineNetworkError(err)) {
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: false,
            networkError: true,
            errorMessage: null,
          };
        }
        continue;
      }
    }

    if (item.kind === 'overtime_entry') {
      const parsedEntry = overtimeEntrySchema.safeParse({
        entry_date: item.entryDate,
        entry_type: item.entryType,
        minutes: item.minutes,
        compensation_mode: item.compensationMode,
        event_id: item.eventId,
        notes: item.notes,
      });
      const parsedOrg = overtimeOrgIdSchema.safeParse(item.organizationId);
      if (!parsedEntry.success || !parsedOrg.success) {
        await storage.delete(item.id);
        mutatedQueue = true;
        continue;
      }

      try {
        let dupQuery = params.supabase
          .from('overtime_entries')
          .select('id')
          .eq('user_id', params.currentUserId)
          .eq('entry_date', parsedEntry.data.entry_date)
          .eq('entry_type', parsedEntry.data.entry_type)
          .eq('minutes', parsedEntry.data.minutes)
          .is('voided_at', null);

        dupQuery =
          item.eventId === null
            ? dupQuery.is('event_id', null)
            : dupQuery.eq('event_id', item.eventId);

        const { data: existingRows, error: dupError } = await dupQuery.limit(1);

        if (dupError) {
          if (isAuthOrRlsError(dupError)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: true,
              networkError: false,
              errorMessage: dupError.message,
            };
          }
          if (isOfflineNetworkError(dupError)) {
            if (mutatedQueue) emitQueueUpdated();
            const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
            return {
              syncedCount,
              remainingCount: remaining.length,
              authError: false,
              networkError: true,
              errorMessage: null,
            };
          }
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: false,
            networkError: false,
            errorMessage: dupError.message,
          };
        }

        if (existingRows && existingRows.length > 0) {
          await storage.delete(item.id);
          syncedCount += 1;
          mutatedQueue = true;
          continue;
        }

        const basePayload = {
          user_id: params.currentUserId,
          organization_id: parsedOrg.data ?? null,
          event_id: parsedEntry.data.event_id ?? null,
          entry_date: parsedEntry.data.entry_date,
          entry_type: parsedEntry.data.entry_type,
          minutes: parsedEntry.data.minutes,
          status: item.status,
          notes: parsedEntry.data.notes ?? null,
        };

        let { error } = await params.supabase.from('overtime_entries').insert({
          ...basePayload,
          compensation_mode: parsedEntry.data.compensation_mode,
        });

        if (error && isMissingSchemaError(error)) {
          const fallbackRes = await params.supabase.from('overtime_entries').insert(basePayload);
          error = fallbackRes.error;
        }

        if (!error) {
          await storage.delete(item.id);
          syncedCount += 1;
          mutatedQueue = true;
          continue;
        }

        if (isAuthOrRlsError(error)) {
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: true,
            networkError: false,
            errorMessage: error.message,
          };
        }

        if (isOfflineNetworkError(error)) {
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: false,
            networkError: true,
            errorMessage: null,
          };
        }

        if (isPermanentIntegrityError(error)) {
          await storage.delete(item.id);
          mutatedQueue = true;
          continue;
        }

        if (mutatedQueue) emitQueueUpdated();
        const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
        return {
          syncedCount,
          remainingCount: remaining.length,
          authError: false,
          networkError: false,
          errorMessage: error.message,
        };
      } catch (caught) {
        if (isAuthOrRlsError(caught)) {
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: true,
            networkError: false,
            errorMessage: caught instanceof Error ? caught.message : 'Error de autenticación.',
          };
        }
        if (isOfflineNetworkError(caught)) {
          if (mutatedQueue) emitQueueUpdated();
          const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
          return {
            syncedCount,
            remainingCount: remaining.length,
            authError: false,
            networkError: true,
            errorMessage: null,
          };
        }
        if (mutatedQueue) emitQueueUpdated();
        const remaining = await listPendingOfflineMutations(params.currentUserId, storage);
        return {
          syncedCount,
          remainingCount: remaining.length,
          authError: false,
          networkError: false,
          errorMessage: caught instanceof Error ? caught.message : 'Error al sincronizar horas extras.',
        };
      }
    }

    const validation = validateQuickMedLogInput({
      userId: item.userId,
      medicationId: item.medicationId,
      logDate: item.logDate,
      scheduledTime: item.scheduledTime,
    });

    if (!validation.ok) {
      await storage.delete(item.id);
      mutatedQueue = true;
      continue;
    }

    try {
      const { error } = await params.supabase.from('medication_logs').upsert(
        {
          user_id: params.currentUserId,
          medication_id: item.medicationId,
          log_date: item.logDate,
          scheduled_time: item.scheduledTime,
          taken: item.taken,
          taken_at: item.takenAt,
        },
        { onConflict: 'medication_id,log_date,scheduled_time' },
      );

      if (!error) {
        await storage.delete(item.id);
        syncedCount += 1;
        mutatedQueue = true;
        continue;
      }

      if (isAuthOrRlsError(error)) {
        if (mutatedQueue) emitQueueUpdated();
        const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
        return {
          syncedCount,
          remainingCount: remaining.length,
          authError: true,
          networkError: false,
          errorMessage: mapMedLogErrorMessage(error),
        };
      }

      if (isOfflineNetworkError(error)) {
        if (mutatedQueue) emitQueueUpdated();
        const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
        return {
          syncedCount,
          remainingCount: remaining.length,
          authError: false,
          networkError: true,
          errorMessage: null,
        };
      }

      if (isPermanentIntegrityError(error)) {
        await storage.delete(item.id);
        mutatedQueue = true;
        continue;
      }

      // Otro error inesperado: detener para no perder datos
      if (mutatedQueue) emitQueueUpdated();
      const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
      return {
        syncedCount,
        remainingCount: remaining.length,
        authError: false,
        networkError: false,
        errorMessage: mapMedLogErrorMessage(error),
      };
    } catch (caught) {
      if (isAuthOrRlsError(caught)) {
        if (mutatedQueue) emitQueueUpdated();
        const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
        return {
          syncedCount,
          remainingCount: remaining.length,
          authError: true,
          networkError: false,
          errorMessage: mapMedLogErrorMessage(
          caught instanceof Error
            ? { message: caught.message }
            : (caught as { code?: string | null; message?: string | null } | null),
        ),
        };
      }

      if (isOfflineNetworkError(caught)) {
        if (mutatedQueue) emitQueueUpdated();
        const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
        return {
          syncedCount,
          remainingCount: remaining.length,
          authError: false,
          networkError: true,
          errorMessage: null,
        };
      }

      if (mutatedQueue) emitQueueUpdated();
      const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
      return {
        syncedCount,
        remainingCount: remaining.length,
        authError: false,
        networkError: false,
        errorMessage: mapMedLogErrorMessage(
          caught instanceof Error
            ? { message: caught.message }
            : (caught as { code?: string | null; message?: string | null } | null),
        ),
      };
    }
  }

  if (mutatedQueue) {
    emitQueueUpdated();
  }
  const remaining = await listPendingOfflineMedMutations(params.currentUserId, storage);
  return {
    syncedCount,
    remainingCount: remaining.length,
    authError: false,
    networkError: false,
    errorMessage: null,
  };
}

/**
 * Encola un fichaje de entrada o salida realizado sin conexión conservando el timestamp exacto del clic.
 */
export async function enqueueOfflineTimeClock(
  input: Omit<OfflineTimeClockMutation, 'id' | 'kind' | 'queuedAt'>,
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<OfflineTimeClockMutation> {
  if (!Number.isFinite(Date.parse(input.clientTimestamp))) {
    throw new Error('La marca de tiempo del fichaje no es válida.');
  }
  if (input.notes && input.notes.length > 500) {
    throw new Error('Las notas del fichaje no pueden superar 500 caracteres.');
  }

  const item: OfflineTimeClockMutation = {
    id: `${input.userId}|time_clock|${input.action}|${input.clientTimestamp}`,
    kind: 'time_clock',
    userId: input.userId,
    action: input.action,
    organizationId: input.organizationId ?? null,
    shiftId: input.shiftId ?? null,
    entryId: input.entryId ?? null,
    notes: input.notes ?? null,
    clientTimestamp: input.clientTimestamp,
    queuedAt: new Date().toISOString(),
  };

  await storage.put(item);
  emitQueueUpdated();
  return item;
}
