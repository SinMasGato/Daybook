import { describe, expect, it, vi } from 'vitest';
import {
  buildMedLogMutationId,
  buildOvertimeMutationId,
  buildPersonalNoteMutationId,
  enqueueOfflineMedMutation,
  enqueueOfflineOvertimeMutation,
  enqueueOfflinePersonalNote,
  flushOfflineMedMutations,
  flushOfflineMutations,
  isOfflineNetworkError,
  listPendingOfflineMedMutations,
  listPendingOfflineMutations,
  MAX_OFFLINE_QUEUE_ITEMS,
  type OfflineMedLogMutation,
  type OfflineMutationItem,
  type OfflineQueueStorageAdapter,
} from '@/lib/offlineMutationQueue';

function createMemoryStorage(initial: OfflineMutationItem[] = []): OfflineQueueStorageAdapter {
  const map = new Map<string, OfflineMutationItem>(initial.map((item) => [item.id, item]));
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
    expect(all.some((item) => item.kind === 'med_log' && item.scheduledTime === '00:00')).toBe(false);
    expect(all.some((item) => item.kind === 'med_log' && item.logDate === '2026-12-29')).toBe(true);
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

  it('deduplica encolados offline de overtime_entry por clave natural', async () => {
    const storage = createMemoryStorage();
    const input = {
      userId: USER_A,
      entryDate: '2026-12-29',
      entryType: 'earned' as const,
      minutes: 30,
      compensationMode: 'time_off' as const,
      eventId: null,
      organizationId: null,
      status: 'approved' as const,
      notes: 'Salí tarde',
    };

    const first = await enqueueOfflineOvertimeMutation(input, storage);
    const second = await enqueueOfflineOvertimeMutation(input, storage);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    const pending = await listPendingOfflineMutations(USER_A, storage);
    expect(pending).toHaveLength(1);
    expect(pending[0].id).toBe(buildOvertimeMutationId(input));
  });

  it('verifica duplicado activo con .is(event_id, null) y no inserta si ya existe en overtime_entries', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflineOvertimeMutation(
      {
        userId: USER_A,
        entryDate: '2026-12-29',
        entryType: 'earned',
        minutes: 30,
        compensationMode: 'time_off',
        eventId: null,
        organizationId: null,
        status: 'approved',
        notes: null,
      },
      storage,
    );

    const insertMock = vi.fn();
    const limitMock = vi.fn().mockResolvedValue({ data: [{ id: 'existing-1' }], error: null });
    const isEventNullMock = vi.fn().mockReturnValue({ limit: limitMock });
    const isVoidedMock = vi.fn().mockReturnValue({ is: isEventNullMock });
    const eqMinutes = vi.fn().mockReturnValue({ is: isVoidedMock });
    const eqType = vi.fn().mockReturnValue({ eq: eqMinutes });
    const eqDate = vi.fn().mockReturnValue({ eq: eqType });
    const eqUser = vi.fn().mockReturnValue({ eq: eqDate });
    const selectMock = vi.fn().mockReturnValue({ eq: eqUser });

    const supabaseMock = {
      from: () => ({ select: selectMock, insert: insertMock }),
    };

    const result = await flushOfflineMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });

    expect(isEventNullMock).toHaveBeenCalledWith('event_id', null);
    expect(insertMock).not.toHaveBeenCalled();
    expect(result.syncedCount).toBe(1);
    expect(result.remainingCount).toBe(0);
  });

  it('aplica fallback pre-024 sin compensation_mode si falta la columna', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflineOvertimeMutation(
      {
        userId: USER_A,
        entryDate: '2026-12-29',
        entryType: 'earned',
        minutes: 45,
        compensationMode: 'paid',
        eventId: null,
        organizationId: null,
        status: 'approved',
        notes: null,
      },
      storage,
    );

    const insertMock = vi
      .fn()
      .mockResolvedValueOnce({ error: { code: '42703', message: 'column compensation_mode does not exist' } })
      .mockResolvedValueOnce({ error: null });
    const limitMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const isEventNullMock = vi.fn().mockReturnValue({ limit: limitMock });
    const isVoidedMock = vi.fn().mockReturnValue({ is: isEventNullMock });
    const eqMinutes = vi.fn().mockReturnValue({ is: isVoidedMock });
    const eqType = vi.fn().mockReturnValue({ eq: eqMinutes });
    const eqDate = vi.fn().mockReturnValue({ eq: eqType });
    const eqUser = vi.fn().mockReturnValue({ eq: eqDate });
    const selectMock = vi.fn().mockReturnValue({ eq: eqUser });

    const supabaseMock = {
      from: () => ({ select: selectMock, insert: insertMock }),
    };

    const result = await flushOfflineMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });

    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(insertMock.mock.calls[1][0]).not.toHaveProperty('compensation_mode');
    expect(result.syncedCount).toBe(1);
    expect(result.remainingCount).toBe(0);
  });

  it('detiene el bucle ante error auth/MFA y descarta 23503 en overtime_entry', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflineOvertimeMutation(
      {
        userId: USER_A,
        entryDate: '2026-12-29',
        entryType: 'earned',
        minutes: 30,
        compensationMode: 'time_off',
        eventId: null,
        organizationId: null,
        status: 'approved',
        notes: null,
      },
      storage,
    );

    const insertMock = vi
      .fn()
      .mockResolvedValueOnce({ error: { status: 403, code: '42501', message: 'check_mfa_aal2' } })
      .mockResolvedValueOnce({ error: { code: '23503', message: 'foreign key violation' } });
    const limitMock = vi.fn().mockResolvedValue({ data: [], error: null });
    const isEventNullMock = vi.fn().mockReturnValue({ limit: limitMock });
    const isVoidedMock = vi.fn().mockReturnValue({ is: isEventNullMock });
    const eqMinutes = vi.fn().mockReturnValue({ is: isVoidedMock });
    const eqType = vi.fn().mockReturnValue({ eq: eqMinutes });
    const eqDate = vi.fn().mockReturnValue({ eq: eqType });
    const eqUser = vi.fn().mockReturnValue({ eq: eqDate });
    const selectMock = vi.fn().mockReturnValue({ eq: eqUser });

    const supabaseMock = {
      from: () => ({ select: selectMock, insert: insertMock }),
    };

    const r1 = await flushOfflineMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });
    expect(r1.authError).toBe(true);
    expect(r1.remainingCount).toBe(1);

    const r2 = await flushOfflineMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });
    expect(r2.authError).toBe(false);
    expect(r2.remainingCount).toBe(0);
  });

  it('enqueueOfflinePersonalNote deduplica por clave natural y aísla por userId', async () => {
    const storage = createMemoryStorage();
    const res1 = await enqueueOfflinePersonalNote(
      {
        userId: USER_A,
        note_date: '2026-12-29',
        category: 'appointment',
        note_tag: 'health',
        title: 'Dentista',
        content: 'Revisión anual',
      },
      storage,
    );
    const res2 = await enqueueOfflinePersonalNote(
      {
        userId: USER_A,
        note_date: '2026-12-29',
        category: 'appointment',
        note_tag: 'health',
        title: 'Dentista',
      },
      storage,
    );
    const resB = await enqueueOfflinePersonalNote(
      {
        userId: USER_B,
        note_date: '2026-12-29',
        category: 'appointment',
        title: 'Dentista',
      },
      storage,
    );

    expect(res1.ok).toBe(true);
    expect(res2.ok).toBe(true);
    expect(resB.ok).toBe(true);
    const pendingA = await listPendingOfflineMutations(USER_A, storage);
    const pendingB = await listPendingOfflineMutations(USER_B, storage);
    expect(pendingA).toHaveLength(1);
    expect(pendingB).toHaveLength(1);
    expect(pendingA[0].id).toBe(
      buildPersonalNoteMutationId({
        userId: USER_A,
        noteDate: '2026-12-29',
        category: 'appointment',
        title: 'Dentista',
      }),
    );
  });

  it('flushOfflineMutations inserta personal_note con fallback pre-025 y evita duplicados', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflinePersonalNote(
      {
        userId: USER_A,
        note_date: '2026-12-29',
        category: 'reminder',
        note_tag: 'general',
        title: 'Llamar a gestoría',
      },
      storage,
    );

    const insertMock = vi
      .fn()
      .mockResolvedValueOnce({ error: { code: '42703', message: 'column note_tag does not exist' } })
      .mockResolvedValueOnce({ error: null });

    const supabaseMock = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          }),
        }),
        insert: insertMock,
      }),
    };

    const res = await flushOfflineMutations({
      supabase: supabaseMock as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });

    expect(res.syncedCount).toBe(1);
    expect(res.remainingCount).toBe(0);
    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(insertMock).toHaveBeenNthCalledWith(
      2,
      expect.not.objectContaining({ note_tag: expect.anything() }),
    );
  });

  it('flushOfflineMutations detiene personal_note ante error 401/42501 y ante error de red', async () => {
    const storage = createMemoryStorage();
    await enqueueOfflinePersonalNote(
      {
        userId: USER_A,
        note_date: '2026-12-29',
        category: 'note',
        title: 'Apunte offline',
      },
      storage,
    );

    const authFailSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({ data: null, error: { code: '42501', message: 'RLS' } }),
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const rAuth = await flushOfflineMutations({
      supabase: authFailSupabase as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });
    expect(rAuth.authError).toBe(true);
    expect(rAuth.remainingCount).toBe(1);

    const netFailSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({ data: null, error: { message: 'Failed to fetch' } }),
                }),
              }),
            }),
          }),
        }),
      }),
    };

    const rNet = await flushOfflineMutations({
      supabase: netFailSupabase as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'],
      currentUserId: USER_A,
      storage,
    });
    expect(rNet.networkError).toBe(true);
    expect(rNet.remainingCount).toBe(1);
  });
});

