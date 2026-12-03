/**
 * Account Manager - Multi-account rotation system
 *
 * Gerencia múltiplas contas DeepSeek com rotação automática baseada em:
 * - Fim/expiração de sessão (login necessário, 401/403)
 * - Rate limits (429 / limite de mensagens)
 * - Contas suspensas após falhas consecutivas
 * - Prioridade e saúde
 */

import type {
  AccountInfo,
  AccountStatus,
  AccountStatusState,
} from '../types/openai.js';

export interface RawAccountEnv {
  id: string;
  name?: string;
  profileDir?: string;
  priority?: number;
  apiKey?: string;
  autoRotate?: boolean;
}

export class ManagedAccount {
  id: string;
  name: string;
  profileDir: string;
  priority: number;
  apiKey?: string;
  autoRotate: boolean;
  totalRequests = 0;
  totalSuccesses = 0;
  consecutiveFailures = 0;
  lastFailureTime = 0;
  rateLimitedUntil = 0;
  suspendedUntil = 0;
  sessionExpired = false;
  lastError?: string;

  constructor(raw: RawAccountEnv, index: number) {
    this.id = raw.id;
    this.name = raw.name || `Conta ${raw.id}`;
    this.profileDir = raw.profileDir || `deepseek_profile_${raw.id}`;
    this.priority = raw.priority ?? index;
    this.apiKey = raw.apiKey;
    this.autoRotate = raw.autoRotate ?? true;
  }

  get status(): AccountStatusState {
    const now = Date.now();
    if (this.sessionExpired) return 'session_expired';
    if (this.suspendedUntil > now) return 'suspended';
    if (this.rateLimitedUntil > now) return 'rate_limited';
    return 'ready';
  }

  isHealthy(): boolean {
    return this.status === 'ready';
  }
}

export class AccountManager {
  private accounts: ManagedAccount[] = [];

  constructor() {
    this.reloadFromEnv();
  }

  reloadFromEnv(): void {
    const accountsEnv = process.env.ACCOUNTS;
    if (!accountsEnv) {
      console.warn('Nenhuma conta configurada na variável ACCOUNTS');
      this.accounts = [];
      return;
    }

    try {
      const parsed = JSON.parse(accountsEnv) as RawAccountEnv[];
      if (!Array.isArray(parsed)) {
        console.error('ACCOUNTS deve ser um JSON array');
        this.accounts = [];
        return;
      }
      this.accounts = parsed.map((acc, index) => new ManagedAccount(acc, index));
    } catch (e) {
      console.error('Erro ao analisar ACCOUNTS do .env:', e);
      this.accounts = [];
    }
  }

  getAccountCount(): number {
    return this.accounts.length;
  }

  findAccount(id: string): ManagedAccount | undefined {
    return this.accounts.find((a) => a.id === id);
  }

  getNextAccount(currentId?: string, excludeIds: Set<string> = new Set()): ManagedAccount | undefined {
    if (currentId && !excludeIds.has(currentId)) {
      const current = this.findAccount(currentId);
      if (current && current.isHealthy()) {
        return current;
      }
    }

    const healthy = this.accounts
      .filter((a) => !excludeIds.has(a.id) && a.isHealthy())
      .sort((a, b) => a.priority - b.priority);

    return healthy[0];
  }

  rotateToNext(currentId: string, excludeIds: Set<string> = new Set()): ManagedAccount | undefined {
    const excluded = new Set(excludeIds);
    excluded.add(currentId);
    const next = this.getNextAccount(undefined, excluded);
    if (next) {
      console.log(`[AccountManager] Rotacionando da conta "${currentId}" para "${next.id}" (${next.name})`);
    } else {
      console.warn(`[AccountManager] Nenhuma outra conta saudável disponível após "${currentId}"`);
    }
    return next;
  }

  markRequestStart(id: string): void {
    const acc = this.findAccount(id);
    if (acc) {
      acc.totalRequests++;
    }
  }

  markSuccess(id: string): void {
    const acc = this.findAccount(id);
    if (!acc) return;
    acc.totalSuccesses++;
    acc.consecutiveFailures = 0;
    acc.sessionExpired = false;
    acc.rateLimitedUntil = 0;
    acc.suspendedUntil = 0;
    acc.lastError = undefined;
  }

