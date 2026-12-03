// Harness local da OS #041 - meta-whatsapp-manager (status + envio).
const g = globalThis as any;
const graph = { cenario: 'ok' as string, requests: [] as any[] };

const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (input: any, init?: any) => {
  const url = String(input);
  if (url.startsWith('https://graph.facebook.com/')) {
    let body: any = null;
    try {
      body = init?.body ? JSON.parse(init.body) : null;
    } catch {
      body = null;
    }
    graph.requests.push({ url, method: init?.method ?? 'GET', body, auth: init?.headers?.Authorization });
    const json = (corpo: unknown, status = 200) =>
      new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });

    if (graph.cenario === 'unauthorized') {
      return json({ error: { code: 190, message: 'Invalid token' } }, 401);
    }
    if (url.includes('/messages')) {
      return json({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.TESTE123' }] });
    }
    return json({
      display_phone_number: '+55 11 99999-8888',
      verified_name: 'Prancheto Teste',
      quality_rating: 'GREEN',
    });
  }
  return fetchOriginal(input, init);
};

const reiniciar = () => {
  g.__sb.rows = {
    users: [{ id: 'u1', tenant_id: 't1' }],
    automacoes_conexoes: [
      {
        id: 'm1',
        tenant_id: 't1',
        nome: 'Meta Oficial',
        provider: 'meta',
        instancia: '123456789',
        status: 'conectado',
        disparos_hoje: 0,
      },
    ],
  };
  graph.requests = [];
  graph.cenario = 'ok';
};

g.__sb = { user: { id: 'u1' }, rows: {}, updates: [], inserts: [], errors: {} };
reiniciar();

Deno.env.set('SUPABASE_URL', 'http://supabase.local');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('META_WHATSAPP_ACCESS_TOKEN', 'token-meta');

const chamar = async (corpo: Record<string, unknown>) => {
  const resp = await fetchOriginal('http://127.0.0.1:8000/', {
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
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/meta-whatsapp-manager/index.ts'
);
await new Promise((r) => setTimeout(r, 600));

try {
  // 1. status_conexao preservado
  reiniciar();
  let r = await chamar({ acao: 'status_conexao', conexaoId: 'm1' });
  conferir(r.status === 200 && r.json.sucesso === true, 'status_conexao preservado');
  conferir(r.json.display_phone_number === '+55 11 99999-8888', 'dados do número retornados');

  // 2. Envio com sucesso
  reiniciar();
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'm1', numero: '11999998888', texto: 'Olá!' });
  conferir(r.status === 200 && r.json.mensagem_id === 'wamid.TESTE123', 'envio Meta confirmado');
  const envio = graph.requests.find((x) => x.url.includes('/messages'));
  conferir(envio?.body?.to === '5511999998888', 'telefone normalizado para E.164 sem +');
  conferir(envio?.body?.type === 'text' && envio?.body?.text?.body === 'Olá!', 'payload de texto correto');
  conferir(g.__sb.rows.automacoes_conexoes[0].disparos_hoje === 1, 'disparos_hoje incrementado');

  // 3. Telefone inválido
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'm1', numero: '999', texto: 'Oi' });
  conferir(r.status === 400 && r.json.codigo === 'META-007', 'telefone inválido -> META-007');

  // 4. Texto vazio
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'm1', numero: '11999998888', texto: '  ' });
  conferir(r.status === 400 && r.json.codigo === 'META-007', 'texto vazio -> META-007');

  // 5. Conexão desconectada
  reiniciar();
  g.__sb.rows.automacoes_conexoes[0].status = 'desconectado';
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'm1', numero: '11999998888', texto: 'Oi' });
  conferir(r.status === 409 && r.json.codigo === 'META-007', 'conexão desconectada -> 409');

  // 6. Secret ausente
  reiniciar();
  Deno.env.delete('META_WHATSAPP_ACCESS_TOKEN');
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'm1', numero: '11999998888', texto: 'Oi' });
  conferir(r.status === 400 && r.json.codigo === 'META-001', 'token ausente -> META-001');
  Deno.env.set('META_WHATSAPP_ACCESS_TOKEN', 'token-meta');

  // 7. Credencial recusada
  reiniciar();
  graph.cenario = 'unauthorized';
  r = await chamar({ acao: 'enviar_mensagem', conexaoId: 'm1', numero: '11999998888', texto: 'Oi' });
  conferir(r.status === 502 && r.json.codigo === 'META-002', '401 da Meta -> META-002');

  console.log(`OK meta-whatsapp-manager: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
}
Deno.exit(0);
