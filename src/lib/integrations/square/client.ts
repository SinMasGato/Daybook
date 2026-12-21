import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SquareConfig } from '@/lib/integrations/square/config';

export interface SquareLocation {
  id: string;
  name?: string;
  timezone?: string;
  status?: string;
}

export interface SquareTeamMember {
  id: string;
  given_name?: string;
  family_name?: string;
  email_address?: string;
  status?: string;
  assigned_locations?: {
    location_ids?: string[];
  };
}

export interface SquareScheduledShift {
  id: string;
  version?: number;
  draft_shift_details?: {
    team_member_id?: string;
    location_id?: string;
    start_at?: string;
    end_at?: string;
    notes?: string;
  };
  published_shift_details?: {
    team_member_id?: string;
    location_id?: string;
    start_at?: string;
    end_at?: string;
    notes?: string;
  };
  state?: 'DRAFT' | 'PUBLISHED' | string;
}

export interface SquareTimecard {
  id: string;
  location_id: string;
  team_member_id: string;
  start_at: string;
  end_at?: string | null;
  timezone?: string;
  status?: 'OPEN' | 'CLOSED' | string;
  breaks?: Array<{
    id?: string;
    start_at?: string;
    end_at?: string | null;
    expected_duration?: string;
    is_paid?: boolean;
  }>;
  updated_at?: string;
}

export interface SquareOAuthTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_at?: string;
  merchant_id: string;
  token_type?: string;
  short_lived?: boolean;
}

export interface SquareOAuthStatePayload {
  organizationId: string;
  userId: string;
  nonce: string;
  exp: number;
}

/**
 * Verifica la firma HMAC-SHA256 de un webhook de Square usando comparación en tiempo constante.
 * El mensaje firmado es exactamente `notificationUrl + rawBody`.
 */
