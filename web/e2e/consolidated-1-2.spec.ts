import { expect, test, type Page } from '@playwright/test';
import { assertLocalEnv, loginAndWait, profileId, serviceClient, user } from './helpers';
import {
  RUN,
  accessToken,
  condominiumWithQr,
  createStaff,
  loginAs,
  rpcAs,
  submitManifestation,
} from './phase05helpers';

// Consolidated release (docs/BUSINESS_RULES.md BR-101..BR-105): compliments, forced completion,
// global name sync, permanent deletion of accounts and condominiums, environment edit form,
// QR folders collapsed, Settings switches. Only disposable data created by this file is deleted.

test.describe.configure({ mode: 'serial' });

async function confirm(page: Page, action: string, note?: string) {
  await page.getByTestId(`occ-action-${action}`).click();
  const dialog = page.getByTestId('occ-action-dialog');
  await expect(dialog).toBeVisible();
  if (note !== undefined) await dialog.locator('#occ-note').fill(note);
  await dialog.getByTestId('occ-action-confirm').click();
  await expect(dialog).toHaveCount(0);
}

async function occurrence(id: string) {
  const { data } = await serviceClient()
    .from('occurrences')
    .select('supervisor_status, coordinator_status, closed_at, assigned_to')
    .eq('id', id)
    .single();
  return data!;
}

async function events(id: string) {
  const { data } = await serviceClient()
    .from('occurrence_events')
    .select('event_type, flow, from_status, to_status, actor_id, actor_name, actor_role, note')
    .eq('occurrence_id', id)
    .order('id');
  return data!;
}

test('compliment: only Notificado → Ciente on both flows, then closed', async ({ page }) => {
  const { condo, token } = await condominiumWithQr('Elogio');
  const sup = await createStaff('elogio-sup', 'supervisor', 'assigned', [condo.id]);
  const coord = await createStaff('elogio-coord', 'coordinator', 'assigned', [condo.id]);
  const { occurrenceId } = await submitManifestation(token, {
    category: 'compliment',
    observation: 'Equipe muito atenciosa.',
  });

  // The backend refuses the ordinary flow for compliments.
  const supToken = await accessToken(sup.email);
  const assume = await rpcAs(supToken, 'occurrence_assume', { p_occurrence_id: occurrenceId });
  expect(assume.status).toBeGreaterThanOrEqual(400);

  await loginAs(page, sup);
  await page.goto(`/occurrences/${occurrenceId}`);
  await expect(page.getByTestId('occ-compliment-hint')).toBeVisible();
  for (const a of ['assume', 'start_execution', 'complete', 'force_complete'])
    await expect(page.getByTestId(`occ-action-${a}`)).toHaveCount(0);
  await expect(page.getByTestId('occ-flow-supervisor')).not.toContainText('EXECUÇÃO');
  await confirm(page, 'acknowledge');
  await expect(page.getByTestId('occ-flow-supervisor-current')).toHaveText('CIENTE');
  await expect(page.getByTestId('occ-assignee')).toContainText(sup.name);
  await expect(page.getByTestId('occ-action-acknowledge')).toHaveCount(0);

  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await loginAs(page, coord);
  await page.goto(`/occurrences/${occurrenceId}`);
  for (const a of ['monitor', 'validate', 'reopen', 'force_complete'])
    await expect(page.getByTestId(`occ-action-${a}`)).toHaveCount(0);
  await confirm(page, 'acknowledge');
  await expect(page.getByTestId('occ-closed-banner')).toBeVisible();

  const o = await occurrence(occurrenceId);
  expect(o.supervisor_status).toBe('acknowledged');
  expect(o.coordinator_status).toBe('acknowledged');
  expect(o.closed_at).not.toBeNull();
  const ev = await events(occurrenceId);
  // Exactly: created, two acknowledgements, closed. No artificial events.
  expect(ev.map((e) => `${e.event_type}:${e.flow ?? ''}:${e.to_status ?? ''}`)).toEqual([
    'created::',
    'supervisor_status:supervisor:acknowledged',
    'coordinator_status:coordinator:acknowledged',
    'closed::',
  ]);
  expect(ev[1]!.actor_id).toBe(sup.id);
  expect(ev[2]!.actor_id).toBe(coord.id);
});

