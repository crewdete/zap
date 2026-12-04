import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { devices, expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from './fixtures.mjs';
import { assertLocalEnv, loginAndWait, profileId, serviceClient, user } from './helpers';

/**
 * Real screenshots for the Phase 03 visual review, captured from the running app against the
 * local Supabase stack. The data below is TEST DATA (condominiums named "Condomínio Teste …",
 * e-mails @zap.test, labels marked "TESTE"); it is created through the administrator's own
 * session, exactly as the UI would. Opt-in:
 *   CAPTURE_SCREENSHOTS=1 npx playwright test e2e/screenshots-phase03.spec.ts
 */
test.skip(!process.env.CAPTURE_SCREENSHOTS, 'set CAPTURE_SCREENSHOTS=1 to capture');

const OUT = path.resolve(process.cwd(), '..', 'docs', 'screenshots', 'phase-03');
mkdirSync(OUT, { recursive: true });

async function shot(page: Page, name: string, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage, animations: 'disabled' });
}

const AREAS = {
  name: 'Áreas comuns — padrão',
  v1: {
    schema_version: 1,
    title: 'Fale com a equipe Zap Pro',
    intro:
      'Use este canal para pedir reforço na limpeza, chamar a zeladoria, sugerir melhorias ou elogiar.',
    contextual_guidance:
      'Exemplos: lixeira cheia, piso molhado, lâmpada queimada, porta que não fecha.',
    observation_label: 'Observação',
    observation_help: 'Descreva o local exato, se possível.',
    attachment_instructions: 'Se quiser, envie uma foto ou um vídeo curto.',
    confirmation_message: 'Obrigado! A equipe responsável foi avisada.',
  },
};

