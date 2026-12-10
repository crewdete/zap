import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEMO_PASSWORD, DEMO_STAFF } from '../../scripts/demo-data.mjs';
import { assertLocalEnv, localSql } from '../helpers';

const DEMO_CONDOMINIUMS = [
  'Residencial Jardim Botânico (DEMO)',
  'Condomínio Vila Serena (DEMO)',
  'Edifício Mirante do Lago (DEMO)',
  'Residencial Parque das Acácias (DEMO)',
];

/**
 * Phase 06.1 — demonstration environment. Runs against the DEMO build served by
 * `node scripts/demo.mjs start --port=3100` (see playwright.demo.config.ts) on the LOCAL stack.
 * The non-demo guarantees (no /demo, no demo code in the production bundle) are checked in
 * e2e/demo-guard.spec.ts against the normal build.
 */

const WEB = path.resolve(import.meta.dirname, '../..');
const PROTOCOL = /^ZP-\d{4}-[2-9A-HJ-NP-Z]{6}$/;
const IPAD = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };

function condoId(name: string) {
  return localSql(`select id from public.condominiums where name = '${name}'`);
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, page.url()).toBeLessThanOrEqual(0);
}

async function enterAs(page: Page, key: 'admin' | 'supervisor' | 'coordinator') {
  await page.goto('/demo');
  await page.getByTestId(`demo-enter-${key}`).click();
  await expect(page.getByTestId('role-badge')).toBeVisible();
}

async function newPage(browser: Browser, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, locale: 'pt-BR' });
  return context.newPage();
}

test.beforeAll(() => {
  assertLocalEnv();
  localSql('delete from private.public_submission_attempts');
  // The language menu saves the choice on the (demo) profile; start every run in pt-BR.
  localSql("update public.profiles set preferred_locale = 'pt-BR' where full_name like '%(demo)'");
});

test.afterAll(() => {
  localSql("update public.profiles set preferred_locale = 'pt-BR' where full_name like '%(demo)'");
});

