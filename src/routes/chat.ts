import { Hono } from 'hono';
import { verifyAuth } from '../middleware/auth';
import { executeChat } from '../runtime/engine';
import { z } from 'zod';

// Schema de validação
const chatSchema = z.object({
  model: z.string(),
  messages: z.array(z.object({ role: z.string(), content: z.string() })),
  tools: z.array(z.object({
    type: z.literal('function'),
    function: z.object({
      name: z.string(),
      description: z.string(),
      parameters: z.object({ type: z.object({}) }),
    }),
  })).optional(),
  tool_choice: z.enum(['none', 'auto', 'required']).default('auto'),
  stream: z.boolean().default(false),
});

export const chatRouter = new Hono();

// Middleware de autenticação
chatRouter.use('*', verifyAuth);

// POST /v1/chat/completions
chatRouter.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const parsed = chatSchema.safeParse(body);
    
    if (!parsed.success) {
      return c.json({ error: 'Invalid request', details: parsed.error.format() }, 400);
    }

    const result = await executeChat(parsed.data);
    return c.json(result);
  } catch (error) {
    console.error('Chat error:', error);
    return c.json({ error: 'Internal server error' }, 500);
  }
});
