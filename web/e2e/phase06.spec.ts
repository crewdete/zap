import { expect, test, type Browser, type Page } from '@playwright/test';
import { assertLocalEnv, loginAndWait, restAs, serviceClient, user } from './helpers';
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
 * Phase 06 (LOCAL stack only): supervision dashboard, occurrence detail hierarchy, the single
 * public-form information box, the retired environment guidance, and direct-API checks that
 * the new surfaces enforce access on the server. Every run creates its own data (run suffix).
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

interface World {
  a: Awaited<ReturnType<typeof condominiumWithQr>>;
  b: Awaited<ReturnType<typeof condominiumWithQr>>;
  empty: Awaited<ReturnType<typeof condominiumWithQr>>;
  general: Staff;
  restricted: Staff;
  supA: Staff;
  supB: Staff;
  occ: { full: string; assumed: string; plainA: string; b: string };
}

let world: World;

const LONG_OBSERVATION = [
  'Teste — observação longa do morador.',
  'Desde a semana passada a lâmpada do corredor do 3º andar pisca à noite e, quando apaga, o corredor fica completamente escuro perto da escada de emergência.',
  'Ontem uma moradora idosa quase tropeçou no último degrau. Também notei que a tampa da caixa de passagem ao lado do elevador de serviço está solta e faz barulho quando alguém passa.',
  'Peço, por favor, que verifiquem as duas coisas. Obrigado!',
  'Palavra-muito-longa-sem-espacos-para-verificar-quebra-de-linha-no-cartao-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
].join('\n');