test.describe('demo access and role selection', () => {
  test('signed-out visitors land on the role selection page with fictional data notice', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByTestId('demo-page')).toBeVisible();
    for (const key of ['admin', 'supervisor', 'coordinator']) {
      await expect(page.getByTestId(`demo-role-${key}`)).toBeVisible();
    }
    await expect(page.getByTestId('demo-page')).toContainText('fictícios');
    await expect(page.getByTestId('demo-forms').locator('a')).toHaveCount(4);
    await page.getByTestId('demo-credentials').locator('summary').click();
    await expect(page.getByTestId('demo-credentials')).toContainText(DEMO_PASSWORD);
    await expect(page.getByTestId('demo-credentials')).toContainText('adm');
    // The login page links back to the demo page in a demo build.
    await page.goto('/login');
    await expect(page.getByTestId('login-demo-link')).toBeVisible();
  });

  test('each role opens its own real interface; the DEMO badge returns to the selection page', async ({
    page,
  }) => {
    // ADM
    await enterAs(page, 'admin');
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByTestId('role-badge')).toHaveText('Administrador (ADM)');
    const nav = page.getByRole('navigation', { name: /principal|main/i });
    await expect(nav.getByRole('link', { name: 'Condomínios' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Painel de supervisão' })).toBeVisible();

    // Back to the selection page: the current profile is shown, switching works.
    await page.getByTestId('demo-badge').click();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByTestId('demo-current')).toContainText('Helena Duarte (demo)');

    // Encarregado: operation only, no dashboard, no administration.
    await page.getByTestId('demo-enter-supervisor').click();
    await expect(page.getByTestId('role-badge')).toHaveText('Encarregado');
    await expect(page).toHaveURL(/\/app$/);
    await expect(nav.getByRole('link', { name: 'Ocorrências' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Painel de supervisão' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Condomínios' })).toHaveCount(0);
    await page.goto('/admin');
    await expect(page.getByTestId('access-denied')).toBeVisible();

    // Coordenação (TODOS): occurrences + dashboard.
    await page.getByTestId('demo-badge').click();
    await page.getByTestId('demo-enter-coordinator').click();
    await expect(page.getByTestId('role-badge')).toHaveText('Coordenador');
    await expect(nav.getByRole('link', { name: 'Painel de supervisão' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Condomínios' })).toHaveCount(0);
  });

  test('the encarregado only sees the condominiums assigned to the demo account', async ({
    page,
  }) => {
    await enterAs(page, 'supervisor');
    await page.goto('/app/occurrences');
    const cards = page.getByTestId('occ-condo-card');
    await expect(cards).toHaveCount(2);
    await expect(page.getByTestId('occ-condominiums')).toContainText('Residencial Jardim Botânico');
    await expect(page.getByTestId('occ-condominiums')).toContainText('Condomínio Vila Serena');
    await expect(page.getByTestId('occ-condominiums')).not.toContainText('Mirante do Lago');
  });
});

test.describe('no account management in the demo', () => {
  test('invite, staff detail and condominium team changes are disabled in the interface', async ({
    page,
  }) => {
    await enterAs(page, 'admin');
    await page.goto('/admin/team');
    await expect(page.getByTestId('demo-accounts-disabled')).toBeVisible();
    await expect(page.getByRole('link', { name: /convidar/i })).toHaveCount(0);
    await page.goto('/admin/team/new');
    await expect(page.getByTestId('demo-unavailable')).toBeVisible();
    await expect(page.locator('input[type=email]')).toHaveCount(0);
    const someone = localSql("select id from public.profiles where username = 'diego'");
    await page.goto(`/admin/team/${someone}`);
    await expect(page.getByTestId('demo-unavailable')).toBeVisible();
    await page.goto(`/admin/condominiums/${condoId('Condomínio Vila Serena (DEMO)')}`);
    await expect(
      page.getByRole('heading', { name: 'Condomínio Vila Serena (DEMO)' }),
    ).toBeVisible();
    // The condominium opens on Estrutura (levels have their own "Remover"); check the team tab.
    await page.getByRole('tab', { name: 'Equipe' }).click();
    await expect(page.getByTestId('demo-accounts-disabled')).toBeVisible();
    await expect(page.getByRole('button', { name: /atribuir|adicionar membro/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /remover/i })).toHaveCount(0);
  });
});

test.describe('demo data', () => {
  test('is isolated: only fictional demo identities, DEMO condominiums, no service key in the build', async () => {
    const emails = localSql(
      "select string_agg(username, ',' order by username) from public.profiles where full_name like '%(demo)'",
    ).split(',');
    expect(emails.sort()).toEqual(DEMO_STAFF.map((s) => s.username).sort());
    // Every demo occurrence belongs to a DEMO condominium and was created by the demo seed.
    expect(
      localSql(`select count(*) from public.occurrences o
                join public.condominiums c on c.id = o.condominium_id
                where c.name like '%(DEMO)' and c.address not like '%(endereço fictício)'`),
    ).toBe('0');
    expect(
      Number(
        localSql(`select count(*) from public.occurrences o
                  join public.condominiums c on c.id = o.condominium_id where c.name like '%(DEMO)'`),
      ),
      // 70 demo manifestations; compliments and suggestions are not occurrences (1.4.0).
    ).toBeGreaterThanOrEqual(50);
    // The demo build gets public values only.
    const env = await readFile(path.join(WEB, '.env.demo.local'), 'utf8');
    const { secret, url } = assertLocalEnv();
    expect(env).not.toContain(secret);
    const keys = env
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split('=')[0]);
    expect(keys.sort()).toEqual([
      'VITE_DEMO_FORMS',
      'VITE_DEMO_MODE',
      'VITE_DEMO_PASSWORD',
      'VITE_PUBLIC_FORM_BASE_URL',
      'VITE_SUPABASE_PUBLISHABLE_KEY',
      'VITE_SUPABASE_URL',
    ]);
    expect(env).toContain(`VITE_SUPABASE_URL=${url}`);
    // Same scanner as the production bundle check (sb_secret_ keys, service_role JWTs, the
    // literal local secret value).
    execFileSync('node', ['scripts/check-bundle-secrets.mjs', 'dist-demo'], {
      cwd: WEB,
      env: { ...process.env, SUPABASE_SECRET_KEY: secret },
      stdio: 'pipe',
    });
  });

  test('has several building structures, histories with different staff, attachments and notifications', async () => {
    const structures = localSql(`select string_agg(c.name || ':' || x.n, '|' order by c.name)
      from public.condominiums c
      join (select condominium_id, count(*) n from public.condominium_levels where is_active group by 1) x
        on x.condominium_id = c.id where c.name like '%(DEMO)'`).split('|');
    expect(structures).toHaveLength(4);
    expect(new Set(structures.map((s) => s.split(':')[1])).size).toBe(4);
    const kinds =
      localSql(`select string_agg(distinct l.kind::text, ',') from public.condominium_levels l
      join public.condominiums c on c.id = l.condominium_id where c.name like '%(DEMO)'`);
    for (const k of ['ground', 'floor', 'garage', 'leisure']) expect(kinds).toContain(k);
    const actors = Number(
      localSql(`select count(distinct actor_name) from public.occurrence_events
                where actor_name like '%(demo)'`),
    );
    expect(actors).toBeGreaterThanOrEqual(6);
    expect(
      Number(localSql('select count(*) from public.manifestation_attachments')),
    ).toBeGreaterThan(0);
    expect(Number(localSql('select count(*) from public.occurrence_attachments'))).toBeGreaterThan(
      0,
    );
    expect(
      Number(
        localSql(
          "select count(distinct occurrence_id) from public.occurrence_events where event_type = 'reopened'",
        ),
      ),
    ).toBeGreaterThan(0);
    expect(
      Number(localSql('select count(*) from public.notifications where read_at is null')),
    ).toBeGreaterThan(0);
    expect(
      Number(localSql('select count(*) from public.occurrences where last_event_at > now()')),
    ).toBe(0);
  });
});

test.describe('dashboard with three indicators', () => {
  test('shows exactly RECEBIDAS / EM ABERTO / ENCERRADAS and matches the database per condominium', async ({
    page,
  }) => {
    await enterAs(page, 'admin');
    const to = new Date().toISOString().slice(0, 10);
    for (const name of [
      'Residencial Jardim Botânico (DEMO)',
      'Condomínio Vila Serena (DEMO)',
      'Edifício Mirante do Lago (DEMO)',
      'Residencial Parque das Acácias (DEMO)',
    ]) {
      const id = condoId(name);
      // Received = occurrences + compliments and suggestions (BR-107/BR-109: no status).
      const [occurrences, open, closed, compliments] =
        localSql(`select count(*), count(*) filter (where closed_at is null),
          count(*) filter (where closed_at is not null),
          (select count(*) from public.manifestations m where m.condominium_id = '${id}'
             and m.category in ('compliment', 'improvement_suggestion'))
          from public.occurrences where condominium_id = '${id}'`)
          .split('|')
          .map(Number);
      expect(occurrences).toBe(open! + closed!);
      const total = occurrences! + compliments!;
      await page.goto(`/admin/dashboard?p=custom&from=2026-01-01&to=${to}&c=${id}`);
      const totals = page.getByTestId('dash-totals');
      await expect(totals.locator('.dash-tile')).toHaveCount(3);
      await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText(
        String(total),
      );
      await expect(page.getByTestId('dash-total-open').locator('dd')).toHaveText(String(open));
      await expect(page.getByTestId('dash-total-closed').locator('dd')).toHaveText(String(closed));
    }
    // Labels are upper-cased by the tile style.
    const shown = await page.getByTestId('dash-totals').innerText();
    for (const l of ['MANIFESTAÇÕES RECEBIDAS', 'EM ABERTO', 'ENCERRADAS'])
      expect(shown).toContain(l);
  });

  test('reopened occurrences are counted once and the same three labels exist in en and es', async ({
    page,
  }) => {
    await enterAs(page, 'coordinator');
    const id = condoId('Residencial Jardim Botânico (DEMO)');
    const to = new Date().toISOString().slice(0, 10);
    await page.goto(`/app/dashboard?p=custom&from=2026-01-01&to=${to}&c=${id}`);
    const value = async (k: string) =>
      Number(await page.getByTestId(`dash-total-${k}`).locator('dd').innerText());
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).not.toHaveText('');
    const compliments = Number(
      localSql(`select count(*) from public.manifestations where condominium_id = '${id}'
        and category in ('compliment', 'improvement_suggestion')`),
    );
    expect(await value('manifestations')).toBe(
      (await value('open')) + (await value('closed')) + compliments,
    );
    // Intermediate states stay available as a filter.
    await page.getByTestId('dash-status').selectOption('awaiting_validation');
    const awaiting =
      localSql(`select count(*) from public.occurrences where condominium_id = '${id}'
      and closed_at is null and supervisor_status = 'completed'`);
    await expect(page.getByTestId('dash-total-manifestations').locator('dd')).toHaveText(awaiting);
    for (const [locale, labels] of [
      ['en', ['REPORTS RECEIVED', 'OPEN', 'CLOSED']],
      ['es', ['MANIFESTACIONES RECIBIDAS', 'ABIERTAS', 'CERRADAS']],
    ] as const) {
      await page.getByTestId('language-selector').click();
      await page.locator(`[role=menuitemradio][lang=${locale}]`).click();
      const text = (await page.getByTestId('dash-totals').innerText()).toUpperCase();
      for (const l of labels) expect(text).toContain(l);
      await expect(page.getByTestId('dash-totals').locator('.dash-tile')).toHaveCount(3);
    }
  });
});

