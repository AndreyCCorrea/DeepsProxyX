// Harness local da OS #041 - gowa-manager (sem credenciais reais).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const g = globalThis as any;
const gowa = {
  cenario: 'qr_ok' as string,
  requests: [] as Array<{ path: string; auth: string | null; body: any }>,
};

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

const gowaServer = serve(
  async (req: Request) => {
    const url = new URL(req.url);
    const auth = req.headers.get('Authorization');
    let body: any = null;
    try {
      body = await req.json();
    } catch {
      body = null;
    }
    gowa.requests.push({ path: url.pathname, auth, body });

    if (auth !== 'Basic dXNlcjpwYXNz') {
      return new Response(JSON.stringify({ code: 'UNAUTHORIZED', message: 'basic auth' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.pathname === '/statics/images/qrcode/q.png') {
      return new Response(png, { headers: { 'Content-Type': 'image/png' } });
    }

    const json = (corpo: unknown, status = 200) =>
      new Response(JSON.stringify(corpo), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.pathname.endsWith('/login')) {
      if (gowa.cenario === 'qr_ok') {
        return json({
          code: 'SUCCESS',
          results: {
            device_id: 'dev1',
            qr_link: 'http://127.0.0.1:3999/statics/images/qrcode/q.png?t=1',
            qr_duration: 30,
          },
        });
      }
      if (gowa.cenario === 'qr_ssrf') {
        return json({
          code: 'SUCCESS',
          results: { qr_link: 'http://evil.example.com/statics/images/qrcode/q.png' },
        });
      }
      if (gowa.cenario === 'already_logged') {
        return json({ code: 'ALREADY_LOGGED_IN', message: 'device already logged in' }, 400);
      }
    }

    if (url.pathname.endsWith('/logout')) {
      return json({ code: 'SUCCESS' });
    }

    if (url.pathname.endsWith('/status')) {
      if (gowa.cenario === 'confirmando') {
        return json({
          code: 'SUCCESS',
          results: { device_id: 'dev1', is_connected: true, is_logged_in: false },
        });
      }
      return json({
        code: 'SUCCESS',
        results: {
          device_id: 'dev1',
          is_connected: gowa.cenario !== 'desconectado',
          is_logged_in: gowa.cenario !== 'desconectado',
        },
      });
    }

    if (url.pathname.endsWith('/webhook')) {
      return json({ code: 'SUCCESS', results: { device_id: 'dev1' } });
    }

    if (url.pathname === '/devices/dev1') {
      return json({
        code: 'SUCCESS',
        results: {
          id: 'dev1',
          phone_number: '5511999998888',
          jid: '5511999998888@s.whatsapp.net',
          state: 'connected',
        },
      });
    }

    if (url.pathname === '/send/message') {
      if (gowa.cenario === 'send_refused') {
        return json({ code: 'ERROR', message: 'session disconnected' }, 500);
      }
      return json({
        code: 'SUCCESS',
        results: { message_id: 'MSG-123', status: 'text success' },
      });
    }

    return json({ code: 'NOT_FOUND', message: url.pathname }, 404);
  },
  { port: 3999, onListen: () => {} },
);

class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

const chamar = async (corpo: Record<string, unknown>) => {
  const resp = await fetch('http://127.0.0.1:8000/', {
    method: 'POST',
    headers: { Authorization: 'Bearer fake-token', 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  const json = await resp.json();
  return { status: resp.status, json };
};

const asserts: string[] = [];
const conferir = (condicao: boolean, descricao: string) => {
  if (!condicao) throw new Error(`FALHOU: ${descricao}`);
  asserts.push(descricao);
};

const reiniciarConexao = () => {
  g.__sb.rows.automacoes_conexoes = [
    {
      id: 'c1',
      tenant_id: 't1',
      nome: 'Comercial GOWA',
      provider: 'gowa',
      instancia: 'dev1',
      numero: null,
      status: 'desconectado',
      webhook_url: null,
      disparos_hoje: 0,
    },
    {
      id: 'c2',
      tenant_id: 't1',
      nome: 'Meta Oficial',
      provider: 'meta',
      instancia: '123456',
      status: 'conectado',
      disparos_hoje: 0,
    },
    {
      id: 'c3',
      tenant_id: 't2',
      nome: 'Outro tenant',
      provider: 'gowa',
      instancia: 'dev9',
      status: 'conectado',
      disparos_hoje: 0,
    },
  ];
  g.__sb.updates = [];
};

g.__sb = {
  user: { id: 'u1' },
  rows: {
    users: [{ id: 'u1', tenant_id: 't1' }],
    automacoes_conexoes: [],
    automacoes_workflows: [],
    crm_contatos: [],
    crm_interacoes: [],
    tarefas: [],
    automacoes_logs: [],
  },
  updates: [],
  inserts: [],
  errors: {},
};

Deno.env.set('SUPABASE_URL', 'http://supabase.local');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('GOWA_API_URL', 'http://127.0.0.1:3999/');
Deno.env.set('GOWA_BASIC_AUTH', 'user:pass');
Deno.env.set('GOWA_WEBHOOK_SECRET', 'segredo-webhook');

await import(
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/gowa-manager/index.ts'
);
await new Promise((r) => setTimeout(r, 600));

try {
  // 1. Secret ausente
  reiniciarConexao();
  Deno.env.delete('GOWA_API_URL');
  let r = await chamar({ acao: 'gerar_qrcode', conexaoId: 'c1' });
  conferir(r.status === 503 && r.json.codigo === 'GOWA-001', 'secret ausente -> 503 GOWA-001');
  Deno.env.set('GOWA_API_URL', 'http://127.0.0.1:3999');

  // 2. Conexão de outro tenant
  r = await chamar({ acao: 'gerar_qrcode', conexaoId: 'c3' });
  conferir(r.status === 404 && r.json.codigo === 'GOWA-404', 'tenant errado -> 404 GOWA-404');

  // 3. Provider errado
  r = await chamar({ acao: 'gerar_qrcode', conexaoId: 'c2' });
  conferir(r.status === 400 && r.json.codigo === 'GOWA-400', 'provider meta -> 400 GOWA-400');

  // 4. QR success
  gowa.cenario = 'qr_ok';
  reiniciarConexao();
  r = await chamar({ acao: 'gerar_qrcode', conexaoId: 'c1' });
  conferir(
    r.status === 200 && String(r.json.qr_base64).startsWith('data:image/png;base64,'),
    'QR real convertido em data URL',
  );
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'aguardando_qr',
    'status aguardando_qr gravado',
  );

  // 5. QR de origem externa
  gowa.cenario = 'qr_ssrf';
  r = await chamar({ acao: 'gerar_qrcode', conexaoId: 'c1' });
  conferir(
    r.status === 200 && String(r.json.qr_base64).startsWith('data:image/png;base64,'),
    'QR de origem externa reescrito para a origem configurada',
  );

  // 6. Confirmar pareamento pendente
  gowa.cenario = 'confirmando';
  reiniciarConexao();
  r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'c1' });
  conferir(r.status === 409 && r.json.codigo === 'GOWA-002', 'connecting -> 409 GOWA-002');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'desconectado',
    'pareamento pendente não marca conectado',
  );

  // 7. Confirmar conexão real
  gowa.cenario = 'qr_ok';
  r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'c1' });
  conferir(r.status === 200 && r.json.status === 'conectado', 'conexão confirmada só com estado real');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].numero === '+5511999998888',
    'telefone extraído do jid',
  );

  // 8. Envio com sucesso
  const antes = g.__sb.rows.automacoes_conexoes[0].disparos_hoje;
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'c1', numero: '11999998888', texto: 'Oi' });
  conferir(r.status === 200 && r.json.mensagem_id === 'MSG-123', 'envio confirmado pelo GOWA');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].disparos_hoje === antes + 1,
    'disparos_hoje incrementado após envio confirmado',
  );
  const envio = gowa.requests.filter((x) => x.path === '/send/message').at(-1);
  conferir(envio?.body?.phone === '5511999998888@s.whatsapp.net', 'telefone normalizado no payload');

  // 9. Telefone inválido
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'c1', numero: '123', texto: 'Oi' });
  conferir(r.status === 400 && r.json.codigo === 'GOWA-007', 'telefone inválido -> GOWA-007');

  // 10. GOWA recusa (5xx)
  gowa.cenario = 'send_refused';
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'c1', numero: '11999998888', texto: 'Oi' });
  conferir(r.status === 502 && r.json.codigo === 'GOWA-003', '5xx do GOWA -> GOWA-003');

  // 11. Webhook com URL privada
  gowa.cenario = 'qr_ok';
  r = await chamar({
    acao: 'sincronizar_webhook',
    conexaoId: 'c1',
    webhookUrl: 'http://127.0.0.1:8000/functions/v1/gowa-webhook',
  });
  conferir(r.status === 400 && r.json.codigo === 'GOWA-400', 'webhook privado bloqueado');

  // 12. Webhook de origem externa
  r = await chamar({
    acao: 'sincronizar_webhook',
    conexaoId: 'c1',
    webhookUrl: 'https://evil.example.com/functions/v1/gowa-webhook',
  });
  conferir(r.status === 400 && r.json.codigo === 'GOWA-400', 'webhook de origem externa bloqueado');

  // 13. Webhook padrão derivado
  r = await chamar({ acao: 'sincronizar_webhook', conexaoId: 'c1' });
  conferir(
    r.status === 200 && String(r.json.webhook_url).includes('/functions/v1/gowa-webhook?instancia=dev1'),
    'webhook padrão derivado do SUPABASE_URL',
  );

  console.log(`OK gowa-manager: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
}
Deno.exit(0);
