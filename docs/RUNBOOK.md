# Runbook Operativo de Daybook

Guía rápida de mantenimiento, rotación de claves y recuperación ante incidentes para reducir la dependencia de memoria personal (*Factor Bus*). **Nunca guardes claves reales dentro de este documento.**

---

## 1. Mapa de servicios e infraestructura

| Servicio | Para qué se usa | Variables críticas en Vercel |
| :--- | :--- | :--- |
| **Vercel** | Alojamiento Next.js (producción y previews) | Todas las variables de entorno |
| **Supabase** | PostgreSQL, RLS Multi-Tenant y Auth/MFA | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| **Google AI Studio** | Extracción estructurada de capturas | `GEMINI_API_KEY`, `GEMINI_MODELS` (o `GEMINI_MODEL`) |
| **Web Push (VAPID)** | Notificaciones push iOS / navegador | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| **cron-job.org** | Dispara `/api/cron/reminders` cada 5-10 min | `CRON_SECRET` (cabecera `Authorization: Bearer <token>`) |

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

---

## 3. Recuperación de cuenta ante pérdida de móvil con 2FA (MFA)

Si un encargado pierde o cambia su teléfono con Google Authenticator / Contraseñas de Apple:
1. Verifica su identidad por un canal fiable distinto del correo comprometido (teléfono o presencial).
2. Entra en **Supabase → Authentication → Users → ficha del usuario** y elimina el factor TOTP comprometido (o ejecuta `supabase.auth.admin.mfa.deleteFactor` desde entorno seguro).
3. Registra la incidencia en `public.audit_logs` (`action: 'mfa_factor_reset_by_admin'`).
4. Al siguiente inicio de sesión del encargado, `middleware.ts` detectará su rol y le forzará automáticamente a vincular el nuevo teléfono en `/settings/mfa-setup`.

---

## 4. Migraciones de base de datos sin caídas (Expand & Contract)

Para no romper sesiones abiertas ni despliegues en curso:
1. **Expand:** añade primero columnas nuevas como anulables (`NULL`) o con valor `DEFAULT`, manteniendo la antigua operativa.
2. **Despliegue de código:** sube el código que lee de ambas o escribe ya en la nueva columna.
3. **Backfill y Contract:** rellena datos antiguos y, días después cuando nadie use el cliente previo, elimina la columna vieja en una migración separada.

---

## 5. Copias de seguridad y simulacro de restauración

- **Respaldo de aplicación:** desde **Ajustes**, descarga periódicamente JSON (datos estructurados completos) e informe PDF.
- **Respaldo de base de datos:** en el panel de Supabase verifica los backups automáticos (o exporta el esquema con `pg_dump` en entorno seguro).
- **Prueba obligatoria antes de ampliar clientes:** restaura un backup JSON o SQL en el proyecto de *Staging* y comprueba login, calendario y saldo de horas extras.
