// Script de login multi-conta para DeepsProxy
// 
// Este script abre o navegador para login em cada conta configurada
// nas variáveis de ambiente ACCOUNTS.

import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

interface AccountConfig {
  id: string;
  name: string;
  profileDir: string;
}

// Ler contas do .env
function getAccountsFromEnv(): AccountConfig[] {
  const accountsEnv = process.env.ACCOUNTS;
  if (!accountsEnv) {
    console.error('Variável de ambiente ACCOUNTS não encontrada');
    process.exit(1);
  }

  let accountsData: Array<{ id: string; name: string; profileDir: string }>;
  try {
    accountsData = JSON.parse(accountsEnv);
  } catch (e) {
    console.error('Erro ao analisar ACCOUNTS:', e);
    process.exit(1);
  }

  return accountsData.map((acc) => ({
    id: acc.id,
    name: acc.name || `Conta ${acc.id}`,
    profileDir: acc.profileDir || `deepseek_profile_${acc.id}`,
  }));
}

// Garantir que o diretório do perfil existe
function ensureProfileDir(profileDir: string): void {
  const absPath = path.resolve(process.cwd(), profileDir);
  if (!fs.existsSync(absPath)) {
    fs.mkdirSync(absPath, { recursive: true });
  }
  // Retornar caminho relativo para o código interno
  // O Playwright usará este diretório para armazenar o perfil
}

// Login em uma conta
async function loginToAccount(account: AccountConfig): Promise<void> {
  console.log(`\n=== Login para conta: ${account.name} (${account.id}) ===`);
  console.profileDir = account.profileDir;
  
  ensureProfileDir(account.profileDir);
  
  const browser = await chromium.launch({
    headless: process.env.PLAYWRIGHT_HEADLESS === 'false',
  });

  const context = await browser.newContext({
    storagePath: path.join(process.cwd(), account.profileDir, 'state.json'),
  });

  const page = await context.newPage();
  
  console.log('Abrindo DeepSeek login page...');
  await page.goto('https://deepseek.com/chat', {
    waitUntil: 'networkidle',
  });

  console.log('Por favor, faça login na conta DeepSeek...');
  console.log('Após o login,pressione Enter para continuar...');
  
  // Aguardar o usuário fazer login manualmente
  await new Promise(resolve => setTimeout(resolve, 30000));
  
  // Salvar estado da sessão
  await context.storageState({ path: path.join(process.cwd(), account.profileDir, 'state.json') });
  
  await browser.close();
  console.log(`Login concluído para ${account.name}`);
}

// Main
async function main() {
  const accounts = getAccountsFromEnv();
  console.log(`Iniciando login para ${accounts.length} conta(s)...`);
  
  for (const account of accounts) {
    await loginToAccount(account);
  }
  
  console.log('\nTodos os logins concluídos!');
  console.log('Perfis salvos em:');
  accounts.forEach((a) => console.log(`  - ${a.profileDir}`));
}

main().catch((err) => {
  console.error('Erro fatal no login:', err);
  process.exit(1);
});