test('forced completion: coordinator and ADM with justification; encarregado refused', async ({
  page,
}) => {
  const { condo, token } = await condominiumWithQr('Forcar');
  const sup = await createStaff('forcar-sup', 'supervisor', 'assigned', [condo.id]);
  const coord = await createStaff('forcar-coord', 'coordinator', 'assigned', [condo.id]);
  const a = await submitManifestation(token);
  const b = await submitManifestation(token);

  // Encarregado: no button and the RPC is refused.
  const supToken = await accessToken(sup.email);
  const refused = await rpcAs(supToken, 'occurrence_force_complete', {
    p_occurrence_id: a.occurrenceId,
    p_reason: 'tentativa',
  });
  expect(refused.status).toBe(403);
  await loginAs(page, sup);
  await page.goto(`/occurrences/${a.occurrenceId}`);
  await expect(page.getByTestId('occ-action-assume')).toBeVisible();
  await expect(page.getByTestId('occ-action-force_complete')).toHaveCount(0);

  // Coordinator: keeps the ordinary controls and gains "Forçar conclusão".
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await loginAs(page, coord);
  await page.goto(`/occurrences/${a.occurrenceId}`);
  await expect(page.getByTestId('occ-action-acknowledge')).toBeVisible();
  await page.getByTestId('occ-action-force_complete').click();
  const dialog = page.getByTestId('occ-action-dialog');
  await expect(dialog).toContainText('encerrada imediatamente');
  await dialog.getByTestId('occ-action-confirm').click();
  await expect(dialog.getByTestId('occ-action-error')).toHaveText(
    'Informe a justificativa da conclusão forçada.',
  );
  await dialog.locator('#occ-note').fill('Resolvido presencialmente pela coordenação.');
  await dialog.getByTestId('occ-action-confirm').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('occ-forced-banner')).toContainText(coord.name);
  await expect(page.getByTestId('occ-action-force_complete')).toHaveCount(0);
  await expect(page.getByTestId('occ-history')).toContainText(
    'Resolvido presencialmente pela coordenação.',
  );
  const oa = await occurrence(a.occurrenceId);
  expect([oa.supervisor_status, oa.coordinator_status]).toEqual([
    'completed',
    'completion_validated',
  ]);
  expect(oa.closed_at).not.toBeNull();
  const forced = (await events(a.occurrenceId)).find((e) => e.event_type === 'force_completed');
  expect(forced).toMatchObject({
    actor_id: coord.id,
    note: 'Resolvido presencialmente pela coordenação.',
  });

  // ADM: no ordinary status controls, only observation and "Forçar conclusão".
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  await loginAndWait(page, 'admin');
  await page.goto(`/occurrences/${b.occurrenceId}`);
  for (const x of ['assume', 'acknowledge', 'monitor', 'validate', 'reopen'])
    await expect(page.getByTestId(`occ-action-${x}`)).toHaveCount(0);
  await confirm(page, 'force_complete', 'Encerrada pela administração.');
  await expect(page.getByTestId('occ-closed-banner')).toBeVisible();
  const adminId = await profileId(user('admin').email);
  const forcedB = (await events(b.occurrenceId)).find((e) => e.event_type === 'force_completed');
  expect(forcedB?.actor_id).toBe(adminId);
  expect((await occurrence(b.occurrenceId)).closed_at).not.toBeNull();
});

