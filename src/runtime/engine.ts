import { executeDeepSeekRequest } from '../services/deepseek.js';
import { getAccountManager, rotateToNext, shouldRotate } from '../services/account-manager.js';
import type { ChatCompletionResponse, ErrorResponse } from '../types/openai.js';

let currentAccountId: string | undefined = undefined;

/**
 * Executa requisição para o DeepSeek com rotação automática de contas.
 * Quando uma sessão acaba ou atinge rate limit, troca imediatamente para outra conta saudável.
 */
export async function executeChat(request: {
  model: string;
  messages: Array<{ role: string; content: string }>;
  tools?: unknown;
  tool_choice?: string;
  stream?: boolean;
}): Promise<ChatCompletionResponse | ErrorResponse> {
  const accountManager = getAccountManager();
  const maxAttempts = Math.max(accountManager.getAccountCount(), 1);
  const triedAccounts = new Set<string>();
  let lastError: { message: string; code: string; status: number } | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const selectedAccount = accountManager.getNextAccount(currentAccountId, triedAccounts);

    if (!selectedAccount) {
      break;
    }

    triedAccounts.add(selectedAccount.id);
    currentAccountId = selectedAccount.id;
    accountManager.markRequestStart(selectedAccount.id);

    try {
      const result = await executeDeepSeekRequest({
        accountId: selectedAccount.id,
        profileDir: selectedAccount.profileDir,
        model: request.model,
        messages: request.messages,
        tools: request.tools,
        tool_choice: request.tool_choice,
        stream: request.stream,
        apiKey: selectedAccount.apiKey,
      });

      accountManager.markSuccess(selectedAccount.id);
      return result;
    } catch (error: unknown) {
      const errObj = error as { message?: string; code?: string; status?: number };
      const message = errObj?.message || 'Erro desconhecido';
      const code = errObj?.code || 'unknown_error';
      const status = errObj?.status || 500;

      lastError = { message, code, status };

      const canRotate = shouldRotate(selectedAccount.id, { message, code, status });
      if (canRotate) {
        const next = rotateToNext(selectedAccount.id, triedAccounts);
        if (next) {
          currentAccountId = next.id;
          continue;
        }
      }

      return {
        error: {
          message,
          type: 'api_error',
          param: null,
          code,
        },
        status,
      };
    }
  }

  return {
    error: {
      message:
        lastError?.message ||
        'Nenhuma conta disponível ou todas as sessões expiraram. Execute "npm run login" para autenticar as contas.',
      type: 'account_error',
      param: null,
      code: lastError?.code || 'no_accounts_available',
    },
    status: lastError?.status || 503,
  };
}