/** Builds the screenshot data once (idempotent) with the administrator's own JWT. */
async function ensureData() {
  const { url, publishable } = assertLocalEnv();
  const client = createClient(url, publishable!, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({
    email: user('admin').email,
    password: E2E_PASSWORD,
  });
  if (signInError) throw signInError;

  const { data: condos } = await client.from('condominiums').select('id, name');
  const condo = (n: string) => condos!.find((c) => c.name === n)!.id;
  const aurora = condo('Condomínio Teste Aurora');
  const jardins = condo('Condomínio Teste Jardins');

  const { data: existing } = await client.from('qr_templates').select('id, name');
  let areas = existing!.find((t) => t.name === AREAS.name)?.id as string | undefined;
  let garage = existing!.find((t) => t.name === 'Garagem e estacionamento')?.id as
    string | undefined;
  if (!areas) {
    const r = await client.rpc('admin_create_template', {
      p_name: AREAS.name,
      p_description: 'Texto padrão para halls, salões e áreas de lazer.',
      p_definition: AREAS.v1,
    });
    if (r.error) throw r.error;
    areas = r.data as string;
  }
  if (!garage) {
    const r = await client.rpc('admin_create_template', {
      p_name: 'Garagem e estacionamento',
      p_description: 'Orientações específicas para garagens.',
      p_definition: {
        schema_version: 1,
        title: 'Garagem — fale com a equipe',
        contextual_guidance:
          'Informe a vaga ou a coluna mais próxima. Ex.: óleo no piso, lâmpada apagada.',
        observation_label: 'Observação',
        confirmation_message: 'Obrigado! A equipe foi avisada.',
      },
    });
    if (r.error) throw r.error;
    garage = r.data as string;
  }

  const { data: envs } = await client.from('environments').select('id, name, condominium_id');
  const envSpec: [string, string, string | null, string | null, string][] = [
    [aurora, 'Hall de entrada', 'Torre A, térreo', null, areas],
    [
      aurora,
      'Garagem G1',
      'Subsolo 1',
      'Vagas numeradas de 1 a 80. Informe o número da vaga.',
      garage,
    ],
    [
      aurora,
      'Salão de festas',
      'Torre B, térreo',
      'Após eventos, a limpeza é feita até as 10h.',
      areas,
    ],
    [aurora, 'Academia', 'Torre B, 1º andar', null, areas],
    [aurora, 'Piscina', 'Área de lazer', null, areas],
    [jardins, 'Hall de entrada', 'Portaria principal', null, areas],
    [jardins, 'Elevadores', 'Bloco 1', null, areas],
  ];
  const envIds: Record<string, string> = {};
  let order = 10;
  for (const [condoId, name, location, guidance, template] of envSpec) {
    let id = envs!.find((e) => e.condominium_id === condoId && e.name === name)?.id as
      string | undefined;
    if (!id) {
      const r = await client
        .from('environments')
        .insert({
          condominium_id: condoId,
          name,
          location,
          resident_guidance: guidance,
          sort_order: order,
        })
        .select('id')
        .single();
      if (r.error) throw r.error;
      id = r.data.id as string;
      await client
        .from('qr_template_environments')
        .insert({ template_id: template, environment_id: id });
    }
    order += 10;
    envIds[`${condoId}:${name}`] = id;
  }

  const { count } = await client.from('qr_codes').select('*', { count: 'exact', head: true });
  if (!count) {
    const qrs: [string, string, string | null][] = [
      [`${aurora}:Hall de entrada`, areas, 'Porta principal'],
      [`${aurora}:Garagem G1`, garage, 'Rampa de acesso'],
      [`${aurora}:Garagem G1`, garage, 'Elevador do subsolo'],
      [`${aurora}:Salão de festas`, areas, null],
      [`${aurora}:Academia`, areas, null],
      [`${jardins}:Hall de entrada`, areas, 'Portaria'],
    ];
    for (const [env, template, label] of qrs) {
      const r = await client
        .from('qr_codes')
        .insert({ environment_id: envIds[env], template_id: template, label });
      if (r.error) throw r.error;
    }
    // v2 of the common-areas template only for new QR Codes → existing ones show "previous version".
    const v2 = await client.rpc('admin_save_template_version', {
      p_template_id: areas,
      p_definition: { ...AREAS.v1, instructions: 'Escolha uma das quatro opções abaixo.' },
      p_apply_mode: 'new_only',
    });
    if (v2.error) throw v2.error;
    const r = await client.from('qr_codes').insert({
      environment_id: envIds[`${aurora}:Piscina`],
      template_id: areas,
      label: 'Portão da piscina',
    });
    if (r.error) throw r.error;
  }
  await client.auth.signOut();
  return { aurora, areas: areas!, garage: garage! };
}

let data: Awaited<ReturnType<typeof ensureData>>;
test.beforeAll(async () => {
  data = await ensureData();
});

async function qrId(label: string) {
  const { data: row } = await serviceClient()
    .from('qr_codes')
    .select('id')
    .eq('label', label)
    .single();
  return row!.id as string;
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  test('condominiums and environments', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/condominiums');
    await expect(page.getByTestId('condominium-table')).toBeVisible();
    await shot(page, '01-condominiums-desktop');
    await page.getByRole('button', { name: 'Novo condomínio' }).click();
    await page.locator('#condominium-name').fill('Condomínio Teste Bela Vista');
    await page.locator('#condominium-address').fill('Rua de Teste, 400');
    await shot(page, '01b-condominium-create-dialog');
    await page.getByRole('button', { name: 'Cancelar' }).click();

    await page.goto(`/admin/condominiums/${data.aurora}`);
    await expect(page.getByTestId('environment-item')).toHaveCount(5);
    await shot(page, '03-condominium-detail-environments', true);
    await page
      .getByTestId('environment-item')
      .filter({ hasText: 'Garagem G1' })
      .getByRole('button', { name: 'Editar' })
      .click();
    await expect(page.getByTestId('environment-dialog')).toBeVisible();
    await shot(page, '03b-environment-edit-dialog');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('tab', { name: 'Equipe' }).click();
    await expect(page.getByTestId('assigned-staff')).toBeVisible();
    await shot(page, '03c-condominium-team');
    await page.getByRole('tab', { name: 'QR Codes' }).click();
    await expect(page.getByTestId('qr-table')).toBeVisible();
    await shot(page, '10-qr-management-condominium', true);
  });

  test('staff', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/team');
    await expect(page.getByTestId('staff-table')).toBeVisible();
    await shot(page, '04-staff-management');
    const id = await profileId(user('assignedCoordinator').email);
    await page.goto(`/admin/team/${id}`);
    await expect(page.getByTestId('effective-permissions')).toBeVisible();
    await shot(page, '05-staff-permissions-assignments', true);
    await page.goto('/admin/team/new');
    await page.locator('#staff-name').fill('Pessoa de Teste');
    await page.locator('#staff-email').fill('pessoa.teste@zap.test');
    await page.getByText('Coordenador', { exact: true }).click();
    await shot(page, '05b-staff-invite', true);
    const sup = await profileId(user('supervisor').email);
    await page.goto(`/admin/team/${sup}`);
    await page.getByRole('button', { name: 'Suspender' }).click();
    await page.locator('#status-reason').fill('Afastamento temporário (teste)');
    await shot(page, '05c-staff-suspend-dialog');
  });

  test('templates', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/templates');
    await expect(page.getByTestId('template-table')).toBeVisible();
    await shot(page, '06-templates-list');
    await page.goto(`/admin/templates/${data.areas}`);
    await expect(page.getByTestId('version-history')).toBeVisible();
    await shot(page, '07-template-editor-desktop', true);
    await page
      .locator('#template-confirmation_message')
      .fill('Obrigado! A equipe responsável foi avisada e vai verificar.');
    await page.getByRole('button', { name: 'Salvar nova versão' }).click();
    await expect(page.getByTestId('apply-decision')).toBeVisible();
    await page.getByText('Aplicar somente a novos QR Codes').click();
    await shot(page, '09-template-version-decision');
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Cancelar' }).click();
  });

  test('QR Codes', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/qr-codes');
    await expect(page.getByTestId('qr-table')).toBeVisible();
    await shot(page, '10b-qr-management-all');
    await page.getByRole('button', { name: 'Gerar QR Code' }).click();
    await page.locator('#qr-condominium').selectOption({ label: 'Condomínio Teste Aurora' });
    await page.locator('#qr-environment').selectOption({ label: 'Academia' });
    await page.locator('#qr-template').selectOption({ label: AREAS.name });
    await shot(page, '10c-qr-generate-dialog');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await page.goto(`/admin/qr-codes/${await qrId('Rampa de acesso')}`);
    await expect(page.getByTestId('qr-label')).toBeVisible();
    await shot(page, '11-qr-preview-download-desktop', true);
  });
});

test.describe('mobile', () => {
  const pixel = { ...devices['Pixel 7'] } as Partial<(typeof devices)['Pixel 7']>;
  delete pixel.defaultBrowserType;
  test.use(pixel);

  test('condominiums', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto('/admin/condominiums');
    await expect(page.getByTestId('condominium-table')).toBeVisible();
    await shot(page, '02-condominiums-mobile', true);
  });

  test('template editor', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto(`/admin/templates/${data.garage}`);
    await expect(page.getByTestId('version-history')).toBeVisible();
    await shot(page, '08-template-editor-mobile');
    await page.getByTestId('fixed-categories').scrollIntoViewIfNeeded();
    await shot(page, '08b-template-editor-mobile-categories');
  });

  test('QR preview', async ({ page }) => {
    await loginAndWait(page, 'admin');
    await page.goto(`/admin/qr-codes/${await qrId('Porta principal')}`);
    await expect(page.getByTestId('qr-label')).toBeVisible();
    await shot(page, '12-qr-preview-download-mobile', true);
  });
});