describe('cola offline de fichajes (time_clock)', () => {
  it('encola clock_in y clock_out y los sincroniza ordenados por clientTimestamp ASC con p_recorded_at', async () => {
    const {
      enqueueOfflineTimeClock,
      flushOfflineMutations,
    } = await import('@/lib/offlineMutationQueue');

    const store = new Map<string, import('@/lib/offlineMutationQueue').OfflineMutationItem>();
    const storage: import('@/lib/offlineMutationQueue').OfflineQueueStorageAdapter = {
      getAll: async () => Array.from(store.values()),
      put: async (item) => {
        store.set(item.id, item);
      },
      delete: async (id) => {
        store.delete(id);
      },
    };

    const userId = '11111111-1111-4111-8111-111111111111';
    await enqueueOfflineTimeClock(
      {
        userId,
        action: 'clock_out',
        organizationId: null,
        shiftId: null,
        entryId: '22222222-2222-4222-8222-222222222222',
        notes: 'Salida offline',
        clientTimestamp: '2026-12-29T16:00:00.000Z',
      },
      storage,
    );
    await enqueueOfflineTimeClock(
      {
        userId,
        action: 'clock_in',
        organizationId: null,
        shiftId: null,
        entryId: null,
        notes: 'Entrada offline',
        clientTimestamp: '2026-12-29T08:00:00.000Z',
      },
      storage,
    );

    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const supabase = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: {}, error: null };
      }),
    } as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'];

    const res = await flushOfflineMutations({
      supabase,
      currentUserId: userId,
      storage,
    });

    expect(res.syncedCount).toBe(2);
    expect(res.remainingCount).toBe(0);
    expect(rpcCalls[0].fn).toBe('clock_in_shift');
    expect(rpcCalls[0].args.p_recorded_at).toBe('2026-12-29T08:00:00.000Z');
    expect(rpcCalls[1].fn).toBe('clock_out_shift');
    expect(rpcCalls[1].args.p_recorded_at).toBe('2026-12-29T16:00:00.000Z');
  });

  it('aplica idempotencia ante 23505 cuando el fichaje abierto coincide en +-60s', async () => {
    const {
      enqueueOfflineTimeClock,
      flushOfflineMutations,
    } = await import('@/lib/offlineMutationQueue');

    const store = new Map<string, import('@/lib/offlineMutationQueue').OfflineMutationItem>();
    const storage: import('@/lib/offlineMutationQueue').OfflineQueueStorageAdapter = {
      getAll: async () => Array.from(store.values()),
      put: async (item) => {
        store.set(item.id, item);
      },
      delete: async (id) => {
        store.delete(id);
      },
    };

    const userId = '11111111-1111-4111-8111-111111111111';
    await enqueueOfflineTimeClock(
      {
        userId,
        action: 'clock_in',
        organizationId: null,
        shiftId: null,
        entryId: null,
        notes: null,
        clientTimestamp: '2026-12-29T08:00:00.000Z',
      },
      storage,
    );

    const supabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { code: '23505', message: 'Ya tienes un fichaje abierto.' },
      }),
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            is: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: '33333333-3333-4333-8333-333333333333',
                      clock_in: '2026-12-29T08:00:25.000Z',
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
      })),
    } as unknown as Parameters<typeof flushOfflineMutations>[0]['supabase'];

    const res = await flushOfflineMutations({
      supabase,
      currentUserId: userId,
      storage,
    });

    expect(res.syncedCount).toBe(1);
    expect(res.remainingCount).toBe(0);
  });
});
