import { expect, test, type Locator, type Page } from '@playwright/test';
import { restAs, serviceClient } from './helpers';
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
 * 1.4.0 consolidated update (LOCAL stack only; every run creates its own data):
 * floor numbering relative to TÉRREO, translucent drag for every draggable category,
 * QR Codes in two levels, "Elogios e Sugestões" (filters, sorting, read state, notifications),
 * occurrence sorting, and the ADM-only system logs.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const svc = () => serviceClient();

type Condo = Awaited<ReturnType<typeof condominiumWithQr>>;
type Sub = Awaited<ReturnType<typeof submitManifestation>>;

let w: {
  a: Condo;
  b: Condo;
  admin: Staff;
  coord: Staff;
  supA: Staff;
  supB: Staff;
  c1: Sub;
  s1: Sub;
  c2: Sub;
  sB: Sub;
  r1: Sub;
  r2: Sub;
};

test.beforeAll(async () => {
  const a = await condominiumWithQr('Consol A');
  const b = await condominiumWithQr('Consol B');
  w = {
    a,
    b,
    admin: await createStaff('c14-adm', 'admin', 'all', []),
    coord: await createStaff('c14-coord', 'coordinator', 'all', []),
    supA: await createStaff('c14-supa', 'supervisor', 'assigned', [a.condo.id]),
    supB: await createStaff('c14-supb', 'supervisor', 'assigned', [b.condo.id]),
    c1: await submitManifestation(a.token, {
      category: 'compliment',
      observation: 'Portaria excelente.',
    }),
    s1: await submitManifestation(a.token, {
      category: 'improvement_suggestion',
      observation: 'Instalar bicicletário.',
    }),
    c2: await submitManifestation(a.token, { category: 'compliment', observation: null }),
    sB: await submitManifestation(b.token, {
      category: 'improvement_suggestion',
      observation: 'Mais bancos no jardim.',
    }),
    r1: await submitManifestation(a.token, {
      category: 'cleaning_reinforcement',
      observation: 'Primeira ocorrência.',
    }),
    r2: await submitManifestation(a.token, {
      category: 'caretaking_attention',
      observation: 'Segunda ocorrência.',
    }),
  };
  // Distinct submission dates so the sort order is unambiguous.
  const base = Date.now() - 10 * 86_400_000;
  const dated: [Sub, number][] = [
    [w.c1, 1],
    [w.s1, 2],
    [w.c2, 3],
    [w.r1, 4],
    [w.r2, 5],
  ];
  for (const [s, day] of dated) {
    const at = new Date(base + day * 86_400_000).toISOString();
    await svc().from('manifestations').update({ submitted_at: at }).eq('id', s.manifestationId);
    if (s.occurrenceId)
      await svc().from('occurrences').update({ opened_at: at }).eq('id', s.occurrenceId);
  }
});

async function signOut(page: Page) {
  await page.context().clearCookies();
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
}

const navLabels = async (page: Page) =>
  (await page.locator('#sidebar a').allInnerTexts()).map((s) => s.split('\n')[0]!.trim());

// ---------------------------------------------------------------- structure

