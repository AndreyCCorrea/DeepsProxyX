import assert from 'node:assert/strict';
import {
  mapearConexaoDbParaUi,
  montarDbPatchConexao,
  atualizarConexaoNoBanco,
  criarChamadoresFuncoes,
  avaliarPareamentoEvolution,
  avaliarErroPareamento,
  avaliarStatusMeta,
} from '/var/lib/openbot/OpenBot/Agents/agent-3388cb96-6780-4590-9615-807b60b412e2/prancheto-ia/frontend/src/hooks/automacoesConexoes.js';

let passou = 0;
const teste = async (nome, fn) => {
  try {
    await fn();
    passou += 1;
    console.log(`ok  - ${nome}`);
  } catch (err) {
    console.error(`FALHOU - ${nome}`);
    console.error(err);
    process.exitCode = 1;
  }
};

const clienteFake = ({ invoke, updateResultado = { error: null } } = {}) => {
  const chamadas = { invoke: [], update: [] };
  return {
    chamadas,
    functions: {
      invoke: async (nome, opts) => {
        chamadas.invoke.push({ nome, body: opts.body });
        return invoke ? invoke(nome, opts) : { data: { sucesso: true }, error: null };
      },
    },
    from: () => ({
      update: (patch) => {
        chamadas.update.push(patch);
        return {
          eq() {
            return {
              eq: async () => updateResultado,
            };
          },
        };
      },
    }),
  };
};

const erroHttp = (status, corpo) => ({
  message: 'Edge Function returned a non-2xx status code',
  context: { status, json: async () => corpo },
});

// 1) Mapper: api_url e webhook_url separados
await teste('mapper mantém api_url e webhook_url independentes', () => {
  const ui = mapearConexaoDbParaUi({
    id: 'c1',
    nome: 'Comercial',
    instancia: 'inst-1',
    provider: 'evolution',
    numero: '5511999999999',
    status: 'conectado',
    api_url: 'https://evolution.exemplo.com',
    webhook_url: 'https://prancheto.com/functions/v1/evolution-webhook?instancia=inst-1',
  });
  assert.equal(ui.apiUrl, 'https://evolution.exemplo.com');
  assert.equal(ui.webhookUrl, 'https://prancheto.com/functions/v1/evolution-webhook?instancia=inst-1');
  assert.equal(ui.webhookUrlPersistida, true);
});

await teste('mapper usa fallback só na exibição quando webhook_url é NULL', () => {
  const ui = mapearConexaoDbParaUi({
    id: 'c2',
    nome: 'Legado',
    instancia: 'inst-2',
    provider: 'evolution',
    api_url: 'https://evolution.exemplo.com',
    webhook_url: null,
  }, 'https://prancheto.com');
  assert.equal(ui.apiUrl, 'https://evolution.exemplo.com');
  assert.match(ui.webhookUrl, /evolution-webhook\?instancia=inst-2$/);
  assert.equal(ui.webhookUrlPersistida, false);
});

await teste('mapper não inventa webhook para Meta sem webhook_url', () => {
  const ui = mapearConexaoDbParaUi({
    id: 'c3', nome: 'Meta', instancia: 'phone-id', provider: 'meta', api_url: null, webhook_url: null,
  });
  assert.equal(ui.apiUrl, '');
  assert.equal(ui.webhookUrl, '');
  assert.equal(ui.webhookUrlPersistida, false);
});

// 2) Patch separado
await teste('patch envia api_url e webhook_url separados quando os dois vêm juntos', () => {
  const patch = montarDbPatchConexao({ apiUrl: 'https://api.nova', webhookUrl: 'https://webhook.nova' });
  assert.equal(patch.api_url, 'https://api.nova');
  assert.equal(patch.webhook_url, 'https://webhook.nova');
});

await teste('patch não copia webhookUrl para api_url', () => {
  const patch = montarDbPatchConexao({ webhookUrl: 'https://webhook.só' });
  assert.equal(patch.webhook_url, 'https://webhook.só');
  assert.equal('api_url' in patch, false);
});

await teste('limpar o webhook grava NULL em vez de string vazia', () => {
  const patch = montarDbPatchConexao({ webhookUrl: '   ', apiUrl: '' });
  assert.equal(patch.webhook_url, null);
  assert.equal(patch.api_url, null);
});

// 3) Persistência propaga erro e só confirma após gravar
await teste('atualizarConexaoNoBanco grava e propaga patch separado', async () => {
  const cliente = clienteFake();
  await atualizarConexaoNoBanco(cliente, 'tenant-1', '11111111-1111-4111-8111-111111111111', {
    apiUrl: 'https://api.velha',
    webhookUrl: 'https://webhook.nova',
    ultimaSincronizacao: 'agora',
  });
  const patch = cliente.chamadas.update[0];
  assert.equal(patch.api_url, 'https://api.velha');
  assert.equal(patch.webhook_url, 'https://webhook.nova');
  assert.ok(patch.atualizado_em);
  assert.ok(patch.ultima_sincronizacao);
});

await teste('erro de gravação sobe ao chamador (não há confirmação otimista)', async () => {
  const cliente = clienteFake({ updateResultado: { error: { message: 'permission denied', code: '42501' } } });
  await assert.rejects(
    () => atualizarConexaoNoBanco(cliente, 'tenant-1', '11111111-1111-4111-8111-111111111111', { status: 'conectado' }),
    /permission denied/
  );
});

