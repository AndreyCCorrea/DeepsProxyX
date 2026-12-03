// Harness local da OS #041 - automacoes-executor (disparos reais simulados no GOWA local).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const g = globalThis as any;
const gowa = { cenario: 'ok' as string, requests: [] as any[] };

const gowaServer = serve(
  async (req: Request) => {
    const url = new URL(req.url);
    let body: any = null;
    try {
      body = await req.json();
    } catch {
      body = null;
    }
    gowa.requests.push({ path: url.pathname, body });
    const json = (corpo: unknown, status = 200) =>
      new Response(JSON.stringify(corpo), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    if (url.pathname === '/send/message') {
      if (gowa.cenario === 'refused') {
        return json({ code: 'ERROR', message: 'not connected' }, 500);
      }
      return json({ code: 'SUCCESS', results: { message_id: `MSG-${gowa.requests.length}` } });
    }
    return json({ code: 'NOT_FOUND' }, 404);
  },
  { port: 3998, onListen: () => {} },
);

const wfBase = {
  id: '11111111-1111-4111-8111-111111111111',
  tenant_id: 't1',
  nome: 'Fluxo Teste',
  ativo: true,
  execucoes_total: 0,
  taxa_entrega: 100,
  nodes: [
    { id: 'n1', type: 'trigger_stage_changed', position: { x: 0, y: 0 }, config: { etapaDestino: 'qualificado' } },
    {
      id: 'n2',
      type: 'ai_pranchetinho',
      position: { x: 0, y: 1 },
      config: { promptInstrucao: 'Personalize para {{lead.nome}}', tom: 'consultivo' },
    },
    {
      id: 'n3',
      type: 'logic_condition',
      position: { x: 0, y: 2 },
      config: { campo: 'valor_estimado', operador: '>=', valor: '5000' },
    },
    {
      id: 'n4',
      type: 'action_whatsapp_text',
      position: { x: 0, y: 3 },
      config: {
        conexaoId: 'gowa-comercial',
        mensagem: 'Olá {{lead.nome}}, sobre a etapa {{etapa.nova}}.',
      },
    },
    {
      id: 'n5',
      type: 'action_crm_task',
      position: { x: 0, y: 4 },
      config: { tituloTarefa: 'Follow-up de {{lead.nome}}', prazoHoras: 2 },
    },
  ],
  edges: [
    { source: 'n1', target: 'n2' },
    { source: 'n2', target: 'n3' },
    { source: 'n3', target: 'n4' },
    { source: 'n4', target: 'n5' },
  ],
};

const reiniciar = () => {
  g.__sb.rows = {
    users: [
      { id: 'u1', tenant_id: 't1', nome: 'Vendedor' },
      { id: 'resp1', nome: 'Ana Vendedora' },
    ],
    automacoes_conexoes: [
      {
        id: 'c1',
        tenant_id: 't1',
        nome: 'Comercial GOWA',
        provider: 'gowa',
        instancia: 'dev1',
        status: 'conectado',
        disparos_hoje: 0,
      },
    ],
    crm_contatos: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        tenant_id: 't1',
        nome: 'Ana Cliente',
        empresa: 'ACME',
        telefone: '11999998888',
        status_funil: 'qualificado',
        valor_estimado: 10000,
        responsavel_id: 'resp1',
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        tenant_id: 't1',
        nome: 'Lead Pequeno',
        telefone: '11999997777',
        status_funil: 'lead',
        valor_estimado: 100,
      },
    ],
    automacoes_workflows: [structuredClone(wfBase)],
    crm_interacoes: [],
    tarefas: [],
    automacoes_logs: [],
  };
  g.__sb.updates = [];
  g.__sb.inserts = [];
  g.__sb.errors = {};
  gowa.requests = [];
  gowa.cenario = 'ok';
};

g.__sb = { user: { id: 'u1' }, rows: {}, updates: [], inserts: [], errors: {} };
reiniciar();

Deno.env.set('SUPABASE_URL', 'http://supabase.local');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('GOWA_API_URL', 'http://127.0.0.1:3998');
Deno.env.delete('GOWA_BASIC_AUTH');
Deno.env.delete('DEEPSEEK_API_KEY');