async function structureCondo(suffix: string, levels: Record<string, unknown>[]) {
  const q = await condominiumWithQr(suffix);
  const { data: ground } = await svc()
    .from('condominium_levels')
    .select('id')
    .eq('condominium_id', q.condo.id)
    .eq('kind', 'ground')
    .single();
  const res = await rpcAs(await accessToken(w.admin.email), 'admin_save_condominium_layout', {
    p_condominium_id: q.condo.id,
    p_levels: levels.map((l) => (l.kind === 'ground' ? { id: ground!.id, kind: 'ground' } : l)),
    // Section order = first appearance of each kind, top of the building first.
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

const cardLabels = (scope: Locator) =>
  scope
    .getByTestId('structure-card')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-label')));
const item = (scope: Locator, label: string) =>
  scope.locator(`[data-testid="structure-item"][data-label="${label}"]`);
const section = (scope: Locator, id: string) => scope.getByTestId(`structure-section-${id}`);

test('numbering: floors above TÉRREO start at 1 whatever the garages; floors below are basements', async ({
  page,
}) => {
  // Garages ABOVE the floors (the 1.3 bug numbered the floors 2..4).
  const up = await structureCondo('Num Acima', [
    { id: null, kind: 'garage' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { kind: 'ground' },
    { id: null, kind: 'leisure', name: 'PISCINA' },
  ]);
  const { data: labels } = await svc()
    .from('condominium_level_labels')
    .select('kind, number')
    .eq('condominium_id', up.condo.id);
  const nums = (kind: string) =>
    labels!
      .filter((l) => l.kind === kind)
      .map((l) => l.number as number)
      .sort((x, y) => x - y);
  expect(nums('floor')).toEqual([1, 2, 3]);
  expect(nums('garage')).toEqual([1]);
  // TÉRREO is the reference (0) and carries no number of its own.
  expect(labels!.filter((l) => l.kind === 'ground').map((l) => l.number)).toEqual([null]);
  // Default environment names and QR folders follow the numbers.
  const { data: envs } = await svc()
    .from('environments')
    .select('name')
    .eq('condominium_id', up.condo.id);
  const names = envs!.map((e) => e.name as string).sort();
  expect(names).toEqual(
    expect.arrayContaining(['Andar 1', 'Andar 2', 'Andar 3', 'Estacionamento G1']),
  );

  await loginAs(page, w.admin);
  const editor = await openStructure(page, up.condo.id);
  await expect
    .poll(() => cardLabels(editor))
    .toEqual(['GARAGEM 1', '3º ANDAR', '2º ANDAR', '1º ANDAR', 'TÉRREO', 'PISCINA']);
  await page.goto(`/admin/qr-codes/c/${up.condo.id}`);
  await expect(page.getByTestId('qr-group-toggle').first()).toBeVisible();
  const titles = await page
    .getByTestId('qr-group-toggle')
    .evaluateAll((els) => els.map((e) => e.textContent ?? ''));
  for (const label of ['GARAGEM 1', '1º ANDAR', '2º ANDAR', '3º ANDAR', 'TÉRREO'])
    expect(
      titles.some((t) => t.includes(label)),
      label,
    ).toBe(true);

  // Floors BELOW TÉRREO: basements, numbered by position (closest to TÉRREO first).
  const down = await structureCondo('Num Abaixo', [
    { kind: 'ground' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { id: null, kind: 'garage' },
  ]);
  const ed2 = await openStructure(page, down.condo.id);
  await expect
    .poll(() => cardLabels(ed2))
    .toEqual(['TÉRREO', '1º SUBSOLO', '2º SUBSOLO', 'GARAGEM -1']);
  const { data: envs2 } = await svc()
    .from('environments')
    .select('name')
    .eq('condominium_id', down.condo.id);
  expect(envs2!.map((e) => e.name as string)).toEqual(
    expect.arrayContaining(['Subsolo 1', 'Subsolo 2', 'Estacionamento G1']),
  );

  // A custom environment name is preserved when the numbering changes.
  const { data: env } = await svc()
    .from('environments')
    .select('id')
    .eq('condominium_id', up.condo.id)
    .eq('name', 'Andar 1')
    .single();
  await svc().from('environments').update({ name: 'Academia' }).eq('id', env!.id);
  const ed3 = await openStructure(page, up.condo.id);
  await section(ed3, 'garages').getByTestId('section-grip').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => cardLabels(ed3))
    .toEqual(['3º ANDAR', '2º ANDAR', '1º ANDAR', 'TÉRREO', 'GARAGEM -1', 'PISCINA']);
  await page.getByTestId('structure-save').click();
  await expect(page.getByTestId('structure-savebar')).toHaveCount(0);
  const { data: kept } = await svc().from('environments').select('name').eq('id', env!.id).single();
  expect(kept!.name).toBe('Academia');
});

/** Starts a pointer drag on `grip`, moving `dy` pixels; returns without releasing. */
async function beginDrag(page: Page, grip: Locator, dy: number) {
  const g = (await grip.boundingBox())!;
  const x = g.x + g.width / 2;
  const y = g.y + g.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x, y + (dy * i) / 10);
}

/** Vertical move that brings the centre of `from` just past the centre of `target`. */
async function pastCentre(from: Locator, target: Locator) {
  const f = (await from.boundingBox())!;
  const t = (await target.boundingBox())!;
  const d = t.y + t.height / 2 - (f.y + f.height / 2);
  return d + Math.sign(d) * 12;
}

/** Opacity of the dragged element and whether the green indicator is visible on top of it. */
async function dragState(dragged: Locator, indicator: Locator) {
  await expect(indicator).toBeVisible();
  const opacity = Number(await dragged.evaluate((el) => getComputedStyle(el).opacity));
  const ind = (await indicator.boundingBox())!;
  const onTop = await indicator.evaluate(
    (el, p) => {
      // The indicator ignores the pointer (pointer-events: none); enable hit-testing only to
      // check what is painted on top at its position.
      const node = el as HTMLElement;
      node.style.pointerEvents = 'auto';
      const hit = document.elementFromPoint(p.x, p.y);
      node.style.pointerEvents = '';
      return Boolean(hit && (hit === el || el.contains(hit)));
    },
    { x: ind.x + Math.min(40, ind.width / 2), y: ind.y + ind.height / 2 },
  );
  const colour = await indicator.evaluate((el) => getComputedStyle(el).backgroundColor);
  return { opacity, onTop, colour };
}

test('drag: every draggable card and section is translucent; the green indicator stays visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  const t = await structureCondo('Arraste', [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { kind: 'ground' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'garage' },
    { id: null, kind: 'leisure', name: 'PISCINA' },
    { id: null, kind: 'leisure', name: 'SALÃO' },
  ]);
  await loginAs(page, w.admin);
  const editor = await openStructure(page, t.condo.id);
  const before = await cardLabels(editor);

  // TÉRREO is fixed: no grip, so no drag effect.
  await expect(section(editor, 'ground').getByTestId('section-grip')).toHaveCount(0);
  await expect(item(editor, 'TÉRREO').getByTestId('structure-grip')).toHaveCount(0);

  // Cards: one per draggable category (floor, garage, leisure).
  for (const [label, past] of [
    ['2º ANDAR', '1º ANDAR'],
    ['GARAGEM -1', 'GARAGEM -2'],
    ['PISCINA', 'SALÃO'],
  ] as const) {
    const it = item(editor, label);
    await beginDrag(
      page,
      it.getByTestId('structure-grip'),
      await pastCentre(it, item(editor, past)),
    );
    await expect(it).toHaveClass(/is-dragging/);
    const s = await dragState(it, editor.getByTestId('structure-indicator'));
    expect(s.opacity, label).toBeGreaterThan(0.2);
    expect(s.opacity, label).toBeLessThan(0.8);
    expect(s.onTop, `${label}: indicator above the dragged card`).toBe(true);
    expect(s.colour, label).not.toBe('rgba(0, 0, 0, 0)');
    await expect(editor.getByTestId('structure-indicator')).toHaveAttribute('data-valid', 'true');
    // The structure behind keeps full opacity.
    const others = await editor
      .locator('.structure__item:not(.is-dragging)')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
    expect(new Set(others)).toEqual(new Set(['1']));
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(editor.locator('.is-dragging')).toHaveCount(0);
  }

  // Sections: floors, garages, leisure; the indicator says above/below TÉRREO.
  for (const [id, past, side] of [
    ['floors', 'garages', 'Soltar abaixo do TÉRREO'],
    ['garages', 'floors', 'Soltar acima do TÉRREO'],
    ['leisure', 'floors', 'Soltar acima do TÉRREO'],
  ] as const) {
    const sec = section(editor, id);
    await beginDrag(
      page,
      sec.getByTestId('section-grip'),
      await pastCentre(sec, section(editor, past)),
    );
    await expect(sec).toHaveClass(/is-dragging/);
    const ind = editor.getByTestId('section-indicator');
    const s = await dragState(sec, ind);
    expect(s.opacity, id).toBeGreaterThan(0.2);
    expect(s.opacity, id).toBeLessThan(0.8);
    expect(s.onTop, `${id}: indicator above the dragged section`).toBe(true);
    await expect(ind.getByTestId('section-drop-side')).toHaveText(side);
    await page.mouse.move(0, 0);
    await page.mouse.up();
    await expect(editor.locator('.is-dragging')).toHaveCount(0);
  }
  // Rules unchanged: a card never leaves its section by dragging.
  await page.reload();
  const ed = await openStructure(page, t.condo.id);
  const g = (await item(ed, '1º ANDAR').getByTestId('structure-grip').boundingBox())!;
  const ground = (await item(ed, 'GARAGEM -2').boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(g.x + g.width / 2, g.y + ((ground.y + 10 - g.y) * i) / 12);
  await expect(ed.locator('[data-testid="structure-indicator"][data-valid="false"]')).toHaveCount(
    1,
  );
  await page.mouse.up();
  expect(await cardLabels(ed)).toEqual(before);
});

// ---------------------------------------------------------------- QR Codes

test('QR Codes: condominium cards first, then folders collapsed by default, back link', async ({
  page,
}) => {
  const q = await structureCondo('QR Pastas', [
    { id: null, kind: 'floor' },
    { id: null, kind: 'floor' },
    { kind: 'ground' },
    { id: null, kind: 'garage' },
  ]);
  await loginAs(page, w.admin);
  await page.goto('/admin/qr-codes');
  const cards = page.getByTestId('qr-condominiums');
  const card = cards.locator(`[data-testid="qr-condo-card"][data-condominium="${q.condo.name}"]`);
  await expect(card).toBeVisible();
  await expect(card).toContainText(q.condo.name);
  await expect(card.locator('.condo-card__head svg').first()).toBeVisible();
  // No badge or counter on QR condominium cards; same card class as Ocorrências.
  await expect(card.locator('.counter, .badge')).toHaveCount(0);
  expect(await card.getAttribute('class')).toBe('condo-card');
  await expect(page.locator('table')).toHaveCount(0);

  await card.click();
  await expect(page).toHaveURL(new RegExp(`/admin/qr-codes/c/${q.condo.id}$`));
  const groups = page.getByTestId('qr-group');
  // 1.6.0: the condominium's Master QR Code folder first, then 2º ANDAR, 1º ANDAR, TÉRREO, GARAGEM -1.
  await expect(groups).toHaveCount(5);
  await expect(groups.first()).toHaveAttribute('data-master', 'true');
  await expect(groups.first()).toHaveAttribute('data-group', q.condo.name);
  const openStates = () => groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-open')));
  expect(new Set(await openStates())).toEqual(new Set(['false']));
  await expect(page.locator('table')).toHaveCount(0);
  await page.getByTestId('qr-toggle-all').click();
  await expect.poll(async () => new Set(await openStates())).toEqual(new Set(['true']));
  await expect(page.locator('table')).toHaveCount(5);
  await page.getByTestId('qr-toggle-all').click();
  await expect(page.locator('table')).toHaveCount(0);
  // One folder on its own.
  await groups.first().getByTestId('qr-group-toggle').click();
  await expect(groups.first()).toHaveAttribute('data-open', 'true');
  await expect(page.locator('table')).toHaveCount(1);
  // Search, status filter and batch generation remain available on the second level.
  await expect(page.getByRole('searchbox')).toBeVisible();
  await expect(page.getByTestId('qr-batch-open')).toBeVisible();
  // Only this condominium's QR Codes.
  await page.getByTestId('qr-toggle-all').click();
  await expect(page.getByTestId('qr-condominium-page')).not.toContainText(w.a.condo.name);

  await page.locator('#content a.back-link').click();
  await expect(page).toHaveURL(/\/admin\/qr-codes$/);
  await expect(page.getByTestId('qr-condominiums')).toBeVisible();
});

// ---------------------------------------------------------------- Elogios e Sugestões

test('backend: a suggestion is a manifestation only, no occurrence, no workflow', async () => {
  for (const s of [w.c1, w.c2, w.s1, w.sB]) expect(s.occurrenceId).toBe('');
  expect(w.r1.occurrenceId).not.toBe('');
  const { count } = await svc()
    .from('occurrences')
    .select('id', { count: 'exact', head: true })
    .in('category', ['compliment', 'improvement_suggestion']);
  expect(count).toBe(0);
  const { data: view } = await svc()
    .from('feedback')
    .select('id, kind')
    .eq('condominium_id', w.a.condo.id);
  expect(view!.map((r) => r.kind).sort()).toEqual(['compliment', 'compliment', 'suggestion']);
  // Notifications: one per staff member with access, none duplicated.
  const { data: notes } = await svc()
    .from('notifications')
    .select('recipient_id, type, occurrence_id')
    .eq('manifestation_id', w.s1.manifestationId);
  const recipients = notes!.map((n) => n.recipient_id as string);
  expect(new Set(recipients).size).toBe(recipients.length);
  for (const s of [w.admin, w.coord, w.supA]) expect(recipients).toContain(s.id);
  expect(recipients).not.toContain(w.supB.id);
  for (const n of notes!) {
    expect(n.type).toBe('feedback');
    expect(n.occurrence_id).toBeNull();
  }
});

test('ADM: nav, condominium cards, filter and sort kept while navigating, detail marks read', async ({
  page,
}) => {
  await loginAs(page, w.admin);
  const labels = await navLabels(page);
  const i = labels.indexOf('Ocorrências');
  expect(labels[i + 1]).toBe('Elogios e Sugestões');
  await expect(page.getByTestId('nav-feedback-unread').first()).toBeVisible();

  await page.locator('#sidebar a', { hasText: 'Elogios e Sugestões' }).click();
  await expect(page).toHaveURL(/\/admin\/feedback$/);
  const card = page.locator(`[data-testid="fb-condo-card"][data-condominium="${w.a.condo.name}"]`);
  await expect(card.getByTestId('fb-condo-counts')).toHaveText('2 elogio(s) · 1 sugestão(ões)');
  await expect(card.getByTestId('fb-condo-unread')).toHaveText('3');
  await expect(card).toHaveClass(/condo-card--unread/);
  // Card width matches the occurrences card (shared component, no oversized cards).
  const fbWidth = (await card.boundingBox())!.width;
  await page.goto('/admin/occurrences');
  const occCard = page.getByTestId('occ-condo-card').first();
  const occWidth = (await occCard.boundingBox())!.width;
  expect(Math.abs(fbWidth - occWidth)).toBeLessThan(2);
  await page.goBack();

  await card.click();
  await expect(page).toHaveURL(new RegExp(`/admin/feedback/c/${w.a.condo.id}`));
  const list = page.getByTestId('fb-list');
  const protocols = () =>
    list
      .getByTestId('fb-card')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-protocol')));
  // Default: Todos, Mais novos.
  await expect(page.getByTestId('fb-filter-all')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(protocols).toEqual([w.c2.protocol, w.s1.protocol, w.c1.protocol]);
  await page.getByTestId('fb-sort-oldest').click();
  await expect.poll(protocols).toEqual([w.c1.protocol, w.s1.protocol, w.c2.protocol]);
  await page.getByTestId('fb-filter-suggestion').click();
  await expect.poll(protocols).toEqual([w.s1.protocol]);
  await page.getByTestId('fb-filter-compliment').click();
  await expect.poll(protocols).toEqual([w.c1.protocol, w.c2.protocol]);
  // Unread cards are highlighted.
  const c1 = list.locator(`[data-protocol="${w.c1.protocol}"]`);
  await expect(c1.getByTestId('fb-card-unread')).toBeVisible();
  await expect(c1.getByTestId('fb-card-text')).toHaveText('Portaria excelente.');

  // Detail: read-only, marks as read; back to the list keeps filter + sort.
  await c1.click();
  await expect(page).toHaveURL(new RegExp(`/admin/feedback/${w.c1.manifestationId}$`));
  const detail = page.getByTestId('fb-detail');
  await expect(detail).toHaveAttribute('data-kind', 'compliment');
  await expect(detail.getByTestId('fb-text')).toHaveText('Portaria excelente.');
  await expect(detail.getByTestId('fb-protocol')).toHaveText(w.c1.protocol);
  await expect(page.locator('[data-testid^="occ-action-"]')).toHaveCount(0);
  await expect(page.getByTestId('occ-status')).toHaveCount(0);
  await expect
    .poll(async () => {
      const { data } = await svc()
        .from('notifications')
        .select('read_at')
        .eq('manifestation_id', w.c1.manifestationId)
        .eq('recipient_id', w.admin.id)
        .single();
      return data!.read_at !== null;
    })
    .toBe(true);
  // Read state is per user: the coordinator's copy is still unread.
  const { data: other } = await svc()
    .from('notifications')
    .select('read_at')
    .eq('manifestation_id', w.c1.manifestationId)
    .eq('recipient_id', w.coord.id)
    .single();
  expect(other!.read_at).toBeNull();

  await page.locator('#content a.back-link').click();
  await expect(page.getByTestId('fb-filter-compliment')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('fb-sort-oldest')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(protocols).toEqual([w.c1.protocol, w.c2.protocol]);
  await expect(
    list.locator(`[data-protocol="${w.c1.protocol}"]`).getByTestId('fb-card-unread'),
  ).toHaveCount(0);
  // Suggestion detail.
  await page.getByTestId('fb-filter-suggestion').click();
  await list.locator(`[data-protocol="${w.s1.protocol}"]`).click();
  await expect(page.getByTestId('fb-detail')).toHaveAttribute('data-kind', 'suggestion');
  await expect(page.getByTestId('fb-text')).toHaveText('Instalar bicicletário.');
  // Back to the condominium cards.
  await page.locator('#content a.back-link').click();
  await page.locator('#content a.back-link').click();
  await expect(page).toHaveURL(/\/admin\/feedback$/);
  await expect(card.getByTestId('fb-condo-unread')).toHaveText('1');
});

test('notification center: feedback items open the detail', async ({ page }) => {
  await loginAs(page, w.coord);
  await page.getByTestId('notification-bell').click();
  const entry = page.locator('[data-testid="notification-item"]', { hasText: w.sB.protocol });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('Nova sugestão');
  await entry.click();
  await expect(page).toHaveURL(new RegExp(`/app/feedback/${w.sB.manifestationId}$`));
  await expect(page.getByTestId('fb-text')).toHaveText('Mais bancos no jardim.');
});

test('coordinator and encarregados: read-only, scoped to their condominiums', async ({ page }) => {
  await loginAs(page, w.supA);
  const labels = await navLabels(page);
  expect(labels).toContain('Elogios e Sugestões');
  expect(labels).not.toContain('Logs');
  await page.goto('/app/feedback');
  await expect(page.getByTestId('fb-condo-card')).toHaveCount(1);
  await expect(page.getByTestId('fb-condo-card')).toHaveAttribute(
    'data-condominium',
    w.a.condo.name,
  );
  await page.goto(`/app/feedback/${w.sB.manifestationId}`);
  await expect(page.getByTestId('fb-text')).toHaveCount(0);
  await expect(page.getByText('Registro não encontrado.')).toBeVisible();
  await signOut(page);

  for (const s of [w.admin, w.coord, w.supA]) {
    const token = await accessToken(s.email);
    const read = await restAs(token, `feedback?id=eq.${w.s1.manifestationId}&select=id,kind`);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual([{ id: w.s1.manifestationId, kind: 'suggestion' }]);
    const del = await restAs(token, `feedback?id=eq.${w.s1.manifestationId}`, { method: 'DELETE' });
    expect(del.status).toBeGreaterThanOrEqual(400);
    const edit = await restAs(token, `manifestations?id=eq.${w.s1.manifestationId}`, {
      method: 'PATCH',
      body: JSON.stringify({ observation: 'x' }),
    });
    expect(edit.status).toBeGreaterThanOrEqual(400);
  }
  const hidden = await restAs(
    await accessToken(w.supB.email),
    `feedback?id=eq.${w.s1.manifestationId}&select=id`,
  );
  expect(await hidden.json()).toEqual([]);
});

test('dashboard: suggestions counted, never as open or closed', async () => {
  const token = await accessToken(w.admin.email);
  const res = await rpcAs(token, 'dashboard_summary', {
    p_from: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    p_to: new Date(Date.now() + 3_600_000).toISOString(),
    p_condominium_id: w.a.condo.id,
    p_time_zone: 'America/Sao_Paulo',
  });
  expect(res.status).toBe(200);
  const body = res.body as {
    totals: Record<string, number>;
    by_category: { category: string; total: number }[];
  };
  expect(body.totals.manifestations).toBe(5);
  expect(body.totals.open).toBe(2);
  expect(body.by_category.find((c) => c.category === 'improvement_suggestion')!.total).toBe(1);
  expect(body.by_category.find((c) => c.category === 'compliment')!.total).toBe(2);
});

// ---------------------------------------------------------------- Occurrences

test('occurrences: filters stay visible; Mais novos / Mais antigos by submission date', async ({
  page,
}) => {
  await loginAs(page, w.admin);
  await page.goto(`/admin/occurrences/c/${w.a.condo.id}`);
  for (const id of ['occ-filter-open', 'occ-filter-closed', 'occ-filter-all'])
    await expect(page.getByTestId(id)).toBeVisible();
  const protocols = () =>
    page
      .getByTestId('occ-card')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-protocol')));
  await expect(page.getByTestId('occ-sort-newest')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(protocols).toEqual([w.r2.protocol, w.r1.protocol]);
  await page.getByTestId('occ-sort-oldest').click();
  await expect.poll(protocols).toEqual([w.r1.protocol, w.r2.protocol]);
  // Suggestions and compliments never appear here.
  for (const s of [w.c1, w.s1, w.c2])
    await expect(page.locator(`[data-protocol="${s.protocol}"]`)).toHaveCount(0);
  // Kept while navigating to a detail and back.
  await page.locator(`[data-protocol="${w.r1.protocol}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/admin/occurrences/${w.r1.occurrenceId}$`));
  await page.goBack();
  await expect(page.getByTestId('occ-sort-oldest')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(protocols).toEqual([w.r1.protocol, w.r2.protocol]);
  // Workflow unchanged.
  await page.goto(`/admin/occurrences/${w.r1.occurrenceId}`);
  await expect(page.getByTestId('occ-flow-supervisor')).toContainText('EXECUÇÃO');
});

// ---------------------------------------------------------------- Logs

test('logs: ADM only (UI and API); append-only; important events with context', async ({
  page,
}) => {
  // Generate a workflow event to be logged.
  const admin = await accessToken(w.admin.email);
  const assign = await rpcAs(await accessToken(w.supA.email), 'occurrence_assume', {
    p_occurrence_id: w.r2.occurrenceId,
  });
  expect(assign.status, JSON.stringify(assign.body)).toBeLessThan(300);

  const res = await rpcAs(admin, 'admin_system_logs', { p_limit: 200 });
  expect(res.status).toBe(200);
  const rows = res.body as unknown as {
    event: string;
    category: string;
    protocol: string | null;
    condominium_name: string | null;
    occurrence_id: string | null;
    actor_name: string | null;
  }[];
  const received = rows.find(
    (r) => r.event === 'suggestion_received' && r.protocol === w.s1.protocol,
  );
  expect(received?.condominium_name).toBe(w.a.condo.name);
  const assigned = rows.find(
    (r) => r.event === 'occurrence_assigned' && r.occurrence_id === w.r2.occurrenceId,
  );
  expect(assigned?.protocol).toBe(w.r2.protocol);
  expect(assigned?.actor_name).toBeTruthy();
  expect(rows.some((r) => r.event === 'account_created')).toBe(true);

  for (const s of [w.coord, w.supA]) {
    const token = await accessToken(s.email);
    const rpc = await rpcAs(token, 'admin_system_logs', { p_limit: 10 });
    expect(rpc.status).toBeGreaterThanOrEqual(400);
    const table = await restAs(token, 'system_logs?select=id&limit=1');
    expect(await table.json()).toEqual([]);
  }
  // Append-only, even for ADM and through the API.
  const upd = await restAs(admin, 'system_logs?id=gt.0', {
    method: 'PATCH',
    body: JSON.stringify({ event: 'tampered' }),
  });
  expect(upd.status).toBeGreaterThanOrEqual(400);
  const del = await restAs(admin, 'system_logs?id=gt.0', { method: 'DELETE' });
  expect(del.status).toBeGreaterThanOrEqual(400);
  const ins = await restAs(admin, 'system_logs', {
    method: 'POST',
    body: JSON.stringify({ category: 'account', event: 'forged_event' }),
  });
  expect(ins.status).toBeGreaterThanOrEqual(400);
  const svcDel = await svc().from('system_logs').delete().gt('id', 0);
  expect(svcDel.error).not.toBeNull();

  await loginAs(page, w.admin);
  const labels = await navLabels(page);
  expect(labels[labels.indexOf('QR Codes') + 1]).toBe('Logs');
  await page.locator('#sidebar a', { hasText: 'Logs' }).click();
  await expect(page).toHaveURL(/\/admin\/logs$/);
  const entry = page
    .locator('[data-testid="log-entry"][data-event="occurrence_assigned"]')
    .filter({ hasText: w.r2.protocol })
    .first();
  await expect(entry).toBeVisible();
  await expect(entry.getByTestId('log-condominium')).toHaveText(w.a.condo.name);
  await expect(entry.getByTestId('log-time')).not.toBeEmpty();
  await expect(entry.getByTestId('log-actor')).not.toBeEmpty();
  await page.getByTestId('logs-category').selectOption('manifestation');
  await expect(page.locator('[data-testid="log-entry"][data-category="occurrence"]')).toHaveCount(
    0,
  );
  for (const c of await page
    .getByTestId('log-entry')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-category'))))
    expect(c).toBe('manifestation');
  await signOut(page);

  // Other roles: no menu entry and no page.
  await loginAs(page, w.coord);
  expect(await navLabels(page)).not.toContain('Logs');
  await page.goto('/admin/logs');
  await expect(page.getByTestId('logs-page')).toHaveCount(0);
});
