import { chromium, type BrowserContext, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatCompletionResponse } from '../types/openai.js';

const DEEPSEEK_CHAT_URL = 'https://chat.deepseek.com/';

export class DeepSeekAccountError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'DeepSeekAccountError';
    this.code = code;
    this.status = status;
  }
}

interface ContextEntry {
  context: BrowserContext;
  page: Page;
}

const activeContexts = new Map<string, ContextEntry>();
let requestLock: Promise<void> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = requestLock;
  let release!: () => void;
  requestLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(fn).finally(() => release());
}

export async function closeAccountContext(accountId: string): Promise<void> {
  const entry = activeContexts.get(accountId);
  if (entry) {
    activeContexts.delete(accountId);
    await entry.context.close().catch(() => {});
  }
}

export async function closeAllContexts(): Promise<void> {
  const ids = Array.from(activeContexts.keys());
  await Promise.all(ids.map((id) => closeAccountContext(id)));
}

async function getOrCreatePage(accountId: string, profileDir: string): Promise<Page> {
  const existing = activeContexts.get(accountId);
  if (existing && !existing.page.isClosed()) {
    return existing.page;
  }

  const absProfileDir = path.resolve(process.cwd(), profileDir);
  if (!fs.existsSync(absProfileDir)) {
    throw new DeepSeekAccountError(
      `Perfil da conta "${accountId}" não encontrado em "${profileDir}". Execute "npm run login" primeiro.`,
      'session_expired',
      401
    );
  }

  const headless = process.env.PLAYWRIGHT_HEADLESS !== 'false';
  const context = await chromium.launchPersistentContext(absProfileDir, {
    headless,
    viewport: { width: 1280, height: 800 },
    args: ['--disable-blink-features=AutomationControlled'],
  });

  const page = context.pages()[0] || (await context.newPage());
  activeContexts.set(accountId, { context, page });

  context.on('close', () => {
    activeContexts.delete(accountId);
  });

  return page;
}

function formatMessagesToPrompt(messages: Array<{ role: string; content: string }>): string {
  if (messages.length === 1 && messages[0].role === 'user') {
    return messages[0].content;
  }

  return messages
    .map((m) => {
      if (m.role === 'system') return `[System]\n${m.content}`;
      if (m.role === 'assistant') return `[Assistant]\n${m.content}`;
      if (m.role === 'tool') return `[Tool]\n${m.content}`;
      return `[User]\n${m.content}`;
    })
    .join('\n\n');
}

async function detectLoginRequired(page: Page): Promise<boolean> {
  const url = page.url();
  if (url.includes('/sign_in') || url.includes('/login')) {
    return true;
  }

  const loginIndicators = [
    'input[type="password"]',
    'button:has-text("Log in")',
    'button:has-text("Sign in")',
    'button:has-text("Entrar")',
    'text="Sign in to DeepSeek"',
    'text="Log in to DeepSeek"',
  ];

  for (const selector of loginIndicators) {
    const visible = await page.locator(selector).first().isVisible().catch(() => false);
    if (visible) return true;
  }

  return false;
}

async function findChatInput(page: Page, timeoutMs: number) {
  const selectors = [
    'textarea#chat-input',
    'textarea[placeholder*="DeepSeek" i]',
    'textarea[placeholder*="Message" i]',
    'textarea',
    '[contenteditable="true"][role="textbox"]',
  ];

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await detectLoginRequired(page)) {
      return null;
    }

    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible().catch(() => false)) {
        return loc;
      }
    }

    await page.waitForTimeout(300);
  }

  return null;
}

async function checkPageError(page: Page): Promise<{ type: 'session_expired' | 'rate_limit'; message: string } | null> {
  if (await detectLoginRequired(page)) {
    return { type: 'session_expired', message: 'Sessão encerrada ou login necessário no DeepSeek' };
  }

  const bodyText = await page.locator('body').innerText().catch(() => '');
  const lower = bodyText.toLowerCase();

  if (
    lower.includes('reached the message limit') ||
    lower.includes('too many requests') ||
    lower.includes('rate limit') ||
    lower.includes('limite de mensagens')
  ) {
    return { type: 'rate_limit', message: 'Limite de mensagens / rate limit atingido na conta DeepSeek' };
  }

  if (lower.includes('session expired') || lower.includes('please log in again') || lower.includes('token expired')) {
    return { type: 'session_expired', message: 'Sessão expirada no DeepSeek' };
  }

  return null;
}

