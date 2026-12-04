/**
 * Local E2E fixtures. These accounts exist only in the local Supabase stack created by
 * `npx supabase start` and are re-created by `npm run e2e:seed`. Never use them elsewhere.
 */
export const E2E_PASSWORD = 'Local-Test-Passw0rd';

export const E2E_CONDOMINIUMS = [
  { key: 'aurora', name: 'Condomínio Teste Aurora', address: 'Rua de Teste, 100' },
  { key: 'jardins', name: 'Condomínio Teste Jardins', address: 'Rua de Teste, 200' },
  { key: 'mirante', name: 'Condomínio Teste Mirante', address: 'Rua de Teste, 300' },
];

export const E2E_USERS = [
  {
    key: 'admin',
    email: 'admin@zap.test',
    fullName: 'Ana Administradora',
    role: 'admin',
    scope: 'all',
    active: true,
    condominiums: [],
  },
  {
    key: 'generalCoordinator',
    email: 'coord.geral@zap.test',
    fullName: 'Carlos Coordenador',
    role: 'coordinator',
    scope: 'all',
    active: true,
    condominiums: [],
  },
  {
    key: 'assignedCoordinator',
    email: 'coord.atribuido@zap.test',
    fullName: 'Clara Coordenadora',
    role: 'coordinator',
    scope: 'assigned',
    active: true,
    condominiums: ['jardins'],
  },
  {
    key: 'supervisor',
    email: 'encarregado@zap.test',
    fullName: 'Eduardo Encarregado',
    role: 'supervisor',
    scope: 'assigned',
    active: true,
    condominiums: ['aurora'],
  },
  {
    key: 'deactivated',
    email: 'desativado@zap.test',
    fullName: 'Diego Desativado',
    role: 'supervisor',
    scope: 'assigned',
    active: false,
    condominiums: ['aurora'],
  },
  {
    key: 'recovery',
    email: 'recuperacao@zap.test',
    fullName: 'Rita Recuperação',
    role: 'supervisor',
    scope: 'assigned',
    active: true,
    condominiums: ['mirante'],
  },
];

export const userByKey = Object.fromEntries(E2E_USERS.map((u) => [u.key, u]));
