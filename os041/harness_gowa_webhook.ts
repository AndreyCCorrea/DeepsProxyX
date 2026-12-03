// Harness local da OS #041 - gowa-webhook (HMAC fail-closed).
const g = globalThis as any;
const SEGREDO = 'segredo-webhook';

g.__sb = {
  user: { id: 'service' },
  rows: {
    users: [],
    automacoes_conexoes: [
      {
        id: 'c1',
        tenant_id: 't1',
        nome: 'Comercial GOWA',
        provider: 'gowa',
        instancia: 'dev1',
        numero: null,
        status: 'desconectado',
      },
    ],
  },
  updates: [],
  inserts: [],
  errors: {},
};

Deno.env.set('SUPABASE_URL', 'http://supabase.local');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service-role');
Deno.env.set('GOWA_WEBHOOK_SECRET', SEGREDO);

const assinar = async (corpo: string, segredo: string) => {
  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(segredo),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpo)));
  return `sha256=${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

const chamar = async (corpo: string, assinatura: string | null, query = '?instancia=dev1') => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (assinatura) headers['X-Hub-Signature-256'] = assinatura;
  const resp = await fetch(`http://127.0.0.1:8000/${query}`, {
    method: 'POST',
    headers,
    body: corpo,
  });
  return { status: resp.status, json: await resp.json() };
};

const asserts: string[] = [];
const conferir = (condicao: boolean, descricao: string) => {
  if (!condicao) throw new Error(`FALHOU: ${descricao}`);
  asserts.push(descricao);
};

await import(
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/gowa-webhook/index.ts'
);
await new Promise((r) => setTimeout(r, 600));

try {
  const mensagem = JSON.stringify({
    event: 'message',
    device_id: '5511999998888@s.whatsapp.net',
    session_id: 'dev1',
    timestamp: new Date().toISOString(),
    payload: { id: 'M1', chat_id: '5511999998888@s.whatsapp.net', body: 'oi' },
  });

  // 1. Secret ausente
  Deno.env.delete('GOWA_WEBHOOK_SECRET');
  const sig = await assinar(mensagem, SEGREDO);
  let r = await chamar(mensagem, sig);
  conferir(r.status === 503 && r.json.codigo === 'GOWA-WH-001', 'secret ausente -> 503 GOWA-WH-001');
  Deno.env.set('GOWA_WEBHOOK_SECRET', SEGREDO);

  // 2. Sem assinatura
  r = await chamar(mensagem, null);
  conferir(r.status === 401 && r.json.codigo === 'GOWA-WH-401', 'sem assinatura -> 401');

  // 3. Assinatura inválida
  r = await chamar(mensagem, `sha256=${'0'.repeat(64)}`);
  conferir(r.status === 401 && r.json.codigo === 'GOWA-WH-401', 'assinatura inválida -> 401');

  // 4. Assinatura de outro segredo
  const sigErrada = await assinar(mensagem, 'outro');
  r = await chamar(mensagem, sigErrada);
  conferir(r.status === 401, 'assinatura de outro segredo recusada');

  // 5. Message válida
  r = await chamar(mensagem, sig);
  conferir(r.status === 200 && r.json.conexao_id === 'c1', 'webhook válido localiza a conexão');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'conectado',
    'message restaura status conectado',
  );
  conferir(
    g.__sb.rows.automacoes_conexoes[0].numero === '+5511999998888',
    'message atualiza numero pelo device_id',
  );

  // 6. Logout
  const logout = JSON.stringify({
    event: 'device.logged_out',
    device_id: '5511999998888@s.whatsapp.net',
    session_id: 'dev1',
    payload: { code: 401 },
  });
  r = await chamar(logout, await assinar(logout, SEGREDO));
  conferir(r.status === 200, 'device.logged_out aceito');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'desconectado',
    'device.logged_out marca desconectado',
  );

  // 7. Evento ignorado
  const outro = JSON.stringify({ event: 'presence', device_id: 'x', session_id: 'dev1', payload: {} });
  r = await chamar(outro, await assinar(outro, SEGREDO));
  conferir(r.status === 200 && r.json.ignorado === true, 'evento não mapeado ignorado');

  // 8. Conexão inexistente
  const semConexao = JSON.stringify({ event: 'message', device_id: 'x', session_id: 'nao-existe', payload: {} });
  r = await chamar(semConexao, await assinar(semConexao, SEGREDO), '');
  conferir(r.status === 404 && r.json.codigo === 'GOWA-WH-404', 'conexão inexistente -> 404');

  console.log(`OK gowa-webhook: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
}
Deno.exit(0);
