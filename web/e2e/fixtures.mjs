/**
 * Local E2E fixtures. These accounts exist only in the local Supabase stack created by
 * `npx supabase start` and are re-created by `npm run e2e:seed`. Never use them elsewhere.
 */
// Accounts sign in with a username and an 8-digit password (docs/AUTHENTICATION.md). The
// e-mail below is only the Auth user's internal identifier on the reserved .test domain.
export const E2E_PASSWORD = '47205918';

export const E2E_CONDOMINIUMS = [
  { key: 'aurora', name: 'Condomínio Teste Aurora', address: 'Rua de Teste, 100' },
  { key: 'jardins', name: 'Condomínio Teste Jardins', address: 'Rua de Teste, 200' },
  { key: 'mirante', name: 'Condomínio Teste Mirante', address: 'Rua de Teste, 300' },
];

export const E2E_USERS = [
  {
    key: 'admin',
    username: 'e2e.admin',
    email: 'admin@zap.test',
    fullName: 'Ana Administradora',
    role: 'admin',
    scope: 'all',
    active: true,
    condominiums: [],
  },
  {
    key: 'generalCoordinator',
    username: 'e2e.coord.geral',
    email: 'coord.geral@zap.test',
    fullName: 'Carlos Coordenador',
    role: 'coordinator',
    scope: 'all',
    active: true,
    condominiums: [],
  },
  {
    key: 'assignedCoordinator',
    username: 'e2e.coord.atribuido',
    email: 'coord.atribuido@zap.test',
    fullName: 'Clara Coordenadora',
    role: 'coordinator',
    scope: 'assigned',
    active: true,
    condominiums: ['jardins'],
  },
  {
    key: 'supervisor',
    username: 'e2e.encarregado',
    email: 'encarregado@zap.test',
    fullName: 'Eduardo Encarregado',
    role: 'supervisor',
    scope: 'assigned',
    active: true,
    condominiums: ['aurora'],
  },
  {
    key: 'deactivated',
    username: 'e2e.desativado',
    email: 'desativado@zap.test',
    fullName: 'Diego Desativado',
    role: 'supervisor',
    scope: 'assigned',
    active: false,
    condominiums: ['aurora'],
  },
  {
    key: 'recovery',
    username: 'e2e.recuperacao',
    email: 'recuperacao@zap.test',
    fullName: 'Rita Recuperação',
    role: 'supervisor',
    scope: 'assigned',
    active: true,
    condominiums: ['mirante'],
  },
];

export const userByKey = Object.fromEntries(E2E_USERS.map((u) => [u.key, u]));
