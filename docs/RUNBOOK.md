# Runbook Operativo de Daybook

Guía rápida de mantenimiento, rotación de claves y recuperación ante incidentes para reducir la dependencia de memoria personal (*Factor Bus*). **Nunca guardes claves reales dentro de este documento.**

---

## 1. Mapa de servicios e infraestructura

| Servicio | Para qué se usa | Variables críticas en Vercel |
| :--- | :--- | :--- |
| **Vercel (Next.js 16)** | Alojamiento producción y previews (`src/proxy.ts` en runtime Node.js) | Todas las variables de entorno |
| **Supabase** | PostgreSQL, RLS Multi-Tenant y Auth/MFA | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| **Google AI Studio** | Extracción estructurada de capturas | `GEMINI_API_KEY`, `GEMINI_MODELS` (o `GEMINI_MODEL`) |
| **Web Push (VAPID)** | Notificaciones push iOS / navegador | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| **cron-job.org** | Dispara `/api/cron/reminders` cada 5-10 min | `CRON_SECRET` (cabecera `Authorization: Bearer <token>`) |
| **Square POS (opcional)** | Sincronización OAuth, catálogo/fichajes y webhooks | Obligatorias: `SQUARE_APP_ID`, `SQUARE_APP_SECRET`, `SQUARE_TOKEN_ENCRYPTION_KEY`. Opcionales/webhooks: `SQUARE_ENVIRONMENT`, `SQUARE_API_VERSION`, `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_WEBHOOK_NOTIFICATION_URL` |

---

## 2. Rotación de claves y degradación externa

### A. Retirada o fallo 404 de un modelo Gemini
1. Revisa los logs de Vercel para confirmar el código (`404` modelo retirado o `429` cuota).
2. En **Vercel → Settings → Environment Variables**, actualiza `GEMINI_MODELS` (lista separada por comas, ej. `gemini-3.8-flash,gemini-3.5-flash-lite`) y haz **Redeploy**.
3. El adaptador `src/lib/ai/provider.ts` intenta el siguiente modelo automáticamente ante errores `429` / `503`.

### B. Rotación de claves VAPID (Notificaciones Push)
1. Genera un par nuevo con `npx web-push generate-vapid-keys` en local.
2. Actualiza `NEXT_PUBLIC_VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` en Vercel y despliega.
3. No hace falta borrar suscripciones manualmente: `PushAutoSync.tsx` compara `applicationServerKey` al abrir la app y re-suscribe el iPhone de forma automática cuando detecta un cambio.

### C. Rotación de `CRON_SECRET` o enlace iCal (`.ics`)
- **Cron:** genera un secreto aleatorio (`openssl rand -hex 32`), actualízalo en Vercel (`CRON_SECRET`) y en la cabecera HTTP de `cron-job.org`.
- **Feed iCal:** el usuario afectado puede pulsar **Rotar enlace** o **Revocar** en `/settings` (el token anterior deja de responder al instante con HTTP `401`).

### D. Square POS (`SQUARE_TOKEN_ENCRYPTION_KEY` y secretos)
- **Formato de clave de cifrado:** `SQUARE_TOKEN_ENCRYPTION_KEY` debe representar exactamente **32 bytes** en **64 caracteres hexadecimales** o en **base64 válido** (validado por `src/lib/security/encryption.ts` para cifrado `aes-256-gcm` versionado `v1:{ivB64}:{tagB64}:{cipherB64}`).
- **Rotación de `SQUARE_APP_SECRET` y `SQUARE_WEBHOOK_SIGNATURE_KEY`:** genera o rota el secreto en el panel de Square Developer, actualiza la variable correspondiente en **Vercel → Settings → Environment Variables** y ejecuta **Redeploy**.
- **Rotación de `SQUARE_TOKEN_ENCRYPTION_KEY`:** al cambiar la clave simétrica los tokens guardados dejan de descifrarse con la nueva clave. Tras desplegar, es obligatorio **reconectar las integraciones OAuth de Square en `/settings`** o **re-cifrar** previamente los tokens existentes con la nueva clave.

---

## 3. Recuperación de cuenta ante pérdida de móvil con 2FA (MFA)

Si un encargado pierde o cambia su teléfono con Google Authenticator / Contraseñas de Apple:
1. Verifica su identidad por un canal fiable distinto del correo comprometido (teléfono o presencial).
2. Entra en **Supabase → Authentication → Users → ficha del usuario** y elimina el factor TOTP comprometido (o ejecuta `supabase.auth.admin.mfa.deleteFactor` desde entorno seguro).
3. Registra la incidencia en `public.audit_logs` (`action: 'mfa_factor_reset_by_admin'`).
4. Al siguiente inicio de sesión del encargado, `src/proxy.ts` detectará su rol y le forzará automáticamente a vincular el nuevo teléfono en `/settings/mfa-setup`.

---

## 4. Migraciones de base de datos sin caídas (Expand & Contract)

Para no romper sesiones abiertas ni despliegues en curso:
1. **Expand:** añade primero columnas nuevas como anulables (`NULL`) o con valor `DEFAULT`, manteniendo la antigua operativa.
2. **Despliegue de código:** sube el código que lee de ambas o escribe ya en la nueva columna.
3. **Backfill y Contract:** rellena datos antiguos y, días después cuando nadie use el cliente previo, elimina la columna vieja en una migración separada.

---

## 5. Checklist post-despliegue (Vercel y Supabase)