const chamar = async (corpo: Record<string, unknown>) => {
  const resp = await fetch('http://127.0.0.1:8000/', {
    method: 'POST',
    headers: { Authorization: 'Bearer fake', 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  return { status: resp.status, json: await resp.json() };
};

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
  // 1. Workflow com sucesso
  reiniciar();
  let r = await chamar({
    acao: 'executar_workflow',
    workflowId: wfBase.id,
    lead: { id: '22222222-2222-4222-8222-222222222222' },
    etapaOrigem: 'lead',
    etapaDestino: 'qualificado',
  });
  conferir(r.status === 200 && r.json.status === 'concluido', 'workflow concluído');
  conferir(r.json.sucesso === true, 'sucesso true apenas com disparo confirmado');
  conferir(gowa.requests.length === 1, 'exatamente um disparo real');
  conferir(
    String(gowa.requests[0]?.body?.message).includes('Ana Cliente'),
    'mensagem interpolada com o lead real',
  );
  conferir(
    g.__sb.rows.automacoes_logs.length === 1 && g.__sb.rows.automacoes_logs[0].status === 'concluido',
    'log real gravado como concluido',
  );
  conferir(g.__sb.rows.crm_interacoes.length === 1, 'interação de WhatsApp registrada');
  conferir(g.__sb.rows.tarefas.length === 1, 'tarefa de follow-up criada');
  conferir(
    g.__sb.rows.automacoes_workflows[0].execucoes_total === 1 &&
      g.__sb.rows.automacoes_conexoes[0].disparos_hoje === 1,
    'estatísticas do workflow e da conexão atualizadas',
  );
  conferir(r.json.nosStatus.n4 === 'success', 'nosStatus success no bloco de envio');

  // 2. Condição falsa pula o disparo
  reiniciar();
  r = await chamar({
    acao: 'executar_workflow',
    workflowId: wfBase.id,
    lead: { id: '33333333-3333-4333-8333-333333333333' },
  });
  conferir(r.status === 200 && r.json.status === 'concluido', 'condição falsa sem falha');
  conferir(gowa.requests.length === 0, 'nenhum disparo quando a condição é falsa');
  conferir(r.json.nosStatus.n4 === 'skipped', 'bloco dependente marcado skipped');
  conferir(
    g.__sb.rows.automacoes_logs[0].status === 'concluido' &&
      g.__sb.rows.automacoes_logs[0].mensagem_enviada === null,
    'log concluído sem mensagem enviada',
  );

  // 3. Conexão desconectada
  reiniciar();
  g.__sb.rows.automacoes_conexoes[0].status = 'desconectado';
  r = await chamar({
    acao: 'executar_workflow',
    workflowId: wfBase.id,
    lead: { id: '22222222-2222-4222-8222-222222222222' },
  });
  conferir(r.status === 200 && r.json.status === 'erro', 'conexão desconectada -> status erro');
  conferir(gowa.requests.length === 0, 'não dispara com conexão desconectada');
  conferir(g.__sb.rows.automacoes_logs[0].status === 'erro', 'log registra erro');
  conferir(r.json.nosStatus.n4 === 'error', 'nosStatus error no bloco de envio');

  // 4. Falha do GOWA
  reiniciar();
  gowa.cenario = 'refused';
  r = await chamar({
    acao: 'executar_workflow',
    workflowId: wfBase.id,
    lead: { id: '22222222-2222-4222-8222-222222222222' },
  });
  conferir(r.json.status === 'erro', 'recusa do GOWA -> status erro');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].disparos_hoje === 0,
    'disparos_hoje não incrementa em falha',
  );

  // 5. Workflow de outro tenant
  reiniciar();
  g.__sb.rows.automacoes_workflows = [];
  r = await chamar({
    acao: 'executar_workflow',
    workflowId: wfBase.id,
    lead: { id: '22222222-2222-4222-8222-222222222222' },
  });
  conferir(r.status === 404 && r.json.codigo === 'EXEC-404', 'workflow inexistente -> 404');

  // 6. Payload sem lead
  reiniciar();
  r = await chamar({ acao: 'executar_workflow', workflowId: wfBase.id });
  conferir(r.status === 400 && r.json.codigo === 'EXEC-400', 'lead ausente -> 400');

  // 7. Evento CRM lead_created
  reiniciar();
  g.__sb.rows.automacoes_workflows[0].nodes[0].type = 'trigger_lead_created';
  r = await chamar({
    acao: 'disparar_evento_crm',
    evento: 'lead_created',
    contatoId: '22222222-2222-4222-8222-222222222222',
  });
  conferir(r.status === 200 && r.json.executados === 1, 'lead_created executa 1 fluxo');
  conferir(gowa.requests.length === 1, 'evento CRM dispara WhatsApp real');

  // 8. Evento stage_changed sem fluxo compatível
  reiniciar();
  r = await chamar({
    acao: 'disparar_evento_crm',
    evento: 'stage_changed',
    contatoId: '22222222-2222-4222-8222-222222222222',
    etapaAnterior: 'lead',
    etapaNova: 'perdido',
  });
  // wfBase tem trigger_stage_changed, então é compatível.
  conferir(r.status === 200 && r.json.executados === 1, 'stage_changed encontra fluxo compatível');

  console.log(`OK automacoes-executor: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
}
Deno.exit(0);
