import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { localSql, profileId, resetPublicFormLimits, serviceClient, user } from './helpers';
import {
  accessToken,
  condominiumWithQr,
  createStaff,
  loginAs,
  rpcAs,
  submitManifestation,
  type Staff,
} from './phase05helpers';
import { E2E_PASSWORD } from './fixtures.mjs';

/**
 * Real screenshots for the Phase 06 review, captured from the running app against the local
 * Supabase stack. TEST DATA only ("Condomínio Teste …", "(teste)" staff names, @zap.test
 * e-mails). Workflow actions go through the real database functions; afterwards the LOCAL
 * test database spreads each test occurrence's history over the last weeks (same order, same
 * events) so that the dashboard shows realistic durations and volume instead of everything
 * happening in the same second. Nothing is drawn or composed: every image is the live app.
 * Opt-in:  CAPTURE_SCREENSHOTS=1 npx playwright test e2e/screenshots-phase06.spec.ts
 * Run it on a freshly reset local database so only the seed and this data are present.
 */
test.skip(!process.env.CAPTURE_SCREENSHOTS, 'set CAPTURE_SCREENSHOTS=1 to capture');
test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);

const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-06');
const ASSETS = path.resolve(process.cwd(), 'e2e', 'assets');
mkdirSync(OUT, { recursive: true });

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

const LONG_OBSERVATION = [
  'Desde a semana passada a lâmpada do corredor do 3º andar pisca à noite e, quando apaga, o corredor fica completamente escuro perto da escada de emergência.',
  'Ontem uma moradora idosa quase tropeçou no último degrau. Também notei que a tampa da caixa de passagem ao lado do elevador de serviço está solta e faz barulho quando alguém passa por cima.',
  'Peço, por favor, que verifiquem as duas coisas e, se possível, avisem na portaria quando estiver resolvido. Obrigado pela atenção! (texto de teste)',
].join('\n\n');

interface Place {
  condoId: string;
  condoName: string;
  envs: { id: string; name: string; token: string }[];
}

async function addEnvironment(condoId: string, name: string) {
  const svc = serviceClient();
  const adminId = await profileId(user('admin').email);
  const { data: levels } = await svc
    .from('condominium_levels')
    .select('id, kind')
    .eq('condominium_id', condoId);
  const level = levels!.find((l) => l.kind === 'ground') ?? levels![0]!;
  const { data: env, error } = await svc
    .from('environments')
    .insert({ condominium_id: condoId, name, level_id: level.id, created_by: adminId })
    .select('id')
    .single();
  if (error) throw error;
  const { data: qr, error: e2 } = await svc
    .from('qr_codes')
    .insert({ environment_id: env.id, label: 'TESTE', created_by: adminId })
    .select('public_token')
    .single();
  if (e2) throw e2;
  return { id: env.id as string, name, token: qr.public_token as string };
}

async function place(label: string, envNames: string[]): Promise<Place> {
  const first = await condominiumWithQr(label, envNames[0]);
  const envs = [{ id: first.envId, name: envNames[0]!, token: first.token }];
  for (const n of envNames.slice(1)) envs.push(await addEnvironment(first.condo.id, n));
  return { condoId: first.condo.id, condoName: first.condo.name, envs };
}

async function staff(
  key: string,
  displayName: string,
  role: 'coordinator' | 'supervisor',
  scope: 'all' | 'assigned',
  condos: string[],
): Promise<Staff> {
  const s = await createStaff(key, role, scope, condos);
  await serviceClient().from('profiles').update({ full_name: displayName }).eq('id', s.id);
  return { ...s, name: displayName };
}

async function open(browser: Browser, mobile: boolean, who: Staff | 'admin' | null) {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    deviceScaleFactor: 2,
    ...(mobile ? MOBILE : DESKTOP),
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    // Headless browsers report "denied"; keep the bell in its neutral state.
    Object.defineProperty(Notification, 'permission', { get: () => 'default' });
  });
  if (who === 'admin') {
    await page.goto('/login');
    await page.locator('#username').fill(user('admin').username);
    await page.locator('#password').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.getByTestId('role-badge')).toBeVisible();
  } else if (who) {
    await loginAs(page, who);
  }
  const later = page.getByTestId('push-prompt-later');
  if (who && (await later.count())) await later.click();
  return page;
}

