// Regressao OS #041: gowa-webhook nao aceita replay cross-tenant.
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
        numero: '+5511999998888',
        status: 'desconectado',
      },
      {
        id: 'c2',
        tenant_id: 't2',
        nome: 'Comercial GOWA',
        provider: 'gowa',
        instancia: 'dev2',
        numero: '+5511888887777',
        status: 'desconectado',
      },
    ],
  },
  updates: [],
  inserts: [],
  errors: {},
  reads: 0,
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
  const bytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpo)),
  );
  return `sha256=${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

const chamar = async (corpo: string, query = '') => {
  const resp = await fetch(`http://127.0.0.1:8000/${query}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': await assinar(corpo, SEGREDO),
    },
    body: corpo,
  });
  return { status: resp.status, json: await resp.json() };
};

const asserts: string[] = [];
const conferir = (condicao: boolean, descricao: string) => {
  if (!condicao) throw new Error(`FALHOU: ${descricao}`);
  asserts.push(descricao);
};

const reiniciar = () => {
  g.__sb.rows.automacoes_conexoes[0].status = 'desconectado';
  g.__sb.rows.automacoes_conexoes[0].numero = '+5511999998888';
  g.__sb.rows.automacoes_conexoes[1].status = 'desconectado';
  g.__sb.rows.automacoes_conexoes[1].numero = '+5511888887777';
  g.__sb.updates = [];
  g.__sb.reads = 0;
};

const evento = (session: string | null, device: string) =>
  JSON.stringify({
    event: 'message',
    device_id: device,
    ...(session ? { session_id: session } : {}),
    payload: { id: 'M1', body: 'oi' },
  });

await import(
  'file:///var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/supabase/functions/gowa-webhook/index.ts'
);
await new Promise((r) => setTimeout(r, 600));

try {
  // 1. Sessao assinada diverge da query: rejeita sem ler nem gravar.
  reiniciar();
  let r = await chamar(evento('dev1', '5511999998888@s.whatsapp.net'), '?instancia=dev2');
  conferir(r.status === 400 && r.json.codigo === 'GOWA-WH-400', 'query divergente -> 400');
  conferir(g.__sb.reads === 0, 'query divergente nao consulta o banco');
  conferir(g.__sb.updates.length === 0, 'query divergente nao atualiza nada');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'desconectado' &&
      g.__sb.rows.automacoes_conexoes[1].status === 'desconectado',
    'query divergente preserva as duas conexoes',
  );

  // 2. session_id assinado igual a query: aceita e atualiza so a conexao certa.
  reiniciar();
  r = await chamar(evento('dev1', '5511999998888@s.whatsapp.net'), '?instancia=dev1');
  conferir(r.status === 200 && r.json.conexao_id === 'c1', 'sessao igual a query -> c1');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'conectado' &&
      g.__sb.rows.automacoes_conexoes[1].status === 'desconectado',
    'sessao igual atualiza apenas a conexao correspondente',
  );

  // 3. session_id assinado vence ate quando o device coincide com outro tenant.
  reiniciar();
  r = await chamar(evento('dev1', '5511888887777@s.whatsapp.net'));
  conferir(r.status === 200 && r.json.conexao_id === 'c1', 'session_id assinado vence o device');
  conferir(
    g.__sb.rows.automacoes_conexoes[0].status === 'conectado' &&
      g.__sb.rows.automacoes_conexoes[1].status === 'desconectado',
    'device de outro tenant nao desvia o evento assinado',
  );

  // 4. Sem session_id, a query complementa.
  reiniciar();
  r = await chamar(evento(null, '5511999998888@s.whatsapp.net'), '?instancia=dev2');
  conferir(r.status === 200 && r.json.conexao_id === 'c2', 'sem sessao, query complementa -> c2');
  conferir(
    g.__sb.rows.automacoes_conexoes[1].status === 'conectado' &&
      g.__sb.rows.automacoes_conexoes[0].status === 'desconectado',
    'query complementar atualiza somente a conexao indicada',
  );

  // 5. Sem sessao e sem query, device unico e o fallback.
  reiniciar();
  r = await chamar(evento(null, '5511999998888@s.whatsapp.net'));
  conferir(r.status === 200 && r.json.conexao_id === 'c1', 'device unico -> c1');

  // 6. Device ambiguo nao escolhe conexao.
  reiniciar();
  g.__sb.rows.automacoes_conexoes[1].numero = '+5511999998888';
  r = await chamar(evento(null, '5511999998888@s.whatsapp.net'));
  conferir(r.status === 404 && r.json.codigo === 'GOWA-WH-404', 'device ambiguo -> 404');
  conferir(g.__sb.updates.length === 0, 'device ambiguo nao atualiza nada');

  console.log(`OK gowa-webhook regressao: ${asserts.length} verificações`);
  for (const a of asserts) console.log(`  - ${a}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  Deno.exit(1);
}
Deno.exit(0);
