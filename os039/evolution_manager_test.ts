// Teste local (fora do repo) do handler real evolution-manager,
// focado na acao confirmar_conexao e compatibilidade das demais.
const originalFetch = globalThis.fetch;

type Estado = {
  conexao: Record<string, unknown> | null;
  evolutionStatus: number;
  evolutionBody: unknown;
  falharUpdate: boolean;
  updates: number;
  chamadasEvolution: number;
};

const estado: Estado = {
  conexao: null,
  evolutionStatus: 200,
  evolutionBody: { instance: { state: 'open' } },
  falharUpdate: false,
  updates: 0,
  chamadasEvolution: 0,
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
      return json({ id: 'usuario-1', tenant_id: 'tenant-1', nome: 'Teste' });
    }
    if (url.pathname === '/rest/v1/automacoes_conexoes') {
      if (metodo === 'PATCH') {
        if (estado.falharUpdate) return json({ message: 'falha simulada de update' }, 500);
        estado.updates += 1;
        return new Response(null, { status: 204 });
      }
      const tenantFiltrado = url.searchParams.get('tenant_id');
      if (
        estado.conexao &&
        tenantFiltrado === `eq.${estado.conexao.tenant_id}` &&
        url.searchParams.get('id') === `eq.${estado.conexao.id}`
      ) {
        return json(estado.conexao);
      }
      return json([]);
    }
  }

  if (url.hostname === 'evolution.test') {
    estado.chamadasEvolution += 1;
    return json(estado.evolutionBody, estado.evolutionStatus);
  }

  throw new Error(`fetch inesperado: ${url.href}`);
};

Deno.env.set('SUPABASE_URL', 'http://supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon-teste');

await import(
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/evolution-manager/index.ts'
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
  provider: 'evolution',
  instancia: 'prancheto-teste',
  numero: '+5511999990000',
  status: 'aguardando_qr',
};

const resetar = () => {
  estado.conexao = { ...conexaoBase };
  estado.evolutionStatus = 200;
  estado.evolutionBody = { instance: { state: 'open' } };
  estado.falharUpdate = false;
  estado.updates = 0;
  estado.chamadasEvolution = 0;
  Deno.env.set('EVOLUTION_API_URL', 'http://evolution.test');
  Deno.env.set('EVOLUTION_API_KEY', 'chave-teste');
};

const assert = (condicao: boolean, mensagem: string) => {
  if (!condicao) throw new Error(`ASSERT: ${mensagem}`);
};

Deno.test('evolution: state open grava conectado', async () => {
  resetar();
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 200, `status ${r.status} ${JSON.stringify(r.body)}`);
  assert(r.body.sucesso === true && r.body.status === 'conectado', JSON.stringify(r.body));
  assert(estado.updates === 1, 'deve gravar 1 update');
  assert(estado.chamadasEvolution === 1, 'deve consultar connectionState 1x');
});

Deno.test('evolution: state connecting retorna 409 e nao grava', async () => {
  resetar();
  estado.evolutionBody = { instance: { state: 'connecting' } };
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 409, `status ${r.status}`);
  assert(r.body.sucesso === false && r.body.status === 'aguardando_qr', JSON.stringify(r.body));
  assert(r.body.codigo === 'EVO-002', JSON.stringify(r.body));
  assert(estado.updates === 0, 'nao deve gravar');
});

Deno.test('evolution: state close retorna 409 e nao grava', async () => {
  resetar();
  estado.evolutionBody = { instance: { state: 'close' } };
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 409, `status ${r.status}`);
  assert(r.body.sucesso === false && r.body.status === 'desconectado', JSON.stringify(r.body));
  assert(estado.updates === 0, 'nao deve gravar');
});

Deno.test('evolution: secrets ausentes retornam EVO-001 sem chamada externa', async () => {
  resetar();
  Deno.env.delete('EVOLUTION_API_URL');
  Deno.env.delete('EVOLUTION_API_KEY');
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 400, `status ${r.status}`);
  assert(r.body.codigo === 'EVO-001', JSON.stringify(r.body));
  assert(estado.chamadasEvolution === 0 && estado.updates === 0, 'nada deve ser chamado/gravado');
});

Deno.test('evolution: provider meta retorna EVO-400', async () => {
  resetar();
  estado.conexao = { ...conexaoBase, provider: 'meta' };
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 400, `status ${r.status}`);
  assert(r.body.codigo === 'EVO-400', JSON.stringify(r.body));
  assert(estado.chamadasEvolution === 0, 'nao deve chamar Evolution');
});

Deno.test('evolution: conexao de outro tenant retorna 404', async () => {
  resetar();
  estado.conexao = { ...conexaoBase, tenant_id: 'tenant-2' };
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 404, `status ${r.status}`);
  assert(r.body.codigo === 'EVO-404', JSON.stringify(r.body));
  assert(estado.chamadasEvolution === 0, 'nao deve chamar Evolution');
});

Deno.test('evolution: erro 500 da Evolution retorna 502 sem gravar', async () => {
  resetar();
  estado.evolutionStatus = 500;
  estado.evolutionBody = { message: 'boom' };
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 502, `status ${r.status}`);
  assert(r.body.codigo === 'EVO-003', JSON.stringify(r.body));
  assert(estado.updates === 0, 'nao deve gravar');
});

Deno.test('evolution: instancia inexistente (404) retorna EVO-005', async () => {
  resetar();
  estado.evolutionStatus = 404;
  estado.evolutionBody = { message: 'not found' };
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 409, `status ${r.status}`);
  assert(r.body.codigo === 'EVO-005', JSON.stringify(r.body));
  assert(estado.updates === 0, 'nao deve gravar');
});

Deno.test('evolution: falha de update retorna EVO-006 sem sucesso', async () => {
  resetar();
  estado.falharUpdate = true;
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' });
  assert(r.status === 500, `status ${r.status}`);
  assert(r.body.codigo === 'EVO-006', JSON.stringify(r.body));
  assert(r.body.sucesso !== true, 'nao pode retornar sucesso');
});

Deno.test('evolution: acao status_instancia continua compativel', async () => {
  resetar();
  const r = await chamar({ acao: 'status_instancia', conexaoId: 'conexao-1' });
  assert(r.status === 200, `status ${r.status}`);
  assert(r.body.sucesso === true, JSON.stringify(r.body));
  assert(r.body.status === 'conectado' && r.body.modo_simulacao === false, JSON.stringify(r.body));
});

Deno.test('evolution: sem JWT retorna 401', async () => {
  resetar();
  const r = await chamar({ acao: 'confirmar_conexao', conexaoId: 'conexao-1' }, { comAuth: false });
  assert(r.status === 401, `status ${r.status}`);
});
