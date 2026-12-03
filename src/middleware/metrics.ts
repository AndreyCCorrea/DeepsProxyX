import type { Context, Next } from 'hono';

/**
 * Middleware simples de logging e métricas de requisição.
 */
export async function metricsMiddleware(c: Context, next: Next): Promise<void> {
  const start = Date.now();
  await next();
  const durationMs = Date.now() - start;
  const logLevel = process.env.LOG_LEVEL || 'info';
  if (logLevel !== 'silent') {
    console.log(`[${new Date().toISOString()}] ${c.req.method} ${c.req.path} -> ${c.res.status} (${durationMs}ms)`);
  }
}

