import { Hono } from 'hono';
import { getAccountManager } from '../services/account-manager';

const accountRouter = new Hono();

// GET /v1/accounts/status - Status de todas as contas
accountRouter.get('/status', (c) => {
  const accountManager = getAccountManager();
  const status = accountManager.getAllAccountsStatus();
  return c.json(status);
});

// GET /v1/accounts - Listar contas disponíveis
accountRouter.get('/', (c) => {
  const accountManager = getAccountManager();
  const accounts = accountManager.getAvailableAccounts();
  return c.json(accounts);
});

export { accountRouter };
