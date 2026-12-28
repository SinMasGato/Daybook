import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import {
  mapMedLogErrorMessage,
  validateQuickMedLogInput,
} from '@/lib/validation/medications';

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

export interface OfflineQueueStorageAdapter {
  getAll(): Promise<OfflineMedLogMutation[]>;
  put(item: OfflineMedLogMutation): Promise<void>;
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

const memoryFallbackStore = new Map<string, OfflineMedLogMutation>();

function readSessionStorageItems(): OfflineMedLogMutation[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMedLogMutation[]) : [];
  } catch {
    return null;
  }
}

function writeSessionStorageItems(items: OfflineMedLogMutation[]): boolean {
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
        return await new Promise<OfflineMedLogMutation[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const req = store.getAll();
          req.onsuccess = () => resolve((req.result as OfflineMedLogMutation[]) ?? []);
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

export async function listPendingOfflineMedMutations(
  userId: string,
  storage: OfflineQueueStorageAdapter = getDefaultStorageAdapter(),
): Promise<OfflineMedLogMutation[]> {
  if (!userId) return [];
  const all = await storage.getAll();
  return all
    .filter((item) => item.userId === userId && item.kind === 'med_log')
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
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

  const pending = await listPendingOfflineMedMutations(params.currentUserId, storage);
  if (pending.length === 0) {
    return {
      syncedCount: 0,
      remainingCount: 0,
      authError: false,
      networkError: false,
      errorMessage: null,
    };
  }

  let syncedCount = 0;
  let mutatedQueue = false;

  for (let i = 0; i < pending.length; i += 1) {
    const item = pending[i];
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