test.describe('occurrences, filters, detail and notifications', () => {
  test('condominium navigation, open/closed filters and detail with the enlarged cause', async ({
    page,
  }) => {
    await enterAs(page, 'coordinator');
    await page.goto('/app/occurrences');
    // TODOS scope: exactly every active condominium (Phase 08 isolation fix). On a demo-only
    // database (CI resets it before this suite) that is the four demo condominiums; other local
    // data, such as the main E2E suite's, is expected here too and is compared exactly, not
    // ignored.
    const active = localSql(
      "select string_agg(name, '|' order by name) from public.condominiums where is_active",
    ).split('|');
    for (const demo of DEMO_CONDOMINIUMS) expect(active).toContain(demo);
    await expect(page.getByTestId('occ-condo-card')).toHaveCount(active.length);
    for (const demo of DEMO_CONDOMINIUMS) {
      await expect(page.getByTestId('occ-condo-card').filter({ hasText: demo })).toHaveCount(1);
    }
    const id = condoId('Residencial Jardim Botânico (DEMO)');
    await page.goto(`/app/occurrences/c/${id}`);
    const [open, closed] = localSql(`select count(*) filter (where closed_at is null),
      count(*) filter (where closed_at is not null) from public.occurrences where condominium_id = '${id}'`)
      .split('|')
      .map(Number);
    await page.getByTestId('occ-filter-open').click();
    await expect(page.getByTestId('occ-card')).toHaveCount(open!);
    await page.getByTestId('occ-filter-closed').click();
    await expect(page.getByTestId('occ-card')).toHaveCount(closed!);
    await page.getByTestId('occ-filter-all').click();
    await expect(page.getByTestId('occ-card')).toHaveCount(open! + closed!);

    // The featured long observation (today) opens with the full text and the large cause.
    const longId = localSql(`select o.id from public.occurrences o join public.manifestations m
      on m.id = o.manifestation_id where m.observation like 'Desde a semana passada%' limit 1`);
    await page.goto(`/app/occurrences/${longId}`);
    await expect(page.getByTestId('occ-head')).toContainText('SOLICITAR ATENÇÃO NA ZELADORIA');
    await expect(page.getByTestId('occ-observation')).toContainText('Obrigado pela atenção');
    await expect(page.getByTestId('occ-history').getByTestId('occ-event').first()).toBeVisible();
    await expect(page.getByTestId('occ-media')).toBeVisible();
  });

  test('notification centre lists demo notifications for the signed-in profile', async ({
    page,
  }) => {
    await enterAs(page, 'supervisor');
    await expect(page.getByTestId('notification-count')).toBeVisible();
    await page.getByTestId('notification-bell').click();
    await expect(page.getByTestId('notification-panel')).toBeVisible();
    expect(await page.getByTestId('notification-item').count()).toBeGreaterThan(0);
  });
});

