// DeepsProxy - Multi-account rotation enabled
// Local OpenAI-compatible proxy API that routes requests to DeepSeek models

import { Hono } from 'hono';
import { chatRouter } from './routes/chat';
import { accountRouter } from './routes/account';
import { metricsMiddleware } from './middleware/metrics';

const app = new Hono();

// Middleware de métricas
app.use(metricsMiddleware);

// Rotas
app.route('/v1/chat', chatRouter);
app.route('/v1/accounts', accountRouter);

// Health check
app.get('/health', (c) => c.json({ status: 'ok' }));

app.get('/', (c) => c.json({ message: 'DeepsProxy API' }));

export { app };
