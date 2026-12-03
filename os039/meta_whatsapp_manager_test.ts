// Teste local (fora do repo) do handler real meta-whatsapp-manager.
// Substitui fetch global: requisições para localhost:8000 vão ao handler,
// Supabase e Graph API recebem respostas controladas.
const originalFetch = globalThis.fetch;

type Estado = {
  conexao: Record<string, unknown> | null;
  metaStatus: number;
  metaBody: unknown;
  falharUpdate: boolean;
  updateFalhouCom: unknown[] | null;
  requisicoesGraph: number;
};

const estado: Estado = {
  conexao: null,
  metaStatus: 200,
  metaBody: {},
  falharUpdate: false,
  updateFalhouCom: null,
  requisicoesGraph: 0,
};

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const metodo = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return await originalFetch(input, init);
  }

  if (url.hostname === 'supabase.test') {
    if (url.pathname === '/auth/v1/user') {
      return json({ id: 'usuario-1', aud: 'authenticated', role: 'authenticated' });
    }
    if (url.pathname === '/rest/v1/users') {
      return json({ id: 'usuario-1', tenant_id: 'tenant-1' });
    }
    if (url.pathname === '/rest/v1/automacoes_conexoes') {
      if (metodo === 'PATCH') {
        if (estado.falharUpdate) {
          estado.updateFalhouCom = [init?.body ?? null];
          return json({ message: 'falha simulada de update' }, 500);
        }
        return new Response(null, { status: 204 });
      }
      const tenantFiltrado = url.searchParams.get('tenant_id');
      const idFiltrado = url.searchParams.get('id');
      if (
        estado.conexao &&
        tenantFiltrado === `eq.${estado.conexao.tenant_id}` &&
        idFiltrado === `eq.${estado.conexao.id}`
      ) {
        return json(estado.conexao);
      }
      return json([]);
    }
  }

  if (url.hostname === 'graph.facebook.com') {
    estado.requisicoesGraph += 1;
    return json(estado.metaBody, estado.metaStatus);
  }

  throw new Error(`fetch inesperado: ${url.href}`);
};

Deno.env.set('SUPABASE_URL', 'http://supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon-teste');

await import(
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/meta-whatsapp-manager/index.ts'
);

const chamar = async (
  corpo: unknown,
  opts: { comAuth?: boolean } = {},
): Promise<{ status: number; body: any }> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.comAuth !== false) headers.Authorization = 'Bearer token-teste';
  const resp = await originalFetch('http://localhost:8000/', {
    method: 'POST',
    headers,
    body: JSON.stringify(corpo),
  });
  return { status: resp.status, body: await resp.json() };
};

const conexaoBase = {
  id: 'conexao-1',
  tenant_id: 'tenant-1',
  provider: 'meta',
  instancia: '1234567890',
  numero: null,
  status: 'desconectado',
};

const resetar = () => {
  estado.conexao = { ...conexaoBase };
  estado.metaStatus = 200;
  estado.metaBody = {
    display_phone_number: '+55 11 99999-0000',
    verified_name: 'Prancheto Teste',
    quality_rating: 'GREEN',
  };
  estado.falharUpdate = false;
  estado.updateFalhouCom = null;
  estado.requisicoesGraph = 0;
  Deno.env.set('META_WHATSAPP_ACCESS_TOKEN', 'token-meta');
  Deno.env.delete('META_WHATSAPP_GRAPH_VERSION');
};

const assert = (condicao: boolean, mensagem: string) => {
  if (!condicao) throw new Error(`ASSERT: ${mensagem}`);
};

Deno.test('meta: sucesso real grava status conectado', async () => {
  resetar();
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 200, `status ${r.status}`);
  assert(r.body.sucesso === true && r.body.status === 'conectado', JSON.stringify(r.body));
  assert(r.body.phone_number_id === '1234567890', 'phone_number_id');
  assert(r.body.display_phone_number === '+55 11 99999-0000', 'display_phone_number');
  assert(r.body.verified_name === 'Prancheto Teste', 'verified_name');
  assert(r.body.quality_rating === 'GREEN', 'quality_rating');
  assert(estado.requisicoesGraph === 1, 'deve consultar a Graph API 1x');
});

Deno.test('meta: secret ausente retorna 400 e nao consulta Graph', async () => {
  resetar();
  Deno.env.delete('META_WHATSAPP_ACCESS_TOKEN');
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 400, `status ${r.status}`);
  assert(r.body.codigo === 'META-001', JSON.stringify(r.body));
  assert(estado.requisicoesGraph === 0, 'nao deve chamar Graph');
});

Deno.test('meta: provider errado retorna 400', async () => {
  resetar();
  estado.conexao = { ...conexaoBase, provider: 'evolution' };
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 400, `status ${r.status}`);
  assert(r.body.codigo === 'META-400', JSON.stringify(r.body));
  assert(estado.requisicoesGraph === 0, 'nao deve chamar Graph');
});

Deno.test('meta: conexao de outro tenant retorna 404', async () => {
  resetar();
  estado.conexao = { ...conexaoBase, tenant_id: 'tenant-2' };
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 404, `status ${r.status}`);
  assert(r.body.codigo === 'META-404', JSON.stringify(r.body));
  assert(estado.requisicoesGraph === 0, 'nao deve chamar Graph');
});

Deno.test('meta: sem JWT retorna 401', async () => {
  resetar();
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' }, { comAuth: false });
  assert(r.status === 401, `status ${r.status}`);
  assert(r.body.codigo === 'META-401', JSON.stringify(r.body));
});

Deno.test('meta: Graph 404 retorna META-003 e preserva status', async () => {
  resetar();
  estado.metaStatus = 404;
  estado.metaBody = { error: { code: 100, message: 'not found' } };
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 404, `status ${r.status}`);
  assert(r.body.codigo === 'META-003', JSON.stringify(r.body));
  assert(estado.updateFalhouCom === null, 'nao deve haver PATCH de update');
});

Deno.test('meta: Graph 500 retorna META-004', async () => {
  resetar();
  estado.metaStatus = 500;
  estado.metaBody = { error: { message: 'boom' } };
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 502, `status ${r.status}`);
  assert(r.body.codigo === 'META-004', JSON.stringify(r.body));
});

Deno.test('meta: falha ao gravar retorna META-005 sem sucesso', async () => {
  resetar();
  estado.falharUpdate = true;
  const r = await chamar({ acao: 'status_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 500, `status ${r.status}`);
  assert(r.body.codigo === 'META-005', JSON.stringify(r.body));
  assert(r.body.sucesso !== true, 'nao pode retornar sucesso');
});

Deno.test('meta: acao desconhecida retorna 400', async () => {
  resetar();
  const r = await chamar({ acao: 'outra_acao', conexaoId: 'conexao-1' });
  assert(r.status === 400, `status ${r.status}`);
  assert(r.body.codigo === 'META-400', JSON.stringify(r.body));
});