  markSessionExpired(id: string, reason = 'Sessão expirada ou logout detectado'): void {
    const acc = this.findAccount(id);
    if (!acc) return;
    acc.sessionExpired = true;
    acc.consecutiveFailures++;
    acc.lastFailureTime = Date.now();
    acc.lastError = reason;
    console.warn(`[AccountManager] Conta "${acc.id}" (${acc.name}) marcada como session_expired: ${reason}`);
  }

  markRateLimited(id: string, cooldownMs = 60_000, reason = 'Rate limit atingido'): void {
    const acc = this.findAccount(id);
    if (!acc) return;
    acc.rateLimitedUntil = Date.now() + cooldownMs;
    acc.consecutiveFailures++;
    acc.lastFailureTime = Date.now();
    acc.lastError = reason;
    console.warn(`[AccountManager] Conta "${acc.id}" (${acc.name}) em cooldown por ${Math.round(cooldownMs / 1000)}s: ${reason}`);
  }

  /**
   * Avalia o erro ocorrido e retorna true se a requisição deve ser rotacionada para outra conta.
   */
  handleAccountError(id: string, error: { message?: string; code?: string; status?: number }): boolean {
    const acc = this.findAccount(id);
    if (!acc) return true;

    const msg = (error.message || '').toLowerCase();
    const code = (error.code || '').toLowerCase();
    const status = error.status;

    if (
      code === 'session_expired' ||
      status === 401 ||
      status === 403 ||
      msg.includes('sessão expirada') ||
      msg.includes('session expired') ||
      msg.includes('not logged in') ||
      msg.includes('login required') ||
      msg.includes('401') ||
      msg.includes('403')
    ) {
      this.markSessionExpired(id, error.message || 'Sessão expirada');
      return true;
    }

    if (
      code === 'rate_limit' ||
      status === 429 ||
      msg.includes('429') ||
      msg.includes('rate limit') ||
      msg.includes('too many requests') ||
      msg.includes('quota') ||
      msg.includes('limite')
    ) {
      this.markRateLimited(id, 60_000, error.message || 'Rate limit');
      return true;
    }

    acc.consecutiveFailures++;
    acc.lastFailureTime = Date.now();
    acc.lastError = error.message || 'Erro desconhecido';

    if (acc.consecutiveFailures >= 3) {
      acc.suspendedUntil = Date.now() + 300_000; // 5 minutos
      console.warn(`[AccountManager] Conta "${acc.id}" suspensa por 5min após ${acc.consecutiveFailures} falhas consecutivas`);
    }

    return true;
  }

  resetAccount(id: string): boolean {
    const acc = this.findAccount(id);
    if (!acc) return false;
    acc.sessionExpired = false;
    acc.rateLimitedUntil = 0;
    acc.suspendedUntil = 0;
    acc.consecutiveFailures = 0;
    acc.lastError = undefined;
    return true;
  }

  getAllAccountsStatus(): { object: 'list'; data: AccountStatus[] } {
    const data: AccountStatus[] = this.accounts.map((acc) => ({
      id: acc.id,
      name: acc.name,
      status: acc.status,
      totalRequests: acc.totalRequests,
      totalSuccesses: acc.totalSuccesses,
      consecutiveFailures: acc.consecutiveFailures,
      priority: acc.priority,
      profileDir: acc.profileDir,
      ...(acc.rateLimitedUntil > Date.now() ? { rateLimitedUntil: acc.rateLimitedUntil } : {}),
      ...(acc.suspendedUntil > Date.now() ? { suspendedUntil: acc.suspendedUntil } : {}),
      ...(acc.lastError ? { lastError: acc.lastError } : {}),
    }));
    return { object: 'list', data };
  }

  getAvailableAccounts(): { object: 'list'; data: AccountInfo[] } {
    const data: AccountInfo[] = this.accounts
      .filter((acc) => acc.isHealthy())
      .sort((a, b) => a.priority - b.priority)
      .map((acc) => ({
        id: acc.id,
        name: acc.name,
        profileDir: acc.profileDir,
        priority: acc.priority,
        status: acc.status,
      }));
    return { object: 'list', data };
  }
}

let instance: AccountManager | null = null;

export function getAccountManager(): AccountManager {
  if (!instance) {
    instance = new AccountManager();
  }
  return instance;
}

export function shouldRotate(currentId: string, error: { message?: string; code?: string; status?: number }): boolean {
  return getAccountManager().handleAccountError(currentId, error);
}

export function rotateToNext(currentId: string, excludeIds?: Set<string>): ManagedAccount | undefined {
  return getAccountManager().rotateToNext(currentId, excludeIds);
}
