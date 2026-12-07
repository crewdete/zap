/**
 * LOCAL DEVELOPMENT ONLY — creates the test users used by the E2E suite and screenshots.
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=<local secret> node e2e/seed-local.mjs
 *
 * The secret key is read from the environment and never written anywhere. The script refuses
 * to run against anything but a localhost Supabase stack, so it cannot touch a hosted project.
 * Re-runnable: existing users are reset to the fixture state.
 */
import { createClient } from '@supabase/supabase-js';
import { E2E_CONDOMINIUMS, E2E_PASSWORD, E2E_USERS } from './fixtures.mjs';

const url = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const secret = process.env.SUPABASE_SECRET_KEY;
const host = new URL(url).hostname;
if (!['127.0.0.1', 'localhost'].includes(host)) {
  console.error(`Refusing to seed non-local Supabase at ${url}.`);
  process.exit(1);
}
if (!secret) {
  console.error('SUPABASE_SECRET_KEY is required (npx supabase status -o env).');
  process.exit(1);
}

const admin = createClient(url, secret, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function findUserByEmail(email) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function upsertAuthUser(email) {
  const existing = await findUserByEmail(email);
  if (existing) {
    const { error } = await admin.auth.admin.updateUserById(existing.id, {
      password: E2E_PASSWORD,
      ban_duration: 'none',
    });
    if (error) throw error;
    return existing.id;
  }
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: E2E_PASSWORD,
    email_confirm: true,
  });
  if (error) throw error;
  return data.user.id;
}

const condoIds = {};
for (const c of E2E_CONDOMINIUMS) {
  const { data: found } = await admin
    .from('condominiums')
    .select('id')
    .eq('name', c.name)
    .maybeSingle();
  if (found) condoIds[c.key] = found.id;
  else {
    const { data, error } = await admin
      .from('condominiums')
      .insert({ name: c.name, address: c.address })
      .select('id')
      .single();
    if (error) throw error;
    condoIds[c.key] = data.id;
  }
}

for (const u of E2E_USERS) {
  const id = await upsertAuthUser(u.email);
  const target = {
    id,
    full_name: u.fullName,
    username: u.username,
    email: u.email,
    role: u.role,
    condominium_scope: u.scope,
    is_active: u.active,
    deactivated_at: u.active ? null : new Date().toISOString(),
    suspended_at: null,
    suspension_reason: null,
    preferred_locale: 'pt-BR',
  };
  // An active staff member with individual condominiums must always hold at least one
  // (BR-56), and scope "all" (TODOS) can never hold assignments (BR-62); both are checked
  // at commit. Write such profiles first as inactive, sync the assignments, then activate.
  const needsAssignments = u.active && u.scope === 'assigned';
  const first = needsAssignments
    ? { ...target, is_active: false, deactivated_at: new Date().toISOString() }
    : target;
  const { error } = await admin.from('profiles').upsert(first, { onConflict: 'id' });
  if (error) throw error;

  const wanted = u.condominiums.map((key) => condoIds[key]);
  for (const condominiumId of wanted) {
    const { error: e } = await admin
      .from('user_condominiums')
      .upsert(
        { user_id: id, condominium_id: condominiumId },
        { onConflict: 'user_id,condominium_id' },
      );
    if (e) throw e;
  }
  const { data: existing } = await admin
    .from('user_condominiums')
    .select('condominium_id')
    .eq('user_id', id);
  for (const row of existing ?? []) {
    if (!wanted.includes(row.condominium_id)) {
      await admin
        .from('user_condominiums')
        .delete()
        .eq('user_id', id)
        .eq('condominium_id', row.condominium_id);
    }
  }
  if (needsAssignments) {
    const { error: e } = await admin
      .from('profiles')
      .update({ is_active: true, deactivated_at: null })
      .eq('id', id);
    if (e) throw e;
  }
  console.log(`seeded ${u.role.padEnd(11)} ${u.username}`);
}