async function extractLastAssistantResponse(page: Page, previousCount: number, timeoutMs: number): Promise<string> {
  // Seletores comuns de blocos de resposta no chat.deepseek.com
  const responseSelectors = [
    '.ds-markdown',
    '[class*="markdown"]',
    '[data-message-author-role="assistant"]',
  ];

  const start = Date.now();
  let lastText = '';
  let stableTicks = 0;

  while (Date.now() - start < timeoutMs) {
    const pageErr = await checkPageError(page);
    if (pageErr) {
      throw new DeepSeekAccountError(
        pageErr.message,
        pageErr.type,
        pageErr.type === 'session_expired' ? 401 : 429
      );
    }

    // Verificar se ainda está gerando (botão Stop visível)
    const isGenerating = await page
      .locator('button[aria-label*="Stop" i], button:has-text("Stop"), [class*="stop"]')
      .first()
      .isVisible()
      .catch(() => false);

    let currentText = '';
    for (const sel of responseSelectors) {
      const loc = page.locator(sel);
      const count = await loc.count().catch(() => 0);
      if (count > previousCount) {
        currentText = (await loc.last().innerText().catch(() => '')).trim();
        break;
      }
    }

    if (currentText) {
      if (!isGenerating && currentText === lastText) {
        stableTicks++;
        if (stableTicks >= 3) {
          return currentText;
        }
      } else {
        stableTicks = 0;
        lastText = currentText;
      }
    }

    await page.waitForTimeout(500);
  }

  if (lastText) {
    return lastText;
  }

  throw new DeepSeekAccountError('Timeout aguardando resposta do DeepSeek', 'timeout', 504);
}

export async function executePlaywrightChat(params: {
  accountId: string;
  profileDir: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
}): Promise<ChatCompletionResponse> {
  return withLock(async () => {
    const inputTimeoutMs = Number(process.env.DEEPSPROXY_CHAT_INPUT_TIMEOUT_MS || 8000);
    const responseTimeoutMs = Number(process.env.PLAYWRIGHT_TIMEOUT || 90000);

    const page = await getOrCreatePage(params.accountId, params.profileDir);

    let apiError: DeepSeekAccountError | null = null;
    const responseListener = (res: { url: () => string; status: () => number }) => {
      const url = res.url();
      if (!url.includes('deepseek.com/api/')) return;
      const status = res.status();
      if (status === 401 || status === 403) {
        apiError = new DeepSeekAccountError(
          `DeepSeek retornou HTTP ${status} (sessão expirada/não autenticada)`,
          'session_expired',
          status
        );
      } else if (status === 429) {
        apiError = new DeepSeekAccountError(
          'DeepSeek retornou HTTP 429 (rate limit)',
          'rate_limit',
          429
        );
      }
    };

    page.on('response', responseListener);

    try {
      await page.goto(DEEPSEEK_CHAT_URL, {
        waitUntil: 'domcontentloaded',
        timeout: Math.max(inputTimeoutMs, 15000),
      });

      if (apiError) throw apiError;

      const input = await findChatInput(page, inputTimeoutMs);
      if (!input) {
        await closeAccountContext(params.accountId);
        throw new DeepSeekAccountError(
          `Conta "${params.accountId}" não está logada ou a sessão acabou`,
          'session_expired',
          401
        );
      }

      // Ativar DeepThink (R1) se o modelo pedir thinking/reasoner/r1
      const modelLower = params.model.toLowerCase();
      if (modelLower.includes('thinking') || modelLower.includes('reasoner') || modelLower.includes('r1')) {
        const deepThinkBtn = page.locator('button:has-text("DeepThink"), button:has-text("R1")').first();
        if (await deepThinkBtn.isVisible().catch(() => false)) {
          const pressed = await deepThinkBtn.getAttribute('aria-pressed').catch(() => null);
          if (pressed !== 'true') {
            await deepThinkBtn.click().catch(() => {});
          }
        }
      }

      const previousCount = await page.locator('.ds-markdown, [class*="markdown"]').count().catch(() => 0);

      const prompt = formatMessagesToPrompt(params.messages);
      await input.click();
      await input.fill(prompt);
      await input.press('Enter');

      if (apiError) throw apiError;

      const replyText = await extractLastAssistantResponse(page, previousCount, responseTimeoutMs);

      if (apiError) throw apiError;

      return {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: params.model,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: replyText,
            },
            finish_reason: 'stop',
          },
        ],
      };
    } catch (err) {
      if (err instanceof DeepSeekAccountError && err.code === 'session_expired') {
        await closeAccountContext(params.accountId);
      }
      throw err;
    } finally {
      page.off('response', responseListener);
    }
  });
}

