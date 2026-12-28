import { describe, expect, it, vi } from 'vitest';
import {
  buildMedLogMutationId,
  enqueueOfflineMedMutation,
  flushOfflineMedMutations,
  isOfflineNetworkError,
  listPendingOfflineMedMutations,
  MAX_OFFLINE_QUEUE_ITEMS,
  type OfflineMedLogMutation,
  type OfflineQueueStorageAdapter,
} from '@/lib/offlineMutationQueue';

function createMemoryStorage(initial: OfflineMedLogMutation[] = []): OfflineQueueStorageAdapter {
  const map = new Map<string, OfflineMedLogMutation>(initial.map((item) => [item.id, item]));
  return {
    async getAll() {
      return Array.from(map.values());
    },
    async put(item) {
      map.set(item.id, item);
    },
    async delete(id) {
      map.delete(id);
    },
  };
}

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const MED_1 = '33333333-3333-4333-8333-333333333333';

describe('offlineMutationQueue', () => {
  it('aisla estrictamente las mutaciones por userId', async () => {
    const storage = createMemoryStorage();

    await enqueueOfflineMedMutation(
      {
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: '08:00',
        taken: true,
        takenAt: '2026-12-28T08:05:00.000Z',
      },
      storage,
    );

    await enqueueOfflineMedMutation(
      {
        userId: USER_B,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: '08:00',
        taken: true,
        takenAt: '2026-12-28T08:06:00.000Z',
      },
      storage,
    );

    const listA = await listPendingOfflineMedMutations(USER_A, storage);
    const listB = await listPendingOfflineMedMutations(USER_B, storage);

    expect(listA).toHaveLength(1);
    expect(listA[0]?.userId).toBe(USER_A);
    expect(listB).toHaveLength(1);
    expect(listB[0]?.userId).toBe(USER_B);
  });

  it('deduplica por clave natural al marcar y deshacer sin conexión', async () => {
    const storage = createMemoryStorage();

    await enqueueOfflineMedMutation(
      {
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: '08:00',
        taken: true,
        takenAt: '2026-12-28T08:05:00.000Z',
      },
      storage,
    );

    const res2 = await enqueueOfflineMedMutation(
      {
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: '08:00',
        taken: false,
        takenAt: null,
      },
      storage,
    );

    expect(res2.ok).toBe(true);
    if (res2.ok) {
      expect(res2.pendingCount).toBe(1);
      expect(res2.item.id).toBe(
        buildMedLogMutationId({
          userId: USER_A,
          medicationId: MED_1,
          logDate: '2026-12-28',
          scheduledTime: '08:00',
        }),
      );
      expect(res2.item.taken).toBe(false);
      expect(res2.item.takenAt).toBeNull();
    }
  });

  it('aplica tope de 100 elementos eliminando los más antiguos', async () => {
    const initial: OfflineMedLogMutation[] = [];
    for (let i = 0; i < MAX_OFFLINE_QUEUE_ITEMS; i += 1) {
      const hour = String(Math.floor(i / 60)).padStart(2, '0');
      const min = String(i % 60).padStart(2, '0');
      const id = buildMedLogMutationId({
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: `${hour}:${min}`,
      });
      initial.push({
        id,
        kind: 'med_log',
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: `${hour}:${min}`,
        taken: true,
        takenAt: '2026-12-28T08:00:00.000Z',
        queuedAt: new Date(1700000000000 + i * 1000).toISOString(),
      });
    }

    const storage = createMemoryStorage(initial);
    await enqueueOfflineMedMutation(
      {
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-29',
        scheduledTime: '22:00',
        taken: true,
        takenAt: '2026-12-29T22:00:00.000Z',
      },
      storage,
    );

    const all = await storage.getAll();
    expect(all).toHaveLength(MAX_OFFLINE_QUEUE_ITEMS);
    expect(all.some((item) => item.scheduledTime === '00:00')).toBe(false);
    expect(all.some((item) => item.logDate === '2026-12-29')).toBe(true);
  });

  it('detecta errores de red y excluye errores auth/RLS', () => {
    expect(isOfflineNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isOfflineNetworkError({ message: 'NetworkError when attempting to fetch resource' })).toBe(
      true,
    );
    expect(isOfflineNetworkError({ status: 401, message: 'JWT expired' })).toBe(false);
    expect(isOfflineNetworkError({ code: '42501', message: 'row-level security' })).toBe(false);
    expect(isOfflineNetworkError({ status: 403, message: 'aal2 required' })).toBe(false);
  });

  it('detiene el flush en errores auth/RLS (401/42501/aal2) y conserva pendientes', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflineMedMutation(
      {
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: '08:00',
        taken: true,
        takenAt: '2026-12-28T08:05:00.000Z',
      },
      storage,
    );

    const upsertMock = vi.fn().mockResolvedValue({
      error: { status: 403, code: '42501', message: 'check_mfa_aal2' },
    });

    const supabaseMock = {
      from: () => ({ upsert: upsertMock }),
    };

    const result = await flushOfflineMedMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMedMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });

    expect(result.authError).toBe(true);
    expect(result.syncedCount).toBe(0);
    expect(result.remainingCount).toBe(1);
    expect(upsertMock).toHaveBeenCalledTimes(1);
  });

  it('limpia FK huérfana (23503) para evitar bloqueo permanente de la cola', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflineMedMutation(
      {
        userId: USER_A,
        medicationId: MED_1,
        logDate: '2026-12-28',
        scheduledTime: '08:00',
        taken: true,
        takenAt: '2026-12-28T08:05:00.000Z',
      },
      storage,
    );

    const upsertMock = vi.fn().mockResolvedValue({
      error: { code: '23503', message: 'insert or update on table violates foreign key constraint' },
    });

    const supabaseMock = {
      from: () => ({ upsert: upsertMock }),
    };

    const result = await flushOfflineMedMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMedMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });

    expect(result.authError).toBe(false);
    expect(result.remainingCount).toBe(0);
  });
});
