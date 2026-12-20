import { z } from 'zod';

export const organizationRoleSchema = z.enum(['owner', 'manager', 'employee', 'advisor']);

export const memberStatusSchema = z.enum(['active', 'inactive']);

export const organizationPoliciesSchema = z.object({
  min_rest_hours: z
    .number()
    .int('Las horas mínimas de descanso deben ser un número entero.')
    .min(8, 'El descanso mínimo no puede ser inferior a 8 horas.')
    .max(24, 'El descanso mínimo no puede superar las 24 horas.'),
  clock_grace_minutes: z
    .number()
    .int('El margen de cortesía debe ser un número entero de minutos.')
    .min(0, 'El margen de cortesía no puede ser negativo.')
    .max(60, 'El margen de cortesía no puede superar los 60 minutos.'),
  overtime_alert_threshold_minutes: z
    .number()
    .int('El umbral de alerta de horas extra debe ser un número entero de minutos.')
    .min(60, 'El umbral mínimo es de 60 minutos (1 hora).')
    .max(12000, 'El umbral máximo es de 12000 minutos (200 horas).'),
  require_manager_2fa: z.boolean(),
});

export const createInvitationSchema = z.object({
  organization_id: z.string().uuid('El identificador de empresa no es válido.'),
  invited_name: z
    .string()
    .trim()
    .min(2, 'El nombre del invitado debe tener al menos 2 caracteres.')
    .max(120, 'El nombre del invitado no puede superar los 120 caracteres.'),
  invited_email: z
    .union([
      z.string().trim().email('Introduce un correo electrónico válido.'),
      z.literal(''),
    ])
    .optional()
    .nullable(),
  role: organizationRoleSchema,
  department_id: z
    .string()
    .uuid('El identificador de departamento no es válido.')
    .optional()
    .nullable(),
  job_title: z
    .string()
    .trim()
    .max(80, 'El puesto no puede superar los 80 caracteres.')
    .optional()
    .nullable(),
  weekly_contract_hours: z
    .number()
    .min(1, 'Las horas semanales de contrato deben ser al menos 1.')
    .max(80, 'Las horas semanales de contrato no pueden superar las 80.')
    .default(40),
  expires_in_hours: z
    .number()
    .int('La caducidad debe ser un número entero de horas.')
    .min(1, 'La caducidad mínima es de 1 hora.')
    .max(168, 'La caducidad máxima es de 168 horas (7 días).')
    .default(48),
});

export const deactivateMemberSchema = z.object({
  membership_id: z.string().uuid('El identificador de membresía no es válido.'),
  reason: z
    .string()
    .trim()
    .min(3, 'Indica un motivo de baja de al menos 3 caracteres.')
    .max(300, 'El motivo de baja no puede superar los 300 caracteres.'),
});

export const updateMemberHrSchema = z.object({
  department_id: z
    .string()
    .uuid('El identificador de departamento no es válido.')
    .nullable()
    .optional(),
  job_title: z
    .string()
    .trim()
    .max(80, 'El puesto no puede superar los 80 caracteres.')
    .nullable()
    .optional(),
  weekly_contract_hours: z
    .number()
    .min(1, 'Las horas semanales de contrato deben ser al menos 1.')
    .max(80, 'Las horas semanales de contrato no pueden superar las 80.')
    .optional(),
  role: organizationRoleSchema.optional(),
});

export type OrganizationPoliciesInput = z.infer<typeof organizationPoliciesSchema>;
export type CreateInvitationInput = z.input<typeof createInvitationSchema>;
export type DeactivateMemberInput = z.infer<typeof deactivateMemberSchema>;
export type UpdateMemberHrInput = z.infer<typeof updateMemberHrSchema>;
