// Script de login multi-conta para DeepsProxyX
//
// Uso:
//   npm run login              -> Faz login em todas as contas configuradas no .env
//   npm run login -- acc2      -> Faz login apenas na conta "acc2"
//   npm run login -- --export  -> Exporta state.json portável dos perfis existentes

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { loadEnvFile } from './utils/env.js';

loadEnvFile();

interface AccountConfig {
  id: string;
  name: string;
  profileDir: string;
}

function getAccountsFromEnv(): AccountConfig[] {
  const accountsEnv = process.env.ACCOUNTS;
  if (!accountsEnv) {
    console.error('Variável de ambiente ACCOUNTS não encontrada no .env');
    process.exit(1);
  }

  let accountsData: Array<{ id: string; name?: string; profileDir?: string }>;
  try {
    accountsData = JSON.parse(accountsEnv);
  } catch (e) {
    console.error('Erro ao analisar ACCOUNTS do .env:', e);
    process.exit(1);
  }

  return accountsData.map((acc) => ({
    id: acc.id,
    name: acc.name || `Conta ${acc.id}`,
    profileDir: acc.profileDir || `deepseek_profile_${acc.id}`,
  }));
}

function ensureProfileDir(profileDir: string): string {
  const absPath = path.resolve(process.cwd(), profileDir);
  if (!fs.existsSync(absPath)) {
    fs.mkdirSync(absPath, { recursive: true });
  }
  return absPath;
}

async function loginToAccount(
  account: AccountConfig,
  rl: readline.Interface | null,
  exportOnly: boolean
): Promise<void> {
  console.log(`\n========================================`);
  console.log(`${exportOnly ? 'Exportando sessão' : 'Login'} para: ${account.name} (id: ${account.id})`);
  console.log(`Perfil: ${account.profileDir}`);
  console.log(`========================================`);

  const absProfileDir = ensureProfileDir(account.profileDir);
  const stateFilePath = path.join(absProfileDir, 'state.json');

  const context = await chromium.launchPersistentContext(absProfileDir, {
    headless: exportOnly,
    viewport: { width: 1280, height: 800 },
    args: ['--disable-blink-features=AutomationControlled'],
  });

  try {
    const page = context.pages()[0] || (await context.newPage());
    console.log('Abrindo https://chat.deepseek.com/ ...');
    await page.goto('https://chat.deepseek.com/', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    if (exportOnly) {
      await page.waitForTimeout(3000);
    } else if (rl) {
      await rl.question(
        `\n>>> Faça login na conta "${account.name}" no navegador aberto.\n` +
          `>>> Quando o chat estiver carregado, pressione ENTER aqui para salvar a sessão e continuar... `
      );
    }

    await context.storageState({ path: stateFilePath });
    console.log(`Sessão salva em ${stateFilePath} para ${account.name} (${account.id}).`);
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  const allAccounts = getAccountsFromEnv();
  const exportOnly = process.argv.includes('--export');
  const filterIds = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));

  const targetAccounts =
    filterIds.length > 0
      ? allAccounts.filter((a) => filterIds.includes(a.id))
      : allAccounts;

  if (targetAccounts.length === 0) {
    console.error(
      filterIds.length > 0
        ? `Nenhuma conta encontrada para os IDs: ${filterIds.join(', ')}`
        : 'Nenhuma conta configurada em ACCOUNTS.'
    );
    process.exit(1);
  }

  console.log(`Iniciando ${exportOnly ? 'exportação' : 'login'} para ${targetAccounts.length} conta(s)...`);

  const rl = exportOnly ? null : readline.createInterface({ input, output });
  try {
    for (const account of targetAccounts) {
      await loginToAccount(account, rl, exportOnly);
    }
  } finally {
    rl?.close();
  }

  console.log('\nTodos os logins concluídos! Perfis salvos em:');
  targetAccounts.forEach((a) => console.log(`  - ${a.profileDir} (${a.id})`));
}

main().catch((err) => {
  console.error('Erro fatal no login:', err);
  process.exit(1);
});
