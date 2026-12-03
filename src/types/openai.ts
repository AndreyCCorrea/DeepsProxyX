export interface Model {
  id: string;
  object: string;
  created: number;
  owned_by: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface Choice {
  index: number;
  message: ChatMessage;
  finish_reason: string | null;
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface ChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Choice[];
  usage?: Usage;
}

export interface ErrorResponse {
  error: {
    message: string;
    type: string;
    param: string | null;
    code: string;
  };
  status: number;
}

export type AccountStatusState = 'ready' | 'rate_limited' | 'session_expired' | 'suspended';

export interface AccountStatus {
  id: string;
  name: string;
  status: AccountStatusState;
  totalRequests: number;
  totalSuccesses: number;
  consecutiveFailures: number;
  priority: number;
  profileDir: string;
  rateLimitedUntil?: number;
  suspendedUntil?: number;
  lastError?: string;
}

export interface AccountInfo {
  id: string;
  name: string;
  profileDir: string;
  priority: number;
  status: AccountStatusState;
}

export interface RotationResult {
  fromAccountId?: string;
  toAccountId: string;
  reason: string;
}
