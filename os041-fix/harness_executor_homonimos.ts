// Regressao OS #041: disparosPorConexao indexado por UUID, sem colisao de nomes.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const g = globalThis as any;
const c1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const c2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const gowa = { requests: [] as any[] };
const gowaServer = serve(
  (req) => {
    gowa.requests.push({ path: new URL(req.url).pathname });
    return new Response(
      JSON.stringify({ code: 'SUCCESS', results: { message_id: `MSG-${gowa.requests.length}` } }),
      { headers: { 'Content-Type': 'application/json' } },
    );
  },
  { port: 3998, onListen: () => {} },
);

const wf = {
  id: '11111111-1111-4111-8111-111111111111',
  tenant_id: 't1',
  nome: 'Fluxo Homonimos',
  ativo: true,
  execucoes_total: 0,
  taxa_entrega: 100,
  nodes: [
    { id: 'n1', type: 'trigger_lead_created', position: { x: 0, y: 0 }, config: {} },
    {
      id: 'n2',
      type: 'action_whatsapp_text',
      position: { x: 0, y: 1 },
      config: { conexaoId: c1, mensagem: 'Ola pela primeira conexao, {{lead.nome}}.' },
    },
    {
      id: 'n3',
      type: 'action_whatsapp_text',
      position: { x: 0, y: 2 },
      config: { conexaoId: c2, mensagem: 'Ola pela segunda conexao, {{lead.nome}}.' },
    },
  ],
  edges: [
    { source: 'n1', target: 'n2' },
    { source: 'n2', target: 'n3' },
  ],
};

const reiniciar = () => {
  g.__sb.rows = {
    users: [{ id: 'u1', tenant_id: 't1' }],
    automacoes_conexoes: [
      {
        id: c1,
        tenant_id: 't1',
        nome: 'Comercial',
        provider: 'gowa',
        instancia: 'dev1',
        status: 'conectado',
        disparos_hoje: 0,
      },
      {
        id: c2,
        tenant_id: 't1',
        nome: 'Comercial',
        provider: 'gowa',
        instancia: 'dev2',
        status: 'conectado',
        disparos_hoje: 0,
      },
    ],
    crm_contatos: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        tenant_id: 't1',
        nome: 'Ana Cliente',
        telefone: '11999998888',
        status_funil: 'lead',
      },
    ],
    automacoes_workflows: [structuredClone(wf)],
    crm_interacoes: [],
    tarefas: [],
    automacoes_logs: [],
  };
  g.__sb.updates = [];
  g.__sb.inserts = [];
  g.__sb.errors = {};
  g.__sb.reads = 0;
  gowa.requests = [];
};

g.__sb = { user: { id: 'u1' }, rows: {}, updates: [], inserts: [], errors: {}, reads: 0 };
reiniciar();

Deno.env.set('SUPABASE_URL', 'http://supabase.local');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('GOWA_API_URL', 'http://127.0.0.1:3998');
Deno.env.delete('GOWA_BASIC_AUTH');

const asserts: string[] = [];
const conferir = (condicao: boolean, descricao: string) => {
  if (!condicao) throw new Error(`FALHOU: ${descricao}`);
  asserts.push(descricao);
};

await import(
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/automacoes-executor/index.ts'
);
await new Promise((r) => setTimeout(r, 600));

try {
  const resp = await fetch('http://127.0.0.1:8000/', {
    method: 'POST',
    headers: { Authorization: 'Bearer fake', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      acao: 'executar_workflow',
      workflowId: wf.id,
      lead: { id: '22222222-2222-4222-8222-222222222222' },
    }),
  });
  const json = await resp.json();

  conferir(resp.status === 200 && json.status === 'concluido', 'workflow concluido');
  conferir(gowa.requests.length === 2, 'dois disparos reais');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].disparos_hoje === 1,
    'conexao homonima 1 contabilizada sozinha',
  );
  conferir(
    g.__sb.rows.automacoes_conexoes[1].disparos_hoje === 1,
    'conexao homonima 2 contabilizada sozinha',
  );
  conferir(
    json.disparosPorConexao[c1] === 1 && json.disparosPorConexao[c2] === 1,
    'resposta indexada pelos UUIDs das conexoes',
  );
  conferir(
    Object.keys(json.disparosPorConexao).length === 2,
    'nenhuma colisao de chave por nome',
  );
  const updatesConexao = g.__sb.updates.filter((u: any) => u.table === 'automacoes_conexoes');
  conferir(
    updatesConexao.length === 2 &&
      updatesConexao.every((u: any) =>
        u.filters.some(([col, val]: [string, unknown]) =>
          col === 'id' && (val === c1 || val === c2)
        )
      ),
    'atualizacoes usam exclusivamente o UUID da conexao',
  );

  console.log(`OK automacoes-executor regressao: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
} finally {
  await gowaServer.shutdown();
}
Deno.exit(0);