export function verifySquareWebhookSignature(params: {
  signatureHeader: string | null | undefined;
  rawBody: string;
  signatureKey: string;
  notificationUrl: string;
}): boolean {
  const { signatureHeader, rawBody, signatureKey, notificationUrl } = params;
  if (!signatureHeader || !signatureKey || !notificationUrl) {
    return false;
  }

  const expectedBase64 = createHmac('sha256', signatureKey)
    .update(`${notificationUrl}${rawBody}`, 'utf8')
    .digest('base64');

  const expectedBuf = Buffer.from(expectedBase64, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Firma el parámetro `state` de OAuth con HMAC-SHA256 para evitar ataques CSRF.
 */
export function signSquareOAuthState(payload: SquareOAuthStatePayload, secret: string): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(encodedPayload, 'utf8')
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

/**
 * Valida la firma HMAC-SHA256 (en tiempo constante) y la expiración del `state` OAuth.
 */
export function verifySquareOAuthState(
  state: string | null | undefined,
  secret: string,
): SquareOAuthStatePayload | null {
  if (!state || !secret) return null;
  const parts = state.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, receivedSig] = parts;
  if (!encodedPayload || !receivedSig) return null;

  const expectedSig = createHmac('sha256', secret)
    .update(encodedPayload, 'utf8')
    .digest('base64url');

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const receivedBuf = Buffer.from(receivedSig, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return null;
  if (!timingSafeEqual(expectedBuf, receivedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<SquareOAuthStatePayload>;
    if (
      typeof parsed.organizationId !== 'string' ||
      typeof parsed.userId !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp <= Date.now()) {
      return null;
    }
    return parsed as SquareOAuthStatePayload;
  } catch {
    return null;
  }
}

async function squareFetch<T>(
  config: SquareConfig,
  path: string,
  options: {
    method?: 'GET' | 'POST';
    accessToken?: string;
    body?: Record<string, unknown>;
    extraHeaders?: Record<string, string>;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Square-Version': config.apiVersion,
    ...(options.extraHeaders ?? {}),
  };

  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  const response = await fetch(`${config.apiBaseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `Error HTTP ${response.status} de Square (${path}): ${errorText.slice(0, 300)}`,
    );
  }

  return (await response.json()) as T;
}

export async function exchangeSquareOAuthCode(
  config: SquareConfig,
  params: { code: string; redirectUri: string },
): Promise<SquareOAuthTokenResponse> {
  return squareFetch<SquareOAuthTokenResponse>(config, '/oauth2/token', {
    method: 'POST',
    body: {
      client_id: config.appId,
      client_secret: config.appSecret,
      code: params.code,
      grant_type: 'authorization_code',
      redirect_uri: params.redirectUri,
    },
  });
}

export async function refreshSquareOAuthToken(
  config: SquareConfig,
  refreshToken: string,
): Promise<SquareOAuthTokenResponse> {
  return squareFetch<SquareOAuthTokenResponse>(config, '/oauth2/token', {
    method: 'POST',
    body: {
      client_id: config.appId,
      client_secret: config.appSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    },
  });
}

export async function revokeSquareOAuthToken(
  config: SquareConfig,
  accessToken: string,
): Promise<void> {
  await squareFetch<Record<string, unknown>>(config, '/oauth2/revoke', {
    method: 'POST',
    extraHeaders: {
      Authorization: `Client ${config.appSecret}`,
    },
    body: {
      client_id: config.appId,
      access_token: accessToken,
    },
  });
}

export async function getSquareMerchantMe(
  config: SquareConfig,
  accessToken: string,
): Promise<{ id: string; business_name?: string; main_location_id?: string }> {
  const data = await squareFetch<{
    merchant?: { id: string; business_name?: string; main_location_id?: string };
  }>(config, '/v2/merchants/me', {
    method: 'GET',
    accessToken,
  });

  if (!data.merchant?.id) {
    throw new Error('Square no devolvió datos del comercio.');
  }
  return data.merchant;
}

export async function listSquareLocations(
  config: SquareConfig,
  accessToken: string,
): Promise<SquareLocation[]> {
  const data = await squareFetch<{ locations?: SquareLocation[] }>(config, '/v2/locations', {
    method: 'GET',
    accessToken,
  });
  return data.locations ?? [];
}

export async function searchSquareTeamMembers(
  config: SquareConfig,
  accessToken: string,
  locationIds?: string[],
): Promise<SquareTeamMember[]> {
  const results: SquareTeamMember[] = [];
  let cursor: string | undefined;

  do {
    const filter: Record<string, unknown> = { status: 'ACTIVE' };
    if (locationIds && locationIds.length > 0) {
      filter.location_ids = locationIds;
    }

    const data = await squareFetch<{ team_members?: SquareTeamMember[]; cursor?: string }>(
      config,
      '/v2/team-members/search',
      {
        method: 'POST',
        accessToken,
        body: {
          limit: 100,
          cursor,
          query: { filter },
        },
      },
    );

    if (data.team_members) {
      results.push(...data.team_members);
    }
    cursor = data.cursor;
  } while (cursor);

  return results;
}

export async function searchSquareScheduledShifts(
  config: SquareConfig,
  accessToken: string,
  params: { locationIds: string[]; startIso: string; endIso: string },
): Promise<SquareScheduledShift[]> {
  const results: SquareScheduledShift[] = [];
  let cursor: string | undefined;

  do {
    const filter: Record<string, unknown> = {
      location_ids: params.locationIds,
      start: { start_at: params.startIso, end_at: params.endIso },
      workday: undefined,
      scheduled_shift_statuses: ['PUBLISHED'],
    };

    const data = await squareFetch<{
      scheduled_shifts?: SquareScheduledShift[];
      cursor?: string;
    }>(config, '/v2/labor/scheduled-shifts/search', {
      method: 'POST',
      accessToken,
      body: {
        limit: 100,
        cursor,
        query: { filter },
      },
    });

    if (data.scheduled_shifts) {
      results.push(...data.scheduled_shifts);
    }
    cursor = data.cursor;
  } while (cursor);

  return results;
}

export async function searchSquareTimecards(
  config: SquareConfig,
  accessToken: string,
  params: { locationIds: string[]; startIso: string; endIso: string },
): Promise<SquareTimecard[]> {
  const results: SquareTimecard[] = [];
  let cursor: string | undefined;

  do {
    const data = await squareFetch<{ timecards?: SquareTimecard[]; cursor?: string }>(
      config,
      '/v2/labor/timecards/search',
      {
        method: 'POST',
        accessToken,
        body: {
          limit: 100,
          cursor,
          query: {
            filter: {
              location_ids: params.locationIds,
              start: { start_at: params.startIso, end_at: params.endIso },
            },
          },
        },
      },
    );

    if (data.timecards) {
      results.push(...data.timecards);
    }
    cursor = data.cursor;
  } while (cursor);

  return results;
}
