import { Hono } from 'hono';
import { getAccountManager } from '../services/account-manager.js';

const accountRouter = new Hono();

// GET /v1/accounts/status - Status detalhado de todas as contas
accountRouter.get('/status', (c) => {
  const accountManager = getAccountManager();
  return c.json(accountManager.getAllAccountsStatus());
});

// GET /v1/accounts - Listar contas saudáveis disponíveis
accountRouter.get('/', (c) => {
  const accountManager = getAccountManager();
  return c.json(accountManager.getAvailableAccounts());
});

// POST /v1/accounts/:id/reset - Reabilitar uma conta após novo login
accountRouter.post('/:id/reset', (c) => {
  const id = c.req.param('id');
  const ok = getAccountManager().resetAccount(id);
  if (!ok) {
    return c.json({ error: `Conta "${id}" não encontrada` }, 404);
  }
  return c.json({ message: `Conta "${id}" resetada para ready` });
});

export { accountRouter };
