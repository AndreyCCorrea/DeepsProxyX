import type { ChatCompletionResponse, ErrorResponse } from '../types/openai';

// Base URL da API DeepSeek
const BASE_URL = 'https://api.deepseek.com/v1';

// Executar requisição à API DeepSeek
export async function executeDeepSeekRequest(request: {
  model: string;
  messages: Array<{ role: string; content: string }>;
  tools?: any;
  tool_choice?: string;
  stream?: boolean;
  apiKey?: string;
}): Promise<ChatCompletionResponse | ErrorResponse> {
  const url = `${BASE_URL}/chat/completions`;
  
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  // Adicionar API key se fornecida
  if (request.apiKey) {
    headers['Authorization'] = `Bearer ${request.apiKey}`;
  }

  const body = JSON.stringify({
    model: request.model,
    messages: request.messages,
    tools: request.tools,
    tool_choice: request.tool_choice,
    stream: request.stream,
  });

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body,
  });

  const data = await response.json();

  if (!response.ok) {
    // Mapear erros da DeepSeek
    const error: ErrorResponse = {
      error: {
        message: data.error?.message || 'Erro na API DeepSeek',
        type: typeof data.error,
        param: null,
        code: data.error?.code || `${response.status}`,
      },
      status: response.status,
    };
    throw error;
  }

  return data as ChatCompletionResponse;
}
