'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Circle,
  Loader2,
  Pause,
  Pencil,
  Pill,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import type { Database } from '@/types/database';
import { formatTimeInZone } from '@/lib/time';
import { medicationSchema } from '@/lib/validation/medications';

type MedicationRow = Database['public']['Tables']['medications']['Row'];
type MedicationLogRow = Database['public']['Tables']['medication_logs']['Row'];

interface MedsChecklistProps {
  userId: string;
  timeZone: string;
  logDate: string;
  medications: MedicationRow[];
  initialLogs: MedicationLogRow[];
}

interface SlotState {
  taken: boolean;
  takenAt: string | null;
}

interface UndoAction {
  key: string;
  medicationId: string;
  scheduledTime: string;
  medicationName: string;
  previous: SlotState;
}

const UNDO_TIMEOUT_MS = 6000;

function slotKey(medicationId: string, scheduledTime: string): string {
  return `${medicationId}__${scheduledTime}`;
}

export function MedsChecklist({
  userId,
  timeZone,
  logDate,
  medications,
  initialLogs,
}: MedsChecklistProps) {
  const router = useRouter();

  const [slotStates, setSlotStates] = useState<Map<string, SlotState>>(() => {
    const map = new Map<string, SlotState>();
    for (const log of initialLogs) {
      map.set(slotKey(log.medication_id, log.scheduled_time), {
        taken: log.taken,
        takenAt: log.taken_at,
      });
    }
    return map;
  });

  const [undoAction, setUndoAction] = useState<UndoAction | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<MedicationRow | null>(null);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [times, setTimes] = useState<string[]>(['08:00']);
  const [newTimeInput, setNewTimeInput] = useState('20:00');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  const dailySlots = useMemo(() => {
    const list: Array<{
      key: string;
      medication: MedicationRow;
      scheduledTime: string;
    }> = [];

    for (const med of medications) {
      if (!med.active) continue;
      for (const scheduledTime of med.schedule_times) {
        list.push({
          key: slotKey(med.id, scheduledTime),
          medication: med,
          scheduledTime,
        });
      }
    }

    return list.sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));
  }, [medications]);

  async function persistSlot(
    medicationId: string,
    scheduledTime: string,
    nextState: SlotState,
  ): Promise<boolean> {
    const supabase = createClient();
    const { error } = await supabase.from('medication_logs').upsert(
      {
        user_id: userId,
        medication_id: medicationId,
        log_date: logDate,
        scheduled_time: scheduledTime,
        taken: nextState.taken,
        taken_at: nextState.takenAt,
      },
      { onConflict: 'medication_id,log_date,scheduled_time' },
    );

    if (error) {
      setStatusError('No se pudo actualizar la toma. Inténtalo de nuevo.');
      return false;
    }
    return true;
  }

  async function handleToggleSlot(medication: MedicationRow, scheduledTime: string) {
    setStatusError(null);
    const key = slotKey(medication.id, scheduledTime);
    const previous = slotStates.get(key) ?? { taken: false, takenAt: null };
    const nextState: SlotState = previous.taken
      ? { taken: false, takenAt: null }
      : { taken: true, takenAt: new Date().toISOString() };

    setSlotStates((prev) => {
      const next = new Map(prev);
      next.set(key, nextState);
      return next;
    });

    const ok = await persistSlot(medication.id, scheduledTime, nextState);
    if (!ok) {
      setSlotStates((prev) => {
        const next = new Map(prev);
        next.set(key, previous);
        return next;
      });
      return;
    }

    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoAction({
      key,
      medicationId: medication.id,
      scheduledTime,
      medicationName: medication.name,
      previous,
    });
    undoTimerRef.current = setTimeout(() => {
      setUndoAction(null);
    }, UNDO_TIMEOUT_MS);

    router.refresh();
  }

  async function handleUndo() {
    if (!undoAction) return;
    const action = undoAction;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoAction(null);

    setSlotStates((prev) => {
      const next = new Map(prev);
      next.set(action.key, action.previous);
      return next;
    });

    await persistSlot(action.medicationId, action.scheduledTime, action.previous);
    router.refresh();
  }

  function openNewMedModal() {
    setEditingMed(null);
    setName('');
    setDosage('');
    setTimes(['08:00']);
    setNewTimeInput('20:00');
    setNotes('');
    setActive(true);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditMedModal(med: MedicationRow) {
    setEditingMed(med);
    setName(med.name);
    setDosage(med.dosage ?? '');
    setTimes([...med.schedule_times]);
    setNewTimeInput('20:00');
    setNotes(med.notes ?? '');
    setActive(med.active);
    setFormError(null);
    setModalOpen(true);
  }

  function addTimeSlot() {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(newTimeInput)) {
      setFormError('Introduce una hora válida en formato HH:MM.');
      return;
    }
    setFormError(null);
    setTimes((prev) => Array.from(new Set([...prev, newTimeInput])).sort());
  }

  function removeTimeSlot(value: string) {
    setTimes((prev) => prev.filter((t) => t !== value));
  }

  async function handleSaveMed(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);

    const parsed = medicationSchema.safeParse({
      name,
      dosage: dosage.trim() ? dosage.trim() : null,
      schedule_times: times,
      notes: notes.trim() ? notes.trim() : null,
      active,
    });

    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? 'Revisa los datos del medicamento.');
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const payload = {
        name: parsed.data.name,
        dosage: parsed.data.dosage ?? null,
        schedule_times: parsed.data.schedule_times,
        notes: parsed.data.notes ?? null,
        active: parsed.data.active,
      };

      const { error } = editingMed
        ? await supabase
            .from('medications')
            .update(payload)
            .eq('id', editingMed.id)
            .eq('user_id', userId)
        : await supabase.from('medications').insert({ ...payload, user_id: userId });

      if (error) {
        setFormError('No se pudo guardar el medicamento.');
        setSaving(false);
        return;
      }

      setModalOpen(false);
      router.refresh();
    } catch {
      setFormError('Error de conexión al guardar el medicamento.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(med: MedicationRow) {
    const supabase = createClient();
    const { error } = await supabase
      .from('medications')
      .update({ active: !med.active })
      .eq('id', med.id)
      .eq('user_id', userId);

    if (error) {
      setStatusError('No se pudo cambiar el estado del medicamento.');
      return;
    }
    router.refresh();
  }

  async function handleDeleteMed(med: MedicationRow) {
    const supabase = createClient();
    const { error } = await supabase
      .from('medications')
      .delete()
      .eq('id', med.id)
      .eq('user_id', userId);

    if (error) {
      setStatusError('No se pudo eliminar el medicamento.');
      return;
    }
    router.refresh();
  }

  const completedCount = dailySlots.filter((s) => slotStates.get(s.key)?.taken).length;

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-800">Medicinas</h1>
          <p className="text-xs text-stone-500">
            Hoy ({logDate}): {completedCount}/{dailySlots.length} tomas completadas
          </p>
        </div>
        <button
          type="button"
          onClick={openNewMedModal}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2D6A4F] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-800"
        >
          <Plus className="h-4 w-4" />
          Añadir medicina
        </button>
      </div>

      {statusError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {statusError}
        </div>
      ) : null}

      {undoAction ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-xs"
        >
          <span>
            {undoAction.medicationName} ({undoAction.scheduledTime}) actualizado.
          </span>
          <button
            type="button"
            onClick={handleUndo}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-amber-900 px-3 text-xs font-semibold text-white hover:bg-amber-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Deshacer
          </button>
        </div>
      ) : null}

      {/* Checklist diario */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-stone-700">Tomas de hoy</h2>
        {dailySlots.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-8 text-center">
            <Pill className="mb-2 h-8 w-8 text-slate-300" />
            <p className="text-sm font-medium text-stone-700">Sin tomas programadas hoy</p>
            <p className="mt-1 text-xs text-stone-500">Añade un medicamento activo para empezar.</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {dailySlots.map(({ key, medication, scheduledTime }) => {
              const state = slotStates.get(key) ?? { taken: false, takenAt: null };
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => handleToggleSlot(medication, scheduledTime)}
                    className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-left transition ${
                      state.taken
                        ? 'border-emerald-200 bg-emerald-50'
                        : 'border-stone-200/80 bg-white hover:border-stone-300'
                    }`}
                  >
                    {state.taken ? (
                      <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600" />
                    ) : (
                      <Circle className="h-6 w-6 shrink-0 text-slate-300" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-semibold ${
                          state.taken ? 'text-emerald-900 line-through' : 'text-stone-800'
                        }`}
                      >
                        {medication.name}
                        {medication.dosage ? ` · ${medication.dosage}` : ''}
                      </p>
                      <p className="text-xs text-stone-500">
                        Programada: {scheduledTime}
                        {state.taken && state.takenAt
                          ? ` · Tomada a las ${formatTimeInZone(state.takenAt, timeZone)}`
                          : ''}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Catálogo de medicamentos */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-stone-700">Catálogo</h2>
        {medications.length === 0 ? (
          <p className="text-xs text-stone-500">No has añadido medicamentos todavía.</p>
        ) : (
          <ul className="space-y-2">
            {medications.map((med) => (
              <li
                key={med.id}
                className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-xs ${
                  med.active ? 'border-stone-200/80 bg-white' : 'border-stone-200/80 bg-stone-100 opacity-75'
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-stone-800">
                    {med.name}
                    {!med.active ? ' (Pausada)' : ''}
                  </p>
                  <p className="text-xs text-stone-500">
                    {med.dosage ? `${med.dosage} · ` : ''}
                    {med.schedule_times.join(', ')}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleToggleActive(med)}
                    aria-label={med.active ? 'Pausar medicamento' : 'Reactivar medicamento'}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                  >
                    {med.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditMedModal(med)}
                    aria-label="Editar medicamento"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 hover:text-stone-800"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteMed(med)}
                    aria-label="Eliminar medicamento"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-stone-500 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Modal crear / editar medicamento */}
      {modalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="med-modal-title"
          className="fixed inset-0 z-30 flex items-end justify-center bg-[#2D6A4F]/40 p-4 sm:items-center"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 id="med-modal-title" className="text-base font-bold text-stone-800">
                {editingMed ? 'Editar medicina' : 'Nueva medicina'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMed} className="space-y-3.5">
              <div>
                <label htmlFor="med-name" className="mb-1 block text-xs font-semibold text-stone-700">
                  Nombre
                </label>
                <input
                  id="med-name"
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Vitamina D"
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                />
              </div>

              <div>
                <label htmlFor="med-dosage" className="mb-1 block text-xs font-semibold text-stone-700">
                  Dosis (opcional)
                </label>
                <input
                  id="med-dosage"
                  type="text"
                  maxLength={100}
                  value={dosage}
                  onChange={(e) => setDosage(e.target.value)}
                  placeholder="Ej. 1 cápsula / 500 mg"
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                />
              </div>

              <div>
                <span className="mb-1 block text-xs font-semibold text-stone-700">
                  Horarios (HH:MM)
                </span>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {times.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 rounded-full bg-[#2D6A4F] px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      {t}
                      <button
                        type="button"
                        onClick={() => removeTimeSlot(t)}
                        aria-label={`Quitar hora ${t}`}
                        className="rounded-full hover:text-rose-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="time"
                    value={newTimeInput}
                    onChange={(e) => setNewTimeInput(e.target.value)}
                    className="min-h-11 flex-1 rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                  />
                  <button
                    type="button"
                    onClick={addTimeSlot}
                    className="min-h-11 rounded-xl border border-stone-300 bg-[#FAF8F5] px-3.5 text-sm font-semibold text-stone-700 hover:bg-stone-100"
                  >
                    Añadir
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="med-notes" className="mb-1 block text-xs font-semibold text-stone-700">
                  Notas (opcional)
                </label>
                <input
                  id="med-notes"
                  type="text"
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Con comida, en ayunas..."
                  className="min-h-11 w-full rounded-xl border border-stone-300 px-3 text-sm text-stone-800 outline-none focus:border-[#2D6A4F]"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-300"
                />
                Activa (mostrar en el checklist diario)
              </label>

              {formError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                >
                  {formError}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={saving}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2D6A4F] px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {editingMed ? 'Guardar cambios' : 'Crear medicina'}
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