async function shot(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  const file = path.join(OUT, `${name}.png`);
  if (!fullPage) {
    await page.waitForTimeout(200);
    await page.screenshot({ path: file, animations: 'disabled' });
    return;
  }
  const original = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: original.width, height: Math.max(height, original.height) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: file, animations: 'disabled' });
  await page.setViewportSize(original);
}

async function shotOf(page: Page, testId: string, name: string) {
  const el = page.getByTestId(testId);
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await el.screenshot({ path: path.join(OUT, `${name}.png`), animations: 'disabled' });
}

async function act(token: string, fn: string, id: string, note?: string) {
  const res = await rpcAs(token, fn, { p_occurrence_id: id, ...(note ? { p_note: note } : {}) });
  expect(res.status, `${fn}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
}

/**
 * LOCAL test data only: moves one occurrence's history back in time. The first event goes to
 * `startDaysAgo` days ago (+ an hour of day), each later event follows the previous one by a
 * plausible gap for its step. Event order, actors and content are unchanged.
 */
function spreadHistory(ids: { id: string; daysAgo: number; seed: number }[]) {
  const values = ids.map((x) => `('${x.id}'::uuid, ${x.daysAgo}, ${x.seed})`).join(',');
  localSql(`
    set session_replication_role = replica;
    do $$
    declare
      r record; ev record; t timestamptz; gap interval;
    begin
      for r in select * from (values ${values}) v(id, days_ago, seed) loop
        perform setseed(((r.seed % 1000) / 1000.0)::float8);
        t := date_trunc('day', now() - make_interval(days => r.days_ago))
             + make_interval(hours => 7 + floor(random() * 12)::int, mins => floor(random() * 60)::int);
        for ev in select id, event_type, to_status from public.occurrence_events
                  where occurrence_id = r.id order by created_at, id loop
          gap := case
            when ev.event_type = 'created' then interval '0'
            when ev.to_status = 'notified' then interval '0'
            when ev.to_status = 'assumed' then make_interval(mins => 15 + floor(random() * 220)::int)
            when ev.to_status = 'acknowledged' then make_interval(mins => 8 + floor(random() * 110)::int)
            when ev.to_status = 'in_execution' then make_interval(mins => 5 + floor(random() * 80)::int)
            when ev.to_status = 'monitoring' then make_interval(mins => 3 + floor(random() * 25)::int)
            when ev.to_status = 'completed' then make_interval(mins => 40 + floor(random() * 700)::int)
            when ev.to_status = 'completion_validated' then make_interval(mins => 30 + floor(random() * 1400)::int)
            when ev.event_type = 'closed' then interval '0'
            else make_interval(mins => 10 + floor(random() * 50)::int)
          end;
          t := t + gap;
          update public.occurrence_events set created_at = t where id = ev.id;
        end loop;
        update public.occurrences o set
          opened_at = (select min(created_at) from public.occurrence_events where occurrence_id = r.id),
          last_event_at = (select max(created_at) from public.occurrence_events where occurrence_id = r.id),
          closed_at = case when o.closed_at is null then null else
            (select max(created_at) from public.occurrence_events where occurrence_id = r.id and event_type = 'closed') end
        where o.id = r.id;
        update public.manifestations m set submitted_at = o.opened_at
          from public.occurrences o where o.id = r.id and m.id = o.manifestation_id;
      end loop;
    end $$;
  `);
}

let a: Place;
let b: Place;
let c: Place;
let general: Staff;
let encA: Staff;
let encB: Staff;
let longId = '';
let shortId = '';
let progressId = '';

test('seed realistic test data', async () => {
  a = await place('Jardim das Flores', ['Hall social', 'Elevador social', 'Garagem G1', 'Piscina']);
  b = await place('Bela Vista', ['Portaria', 'Salão de festas', 'Academia']);
  c = await place('Parque das Águas', ['Hall de entrada', 'Playground']);
  general = await staff('p6coordgeral', 'Marina Costa (teste)', 'coordinator', 'all', []);
  encA = await staff('p6encA', 'Rafael Lima (teste)', 'supervisor', 'assigned', [a.condoId]);
  encB = await staff('p6encB', 'Juliana Alves (teste)', 'supervisor', 'assigned', [
    b.condoId,
    c.condoId,
  ]);
  const coordToken = await accessToken(general.email);
  const encToken = { [a.condoId]: await accessToken(encA.email) } as Record<string, string>;
  encToken[b.condoId] = await accessToken(encB.email);
  encToken[c.condoId] = await accessToken(encB.email);

  const cats = [
    'cleaning_reinforcement',
    'caretaking_attention',
    'cleaning_reinforcement',
    'improvement_suggestion',
    'caretaking_attention',
    'compliment',
    'cleaning_reinforcement',
    'caretaking_attention',
  ];
  const notes = [
    'Piso molhado perto da porta do elevador.',
    'Lâmpada queimada no corredor.',
    'Lixeira cheia desde ontem.',
    'Sugiro colocar um suporte para guarda-chuvas.',
    'Portão da garagem fazendo barulho ao fechar.',
    'Equipe muito atenciosa hoje de manhã. Obrigado!',
    null,
    'Torneira do vestiário pingando.',
  ];
  // Where and how far each test occurrence goes: 0 = received, 1 = assumed, 2 = acknowledged,
  // 3 = in execution, 4 = completed (awaiting validation), 5 = validated (closed).
  const plan: { p: Place; env: number; stage: number }[] = [];
  const stages = [5, 5, 5, 4, 3, 2, 1, 0, 5, 5, 3, 0, 5, 1, 5, 4, 5, 2, 0, 5, 5, 5, 3, 1];
  const envOrder = [0, 0, 1, 2, 0, 3, 1, 0, 2, 0, 1, 3];
  stages.forEach((stage, i) => {
    const p = i % 6 < 3 ? a : i % 6 < 5 ? b : c;
    plan.push({ p, env: envOrder[i % envOrder.length]! % p.envs.length, stage });
  });

  const spread: { id: string; daysAgo: number; seed: number }[] = [];
  for (const [i, item] of plan.entries()) {
    resetPublicFormLimits();
    const { occurrenceId } = await submitManifestation(item.p.envs[item.env]!.token, {
      category: cats[i % cats.length],
      observation: notes[i % notes.length] ? `${notes[i % notes.length]} (teste)` : null,
    });
    const enc = encToken[item.p.condoId]!;
    if (item.stage >= 1) await act(enc, 'occurrence_assume', occurrenceId);
    if (item.stage >= 2) await act(coordToken, 'occurrence_acknowledge', occurrenceId);
    if (item.stage >= 3) await act(enc, 'occurrence_start_execution', occurrenceId);
    if (item.stage >= 4) {
      await act(coordToken, 'occurrence_monitor', occurrenceId);
      await act(enc, 'occurrence_complete', occurrenceId, 'Serviço realizado (teste).');
    }
    if (item.stage >= 5) await act(coordToken, 'occurrence_validate', occurrenceId);
    spread.push({ id: occurrenceId, daysAgo: 1 + ((i * 7) % 27), seed: 101 + i * 37 });
  }
  spreadHistory(spread);

  // Occurrences used on the detail screenshots (kept recent: today).
  const photo = await readFile(path.join(ASSETS, 'photo.jpg'));
  resetPublicFormLimits();
  longId = (
    await submitManifestation(a.envs[1]!.token, {
      category: 'caretaking_attention',
      observation: LONG_OBSERVATION,
      files: [{ kind: 'photo', mime: 'image/jpeg', name: 'foto.jpg', bytes: photo }],
    })
  ).occurrenceId;
  shortId = (
    await submitManifestation(a.envs[0]!.token, {
      category: 'cleaning_reinforcement',
      observation: 'Piso molhado na entrada (teste).',
    })
  ).occurrenceId;
  progressId = (
    await submitManifestation(a.envs[2]!.token, {
      category: 'caretaking_attention',
      observation: 'Portão da garagem não fecha sozinho (teste).',
      files: [{ kind: 'photo', mime: 'image/jpeg', name: 'portao.jpg', bytes: photo }],
    })
  ).occurrenceId;
  await act(encToken[a.condoId]!, 'occurrence_assume', progressId);
  await act(coordToken, 'occurrence_acknowledge', progressId, 'Ciente, pode executar.');
  await act(encToken[a.condoId]!, 'occurrence_start_execution', progressId, 'A caminho.');
});

test('dashboard', async ({ browser }) => {
  const admin = await open(browser, false, 'admin');
  await admin.goto('/admin/dashboard');
  await expect(admin.getByTestId('dash-totals')).toBeVisible();
  await shot(admin, '01-dashboard-adm-desktop', true);

  const coord = await open(browser, false, general);
  await coord.goto('/app/dashboard');
  await expect(coord.getByTestId('dash-totals')).toBeVisible();
  await shot(coord, '02-dashboard-general-coordinator-desktop');
  await coord.getByTestId('dash-condominium').selectOption(a.condoId);
  await coord.getByTestId('dash-category').selectOption('caretaking_attention');
  await expect(coord.getByTestId('dash-active-filters')).toContainText('2');
  await shot(coord, '03-dashboard-filters-applied', true);
  await coord.goto('/app/dashboard?p=90');
  await expect(coord.getByTestId('dash-environments')).toBeVisible();
  await shotOf(coord, 'dash-environments', '04-dashboard-environment-analysis');
  await shotOf(coord, 'dash-categories', '05-dashboard-category-analysis');
  await shotOf(coord, 'dash-performance', '06-dashboard-performance');

  const mobile = await open(browser, true, general);
  await mobile.goto('/app/dashboard');
  await expect(mobile.getByTestId('dash-totals')).toBeVisible();
  await shot(mobile, '07-dashboard-mobile', true);
  for (const p of [admin, coord, mobile]) await p.context().close();
});

test('occurrence detail', async ({ browser }) => {
  const enc = await open(browser, false, encA);
  await enc.goto(`/app/occurrences/${longId}`);
  await expect(enc.getByTestId('occ-observation')).toBeVisible();
  await shotOf(enc, 'occ-head', '08-detail-category-enlarged');
  await shot(enc, '10-detail-long-observation-desktop', true);
  await enc.goto(`/app/occurrences/${shortId}`);
  await expect(enc.getByTestId('occ-observation')).toBeVisible();
  await shot(enc, '09-detail-short-observation-desktop', true);
  await enc.goto(`/app/occurrences/${progressId}`);
  await expect(enc.getByTestId('occ-action-complete')).toBeVisible();
  await shot(enc, '12-detail-cards-rearranged-desktop', true);
  await shot(enc, '17-encarregado-occurrence');

  const mob = await open(browser, true, encA);
  await mob.goto(`/app/occurrences/${longId}`);
  await expect(mob.getByTestId('occ-observation')).toBeVisible();
  await shot(mob, '11-detail-long-observation-mobile', true);

  const coord = await open(browser, false, general);
  await coord.goto(`/app/occurrences/${progressId}`);
  await expect(coord.getByTestId('occ-action-monitor')).toBeVisible();
  await shot(coord, '18-coordinator-occurrence');
  await coord.getByTestId('notification-bell').click();
  await expect(coord.getByTestId('notification-panel')).toBeVisible();
  await shot(coord, '19-notification-centre');
  for (const p of [enc, mob, coord]) await p.context().close();
});

test('public form and main interface', async ({ browser }) => {
  const page = await open(browser, true, null);
  resetPublicFormLimits();
  await page.goto(`/q/${c.envs[0]!.token}`);
  await expect(page.getByTestId('pf-anonymous')).toBeVisible();
  await shot(page, '13-public-form-info-box-mobile');
  await page.getByTestId('pf-categories').scrollIntoViewIfNeeded();
  await shotOf(page, 'pf-categories', '14-public-form-categories-no-hints-mobile');
  await page.getByTestId('pf-category').nth(1).click();
  await page.getByTestId('pf-observation').fill('Lâmpada queimada no hall (teste).');
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('pf-protocol')).toBeVisible();
  await shot(page, '15-public-form-confirmation-mobile');
  await page.context().close();

  const admin = await open(browser, false, 'admin');
  await shot(admin, '16-adm-main-interface');
  await admin.context().close();
});