test('name sync: a rename shows everywhere by the stable user id', async ({ page }) => {
  const { condo, token } = await condominiumWithQr('Nomes');
  const coord = await createStaff('nomes-coord', 'coordinator', 'assigned', [condo.id]);
  const { occurrenceId } = await submitManifestation(token);
  const coordToken = await accessToken(coord.email);
  expect(
    (await rpcAs(coordToken, 'occurrence_acknowledge', { p_occurrence_id: occurrenceId })).status,
  ).toBeLessThan(300);

  const renamed = `Ronaldo ${RUN}`;
  await loginAndWait(page, 'admin');
  await page.goto(`/admin/team/${coord.id}`);
  await page.locator('#staff-name').fill(renamed);
  await page.getByRole('button', { name: 'Salvar', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(renamed);

  // History (stored copy kept in sync) and team list.
  const ev = await events(occurrenceId);
  expect(ev.filter((e) => e.actor_id === coord.id).every((e) => e.actor_name === renamed)).toBe(
    true,
  );
  await page.goto(`/occurrences/${occurrenceId}`);
  await expect(page.getByTestId('occ-history')).toContainText(renamed);
  await expect(page.getByTestId('occ-history')).not.toContainText(coord.name);
  await page.goto('/admin/team');
  await expect(page.getByText(renamed)).toBeVisible();
  // Supervision dashboard: performance by coordination.
  await page.goto('/admin/dashboard');
  await expect(page.getByTestId('dash-coordinator-table')).toContainText(renamed);
  await expect(page.getByTestId('dash-coordinator-table')).not.toContainText(coord.name);
});

test('permanent account deletion: two-step typed confirmation, history anonymised', async ({
  page,
}) => {
  const { condo, token } = await condominiumWithQr('ExcluirConta');
  const doomed = await createStaff('excluir-sup', 'supervisor', 'assigned', [condo.id]);
  const keeper = await createStaff('manter-coord', 'coordinator', 'assigned', [condo.id]);
  const { occurrenceId } = await submitManifestation(token);
  const dt = await accessToken(doomed.email);
  expect(
    (await rpcAs(dt, 'occurrence_assume', { p_occurrence_id: occurrenceId })).status,
  ).toBeLessThan(300);
  const kt = await accessToken(keeper.email);
  expect(
    (await rpcAs(kt, 'occurrence_acknowledge', { p_occurrence_id: occurrenceId })).status,
  ).toBeLessThan(300);

  await loginAndWait(page, 'admin');
  // Own account: the action is disabled (and refused by the backend).
  await page.goto(`/admin/team/${await profileId(user('admin').email)}`);
  await expect(page.getByTestId('delete-account')).toBeDisabled();

  await page.goto(`/admin/team/${doomed.id}`);
  // Deactivation stays available and separate.
  await expect(page.getByRole('button', { name: 'Desativar', exact: true })).toBeVisible();
  await page.getByTestId('delete-account').click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog.getByTestId('delete-step-1')).toContainText('permanente');
  await expect(dialog.getByTestId('delete-step-1')).toContainText('Backups anteriores');
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await expect(dialog.getByTestId('delete-step-2')).toContainText(doomed.name);
  const go = dialog.getByRole('button', { name: 'Excluir definitivamente' });
  await expect(go).toBeDisabled();
  await dialog.locator('#delete-confirm-name').fill('nome errado');
  await expect(go).toBeDisabled();
  await dialog.locator('#delete-confirm-name').fill(doomed.name);
  await go.click();
  await expect(page).toHaveURL(/\/admin\/team$/);
  await expect(
    page.getByText(`A conta de ${doomed.name} foi excluída permanentemente.`),
  ).toBeVisible();
  await expect(page.getByText(doomed.username)).toHaveCount(0);

  const svc = serviceClient();
  expect((await svc.from('profiles').select('id').eq('id', doomed.id)).data).toEqual([]);
  expect((await svc.auth.admin.getUserById(doomed.id)).data.user).toBeNull();
  expect(
    (await svc.from('user_condominiums').select('user_id').eq('user_id', doomed.id)).data,
  ).toEqual([]);
  const ev = await events(occurrenceId);
  expect(ev.some((e) => e.actor_id === doomed.id || e.actor_name === doomed.name)).toBe(false);
  expect(ev.filter((e) => e.actor_role === 'supervisor' && e.actor_id === null)).toHaveLength(1);
  // The other user's records are untouched.
  expect(ev.find((e) => e.actor_id === keeper.id)?.actor_name).toBe(keeper.name);
  expect((await occurrence(occurrenceId)).assigned_to).toBeNull();
  await page.goto(`/occurrences/${occurrenceId}`);
  await expect(page.getByTestId('occ-history')).toContainText('Conta excluída');
});

test('permanent condominium deletion: exclusive data and files removed, others intact', async ({
  page,
}) => {
  const doomed = await condominiumWithQr('ExcluirCondo');
  const other = await condominiumWithQr('Preservado');
  const staff = await createStaff('condo-coord', 'coordinator', 'assigned', [
    doomed.condo.id,
    other.condo.id,
  ]);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const { occurrenceId } = await submitManifestation(doomed.token, {
    files: [{ kind: 'photo', mime: 'image/png', name: 'a.png', bytes: png }],
  });
  const kept = await submitManifestation(other.token);
  const svc = serviceClient();
  const { data: files } = await svc
    .from('manifestation_attachments')
    .select('storage_path')
    .eq('condominium_id', doomed.condo.id);
  expect(files!.length).toBe(1);
  const path = files![0]!.storage_path as string;
  expect((await svc.storage.from('manifestation-attachments').download(path)).error).toBeNull();

  await loginAndWait(page, 'admin');
  await page.goto(`/admin/condominiums/${doomed.condo.id}`);
  // Deactivation stays available and separate.
  await expect(page.getByRole('button', { name: 'Desativar', exact: true })).toBeVisible();
  await page.getByTestId('delete-condominium').click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog.getByTestId('delete-step-1')).toContainText('QR Codes');
  await dialog.getByRole('button', { name: 'Continuar' }).click();
  await dialog.locator('#delete-confirm-name').fill(doomed.condo.name.toUpperCase());
  await dialog.getByRole('button', { name: 'Excluir definitivamente' }).click();
  await expect(page).toHaveURL(/\/admin\/condominiums$/);
  await expect(
    page.getByText(`O condomínio ${doomed.condo.name} foi excluído permanentemente.`),
  ).toBeVisible();

  const id = doomed.condo.id;
  for (const [table, col] of [
    ['condominiums', 'id'],
    ['condominium_levels', 'condominium_id'],
    ['environments', 'condominium_id'],
    ['qr_codes', 'condominium_id'],
    ['occurrences', 'condominium_id'],
    ['user_condominiums', 'condominium_id'],
  ] as const) {
    const { data, error } = await svc.from(table).select(col).eq(col, id);
    expect(error, table).toBeNull();
    expect(data, table).toEqual([]);
  }
  expect(
    (await svc.from('occurrence_events').select('id').eq('occurrence_id', occurrenceId)).data,
  ).toEqual([]);
  expect((await svc.storage.from('manifestation-attachments').download(path)).error).not.toBeNull();
  // The public link no longer works.
  const res = await fetch(`${assertLocalEnv().url}/functions/v1/public-form`, {
    method: 'POST',
    headers: { apikey: assertLocalEnv().publishable!, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'upload',
      token: doomed.token,
      kind: 'photo',
      mime: 'image/png',
      size: 10,
      name: 'x.png',
    }),
  });
  expect(res.status).not.toBe(200);
  // Other condominium, its occurrence and the shared account are intact.
  expect((await svc.from('condominiums').select('id').eq('id', other.condo.id)).data).toHaveLength(
    1,
  );
  expect(
    (await svc.from('occurrences').select('id').eq('id', kept.occurrenceId)).data,
  ).toHaveLength(1);
  expect((await svc.from('profiles').select('id').eq('id', staff.id)).data).toHaveLength(1);
  expect(
    (await svc.from('user_condominiums').select('condominium_id').eq('user_id', staff.id)).data,
  ).toEqual([{ condominium_id: other.condo.id }]);
});