// 4) Roteamento por provedor
await teste('chamarEvolution vai para evolution-manager', async () => {
  const cliente = clienteFake({ invoke: () => ({ data: { sucesso: true, qr_base64: null }, error: null }) });
  const chamadores = criarChamadoresFuncoes(cliente);
  await chamadores.chamarEvolution({ acao: 'gerar_qrcode', conexaoId: 'c1' });
  assert.equal(cliente.chamadas.invoke[0].nome, 'evolution-manager');
});

await teste('chamarMeta vai para meta-whatsapp-manager com status_conexao', async () => {
  const cliente = clienteFake({ invoke: () => ({ data: { sucesso: true, status: 'conectado' }, error: null }) });
  const chamadores = criarChamadoresFuncoes(cliente);
  await chamadores.chamarMeta({ acao: 'status_conexao', conexaoId: 'c9' });
  assert.equal(cliente.chamadas.invoke[0].nome, 'meta-whatsapp-manager');
  assert.deepEqual(cliente.chamadas.invoke[0].body, { acao: 'status_conexao', conexaoId: 'c9' });
});

await teste('conexão Meta nunca é enviada ao evolution-manager', async () => {
  const cliente = clienteFake({ invoke: () => ({ data: { sucesso: true }, error: null }) });
  const chamadores = criarChamadoresFuncoes(cliente);
  await chamadores.chamarMeta({ acao: 'status_conexao', conexaoId: 'meta-1' });
  assert.equal(cliente.chamadas.invoke.some((c) => c.nome === 'evolution-manager'), false);
});

// 5) Erros de Edge Function
await teste('erro 429 da Meta vira Error com codigo META-006', async () => {
  const cliente = clienteFake({
    invoke: () => ({ data: null, error: erroHttp(429, { erro: 'Limite de consultas atingido.', codigo: 'META-006' }) }),
  });
  const chamadores = criarChamadoresFuncoes(cliente);
  await assert.rejects(
    () => chamadores.chamarMeta({ acao: 'status_conexao', conexaoId: 'm1' }),
    (err) => err.message === 'Limite de consultas atingido.' && err.codigo === 'META-006' && err.status === 429
  );
});

await teste('erro 400 da Evolution vira Error com codigo EVO-001', async () => {
  const cliente = clienteFake({
    invoke: () => ({ data: null, error: erroHttp(400, { erro: 'Integração não configurada.', codigo: 'EVO-001' }) }),
  });
  const chamadores = criarChamadoresFuncoes(cliente);
  await assert.rejects(
    () => chamadores.chamarEvolution({ acao: 'confirmar_conexao', conexaoId: 'e1' }),
    (err) => err.codigo === 'EVO-001' && /não configurada/.test(err.message)
  );
});

await teste('200 com sucesso:false também falha', async () => {
  const cliente = clienteFake({ invoke: () => ({ data: { sucesso: false, erro: 'Nada confirmado.' }, error: null }) });
  const chamadores = criarChamadoresFuncoes(cliente);
  await assert.rejects(() => chamadores.chamarEvolution({ acao: 'confirmar_conexao' }), /Nada confirmado/);
});

// 6) Confirmação real do pareamento
await teste('só sucesso true + status conectado libera a conexão Evolution', () => {
  assert.equal(avaliarPareamentoEvolution({ sucesso: true, status: 'conectado' }).conectado, true);
  const aguardando = avaliarPareamentoEvolution({ sucesso: false, status: 'aguardando_qr', erro: 'Pareamento em andamento.' });
  assert.equal(aguardando.conectado, false);
  assert.equal(aguardando.status, 'aguardando_qr');
  assert.equal(aguardando.mensagem, 'Pareamento em andamento.');
  const semSucesso = avaliarPareamentoEvolution({ status: 'conectado' });
  assert.equal(semSucesso.conectado, false);
});

await teste('409 aguardando_qr mantém diálogo informado', () => {
  const avaliado = avaliarErroPareamento({ message: 'x', codigo: 'EVO-002', corpo: { status: 'aguardando_qr', erro: 'Finalize a leitura do QR Code.' } });
  assert.equal(avaliado.aguardandoQr, true);
  assert.equal(avaliado.mensagem, 'Finalize a leitura do QR Code.');
  assert.equal(avaliado.codigo, 'EVO-002');
});

await teste('409 desconectado não libera conexão', () => {
  const avaliado = avaliarErroPareamento({ corpo: { status: 'desconectado', erro: 'Refaça o pareamento.' } });
  assert.equal(avaliado.aguardandoQr, false);
  assert.equal(avaliado.status, 'desconectado');
});

// 7) Meta: resultado de sucesso
await teste('status_conexao da Meta devolve número e qualidade', () => {
  const avaliado = avaliarStatusMeta({
    sucesso: true,
    status: 'conectado',
    phone_number_id: '123',
    display_phone_number: '+55 11 99999-0000',
    verified_name: 'Prancheto',
    quality_rating: 'GREEN',
  });
  assert.equal(avaliado.conectado, true);
  assert.equal(avaliado.numero, '+55 11 99999-0000');
  assert.equal(avaliado.phoneNumberId, '123');
  assert.equal(avaliado.qualityRating, 'GREEN');
});

await teste('Meta com sucesso false não marca conectado', () => {
  const avaliado = avaliarStatusMeta({ sucesso: false, status: 'desconectado', erro: 'Credencial recusada.' });
  assert.equal(avaliado.conectado, false);
  assert.equal(avaliado.mensagem, 'Credencial recusada.');
});

console.log(`\n${passou} cenários passaram.`);
