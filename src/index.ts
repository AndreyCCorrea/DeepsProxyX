// DeepsProxyX - Multi-account rotation enabled
// Local OpenAI-compatible proxy API that routes requests to DeepSeek models

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { loadEnvFile } from './utils/env.js';
import { chatRouter } from './routes/chat.js';
import { accountRouter } from './routes/account.js';
import { metricsMiddleware } from './middleware/metrics.js';
import { getAccountManager } from './services/account-manager.js';
import { closeAllContexts } from './services/playwright.js';

loadEnvFile();

const app = new Hono();

app.use(metricsMiddleware);

app.route('/v1/chat', chatRouter);
app.route('/v1/accounts', accountRouter);

app.get('/v1/models', (c) =>
  c.json({
    object: 'list',
    data: [
      { id: 'deepseek-chat', object: 'model', created: 1715616000, owned_by: 'deepseek' },
      { id: 'deepseek-reasoner', object: 'model', created: 1715616000, owned_by: 'deepseek' },
      { id: 'deepseek-v4-flash', object: 'model', created: 1715616000, owned_by: 'deepseek' },
      { id: 'deepseek-v4-flash-thinking', object: 'model', created: 1715616000, owned_by: 'deepseek' },
    ],
  })
);

app.get('/health', (c) => c.json({ status: 'ok' }));
app.get('/', (c) => c.json({ message: 'DeepsProxy API' }));

async function handleNodeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const host = req.headers.host || 'localhost';
  const url = `http://${host}${req.url || '/'}`;

  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      val.forEach((v) => headers.append(key, v));
    } else {
      headers.set(key, val);
    }
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? (Readable.toWeb(req) as unknown as RequestInit['body']) : undefined;

  const webReq = new Request(url, {
    method: req.method,
    headers,
    body,
    ...(hasBody ? ({ duplex: 'half' } as Record<string, unknown>) : {}),
  });

  const webRes = await app.fetch(webReq);
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });

  if (webRes.body) {
    const nodeStream = Readable.fromWeb(webRes.body as unknown as import('node:stream/web').ReadableStream);
    nodeStream.pipe(res);
  } else {
    res.end();
  }
}

function unpackProfilesIfNeeded(): void {
  const profilesDir = path.resolve(process.cwd(), 'profiles');
  if (!fs.existsSync(profilesDir)) return;

  const singleB64 = path.join(profilesDir, 'profiles.tar.gz.b64');
  const partFiles = fs
    .readdirSync(profilesDir)
    .filter((f) => /^profiles\.tar\.gz\.part\d+\.b64$/.test(f))
    .sort()
    .map((f) => path.join(profilesDir, f));

  const sources = fs.existsSync(singleB64) ? [singleB64] : partFiles;
  if (sources.length === 0) return;

  const tarPath = path.join(profilesDir, 'profiles.tar.gz');
  try {
    console.log(`Descompactando perfis de navegador (${sources.length} arquivo(s)) em /app/profiles ...`);
    const b64 = sources.map((s) => fs.readFileSync(s, 'utf-8').replace(/\s+/g, '')).join('');
    fs.writeFileSync(tarPath, Buffer.from(b64, 'base64'));
    execFileSync('tar', ['-xzf', tarPath, '-C', profilesDir]);
    for (const s of sources) fs.unlinkSync(s);
    fs.unlinkSync(tarPath);
    console.log('Perfis descompactados com sucesso!');
  } catch (err) {
    console.error('Erro ao descompactar perfis:', err);
  }
}

unpackProfilesIfNeeded();

const port = Number(process.env.PORT || 3000);
const server = createServer((req, res) => {
  handleNodeRequest(req, res).catch((err) => {
    console.error('Erro ao processar requisição HTTP:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });
});

server.listen(port, () => {
  const totalAccounts = getAccountManager().getAccountCount();
  console.log(`DeepsProxyX rodando em http://localhost:${port} (${totalAccounts} conta(s) carregada(s))`);
});

async function shutdown() {
  console.log('\nEncerrando servidor e fechando navegadores...');
  await closeAllContexts();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app };
