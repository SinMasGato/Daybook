'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, Loader2, Trash2, Upload, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { getLocalDateParts } from '@/lib/time';
import type {
  MedicationParsedItem,
  ParseMode,
  ScheduleParsedItem,
} from '@/lib/ai/schemas';
import type { Database } from '@/types/database';

type CalendarRow = Database['public']['Tables']['calendars']['Row'];

interface ScreenshotImporterProps {
  open: boolean;
  onClose: () => void;
  calendars: CalendarRow[];
  timezone: string;
}

interface EditableScheduleRow extends ScheduleParsedItem {
  id: string;
  calendarId: string;
}

interface EditableMedicationRow extends MedicationParsedItem {
  id: string;
  scheduleTimesText: string;
}

const CONFIDENCE_LABELS: Record<'high' | 'medium' | 'low', { label: string; className: string }> = {
  high: { label: 'Alta', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  medium: { label: 'Media', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  low: { label: 'Baja', className: 'bg-red-50 text-red-700 border-red-200' },
};

function buildIsoWithLocalOffset(dateStr: string, timeStr: string, timeZone: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));

  const tzPart = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  })
    .formatToParts(approxUtc)
    .find((p) => p.type === 'timeZoneName')?.value;

  const match = tzPart?.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
  if (!match) {
    return `${dateStr}T${timeStr}:00Z`;
  }

  const sign = match[1];
  const offH = match[2].padStart(2, '0');
  const offM = (match[3] ?? '00').padStart(2, '0');
  return `${dateStr}T${timeStr}:00${sign}${offH}:${offM}`;
}