async function run(token: string, fn: string, id: string, args: Record<string, unknown> = {}) {
  const res = await rpcAs(token, fn, { p_occurrence_id: id, ...args });
  expect(res.status, `${fn}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
}

test.beforeAll(async () => {
  const a = await condominiumWithQr('P6 Painel A', 'Hall social');
  const b = await condominiumWithQr('P6 Painel B', 'Garagem G1');
  const empty = await condominiumWithQr('P6 Painel Vazio', 'Portaria');
  const general = await createStaff('p6geral', 'coordinator', 'all', []);
  const restricted = await createStaff('p6restrito', 'coordinator', 'assigned', [a.condo.id]);
  const supA = await createStaff('p6encA', 'supervisor', 'assigned', [a.condo.id]);
  const supB = await createStaff('p6encB', 'supervisor', 'assigned', [b.condo.id]);

  const full = await submitManifestation(a.token, {
    category: 'caretaking_attention',
    observation: LONG_OBSERVATION,
  });
  const assumed = await submitManifestation(a.token, {
    category: 'cleaning_reinforcement',
    observation: 'Teste — piso molhado.',
  });
  const plainA = await submitManifestation(a.token, { category: 'compliment', observation: null });
  const inB = await submitManifestation(b.token, { category: 'improvement_suggestion' });

  const supToken = await accessToken(supA.email);
  const coordToken = await accessToken(general.email);
  await run(supToken, 'occurrence_assume', full.occurrenceId);
  await run(coordToken, 'occurrence_acknowledge', full.occurrenceId);
  await run(supToken, 'occurrence_start_execution', full.occurrenceId);
  await run(coordToken, 'occurrence_monitor', full.occurrenceId);
  await run(supToken, 'occurrence_complete', full.occurrenceId, { p_note: 'Teste — trocada.' });
  await run(coordToken, 'occurrence_validate', full.occurrenceId);
  await run(supToken, 'occurrence_assume', assumed.occurrenceId);

  world = {
    a,
    b,
    empty,
    general,
    restricted,
    supA,
    supB,
    occ: {
      full: full.occurrenceId,
      assumed: assumed.occurrenceId,
      plainA: plainA.occurrenceId,
      b: inB.occurrenceId,
    },
  };
});

async function newPage(browser: Browser, mobile = false): Promise<Page> {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    deviceScaleFactor: 1,
    ...(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1280, height: 900 } }),
  });
  return context.newPage();
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

function summaryArgs(extra: Record<string, unknown> = {}) {
  const to = new Date(Date.now() + 86_400_000).toISOString();
  const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
  return { p_from: from, p_to: to, p_time_zone: 'America/Sao_Paulo', ...extra };
}

// ---------------------------------------------------------------------------- dashboard
test.describe('supervision dashboard', () => {
  test('access: ADM and TODOS coordinator only; restricted coordinator and encarregado refused (UI and API)', async ({
    browser,
  }) => {
    const general = await newPage(browser);
    await loginAs(general, world.general);
    await expect(general.getByTestId('home-dashboard-card')).toBeVisible();
    await general.getByRole('link', { name: 'Painel de supervisão' }).first().click();
    await expect(general).toHaveURL(/\/app\/dashboard/);
    await expect(general.getByTestId('dashboard')).toBeVisible();
    await expect(general.getByTestId('dash-period-line')).toBeVisible();

    const restricted = await newPage(browser);
    await loginAs(restricted, world.restricted);
    await expect(restricted.getByTestId('home-dashboard-card')).toHaveCount(0);
    await expect(restricted.getByRole('link', { name: 'Painel de supervisão' })).toHaveCount(0);
    await restricted.goto('/app/dashboard');
    await expect(restricted.getByText('O painel de supervisão está disponível')).toBeVisible();
    await expect(restricted.getByTestId('dashboard')).toHaveCount(0);

    const sup = await newPage(browser);
    await loginAs(sup, world.supA);
    await sup.goto('/app/dashboard');
    await expect(sup.getByTestId('dashboard')).toHaveCount(0);

    // The server is the boundary: direct calls with the user's own JWT.
    for (const staff of [world.restricted, world.supA]) {
      const token = await accessToken(staff.email);
      const s = await rpcAs(token, 'dashboard_summary', summaryArgs());
      expect(s.body?.code, staff.email).toBe('42501');
      const o = await rpcAs(token, 'dashboard_filter_options', {});
      expect(o.body?.code, staff.email).toBe('42501');
      const can = await rpcAs(token, 'dashboard_can_view', {});
      expect(can.body).toBe(false);
    }
    // Anonymous (publishable key only): the functions are not even executable.
    const { url, publishable } = assertLocalEnv();
    const anon = await fetch(`${url}/rest/v1/rpc/dashboard_summary`, {
      method: 'POST',
      headers: { apikey: publishable!, 'Content-Type': 'application/json' },
      body: JSON.stringify(summaryArgs()),
    });
    expect([401, 403, 404]).toContain(anon.status);

    // ADM: allowed, and sees the dashboard under /admin.
    const adminToken = await accessToken(user('admin').email);
    expect((await rpcAs(adminToken, 'dashboard_can_view', {})).body).toBe(true);
    const admin = await newPage(browser);
    await loginAndWait(admin, 'admin');
    await admin.getByRole('link', { name: 'Painel de supervisão' }).first().click();
    await expect(admin).toHaveURL(/\/admin\/dashboard/);
    await expect(admin.getByTestId('dashboard')).toBeVisible();
  });

  test('real totals, times and breakdowns for one condominium; filters combine; empty state', async ({
    browser,
  }) => {
    const page = await newPage(browser);
    await loginAs(page, world.general);
    await page.goto('/app/dashboard');
    await page.getByTestId('dash-condominium').selectOption(world.a.condo.id);
    await expect(page).toHaveURL(new RegExp(`c=${world.a.condo.id}`));

    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('3');
    // The compliment (plainA) is received but has no status (BR-107): neither open nor closed.
    await expect(page.getByTestId('dash-total-open').locator('dd')).toHaveText('1');
    await expect(page.getByTestId('dash-total-closed').locator('dd')).toHaveText('1');
    // Phase 06.1: exactly three summary indicators; received = open + closed + compliments.
    await expect(page.getByTestId('dash-totals').locator('.dash-tile')).toHaveCount(3);
    for (const gone of ['awaiting_ack', 'awaiting_field', 'awaiting_validation', 'reopened']) {
      await expect(page.getByTestId(`dash-total-${gone}`)).toHaveCount(0);
    }
    // Intermediate states remain available as a filter.
    await page.getByTestId('dash-status').selectOption('awaiting_ack');
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('1');
    await page.getByTestId('dash-status').selectOption('');
    // Times exist only for what actually happened (sample size shown, never invented).
    await expect(page.getByTestId('dash-time-to_assume')).toContainText('Base: 2');
    await expect(page.getByTestId('dash-time-awaiting_validation')).toContainText('Base: 1');

    // All four categories are always listed, including those with zero.
    const cats = page.getByTestId('dash-category-bars-row');
    await expect(cats).toHaveCount(4);
    await expect(cats.filter({ hasText: 'SUGERIR UMA MELHORIA' })).toContainText('0');
    // Environment analysis: Hall social, 3 manifestations, recurring badge.
    const env = page.getByTestId('dash-env-row');
    await expect(env).toHaveCount(1);
    await expect(env).toContainText('Hall social');
    await expect(env).toContainText('Recorrente');
    // People: names from the history, as decided (2.1).
    await expect(page.getByTestId('dash-supervisor-table')).toContainText(world.supA.name);
    await expect(page.getByTestId('dash-coordinator-table')).toContainText(world.general.name);
    await expect(page.getByTestId('dash-supervisor-table')).not.toContainText(world.supB.name);

    // Combined filters: category + status.
    await page.getByTestId('dash-category').selectOption('cleaning_reinforcement');
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('1');
    await page.getByTestId('dash-status').selectOption('closed');
    await expect(page.getByText('Nenhuma manifestação no período')).toBeVisible();
    await expect(page.getByTestId('dash-active-filters')).toContainText('3');
    await page.getByTestId('dash-status').selectOption('');
    await page.getByTestId('dash-category').selectOption('');

    // Encarregado and coordinator filters.
    await page.getByTestId('dash-supervisor').selectOption(world.supA.id);
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('2');
    await page.getByTestId('dash-supervisor').selectOption('');
    await page.getByTestId('dash-coordinator').selectOption(world.general.id);
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('1');
    await page.getByTestId('dash-coordinator').selectOption('');

    // Environment filter is limited to the chosen condominium.
    const envOptions = await page
      .getByTestId('dash-environment')
      .locator('option')
      .allTextContents();
    // Phase 08: options read PARENT → CHILD.
    expect(envOptions).toContain('TÉRREO → Hall social');
    expect(envOptions.some((o) => o.includes('Garagem G1'))).toBe(false);

    // Reload keeps the view (filters live in the URL).
    await page.reload();
    await expect(page.getByTestId('dash-condominium')).toHaveValue(world.a.condo.id);
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('3');

    // A condominium without manifestations shows an explicit empty state, no zeros as charts.
    await page.getByTestId('dash-condominium').selectOption(world.empty.condo.id);
    await expect(page.getByText('Nenhuma manifestação no período')).toBeVisible();
    await expect(page.getByTestId('dash-totals')).toHaveCount(0);

    // Invalid custom period is refused in the UI (and by the server, see below).
    await page.getByTestId('dash-period').selectOption('custom');
    await page.locator('#dash-from').fill('2026-12-10');
    await page.locator('#dash-to').fill('2026-12-01');
    await expect(page.getByTestId('dash-invalid-period')).toBeVisible();

    // Definitions are on the page.
    await page.getByTestId('dash-definitions').locator('summary').click();
    await expect(page.getByTestId('dash-definitions')).toContainText('fuso horário');
  });

  test('server-side numbers match the UI and reject invalid input', async () => {
    const token = await accessToken(world.general.email);
    const res = await rpcAs(
      token,
      'dashboard_summary',
      summaryArgs({ p_condominium_id: world.b.condo.id }),
    );
    expect(res.status).toBe(200);
    const body = res.body as {
      totals: Record<string, number>;
      by_category: { category: string; total: number }[];
    };
    expect(body.totals.manifestations).toBe(1);
    expect(body.by_category.map((c) => c.category).sort()).toEqual([
      'caretaking_attention',
      'cleaning_reinforcement',
      'compliment',
      'improvement_suggestion',
    ]);
    const bad = await rpcAs(token, 'dashboard_summary', summaryArgs({ p_status: 'overdue' }));
    expect(bad.body?.code).toBe('22023');
    const reversed = await rpcAs(token, 'dashboard_summary', {
      p_from: new Date().toISOString(),
      p_to: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect(reversed.body?.code).toBe('22023');
    const tz = await rpcAs(token, 'dashboard_summary', summaryArgs({ p_time_zone: 'Mars/Base' }));
    expect(tz.body?.code).toBe('22023');
  });

  test('mobile: filters usable, no horizontal scroll, tables stack', async ({ browser }) => {
    const page = await newPage(browser, true);
    await loginAs(page, world.general);
    await page.goto(`/app/dashboard?c=${world.a.condo.id}`);
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('3');
    await noHorizontalScroll(page);
    const select = page.getByTestId('dash-category');
    const box = await select.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await select.selectOption('compliment');
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText('1');
    await noHorizontalScroll(page);
  });
});

// ---------------------------------------------------------------------- occurrence detail
test.describe('occurrence detail hierarchy', () => {
  async function expectNoOverlap(page: Page, a: string, b: string) {
    const ra = (await page.getByTestId(a).boundingBox())!;
    const rb = (await page.getByTestId(b).boundingBox())!;
    const overlap =
      ra.x < rb.x + rb.width &&
      rb.x < ra.x + ra.width &&
      ra.y < rb.y + rb.height &&
      rb.y < ra.y + ra.height;
    expect(overlap, `${a} overlaps ${b}`).toBe(false);
  }

  test('desktop and mobile: large cause with its dot, full long observation first, no overlap', async ({
    browser,
  }) => {
    for (const mobile of [false, true]) {
      const page = await newPage(browser, mobile);
      await loginAs(page, world.supA);
      await page.goto(`/app/occurrences/${world.occ.full}`);
      const head = page.getByTestId('occ-head');
      await expect(head).toContainText('SOLICITAR ATENÇÃO NA ZELADORIA');
      const tag = head.locator('.category-tag--lg');
      const size = await tag.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(size).toBeGreaterThanOrEqual(mobile ? 20 : 24);
      const dot = await tag
        .locator('.category-tag__dot')
        .evaluate((el) => el.getBoundingClientRect().width);
      expect(dot).toBeGreaterThanOrEqual(mobile ? 14 : 16);

      // The resident's text is complete (no clamp, no ellipsis, line breaks kept).
      const obs = page.getByTestId('occ-observation');
      await expect(obs).toHaveText(LONG_OBSERVATION.replace(/\n/g, '\n'), { useInnerText: true });
      const clipped = await obs.evaluate((el) => el.scrollHeight > el.clientHeight + 1);
      expect(clipped).toBe(false);
      await expect(page.getByTestId('occ-primary')).toContainText('Envio original do morador');

      // Order: header → observation → status/actions → attachments → history.
      const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
      expect(await y('occ-head')).toBeLessThan(await y('occ-primary'));
      expect(await y('occ-primary')).toBeLessThan(await y('occ-history'));
      if (mobile) {
        expect(await y('occ-primary')).toBeLessThan(await y('occ-status'));
        expect(await y('occ-status')).toBeLessThan(await y('occ-media'));
      }
      await expectNoOverlap(page, 'occ-primary', 'occ-status');
      await expectNoOverlap(page, 'occ-head', 'occ-primary');
      await expectNoOverlap(page, 'occ-media', 'occ-history');
      await noHorizontalScroll(page);
      await expect(page.getByTestId('occ-history')).toContainText(world.supA.name);
    }
  });

  test('an occurrence without observation says so instead of showing an empty card', async ({
    browser,
  }) => {
    // A separate condominium, so the dashboard totals of A and B are not affected.
    const c = await condominiumWithQr('SemObs');
    const plain = await submitManifestation(c.token, {
      category: 'improvement_suggestion',
      observation: null,
    });
    const page = await newPage(browser);
    await loginAs(page, world.general);
    await page.goto(`/app/occurrences/${plain.occurrenceId}`);
    await expect(page.getByTestId('occ-observation')).toHaveClass(/occ-observation--empty/);
    await expect(page.getByTestId('occ-action-acknowledge')).toBeVisible();
  });
});

// ------------------------------------------------------------------------- public form
test.describe('public form information box', () => {
  for (const [locale, title, label] of [
    ['pt-BR', 'Você não precisa se identificar', 'SOLICITAR REFORÇO NA LIMPEZA'],
    ['en', "You don't need to identify yourself", 'SOLICITAR REFORÇO NA LIMPEZA'],
    ['es', 'No necesitas identificarte', 'SOLICITAR REFORÇO NA LIMPEZA'],
  ] as const) {
    test(`${locale}: one box, no category hints, no guidance, four fixed categories`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        baseURL: 'http://127.0.0.1:3000',
        locale,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const page = await context.newPage();
      await page.goto(`/q/${world.a.token}`);
      // pt-BR is the default; the resident switches language in the header.
      await page.getByTestId('pf-language').selectOption(locale);
      await expect(page.getByTestId('pf-anonymous')).toHaveCount(1);
      await expect(page.getByTestId('pf-anonymous')).toContainText(title);
      await expect(page.locator('.pf__info')).toHaveCount(1);
      await expect(page.locator('.pf__category-hint')).toHaveCount(0);
      await expect(page.getByTestId('pf-guidance')).toHaveCount(0);
      await expect(page.getByTestId('pf-category')).toHaveCount(4);
      await expect(page.getByText(label)).toBeVisible();
      // Categories show only their fixed label (no sub-text under them).
      const texts = await page.getByTestId('pf-category').allInnerTexts();
      for (const t of texts) expect(t.trim().split('\n').filter(Boolean)).toHaveLength(1);
      // No over-promise about network data.
      await expect(page.getByTestId('pf-anonymous')).not.toContainText(
        /\bIP\b|rastre|track|não sabemos quem|no sabemos quién|we don't know who/i,
      );
      await noHorizontalScroll(page);
      await context.close();
    });
  }
});

// --------------------------------------------------------------- guidance + direct API
test.describe('retired guidance and server-side checks', () => {
  test('resident guidance cannot be read or written by any signed-in user, and never reaches the form', async () => {
    const adminToken = await accessToken(user('admin').email);
    const read = await restAs(
      adminToken,
      `environments?select=resident_guidance&id=eq.${world.a.envId}`,
    );
    expect(read.status).toBeGreaterThanOrEqual(400);
    const write = await restAs(adminToken, `environments?id=eq.${world.a.envId}`, {
      method: 'PATCH',
      body: JSON.stringify({ resident_guidance: 'Teste' }),
    });
    expect(write.status).toBeGreaterThanOrEqual(400);
    // Normal admin reads of environments still work (explicit column list).
    const ok = await restAs(adminToken, `environments?select=id,name&id=eq.${world.a.envId}`);
    expect(ok.status).toBe(200);

    // The public resolve response has the place and nothing about staff or guidance.
    const { url, publishable } = assertLocalEnv();
    const res = await fetch(
      `${url}/functions/v1/public-form?token=${encodeURIComponent(world.a.token)}`,
      { headers: { apikey: publishable! } },
    );
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toMatch(/guidance|created_by|email|assigned|profile|supervisor/i);
  });

  test('restricted coordinator cannot read another condominium through occurrences or events', async () => {
    const token = await accessToken(world.restricted.email);
    const occ = await restAs(token, `occurrences?select=id&id=eq.${world.occ.b}`);
    expect(await occ.json()).toEqual([]);
    const ev = await restAs(token, `occurrence_events?select=id&occurrence_id=eq.${world.occ.b}`);
    expect(await ev.json()).toEqual([]);
    const own = await restAs(token, `occurrences?select=id&id=eq.${world.occ.full}`);
    expect(((await own.json()) as unknown[]).length).toBe(1);
  });
  test('suspended accounts, notifications, push subscriptions and server-only functions', async () => {
    const { url, publishable } = assertLocalEnv();
    // A coordinator with TODOS who is suspended keeps a signed JWT but loses the dashboard.
    const temp = await createStaff('p6suspenso', 'coordinator', 'all', []);
    const token = await accessToken(temp.email);
    expect((await rpcAs(token, 'dashboard_can_view', {})).body).toBe(true);
    await serviceClient()
      .from('profiles')
      .update({ is_active: false, deactivated_at: new Date().toISOString() })
      .eq('id', temp.id);
    const after = await rpcAs(token, 'dashboard_summary', summaryArgs());
    expect(after.body?.code).toBe('42501');
    expect((await rpcAs(token, 'dashboard_can_view', {})).body).toBe(false);

    // Notifications and push subscriptions: only one's own rows, whatever the filter.
    const restricted = await accessToken(world.restricted.email);
    const others = await restAs(
      restricted,
      `notifications?select=id&recipient_id=neq.${world.restricted.id}`,
    );
    expect(await others.json()).toEqual([]);
    const subs = await restAs(
      restricted,
      `push_subscriptions?select=id&user_id=neq.${world.restricted.id}`,
    );
    expect([200, 401, 403]).toContain(subs.status);
    if (subs.status === 200) expect(await subs.json()).toEqual([]);

    // dispatch-push refuses callers without the shared secret (its JWT check is off by design).
    for (const headers of <Record<string, string>[]>[
      { apikey: publishable! },
      { apikey: publishable!, Authorization: `Bearer ${restricted}` },
      { apikey: publishable!, 'x-dispatch-secret': 'wrong-secret' },
    ]) {
      const res = await fetch(`${url}/functions/v1/dispatch-push`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect([401, 403]).toContain(res.status);
    }
    // occurrence-media requires a signed-in user.
    const media = await fetch(`${url}/functions/v1/occurrence-media`, {
      method: 'POST',
      headers: { apikey: publishable!, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'limits' }),
    });
    expect(media.status).toBe(401);
  });
});
