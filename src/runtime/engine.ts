import { executeDeepSeekRequest } from '../services/deepseek';
import { getAccountManager, shouldRotate, rotateToNext } from '../services/account-manager';
import type { ChatCompletionResponse, ErrorResponse } from '../types/openai';

let currentAccountId: string | undefined = undefined;

// Executar requisição para DeepSeek com rotação de conta
export async function executeChat(request: {
  model: string;
  messages: Array<{ role: string; content: string }>;
  tools?: any;
  tool_choice?: string;
  stream?: boolean;
}): Promise<ChatCompletionResponse | ErrorResponse> {
  const maxRetries = 3;
  let retries = 0;

  while (retries < maxRetries) {
    try {
      // Obter conta atual ou selecionar próxima
      const accountManager = getAccountManager();
      const selectedAccount = accountManager.getNextAccount(currentAccountId);
      
      if (!selectedAccount.id || selectedAccount.id === 'none') {
        return {
          error: {
            message: 'Nenhuma conta disponível',
            type: 'account_error',
            param: null,
            code: 'no_accounts_available',
          },
          status: 503,
        };
      }

      // Atualizar conta corrente
      currentAccountId = selectedAccount.id;

      // Executar requisição DeepSeek
      const result = await executeDeepSeekRequest({
        model: request.model,
        messages: request.messages,
        tools: request.tools,
        tool_choice: request.tool_choice,
        stream: request.stream,
        apiKey: selectedAccount.apiKey,
      });

      // Resetar falhas se sucesso
      const acc = getAccountManager().findAccount(selectedAccount.id);
      if (acc) {
        acc.consecutiveFailures = 0;
      }

      return result;

    } catch (error: any) {
      retries++;

      // Verificar se deve rotacionar
      const shouldR = shouldRotate(currentAccountId, error);
      if (shouldR && retries < maxRetries) {
        const next = rotateToNext(currentAccountId);
        currentAccountId = next.id;
        console.log(`Tentativa ${retries}: Rotacionando para conta ${next.id}`);
        continue;
      }

      // Se não pode mais tentar ou erro não é de rotação
      console.error(`Chat error after ${retries} retries:`, error.message);
      
      return {
        error: {
          message: error.message || 'Erro desconhecido',
          type: 'api_error',
          param: null,
          code: error.code || 'unknown_error',
        },
        status: error.status || 500,
      };
    }
  }

  // Excedeu tentativas
  return {
    error: {
      message: 'Excedido número máximo de tentativas',
      type: 'api_error',
      param: null,
      code: 'max_retries_exceeded',
    },
    status: 503,
  };
}
