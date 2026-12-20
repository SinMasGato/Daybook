const DAILY_FOCUS_MESSAGES = [
  'Empieza por lo más importante del día y deja espacio para imprevistos.',
  'Un bloque de trabajo enfocado rinde más que una jornada sin pausas.',
  'Revisa tus horarios por la mañana para anticipar cambios con calma.',
  'Respeta tus descansos: desconectar unos minutos recarga tu energía.',
  'Anota tus horas extras al terminar el turno para no perder el control.',
  'Prioriza tres tareas clave hoy; el resto puede esperar si hace falta.',
  'Una agenda clara reduce el estrés y libera espacio mental.',
  'Dedica cinco minutos al final del día a dejar preparado el siguiente.',
  'Pequeñas rutinas constantes generan grandes resultados a largo plazo.',
  'Agrupa tareas similares para evitar interrupciones innecesarias.',
  'El equilibrio entre trabajo y descanso es parte del buen rendimiento.',
  'Mantén tus recordatorios al día para no depender solo de la memoria.',
  'Avanza paso a paso: terminar lo pendiente da más claridad que empezar mucho.',
  'Hidrátate y estira unos minutos entre bloques largos de actividad.',
  'Confirma tus turnos con antelación para planificar mejor tu tiempo libre.',
  'Un cierre ordenado hoy hace que mañana sea mucho más sencillo.',
  'Protege tu tiempo de foco silencioso durante las horas más exigentes.',
  'Lleva un registro simple y constante: la claridad evita errores.',
  'No todo es urgente; distingue lo importante de lo que solo hace ruido.',
  'Celebra los avances concretos del día, aunque sean pequeños.',
  'Planificar con realismo vale más que llenar la agenda al límite.',
  'Revisa tus pendientes una sola vez y decide el siguiente paso claro.',
  'Tu tiempo libre merece el mismo cuidado que tu horario laboral.',
  'Un ritmo sostenible te lleva más lejos que cualquier esfuerzo puntual.',
] as const;

/**
 * Devuelve un mensaje profesional de enfoque diario de forma determinista según YYYY-MM-DD.
 */
export function getDailyFocusMessage(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return DAILY_FOCUS_MESSAGES[0];
  }

  const [year, month, day] = parts;
  const current = Date.UTC(year, month - 1, day);
  const startOfYear = Date.UTC(year, 0, 1);
  const dayOfYear = Math.floor((current - startOfYear) / 86_400_000);
  const index = ((dayOfYear % DAILY_FOCUS_MESSAGES.length) + DAILY_FOCUS_MESSAGES.length) % DAILY_FOCUS_MESSAGES.length;
  return DAILY_FOCUS_MESSAGES[index];
}
