import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatCompletionResponse } from '../types/openai.js';

const DEEPSEEK_CHAT_URL = 'https://chat.deepseek.com/';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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
  browser?: Browser;
  context: BrowserContext;
  page: Page;
  stateFilePath?: string;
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
    if (entry.browser) {
      await entry.browser.close().catch(() => {});
    }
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
  const stateFilePath = path.join(absProfileDir, 'state.json');
  const hasStateFile = fs.existsSync(stateFilePath);

  if (!fs.existsSync(absProfileDir) && !hasStateFile) {
    throw new DeepSeekAccountError(
      `Perfil da conta "${accountId}" não encontrado em "${profileDir}". Execute "npm run login" primeiro.`,
      'session_expired',
      401
    );
  }

  const headless = process.env.PLAYWRIGHT_HEADLESS !== 'false';
  const launchArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-blink-features=AutomationControlled',
  ];

  let browser: Browser | undefined;
  let context: BrowserContext;

  if (hasStateFile) {
    // state.json é portável entre Windows e Linux (sem criptografia DPAPI de cookies)
    browser = await chromium.launch({ headless, args: launchArgs });
    context = await browser.newContext({
      storageState: stateFilePath,
      viewport: { width: 1280, height: 800 },
      userAgent: DEFAULT_USER_AGENT,
    });
  } else {
    context = await chromium.launchPersistentContext(absProfileDir, {
      headless,
      viewport: { width: 1280, height: 800 },
      userAgent: DEFAULT_USER_AGENT,
      args: launchArgs,
    });
  }

  await context.addInitScript(() => {
    const nav = (globalThis as unknown as { navigator?: object }).navigator;
    if (nav) {
      Object.defineProperty(nav, 'webdriver', { get: () => undefined });
    }
  });

  const page = context.pages()[0] || (await context.newPage());
  activeContexts.set(accountId, {
    browser,
    context,
    page,
    stateFilePath: hasStateFile ? stateFilePath : undefined,
  });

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

async function detectLoginRequired(page: Page): Promise<string | null> {
  const url = page.url();
  if (url.includes('/sign_in') || url.includes('/login')) {
    return `redirecionado para ${url}`;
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
    if (visible) return `indicador de login visível (${selector})`;
  }

  return null;
}

async function findChatInput(page: Page, accountId: string, timeoutMs: number) {
  const selectors = [
    'textarea#chat-input',
    'textarea[placeholder*="DeepSeek" i]',
    'textarea[placeholder*="Message" i]',
    'textarea',
    '[contenteditable="true"][role="textbox"]',
  ];

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const loginReason = await detectLoginRequired(page);
    if (loginReason) {
      console.warn(`[Playwright:${accountId}] Login detectado: ${loginReason}`);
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

  const title = await page.title().catch(() => '');
  console.warn(
    `[Playwright:${accountId}] Campo de chat não encontrado após ${timeoutMs}ms (url=${page.url()}, title="${title}")`
  );
  return null;
}

async function checkPageError(page: Page): Promise<{ type: 'session_expired' | 'rate_limit'; message: string } | null> {
  const loginReason = await detectLoginRequired(page);
  if (loginReason) {
    return { type: 'session_expired', message: `Sessão encerrada ou login necessário no DeepSeek (${loginReason})` };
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
        timeout: Math.max(inputTimeoutMs, 20000),
      });

      if (apiError) throw apiError;

      const input = await findChatInput(page, params.accountId, inputTimeoutMs);
      if (!input) {
        await closeAccountContext(params.accountId);
        throw new DeepSeekAccountError(
          `Conta "${params.accountId}" não está logada ou a sessão acabou`,
          'session_expired',
          401
        );
      }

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

      // Persistir eventual renovação de cookies/localStorage no state.json
      const entry = activeContexts.get(params.accountId);
      if (entry?.stateFilePath) {
        await entry.context.storageState({ path: entry.stateFilePath }).catch(() => {});
      }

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
