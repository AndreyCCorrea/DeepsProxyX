import type { ChatCompletionResponse } from '../types/openai.js';
import { executePlaywrightChat, DeepSeekAccountError } from './playwright.js';

const BASE_URL = 'https://api.deepseek.com/v1';

export { DeepSeekAccountError };

/**
 * Executa requisição ao DeepSeek:
 * - Se a conta tiver `apiKey`, usa a API oficial DeepSeek.
 * - Caso contrário, usa a sessão autenticada do navegador via Playwright (`profileDir`).
 */
export async function executeDeepSeekRequest(request: {
  accountId: string;
  profileDir: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  tools?: unknown;
  tool_choice?: string;
  stream?: boolean;
  apiKey?: string;
}): Promise<ChatCompletionResponse> {
  if (!request.apiKey) {
    return executePlaywrightChat({
      accountId: request.accountId,
      profileDir: request.profileDir,
      model: request.model,
      messages: request.messages,
    });
  }

  const url = `${BASE_URL}/chat/completions`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${request.apiKey}`,
    },
    body: JSON.stringify({
      model: request.model,
      messages: request.messages,
      tools: request.tools,
      tool_choice: request.tool_choice,
      stream: request.stream,
    }),
  });

  const data = (await response.json()) as {
    error?: { message?: string; code?: string };
  } & Partial<ChatCompletionResponse>;

  if (!response.ok) {
    const code =
      response.status === 401 || response.status === 403
        ? 'session_expired'
        : response.status === 429
          ? 'rate_limit'
          : data.error?.code || `${response.status}`;

    throw new DeepSeekAccountError(
      data.error?.message || `Erro HTTP ${response.status} na API DeepSeek`,
      code,
      response.status
    );
  }

  return data as ChatCompletionResponse;
}
