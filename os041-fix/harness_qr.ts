// Regressao OS #041: QR do GOWA reescrito para a origem configurada.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { baixarQrBase64, type GowaConfig } from '/var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/_shared/gowa.ts';

const recebidas: Array<{ path: string; auth: string | null; host: string }> = [];
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const servidor = serve(
  (req) => {
    const url = new URL(req.url);
    recebidas.push({
      path: url.pathname,
      auth: req.headers.get('Authorization'),
      host: url.host,
    });
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  },
  { port: 3999, onListen: () => {} },
);

const asserts: string[] = [];
const conferir = (condicao: boolean, descricao: string) => {
  if (!condicao) throw new Error(`FALHOU: ${descricao}`);
  asserts.push(descricao);
};

const semBasePath: GowaConfig = {
  baseUrl: 'http://127.0.0.1:3999',
  basicAuth: 'user:pass',
  webhookSecret: null,
};
const comBasePath: GowaConfig = {
  baseUrl: 'http://127.0.0.1:3999/gowa',
  basicAuth: null,
  webhookSecret: null,
};

const rejeitar = async (config: GowaConfig, link: string, descricao: string) => {
  let codigo = '';
  try {
    await baixarQrBase64(config, link);
  } catch (err: any) {
    codigo = err?.codigo ?? '';
  }
  conferir(codigo === 'GOWA-003', descricao);
};

try {
  // 1. localhost reescrito para a origem configurada, com Basic Auth.
  let qr = await baixarQrBase64(
    semBasePath,
    'http://localhost:3000/statics/images/qrcode/scan-qr-b0b7bb43.png',
  );
  let ultima = recebidas.at(-1)!;
  conferir(!!qr?.qrBase64.startsWith('data:image/png;base64,'), 'QR localhost baixado');
  conferir(ultima.host === '127.0.0.1:3999', 'origem localhost foi reescrita');
  conferir(ultima.path === '/statics/images/qrcode/scan-qr-b0b7bb43.png', 'path plano preservado');
  conferir(ultima.auth === 'Basic dXNlcjpwYXNz', 'download autenticado com Basic Auth');

  // 2. Origem recebida (mesmo externa) nunca e usada para baixar.
  qr = await baixarQrBase64(semBasePath, 'http://evil.example/statics/images/qrcode/x.png');
  ultima = recebidas.at(-1)!;
  conferir(!!qr, 'QR de origem externa com path valido e reescrito');
  conferir(ultima.host === '127.0.0.1:3999', 'origem externa nao e usada no download');

  // 3. Caminho com basePath e aceito.
  qr = await baixarQrBase64(comBasePath, 'http://localhost:3000/gowa/statics/images/qrcode/a.png');
  ultima = recebidas.at(-1)!;
  conferir(!!qr && ultima.path === '/gowa/statics/images/qrcode/a.png', 'path com basePath aceito');

  // 4. Caminho sem basePath tambem e aceito.
  qr = await baixarQrBase64(comBasePath, 'http://localhost:3000/statics/images/qrcode/b.png');
  ultima = recebidas.at(-1)!;
  conferir(!!qr && ultima.path === '/statics/images/qrcode/b.png', 'path sem basePath aceito');

  const antes = recebidas.length;
  await rejeitar(semBasePath, 'http://localhost:3000/admin/qrcode.png', 'path fora do QR rejeitado');
  await rejeitar(
    semBasePath,
    'http://localhost:3000/statics/images/qrcode/../../admin',
    'traversal normalizado rejeitado',
  );
  await rejeitar(
    semBasePath,
    'http://localhost:3000/statics/images/qrcode/%2e%2e%2fadmin',
    'traversal codificado rejeitado',
  );
  await rejeitar(
    semBasePath,
    'http://localhost:3000/statics/images/qrcode/%252e%252e%252fadmin',
    'traversal duplamente codificado rejeitado',
  );
  await rejeitar(
    semBasePath,
    'http://localhost:3000/statics/images/qrcode/',
    'arquivo vazio rejeitado',
  );
  await rejeitar(
    semBasePath,
    'http://localhost:3000/statics/images/qrcode/..%5cadmin',
    'barra invertida rejeitada',
  );
  await rejeitar(semBasePath, 'file:///statics/images/qrcode/x.png', 'protocolo file rejeitado');
  await rejeitar(
    semBasePath,
    'http://user:pass@localhost:3000/statics/images/qrcode/x.png',
    'credenciais embutidas rejeitadas',
  );
  conferir(recebidas.length === antes, 'nenhum download ocorreu para paths rejeitados');

  console.log(`OK gowa QR regressao: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
} finally {
  await servidor.shutdown();
}
Deno.exit(0);
