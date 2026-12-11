import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { assertLocalEnv, localSql, serviceClient } from './helpers';
import {
  accessToken,
  condominiumWithQr,
  createStaff,
  loginAs,
  rpcAs,
  submitManifestation,
  type Staff,
} from './phase05helpers';

/**
 * 1.5.0 (LOCAL stack only; every run creates its own data):
 *  1. a new environment is created with its QR Code by default ("Sim" pre-selected);
 *  2. the default environment names follow a moved floor in the editor preview, before saving;
 *  3. existing QR Codes never change: stored id, token, condominium, environment, state, the
 *     public URL and what the token resolves to are compared before and after every
 *     structural change;
 *  4. the Ocorrências sidebar item shows the unread indicator of Elogios e Sugestões.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const svc = () => serviceClient();
let admin: Staff;

test.beforeAll(async () => {
  admin = await createStaff('r15-adm', 'admin', 'all', []);
});

/** A condominium with the given levels (top of the building first) plus the fixture's QR. */
async function tower(suffix: string, levels: Record<string, unknown>[]) {
  const q = await condominiumWithQr(suffix);
  const { data: ground } = await svc()
    .from('condominium_levels')
    .select('id')
    .eq('condominium_id', q.condo.id)
    .eq('kind', 'ground')
    .single();
  const res = await rpcAs(await accessToken(admin.email), 'admin_save_condominium_layout', {
    p_condominium_id: q.condo.id,
    p_levels: levels.map((l) => (l.kind === 'ground' ? { id: ground!.id, kind: 'ground' } : l)),
    p_layout: [...new Set([...levels.map((l) => l.kind as string), 'floor', 'garage', 'leisure'])],
    p_expected_version: 1,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return q;
}

async function openStructure(page: Page, condominiumId: string) {
  await page.goto(`/admin/condominiums/${condominiumId}`);
  const editor = page.getByTestId('structure-panel').getByTestId('structure-editor');
  await expect(editor.getByTestId('structure-card').first()).toBeVisible();
  return editor;
}

const item = (scope: Locator, label: string) =>
  scope.locator(`[data-testid="structure-item"][data-label="${label}"]`);
const cardLabels = (scope: Locator) =>
  scope
    .getByTestId('structure-card')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-label')));
/** Names shown under a level card: [shown, saved] for each child. */
const childNames = (scope: Locator, label: string) =>
  item(scope, label)
    .getByTestId('structure-child')
    .evaluateAll((els) =>
      els.map((e) => [e.getAttribute('data-name'), e.getAttribute('data-saved-name')]),
    );

async function envName(id: string) {
  const { data } = await svc().from('environments').select('name').eq('id', id).single();
  return data!.name as string;
}

async function defaultEnvOf(condominiumId: string, name: string) {
  const { data } = await svc()
    .from('environments')
    .select('id')
    .eq('condominium_id', condominiumId)
    .eq('is_default', true)
    .eq('name', name)
    .single();
  return data!.id as string;
}

async function save(page: Page) {
  await page.getByTestId('structure-save').click();
  await expect(page.getByTestId('structure-savebar')).toHaveCount(0);
}

// ------------------------------------------------------------------ 1. default "Sim"

test('new environment: "Sim" is pre-selected and creates one QR Code; "Não" creates none', async ({
  page,
}) => {
  const t = await tower('R15 QR padrão', [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { kind: 'ground' },
  ]);
  const qrs = async () => {
    const { data } = await svc()
      .from('qr_codes')
      .select('id, environment_id, is_active')
      .eq('condominium_id', t.condo.id);
    return data!;
  };
  const before = await qrs();
  await loginAs(page, admin);
  const editor = await openStructure(page, t.condo.id);
  const dialog = page.getByTestId('new-environment-dialog');

  // Opened: "Sim" is already selected.
  await item(editor, '1º ANDAR').getByTestId('structure-add-child').click();
  await expect(dialog.getByRole('radio', { name: 'Sim' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Não' })).not.toBeChecked();
  await dialog.locator('#environment-name').fill('Sala Sim');
  await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('structure-notice')).toContainText(
    'Ambiente Sala Sim criado com o QR Code.',
  );

  // Explicit "Não": the environment without a QR Code.
  await item(editor, '2º ANDAR').getByTestId('structure-add-child').click();
  await expect(dialog.getByRole('radio', { name: 'Sim' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Não' }).check();
  await expect(dialog.getByRole('radio', { name: 'Sim' })).not.toBeChecked();
  await dialog.locator('#environment-name').fill('Sala Não');
  await dialog.getByRole('button', { name: 'Criar ambiente' }).click();
  await expect(dialog).toHaveCount(0);

  const { data: envs } = await svc()
    .from('environments')
    .select('id, name')
    .eq('condominium_id', t.condo.id)
    .in('name', ['Sala Sim', 'Sala Não']);
  const id = (n: string) => envs!.find((e) => e.name === n)!.id as string;
  const after = await qrs();
  expect(after.filter((q) => q.environment_id === id('Sala Sim'))).toHaveLength(1);
  expect(after.filter((q) => q.environment_id === id('Sala Não'))).toHaveLength(0);
  expect(after).toHaveLength(before.length + 1);
  // The QR Codes that existed are the same rows; never more than one active per environment.
  expect(after.filter((q) => before.some((b) => b.id === q.id))).toHaveLength(before.length);
  const active = after.filter((q) => q.is_active).map((q) => q.environment_id);
  expect(new Set(active).size).toBe(active.length);
  await expect(
    item(editor, '1º ANDAR').locator('[data-testid="structure-child"][data-name="Sala Sim"]'),
  ).toContainText('1 QR Code(s)');
  await expect(
    item(editor, '2º ANDAR').locator('[data-testid="structure-child"][data-name="Sala Não"]'),
  ).toContainText('0 QR Code(s)');
});

// ------------------------------------------------------------- 2. live name preview

test('preview: a moved floor shows its new default environment name before saving', async ({
  page,
}) => {
  const t = await tower('R15 Prévia', [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { kind: 'ground' },
    { id: null, kind: 'garage' },
  ]);
  const a3 = await defaultEnvOf(t.condo.id, 'Andar 3');
  const a2 = await defaultEnvOf(t.condo.id, 'Andar 2');
  const a1 = await defaultEnvOf(t.condo.id, 'Andar 1');
  // A custom name (a user rename) never follows the numbers.
  await svc().from('environments').update({ name: 'Recepção' }).eq('id', a1);

  await loginAs(page, admin);
  const editor = await openStructure(page, t.condo.id);
  expect(await childNames(editor, '3º ANDAR')).toEqual([['Andar 3', 'Andar 3']]);

  // The third floor moves into the second position.
  await item(editor, '3º ANDAR').getByTestId('structure-grip').focus();
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => cardLabels(editor))
    .toEqual(['3º ANDAR', '2º ANDAR', '1º ANDAR', 'TÉRREO', 'GARAGEM -1']);
  // At once, before saving: the moved floor (now 2º) previews "Andar 2", the other "Andar 3".
  expect(await childNames(editor, '2º ANDAR')).toEqual([['Andar 2', 'Andar 3']]);
  expect(await childNames(editor, '3º ANDAR')).toEqual([['Andar 3', 'Andar 2']]);
  expect(await childNames(editor, '1º ANDAR')).toEqual([['Recepção', 'Recepção']]);
  await expect(item(editor, '2º ANDAR').locator('.structure__child-name')).toHaveText('Andar 2');
  // Nothing saved yet.
  expect([await envName(a3), await envName(a2)]).toEqual(['Andar 3', 'Andar 2']);

  // Saving persists exactly the previewed names.
  await save(page);
  expect([await envName(a3), await envName(a2), await envName(a1)]).toEqual([
    'Andar 2',
    'Andar 3',
    'Recepção',
  ]);
  const reloaded = await openStructure(page, t.condo.id);
  expect(await childNames(reloaded, '2º ANDAR')).toEqual([['Andar 2', 'Andar 2']]);
  expect(await childNames(reloaded, '3º ANDAR')).toEqual([['Andar 3', 'Andar 3']]);

  // Floors moved below TÉRREO: basement names in the preview, then saved as shown.
  await reloaded.getByTestId('structure-section-floors').getByTestId('section-grip').focus();
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => cardLabels(reloaded))
    .toEqual(['TÉRREO', '1º SUBSOLO', '2º SUBSOLO', '3º SUBSOLO', 'GARAGEM -1']);
  expect(await childNames(reloaded, '1º SUBSOLO')).toEqual([['Subsolo 1', 'Andar 3']]);
  expect(await childNames(reloaded, '2º SUBSOLO')).toEqual([['Subsolo 2', 'Andar 2']]);
  expect(await childNames(reloaded, '3º SUBSOLO')).toEqual([['Recepção', 'Recepção']]);
  // The garage's default (TÉRREO unchanged, garage number unchanged) keeps its name.
  expect(await childNames(reloaded, 'GARAGEM -1')).toEqual([
    ['Estacionamento G1', 'Estacionamento G1'],
  ]);
  await save(page);
  // a2 sits on the top floor card (now 1º SUBSOLO), a3 on the next one (2º SUBSOLO).
  expect([await envName(a2), await envName(a3), await envName(a1)]).toEqual([
    'Subsolo 1',
    'Subsolo 2',
    'Recepção',
  ]);
});

// ------------------------------------------------------------ 3. QR Codes never change

interface QrState {
  id: string;
  token: string;
  condo: string;
  env: string;
  active: boolean;
  created: string;
  resolves: string | null;
}

/** Stored identity of every QR Code of the condominium + what its token resolves to. */
function qrState(condominiumId: string): QrState[] {
  const out = localSql(
    `select coalesce(json_agg(json_build_object(
       'id', q.id, 'token', q.public_token, 'condo', q.condominium_id, 'env', q.environment_id,
       'active', q.is_active, 'created', q.created_at,
       'resolves', (select r.environment_id from private.public_qr(q.public_token) r)) order by q.id), '[]')
     from public.qr_codes q where q.condominium_id = '${condominiumId}'
       and q.scope = 'environment'`, // the Master QR Code (1.6.0): release-1-6 / pgTAP 16
  );
  return JSON.parse(out) as QrState[];
}

/** The public form as the resident's phone opens it from the token. */
async function resolve(token: string) {
  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/functions/v1/public-form?token=${encodeURIComponent(token)}`, {
    headers: { apikey: publishable! },
  });
  return {
    status: res.status,
    body: (await res.json()) as { form?: { condominium: string; environment: string } },
  };
}

/** Public URL shown (and encoded) by the QR Code's page. */
async function shownUrl(page: Page, id: string) {
  await page.goto(`/admin/qr-codes/${id}`);
  const url = page.getByTestId('qr-url');
  await expect(url).toBeVisible();
  return (await url.textContent())!.trim();
}

test('existing QR Codes keep id, token, URL and destination through every structural change', async ({
  page,
}) => {
  const t = await tower('R15 QR imutável', [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { kind: 'ground' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'leisure', name: 'PISCINA' },
  ]);
  const before = qrState(t.condo.id);
  expect(before).toHaveLength(7); // 6 level defaults + the fixture's Hall de entrada
  for (const q of before) expect(q.resolves, q.id).toBe(q.env);
  await loginAs(page, admin);
  const urls = new Map<string, string>();
  for (const q of before) {
    const u = await shownUrl(page, q.id);
    expect(u).toBe(`http://127.0.0.1:3000/q/${q.token}`);
    urls.set(q.id, u);
  }
  const formBefore = new Map<string, string>();
  for (const q of before) {
    const r = await resolve(q.token);
    expect(r.status).toBe(200);
    formBefore.set(q.token, r.body.form!.environment);
  }
  const check = async (step: string) =>
    expect(
      qrState(t.condo.id).filter((q) => urls.has(q.id)),
      step,
    ).toEqual(before);

  const editor = await openStructure(page, t.condo.id);
  // 1. A floor moved (3º → 2º position).
  await item(editor, '3º ANDAR').getByTestId('structure-grip').focus();
  await page.keyboard.press('ArrowDown');
  await save(page);
  await check('floor moved');
  // 2. Floors moved below TÉRREO, then back above it.
  await editor.getByTestId('structure-section-floors').getByTestId('section-grip').focus();
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => cardLabels(editor))
    .toEqual(['TÉRREO', '1º SUBSOLO', '2º SUBSOLO', '3º SUBSOLO', 'GARAGEM -1', 'PISCINA']);
  await save(page);
  await check('floors below TÉRREO');
  await editor.getByTestId('structure-section-floors').getByTestId('section-grip').focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => cardLabels(editor)).toContain('3º ANDAR');
  await save(page);
  await check('floors back above TÉRREO');
  // 3/4. A default environment renamed by the user (displayed name changes).
  const env1 = await defaultEnvOf(t.condo.id, 'Andar 1');
  await item(editor, '1º ANDAR').getByRole('button', { name: 'Editar 1º ANDAR → Andar 1' }).click();
  const edit = page.getByTestId('environment-dialog');
  await edit.locator('#environment-name').fill('Hall Social');
  await edit.getByRole('button', { name: 'Salvar' }).click();
  await expect(edit).toHaveCount(0);
  expect(await envName(env1)).toBe('Hall Social');
  await check('default environment renamed');
  // 5. Environments reordered under TÉRREO and QR folders reorganized on the QR page.
  const order = await childNames(editor, 'TÉRREO');
  expect(order).toHaveLength(2);
  await item(editor, 'TÉRREO')
    .getByRole('button', { name: `Mover TÉRREO → ${order[1]![0]} para cima` })
    .click();
  await expect.poll(() => childNames(editor, 'TÉRREO')).toEqual([order[1], order[0]]);
  await page.goto(`/admin/qr-codes/c/${t.condo.id}`);
  await page.getByTestId('qr-toggle-all').click();
  await page.getByTestId('qr-toggle-all').click();
  await page.getByRole('searchbox').fill('Hall');
  await check('environments reordered, QR folders reorganized');
  // 6. New environment with the default "Sim" (a new QR Code; the others untouched).
  const ed2 = await openStructure(page, t.condo.id);
  await item(ed2, '2º ANDAR').getByTestId('structure-add-child').click();
  await page.locator('#environment-name').fill('Academia');
  await page.getByRole('button', { name: 'Criar ambiente' }).click();
  await expect(page.getByTestId('new-environment-dialog')).toHaveCount(0);
  await check('new environment created');
  expect(qrState(t.condo.id)).toHaveLength(8);

  // 7. Every original QR Code still resolves to its original environment, at the same URL.
  for (const q of before) {
    expect(await shownUrl(page, q.id)).toBe(urls.get(q.id));
    const r = await resolve(q.token);
    expect(r.status).toBe(200);
    expect(r.body.form!.condominium).toBe(t.condo.name);
    expect(r.body.form!.environment).toBe(await envName(q.env));
  }
  // The renamed environment's QR Code opens it under its new name.
  const renamed = before.find((q) => q.env === env1)!;
  expect(formBefore.get(renamed.token)).toBe('Andar 1');
  expect((await resolve(renamed.token)).body.form!.environment).toBe('Hall Social');
});

// ------------------------------------------------------ 4. Ocorrências sidebar indicator

async function pageFor(browser: Browser, staff: Staff) {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await loginAs(page, staff);
  return page;
}

const navLink = (page: Page, label: string) =>
  page.locator('#sidebar a.nav-item').filter({ hasText: label });

test('sidebar: Ocorrências shows the unread indicator, per user, in real time', async ({
  browser,
}) => {
  const a = await condominiumWithQr('R15 Lateral A');
  const b = await condominiumWithQr('R15 Lateral B');
  const adm = await createStaff('r15-side-adm', 'admin', 'all', []);
  const coordA = await createStaff('r15-side-coord', 'coordinator', 'assigned', [a.condo.id]);
  const supA = await createStaff('r15-side-supa', 'supervisor', 'assigned', [a.condo.id]);
  const supB = await createStaff('r15-side-supb', 'supervisor', 'assigned', [b.condo.id]);

  const pAdm = await pageFor(browser, adm);
  const pCoord = await pageFor(browser, coordA);
  const occ = (p: Page) => navLink(p, 'Ocorrências');
  const badge = (p: Page) => p.getByTestId('nav-occurrences-unread');
  await expect(badge(pAdm)).toHaveCount(0);
  await expect(occ(pAdm)).not.toHaveAttribute('data-unread', 'true');

  // A new occurrence arrives: indicator + counter, without reloading the page.
  const r1 = await submitManifestation(a.token, { category: 'cleaning_reinforcement' });
  await expect(badge(pAdm)).toHaveText('1');
  await expect(badge(pCoord)).toHaveText('1');
  await expect(occ(pAdm)).toHaveAttribute('data-unread', 'true');
  await expect(badge(pAdm)).toHaveAttribute(
    'aria-label',
    '1 ocorrência(s) com novidades não lidas',
  );

  // Same look as Elogios e Sugestões: same counter and the same vertical orange bar.
  await submitManifestation(a.token, { category: 'compliment', observation: 'Ótimo.' });
  const fb = pAdm.getByTestId('nav-feedback-unread');
  await expect(fb).toHaveText('1');
  const style = (l: Locator) =>
    l.evaluate((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return [s.backgroundColor, s.color, s.fontSize, s.fontWeight, s.borderRadius, r.height];
    });
  expect(await style(badge(pAdm))).toEqual(await style(fb));
  const bar = (l: Locator) => l.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(await bar(occ(pAdm))).toBe(await bar(navLink(pAdm, 'Elogios e Sugestões')));
  expect(await bar(occ(pAdm))).toMatch(/inset/);
  const x = async (l: Locator) => (await l.boundingBox())!.x;
  expect(Math.abs((await x(badge(pAdm))) - (await x(fb)))).toBeLessThan(1);

  // An Encarregado of another condominium sees nothing.
  const pB = await pageFor(browser, supB);
  await expect(navLink(pB, 'Ocorrências')).toBeVisible();
  await expect(badge(pB)).toHaveCount(0);
  await pB.context().close();

  // A second occurrence: 2. A workflow update of the first is counted once per occurrence.
  const r2 = await submitManifestation(a.token, { category: 'caretaking_attention' });
  await expect(badge(pAdm)).toHaveText('2');
  await expect(badge(pCoord)).toHaveText('2');
  const assume = await rpcAs(await accessToken(supA.email), 'occurrence_assume', {
    p_occurrence_id: r1.occurrenceId,
  });
  expect(assume.status, JSON.stringify(assume.body)).toBeLessThan(300);
  await expect
    .poll(async () => {
      const { count } = await svc()
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', coordA.id)
        .not('occurrence_id', 'is', null)
        .is('read_at', null);
      return count;
    })
    .toBe(3);
  await expect(badge(pCoord)).toHaveText('2');

  // Opening an occurrence marks its notifications read for that user only.
  const statusOf = async (id: string) => {
    const { data } = await svc()
      .from('occurrences')
      .select('supervisor_status, coordinator_status, assigned_to, closed_at')
      .eq('id', id)
      .single();
    return data;
  };
  const s1 = await statusOf(r1.occurrenceId);
  await pAdm.goto(`/admin/occurrences/${r1.occurrenceId}`);
  await expect(badge(pAdm)).toHaveText('1');
  await expect(badge(pCoord)).toHaveText('2');
  expect(await statusOf(r1.occurrenceId)).toEqual(s1); // viewing changes no workflow state
  await pAdm.goto(`/admin/occurrences/${r2.occurrenceId}`);
  await expect(badge(pAdm)).toHaveCount(0);
  await expect(occ(pAdm)).not.toHaveAttribute('data-unread', 'true');
  await expect(badge(pCoord)).toHaveText('2');
  await pCoord.goto(`/app/occurrences/${r2.occurrenceId}`);
  await expect(badge(pCoord)).toHaveText('1');

  // No duplicate notifications: one "created" per recipient and occurrence.
  for (const r of [r1, r2]) {
    const { data } = await svc()
      .from('notifications')
      .select('recipient_id')
      .eq('occurrence_id', r.occurrenceId)
      .eq('type', 'created');
    const ids = data!.map((n) => n.recipient_id as string);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining([adm.id, coordA.id, supA.id]));
    expect(ids).not.toContain(supB.id);
  }
  await pAdm.context().close();
  await pCoord.context().close();
});
