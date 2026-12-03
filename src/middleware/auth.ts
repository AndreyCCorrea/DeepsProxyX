import type { Context, Next } from 'hono';

/**
 * Middleware opcional de autenticação via API_KEY.
 * Aceita `Authorization: Bearer <key>` ou `X-API-Key: <key>`.
 */
export async function verifyAuth(c: Context, next: Next): Promise<Response | void> {
  const expectedKey = process.env.API_KEY?.trim();

  // Se API_KEY não estiver configurada (ou for o placeholder padrão vazio), não exige auth
  if (!expectedKey) {
    return next();
  }

  const authHeader = c.req.header('Authorization');
  const xApiKey = c.req.header('X-API-Key');

  const bearerToken = authHeader?.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : undefined;

  const providedKey = bearerToken || xApiKey?.trim();

  if (providedKey !== expectedKey) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  return next();
}