test('environment edit form: only name and location, parent unchanged', async ({ page }) => {
  const { condo, envId } = await condominiumWithQr('EditarAmb');
  const svc = serviceClient();
  const before = (await svc.from('environments').select('level_id').eq('id', envId).single()).data!;
  await loginAndWait(page, 'admin');
  await page.goto(`/admin/condominiums/${condo.id}`);
  await page.getByRole('button', { name: 'Editar TÉRREO → Hall de entrada' }).click();
  const dialog = page.getByTestId('environment-dialog');
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.getByText('Nível pai')).toHaveCount(0);
  await expect(dialog.locator('#environment-name')).toHaveValue('Hall de entrada');
  await dialog.locator('#environment-name').fill('Hall principal');
  await dialog.locator('#environment-location').fill('Ao lado da portaria');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);
  const after = (
    await svc.from('environments').select('name, location, level_id').eq('id', envId).single()
  ).data!;
  expect(after).toEqual({
    name: 'Hall principal',
    location: 'Ao lado da portaria',
    level_id: before.level_id,
  });
});

test('Settings: larger cards and centred, balanced switches', async ({ page }) => {
  await loginAndWait(page, 'admin');
  await page.goto('/admin/settings');
  const sw = page.getByTestId('setting-dark-mode');
  const row = page.locator('.setting').first();
  const s = (await sw.boundingBox())!;
  const r = (await row.boundingBox())!;
  expect(s.width).toBeGreaterThanOrEqual(46);
  expect(s.height).toBeGreaterThanOrEqual(26);
  expect(r.height).toBeGreaterThanOrEqual(72);
  // Switch vertically centred in its row (±2 px).
  expect(Math.abs(s.y + s.height / 2 - (r.y + r.height / 2))).toBeLessThanOrEqual(2);
  // Thumb centred inside the track.
  // Real inner padding (an undefined spacing token once made it 0 px).
  const pad = await page
    .locator('.settings-card')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  expect(pad).toBeGreaterThanOrEqual(20);
  const t = (await sw.locator('.switch__thumb').boundingBox())!;
  expect(Math.abs(t.y + t.height / 2 - (s.y + s.height / 2))).toBeLessThanOrEqual(1);
});