export function ScreenshotImporter({
  open,
  onClose,
  calendars,
  timezone,
}: ScreenshotImporterProps) {
  const router = useRouter();
  const [mode, setMode] = useState<ParseMode>('schedule');
  const [file, setFile] = useState<File | null>(null);
  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [scheduleRows, setScheduleRows] = useState<EditableScheduleRow[]>([]);
  const [medRows, setMedRows] = useState<EditableMedicationRow[]>([]);

  if (!open) return null;

  function resetAndClose() {
    setFile(null);
    setStep('upload');
    setAnalyzing(false);
    setSaving(false);
    setError(null);
    setWarnings([]);
    setScheduleRows([]);
    setMedRows([]);
    onClose();
  }

  function pickDefaultCalendarId(category: 'work' | 'boxing'): string {
    const match = calendars.find((c) => c.category === category);
    return match?.id ?? calendars[0]?.id ?? '';
  }

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError('Selecciona una captura de pantalla antes de analizar.');
      return;
    }

    setAnalyzing(true);
    setError(null);

    try {
      const referenceDate = getLocalDateParts(new Date(), timezone).dateStr;
      const formData = new FormData();
      formData.append('mode', mode);
      formData.append('referenceDate', referenceDate);
      formData.append('file', file);

      const response = await fetch('/api/ai/parse-screenshot', {
        method: 'POST',
        body: formData,
      });

      const payload = (await response.json()) as {
        error?: string;
        items?: ScheduleParsedItem[] | MedicationParsedItem[];
        warnings?: string[];
      };

      if (!response.ok) {
        setError(payload.error ?? 'No se pudo analizar la captura.');
        return;
      }

      setWarnings(payload.warnings ?? []);

      if (mode === 'schedule') {
        const items = (payload.items ?? []) as ScheduleParsedItem[];
        setScheduleRows(
          items.map((item, idx) => ({
            ...item,
            id: `${Date.now()}-${idx}`,
            calendarId: pickDefaultCalendarId(item.suggestedCategory),
          })),
        );
      } else {
        const items = (payload.items ?? []) as MedicationParsedItem[];
        setMedRows(
          items.map((item, idx) => ({
            ...item,
            id: `${Date.now()}-${idx}`,
            scheduleTimesText: item.scheduleTimes.join(', '),
          })),
        );
      }

      setStep('review');
    } catch {
      setError('Error de conexión al analizar la imagen.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError(null);

    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('Sesión expirada. Vuelve a iniciar sesión.');
        return;
      }

      if (mode === 'schedule') {
        if (scheduleRows.length === 0) {
          setError('No hay eventos para guardar.');
          return;
        }

        const inserts = scheduleRows.map((row) => {
          if (!row.calendarId) {
            throw new Error('Selecciona un calendario destino para cada fila.');
          }
          const startIso = buildIsoWithLocalOffset(row.date, row.startTime, timezone);
          const endIso = buildIsoWithLocalOffset(row.date, row.endTime, timezone);
          if (new Date(endIso) <= new Date(startIso)) {
            throw new Error(`La hora de fin debe ser posterior al inicio en "${row.title}".`);
          }
          return {
            user_id: user.id,
            calendar_id: row.calendarId,
            title: row.title.trim(),
            start_time: startIso,
            end_time: endIso,
            notes: null,
          };
        });

        const { error: insertError } = await supabase.from('events').insert(inserts);
        if (insertError) {
          setError('No se pudieron guardar los eventos en el calendario.');
          return;
        }
      } else {
        if (medRows.length === 0) {
          setError('No hay medicamentos para guardar.');
          return;
        }

        const inserts = medRows.map((row) => {
          const times = row.scheduleTimesText
            .split(',')
            .map((t) => t.trim())
            .filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));

          if (times.length === 0) {
            throw new Error(`Añade al menos una hora válida (HH:MM) para "${row.name}".`);
          }

          const uniqueSortedTimes = Array.from(new Set(times)).sort();

          return {
            user_id: user.id,
            name: row.name.trim(),
            dosage: row.dosage?.trim() || null,
            schedule_times: uniqueSortedTimes,
            notes: row.notes?.trim() || null,
            active: true,
          };
        });

        const { error: insertError } = await supabase.from('medications').insert(inserts);
        if (insertError) {
          setError('No se pudieron guardar los medicamentos.');
          return;
        }
      }

      router.refresh();
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar los datos.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-dialog-title"
      className="fixed inset-0 z-30 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center sm:p-4"
    >
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="import-dialog-title" className="text-base font-bold text-slate-900">
            Importar por captura con IA
          </h2>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Cerrar"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        {step === 'upload' ? (
          <form onSubmit={handleAnalyze} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('schedule')}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                  mode === 'schedule'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Horarios
              </button>
              <button
                type="button"
                onClick={() => setMode('medication')}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                  mode === 'medication'
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Medicación
              </button>
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center transition hover:border-slate-400">
              <Upload className="mb-2 h-6 w-6 text-slate-500" />
              <span className="text-sm font-medium text-slate-800">
                {file ? file.name : 'Toca para subir una captura (JPG, PNG o WebP)'}
              </span>
              <span className="mt-1 text-xs text-slate-500">Máximo 5 MB · No se guarda en disco</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const selected = e.target.files?.[0] ?? null;
                  setFile(selected);
                  setError(null);
                }}
              />
            </label>

            <button
              type="submit"
              disabled={analyzing || !file}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {analyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analizando captura...
                </>
              ) : (
                'Analizar captura'
              )}
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            {warnings.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4" />
                  Avisos de lectura
                </div>
                <ul className="list-disc space-y-0.5 pl-5 text-xs">
                  {warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {mode === 'schedule' ? (
              <div className="space-y-3">
                {scheduleRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  return (
                    <div
                      key={row.id}
                      className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          Confianza: {badge.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setScheduleRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, title: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Título"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                        <select
                          value={row.calendarId}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, calendarId: e.target.value } : item,
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        >
                          {calendars.map((cal) => (
                            <option key={cal.id} value={cal.id}>
                              {cal.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="date"
                          value={row.date}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, date: e.target.value } : item,
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        />
                        <input
                          type="time"
                          value={row.startTime}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, startTime: e.target.value } : item,
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        />
                        <input
                          type="time"
                          value={row.endTime}
                          onChange={(e) =>
                            setScheduleRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, endTime: e.target.value } : item,
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {scheduleRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-slate-500">
                    No se detectaron eventos. Vuelve atrás para probar otra captura.
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3">
                {medRows.map((row) => {
                  const badge = CONFIDENCE_LABELS[row.confidence];
                  return (
                    <div
                      key={row.id}
                      className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          Confianza: {badge.label}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setMedRows((prev) => prev.filter((item) => item.id !== row.id))
                          }
                          aria-label="Eliminar fila"
                          className="rounded-lg p-1 text-slate-500 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, name: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Medicamento"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                        <input
                          type="text"
                          value={row.dosage ?? ''}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, dosage: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Dosis (opcional)"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          type="text"
                          value={row.scheduleTimesText}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id
                                  ? { ...item, scheduleTimesText: e.target.value }
                                  : item,
                              ),
                            )
                          }
                          placeholder="Horas HH:MM separadas por comas"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                        <input
                          type="text"
                          value={row.notes ?? ''}
                          onChange={(e) =>
                            setMedRows((prev) =>
                              prev.map((item) =>
                                item.id === row.id ? { ...item, notes: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Notas (opcional)"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                        />
                      </div>
                    </div>
                  );
                })}
                {medRows.length === 0 ? (
                  <p className="py-4 text-center text-sm text-slate-500">
                    No se detectaron medicamentos. Vuelve atrás para probar otra captura.
                  </p>
                ) : null}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setStep('upload')}
                disabled={saving}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Volver
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={
                  saving || (mode === 'schedule' ? scheduleRows.length === 0 : medRows.length === 0)
                }
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    Confirmar y guardar
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