test.describe('public demo form', () => {
  test('opens from the demo page without login and submits through the real flow', async ({
    page,
    context,
  }) => {
    await page.goto('/demo');
    const [form] = await Promise.all([
      context.waitForEvent('page'),
      page.getByTestId('demo-forms').locator('a').first().click(),
    ]);
    await form.waitForLoadState();
    await expect(form).toHaveURL(/\/q\/[A-Za-z0-9_-]{22}$/);
    await expect(form.locator('.pf__info')).toHaveCount(1);
    await expect(form.locator('.pf__category-hint')).toHaveCount(0);
    await expect(form.getByTestId('pf-guidance')).toHaveCount(0);
    await expect(form.getByTestId('pf-category')).toHaveCount(4);
    const before = Number(localSql('select count(*) from public.manifestations'));
    await form.getByText('SOLICITAR REFORÇO NA LIMPEZA').click();
    await form.getByTestId('pf-observation').fill('Teste da demonstração: piso sujo na portaria.');
    await form.getByTestId('pf-submit').click();
    await expect(form.getByTestId('pf-success')).toBeVisible();
    const protocol = (await form.getByTestId('pf-protocol').innerText()).trim();
    expect(protocol).toMatch(PROTOCOL);
    expect(Number(localSql('select count(*) from public.manifestations'))).toBe(before + 1);
    // Written to the local demo database, into a DEMO condominium.
    expect(
      localSql(`select c.name from public.manifestations m join public.condominiums c
        on c.id = m.condominium_id where m.protocol = '${protocol}'`),
    ).toMatch(/\(DEMO\)$/);
    localSql('delete from private.public_submission_attempts');
  });
});