### A. Migraciones SQL acumuladas (`001` a `034`)
Ejecuta las migraciones pendientes en orden estricto en **Supabase → SQL Editor** (especialmente `030`–`034` si aún están pendientes en algún entorno). Todas las tablas nuevas mantienen políticas RLS restrictivas con `public.check_mfa_aal()`. Migraciones recientes clave:
1. `014_coworker_group_and_preferences.sql` (`coworker_group` y preferencias).
2. `017_mfa_medications_hardening.sql` (endurecimiento MFA en medicación).
3. `018_personal_notes.sql` (tabla `personal_notes`).
4. `019_personal_note_notifications.sql` (notificaciones de notas personales).
5. `020_medication_days_of_week.sql` (`days_of_week` en medicación).
6. `021_vacations_and_holidays.sql` (vacaciones y festivos).
7. `022_push_discrete_mode.sql` (modo discreto en notificaciones Web Push).
8. `023_shift_templates.sql` (plantillas de turnos para pintado mensual).
9. `024_overtime_compensation_and_payroll.sql` (compensación en nómina, día de corte y tarifa privada).
10. `025_personal_notes_tags.sql` (etiquetas rápidas en notas privadas).
11. `026_meds_stock_and_prn.sql` (medicación PRN y control de stock).
12. `027_shift_swaps.sql` (solicitudes de intercambio/cesión de turnos `shift_swap_requests` y RPCs `respond_shift_swap` y `resolve_shift_swap_approval`).
13. `028_payroll_cutoff_notifications.sql` (notificación `'payroll_cutoff'` para cierre mensual de nómina).
14. `029_shift_template_breaks.sql` (pausa no retribuida `break_minutes` en `shift_templates` y `events`).
15. `030_atomic_rate_limit.sql` (rate limit atómico en PostgreSQL con `check_admin_rate_limit` en modo *fail-closed*).
16. `031_time_clock_breaks_and_adjustments.sql` (pausas reales `break_started_at`/`break_minutes_accumulated` y ajuste auditable de salidas olvidadas en `time_clock_entries`).
17. `032_sick_leave_and_absences.sql` (bajas médicas/laborales `sick_leave` y ausencias justificadas `justified_absence` privadas sobre `leave_and_holiday_entries` con `absence_hours` y `range_group_id`).
18. `033_event_last_editor.sql` (registro en servidor del último editor `updated_at`/`updated_by` en `public.events` mediante trigger anti-suplantación con `auth.uid()`).
19. `034_employee_public_schedule_tokens.sql` (tokens `token_hash` SHA-256 hex para enlace y QR de solo lectura de empleados sin cuenta, con RLS y `public.check_mfa_aal()`).

#### Notas operativas de verificación y cliente
- **Validación CI de migraciones:** `npx vitest run src/__tests__/migrations-order.test.ts` verifica la secuencia correlativa `001`–`034` antes de desplegar.
- **Privacidad RGPD Art. 9:** Las bajas médicas y ausencias justificadas son estrictamente privadas del propietario; en `coworker_group` se enmascaran `email`/`phone` en `/team` y `notes` ajenas en `/calendar` y `/`.
- **Cola offline IndexedDB (medicación, horas extras, apuntes privados y fichajes):** las mutaciones pendientes en `offlineMutationQueue.ts` (tomas de medicación, registros `overtime_entry`, apuntes privados `personal_note` y fichajes `time_clock` con `clientTimestamp` / `p_recorded_at`) se reintentan automáticamente al recuperar conectividad y muestran estado en `OfflineQueueSyncBanner.tsx`.
- **Service Worker (`public/sw.js`) y ruta pública `/offline`:** el caché estático (`daybook-static-v3`) no almacena HTML de rutas autenticadas; ante pérdida de red en navegación devuelve `/offline` (`OfflineFallbackClient.tsx`) y al cerrar sesión se limpia `localStorage`.
- **Modo discreto Push:** con `push_discrete_mode` activo, los avisos omiten detalles sensibles del contenido en la notificación.

**Resiliencia controlada ante esquema pendiente:** si se despliega código antes de aplicar una migración SQL en Supabase, el helper `isMissingSchemaError` detecta códigos de tabla o columna ausente (`PGRST205` / `42P01`) y evita caídas totales degradando el módulo afectado de forma controlada hasta completar el SQL.

### B. Verificación de salud y cabeceras (`/api/health`)
- Comprueba que `GET /api/health` responde **HTTP `200`** con cuerpo JSON `{ "ok": true, "service": "daybook" }` (más `timestamp`).
- Verifica en las cabeceras HTTP de la respuesta que `Content-Security-Policy` se aplica correctamente desde `src/proxy.ts` (runtime Node.js).

### C. Web Push y cron de recordatorios
- Abre `/settings` en una sesión autenticada y revisa el diagnóstico de notificaciones Push.
- Prueba manualmente `/api/cron/reminders` enviando la cabecera `Authorization: Bearer <CRON_SECRET>` y confirma respuesta correcta sin errores de autenticación.

---

## 6. Copias de seguridad y simulacro de restauración

- **Respaldo de aplicación:** desde **Ajustes**, descarga periódicamente JSON (datos estructurados completos) e informe PDF.
- **Respaldo de base de datos:** en el panel de Supabase verifica los backups automáticos (o exporta el esquema con `pg_dump` en entorno seguro).
- **Prueba obligatoria antes de ampliar clientes:** restaura un backup JSON o SQL en el proyecto de *Staging* y comprueba login, calendario y saldo de horas extras.