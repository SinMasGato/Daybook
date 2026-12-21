import { z } from 'zod';

export const squareConnectQuerySchema = z.object({
  organizationId: z.string().uuid('Identificador de organización inválido.'),
});

export const squareSyncBodySchema = z.object({
  organizationId: z.string().uuid('Identificador de organización inválido.'),
  daysBack: z.number().int().min(1).max(31).optional(),
  daysAhead: z.number().int().min(1).max(31).optional(),
});

export const squareDisconnectBodySchema = z.object({
  organizationId: z.string().uuid('Identificador de organización inválido.'),
});

export const squareWebhookEnvelopeSchema = z.object({
  merchant_id: z.string().min(1, 'Falta merchant_id en el webhook.'),
  type: z.string().min(1, 'Falta el tipo de evento en el webhook.'),
  event_id: z.string().min(1, 'Falta event_id en el webhook.'),
  created_at: z.string().min(1, 'Falta created_at en el webhook.'),
  data: z
    .object({
      type: z.string().optional(),
      id: z.string().optional(),
      object: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

export type SquareWebhookEnvelope = z.infer<typeof squareWebhookEnvelopeSchema>;
