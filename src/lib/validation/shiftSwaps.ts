import { z } from 'zod';

/** Esquema de validación para crear una solicitud de cambio o cesión de turno. */
export const createShiftSwapSchema = z.object({
  organization_id: z.string().uuid('La organización no es válida.'),
  requester_event_id: z.string().uuid('El turno propio no es válido.'),
  target_user_id: z.string().uuid('La persona destinataria no es válida.'),
  target_event_id: z.string().uuid('El turno destino no es válido.').nullable().optional().default(null),
  note: z
    .string()
    .trim()
    .max(300, 'La nota no puede superar los 300 caracteres.')
    .nullable()
    .optional()
    .default(null),
});

/** Esquema para la respuesta de la compañera destinataria. */
export const respondShiftSwapSchema = z.object({
  swap_id: z.string().uuid('La solicitud no es válida.'),
  accept: z.boolean(),
});

/** Esquema para la aprobación o rechazo del responsable en modo empresa. */
export const resolveShiftSwapApprovalSchema = z.object({
  swap_id: z.string().uuid('La solicitud no es válida.'),
  approve: z.boolean(),
});

export type CreateShiftSwapInput = z.input<typeof createShiftSwapSchema>;
export type RespondShiftSwapInput = z.infer<typeof respondShiftSwapSchema>;
export type ResolveShiftSwapApprovalInput = z.infer<typeof resolveShiftSwapApprovalSchema>;