test.describe('responsive review', () => {
  for (const [label, viewport] of [
    ['iPad portrait', IPAD],
    ['iPad landscape', { width: 1180, height: 820 }],
    ['phone', PHONE],
  ] as const) {
    test(`${label}: demo page, dashboard, lists and detail without horizontal overflow`, async ({
      browser,
    }) => {
      const page = await newPage(browser, viewport);
      await page.goto('/demo');
      await noHorizontalScroll(page);
      await page.getByTestId('demo-enter-admin').click();
      await expect(page.getByTestId('role-badge')).toBeVisible();
      await noHorizontalScroll(page);
      for (const url of [
        '/admin/dashboard',
        '/admin/condominiums',
        `/admin/condominiums/${condoId('Residencial Jardim Botânico (DEMO)')}`,
        '/admin/occurrences',
        `/admin/occurrences/c/${condoId('Edifício Mirante do Lago (DEMO)')}`,
        '/admin/team',
        '/admin/qr-codes',
      ]) {
        await page.goto(url);
        await page.waitForLoadState('networkidle');
        await noHorizontalScroll(page);
      }
      const longId = localSql(`select o.id from public.occurrences o join public.manifestations m
        on m.id = o.manifestation_id where m.observation like 'Desde a semana passada%' limit 1`);
      await page.goto(`/admin/occurrences/${longId}`);
      await expect(page.getByTestId('occ-head')).toBeVisible();
      await noHorizontalScroll(page);
      const forms = page.getByTestId('demo-badge');
      await expect(forms).toBeVisible();
      const box = (await forms.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(32);
      await page.context().close();
    });
  }
});
