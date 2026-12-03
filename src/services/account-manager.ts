/**
 * Account Manager - Multi-account rotation system
 * 
 * Gerencia múltiplas contas DeepSeek com rotação automática baseada em:
 * - Rate limits (429)
 * - Erros de autenticação (401/403)
 * - Contas suspensas
 * - Prioridade e saúde
 */

import { AccountStatus, AccountInfo, RotationResult } from '../types/openai';

// Interface para configuração de conta
export interface AccountConfig {
  id: string;
  name: string;
  profileDir: string;
  priority: number;
  apiKey?: string;
  autoRotate: boolean;
  consecutiveFailures: number;
  lastFailureTime: number;
  rateLimitedUntil: number;
  suspendedUntil: number;
}

// Estado das contas
const accounts: AccountConfig[] = [];

// Carregar configurações do .env
function loadAccountsFromEnv(): AccountConfig[] {
  const accountsEnv = process.env.ACCOUNTS;
  if (!accountsEnv) {
    console.warn('Nenhuma conta configurada na variável ACCOUNTS');
    return [];
  }

  let accountsData: Array<{ id: string; name: string; profileDir: string; priority: number }>;
  try {
    accountsData = JSON.parse(accountsEnv);
  } catch (e) {
    console.error('Erro ao analisar ACCOUNTS do .env:', e);
    return [];
  }

  return accountsData.map((acc, index) => ({
    id: acc.id,
    name: acc.name || `Conta ${acc.id}`,
    profileDir: acc.profileDir || `deepseek_profile_${acc.id}`,
    priority: acc.priority ?? index,
    autoRotate: acc.autoRotate ?? true,
    consecutiveFailures: 0,
    lastFailureTime: 0,
    rateLimitedUntil: 0,
    suspendedUntil: 0,
  }));
}

// Inicializar contas
accounts.push(...loadAccountsFromEnv());

// Verificar se conta existe
function findAccount(id: string): AccountConfig | undefined {
  return accounts.find((a) => a.id === id);
}

// Obter conta por prioridade (menor priority = maior prioridade)
function getNextAccount(currentId?: string): AccountConfig {
  // Filtrar contas saudáveis (não rate_limited nem suspended)
  const now = Date.now();
  
  // Primeiro, tentar a conta atual se ela for saudável
  if (currentId) {
    const current = findAccount(currentId);
    if (current && current.isHealthy()) {
      return current;
    }
  }

  // Ordenar por prioridade e pegar a primeira saudável
  const healthy = accounts
    .filter((a) => a.isHealthy())
    .sort((a, b) => a.priority - b.priority);

  return healthy[0] || accounts[0] || { id: 'none', name: 'Nenhuma conta', profileDir: '', priority: 999 };
}

// Rotacionar para próxima conta saudável
function rotateToNext(currentId: string): AccountConfig {
  const next = getNextAccount(currentId);
  if (next.id !== currentId && next.id !== 'none') {
    console.log(`Rotacionando da conta ${currentId} para ${next.id}`);
  }
  return next;
}

// Verificar se requisição deve ser roteada para outra conta
function shouldRotate(currentId: string, error: Error): boolean {
  const account = findAccount(currentId);
  if (!account) return true;

  // Rate limit - tentar novamente depois
  if (account.rateLimitedUntil > Date.now()) {
    return true; // Já está no cooldown
  }

  // Auth error - pode ser hora de rotacionar
  if (account.consecutiveFailures >= 3) {
    return true;
  }

  // Verificar se erro é rate limit
  if (error.message.includes('429') || error.message.includes('rate limit')) {
    account.rateLimitedUntil = Date.now() + 60000; // 60 segundos
    console.log(`Conta ${account.id} rate limited por 60s`);
    return true;
  }

  // Verificar se erro é auth
  if (error.message.includes('401') || error.message.includes('403')) {
    account.consecutiveFailures++;
    if (account.consecutiveFailures >= 3) {
      account.suspendedUntil = Date.now() + 300000; // 5 minutos
      console.log(`Conta ${account.id} suspensa por 5min após 3 falhas auth`);
    }
    return true;
  }

  return false;
}

// Obter status de todas as contas
function getAllAccountsStatus(): AccountStatus[] {
  return accounts.map((acc) => ({
    id: acc.id,
    name: acc.name,
    status: acc.status,
    totalRequests: acc.totalRequests,
    totalSuccesses: acc.totalSuccesses,
    consecutiveFailures: acc.consecutiveFailures,
    priority: acc.priority,
    profileDir: acc.profileDir,
  }));
}

// Types
export type { AccountConfig, AccountStatus, RotationResult };
