export type RecoveryAuthFlow =
  | { kind: 'error'; errorCode: string | null; errorDescription: string | null }
  | { kind: 'token_hash'; tokenHash: string; type: 'recovery' }
  | { kind: 'implicit_tokens'; accessToken: string; refreshToken: string; type: string | null }
  | { kind: 'pkce_code'; code: string }
  | { kind: 'none' };

/**
 * Extrae de forma uniforme errores, token_hash, tokens implícitos (#access_token)
 * o código PKCE (?code) desde query string y fragmento hash de recuperación.
 */
export function parseRecoveryParams(search: string, hash: string): RecoveryAuthFlow {
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
  const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;

  const queryParams = new URLSearchParams(cleanSearch);
  const hashParams = new URLSearchParams(cleanHash);

  const errorCode =
    queryParams.get('error_code') ??
    hashParams.get('error_code') ??
    queryParams.get('error') ??
    hashParams.get('error');
  const errorDescription =
    queryParams.get('error_description') ?? hashParams.get('error_description');

  if (errorCode || errorDescription) {
    return {
      kind: 'error',
      errorCode,
      errorDescription,
    };
  }

  const tokenHash = queryParams.get('token_hash') ?? hashParams.get('token_hash');
  const type = queryParams.get('type') ?? hashParams.get('type');
  if (tokenHash && (!type || type === 'recovery')) {
    return {
      kind: 'token_hash',
      tokenHash,
      type: 'recovery',
    };
  }

  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  if (accessToken && refreshToken) {
    return {
      kind: 'implicit_tokens',
      accessToken,
      refreshToken,
      type,
    };
  }

  const code = queryParams.get('code');
  if (code) {
    return {
      kind: 'pkce_code',
      code,
    };
  }

  return { kind: 'none' };
}
