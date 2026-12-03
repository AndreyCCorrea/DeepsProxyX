import { Hono } from 'hono';
import { verifyAuth } from '../middleware/auth.js';
import { executeChat } from '../runtime/engine.js';
import { z } from 'zod';

const chatSchema = z.object({
  model: z.string(),
  messages: z.array(z.object({ role: z.string(), content: z.string() })).min(1),
  tools: z
    .array(
      z.object({
        type: z.literal('function'),
        function: z.object({
          name: z.string(),
          description: z.string().optional(),
          parameters: z.record(z.string(), z.unknown()).optional(),
        }),
      })
    )
    .optional(),
  tool_choice: z.enum(['none', 'auto', 'required']).default('auto'),
  stream: z.boolean().default(false),
});

export const chatRouter = new Hono();

chatRouter.use('*', verifyAuth);

async function handleChatCompletion(c: import('hono').Context) {
  try {
    const body = await c.req.json();
    const parsed = chatSchema.safeParse(body);

    if (!parsed.success) {
      return c.json({ error: 'Invalid request', details: parsed.error.format() }, 400);
    }

    const result = await executeChat(parsed.data);
    if ('error' in result) {
      return c.json({ error: result.error }, result.status as 400 | 401 | 403 | 429 | 500 | 503 | 504);
    }

    return c.json(result);
  } catch (error) {
    console.error('Chat error:', error);
    return c.json({ error: 'Internal server error' }, 500);
  }
}

// POST /v1/chat/completions (padrão OpenAI) e POST /v1/chat
chatRouter.post('/completions', handleChatCompletion);
chatRouter.post('/', handleChatCompletion);
