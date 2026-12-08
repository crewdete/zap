import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { assertLocalEnv, localSql, restAs, serviceClient, user } from './helpers';
import {
  accessToken,
  condominiumWithQr,
  createStaff,
  enableLocalDispatch,
  loginAs,
  mediaAs,
  MOCK_PUSH_ORIGIN,
  PROTOCOL,
  rpcAs,
  RUN,
  startMockPushService,
  submitManifestation,
  waitForPushes,
  type Staff,
} from './phase05helpers';
import { verifyVapid } from './webpushDecrypt';
import { E2E_PASSWORD } from './fixtures.mjs';

/**
 * Phase 05 validation against the real local stack (Postgres + RLS, Auth, Storage, Realtime,
 * Edge Functions, pg_net): occurrences, both status flows, evidence, attachments through
 * signed URLs, internal notifications, Web Push delivery, deep links, isolation and API
 * bypass attempts. Each run uses its own condominiums and staff (suffix RUN).
 */

const ASSETS = path.resolve(process.cwd(), 'e2e', 'assets');

let world: {
  a: Awaited<ReturnType<typeof condominiumWithQr>>;
  b: Awaited<ReturnType<typeof condominiumWithQr>>;
  sup1: Staff;
  sup2: Staff;
  coord: Staff;
  outsider: Staff;
};

test.beforeAll(async () => {
  enableLocalDispatch();
  const a = await condominiumWithQr('Ocorrências A');
  const b = await condominiumWithQr('Ocorrências B', 'Garagem');
  world = {
    a,
    b,
    sup1: await createStaff('encarregado1', 'supervisor', 'assigned', [a.condo.id]),
    sup2: await createStaff('encarregado2', 'supervisor', 'assigned', [a.condo.id]),
    coord: await createStaff('coordenadora', 'coordinator', 'assigned', [a.condo.id]),
    outsider: await createStaff('outro', 'supervisor', 'assigned', [b.condo.id]),
  };
});

test.afterAll(async () => {
  await serviceClient()
    .from('condominiums')
    .update({ is_active: false, archived_at: new Date().toISOString() })
    .like('name', `Condomínio Teste % ${RUN}`)
    .eq('is_active', true);
});

/** The app's configured VAPID public key (web/.env.local), which must sign every push. */
async function vapidPublicKey(): Promise<string> {
  const env = await readFile(path.resolve(process.cwd(), '.env.local'), 'utf8');
  const key = /^VITE_VAPID_PUBLIC_KEY=(.+)$/m.exec(env)?.[1]?.trim();
  if (!key) throw new Error('VITE_VAPID_PUBLIC_KEY missing from web/.env.local');
  return key;
}

async function newPage(browser: Browser, opts: Parameters<Browser['newContext']>[0] = {}) {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    locale: 'pt-BR',
    ...opts,
  });
  return context.newPage();
}

async function openAction(page: Page, action: string, note?: string) {
  await page.getByTestId(`occ-action-${action}`).click();
  const dialog = page.getByTestId('occ-action-dialog');
  await expect(dialog).toBeVisible();
  if (note !== undefined) await dialog.locator('#occ-note').fill(note);
  return dialog;
}

async function confirmAction(page: Page, action: string, note?: string) {
  const dialog = await openAction(page, action, note);
  await dialog.getByTestId('occ-action-confirm').click();
  await expect(dialog).toHaveCount(0);
}

// ------------------------------------------------------------------------------- workflow (UI)
test.describe('occurrence workflow', () => {
  test('resident → encarregado and coordinator flows, live updates, evidence, closure, reopen', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const photo = await readFile(path.join(ASSETS, 'photo.jpg'));
    const { protocol, occurrenceId } = await submitManifestation(world.a.token, {
      category: 'caretaking_attention',
      observation: 'Lâmpada queimada perto do elevador social.',
      files: [{ kind: 'photo', mime: 'image/jpeg', name: 'foto.jpg', bytes: photo }],
    });

    // --- encarregado: bell, condominium card, list, detail
    const sup = await newPage(browser);
    await loginAs(sup, world.sup1);
    await expect(sup.getByTestId('notification-count')).toBeVisible();
    await sup.getByRole('link', { name: 'Ocorrências' }).click();
    const card = sup.getByTestId('occ-condo-card').filter({ hasText: world.a.condo.name });
    await expect(card.getByTestId('occ-condo-unread')).toHaveText('1');
    await expect(card.getByTestId('occ-condo-open')).toHaveText('1 em aberto');
    await card.click();
    const item = sup.locator(`[data-testid="occ-card"][data-protocol="${protocol}"]`);
    // Phase 08: every location reads PARENT → CHILD.
    await expect(item).toContainText('TÉRREO → Hall de entrada');
    await expect(item).toContainText('SOLICITAR ATENÇÃO NA ZELADORIA');
    await expect(item).toContainText('Lâmpada queimada perto do elevador social.');
    await expect(item.getByTestId('occ-unread')).toBeVisible();
    await expect(item.getByTestId('occ-supervisor-status')).toContainText('NOTIFICADO');
    await expect(item.getByTestId('occ-coordinator-status')).toContainText('NOTIFICADO');
    await item.click();
    await expect(sup).toHaveURL(`/app/occurrences/${occurrenceId}`);
    await expect(sup.getByTestId('occ-observation')).toHaveText(
      'Lâmpada queimada perto do elevador social.',
    );
    // Opening the occurrence marks its notification read.
    await expect(sup.getByTestId('notification-count')).toHaveCount(0);

    // Resident attachment through a short-lived signed URL.
    await sup.getByTestId('occ-resident-media').getByTestId('media-open').click();
    await expect(sup.getByTestId('media-image')).toBeVisible();
    const src = await sup.getByTestId('media-image').getAttribute('src');
    expect(src).toContain('/storage/v1/object/sign/manifestation-attachments/');
    expect(
      await sup.getByTestId('media-image').evaluate((img: HTMLImageElement) => img.naturalWidth),
    ).toBeGreaterThan(0);
    await sup.getByTestId('media-viewer').getByRole('button', { name: 'Fechar' }).first().click();

    // ASSUMIDO (no CIENTE needed), then EXECUÇÃO is blocked until CIENTE.
    await expect(sup.getByTestId('occ-action-start_execution')).toHaveCount(0);
    await confirmAction(sup, 'assume');
    await expect(sup.getByTestId('occ-flow-supervisor-current')).toHaveText('ASSUMIDO');
    await expect(sup.getByTestId('occ-assignee')).toHaveText(`Assumida por ${world.sup1.name}`);
    await expect(sup.getByTestId('occ-waiting-ack')).toBeVisible();
    await expect(sup.getByTestId('occ-action-start_execution')).toBeDisabled();

    // --- another encarregado can view but not continue
    const sup2 = await newPage(browser);
    await loginAs(sup2, world.sup2);
    await sup2.goto(`/app/occurrences/${occurrenceId}`);
    await expect(sup2.getByTestId('occ-assigned-other')).toContainText(world.sup1.name);
    await expect(sup2.getByTestId('occ-actions').getByRole('button')).toHaveCount(0);
    await sup2.context().close();

    // --- coordinator: CIENTE; the encarregado's screen updates live (Realtime), no reload
    const coord = await newPage(browser);
    await loginAs(coord, world.coord);
    await expect(coord.getByTestId('notification-count')).toHaveText('2'); // new + ASSUMIDO
    await coord.getByTestId('notification-bell').click();
    const notes = coord.getByTestId('notification-item');
    await expect(notes.first()).toContainText('Ocorrência assumida');
    await expect(notes.first()).toContainText(protocol);
    await notes.first().click();
    await expect(coord).toHaveURL(`/app/occurrences/${occurrenceId}`);
    await expect(coord.getByTestId('notification-count')).toHaveCount(0);
    await expect(coord.getByTestId('occ-action-assume')).toHaveCount(0); // never the encarregado flow
    await expect(coord.getByTestId('occ-action-monitor')).toHaveCount(0); // strict order
    await confirmAction(coord, 'acknowledge', 'Ciente, pode executar.');
    await expect(coord.getByTestId('occ-flow-coordinator-current')).toHaveText('CIENTE');

    await expect(sup.getByTestId('occ-action-start_execution')).toBeEnabled({ timeout: 15_000 });
    await expect(sup.getByTestId('occ-waiting-ack')).toHaveCount(0);
    // The CIENTE notification arrived; the occurrence is open on screen, so it is already read.
    await sup.getByTestId('notification-bell').click();
    const ack = sup.getByTestId('notification-item').first();
    await expect(ack).toContainText('Coordenação registrou CIENTE');
    await expect(ack).not.toHaveAttribute('data-unread', 'true');
    await expect(sup.getByTestId('notification-count')).toHaveCount(0);
    await sup.keyboard.press('Escape');

    // --- EXECUÇÃO with evidence
    await confirmAction(sup, 'start_execution', 'Indo trocar a lâmpada.');
    await expect(sup.getByTestId('occ-flow-supervisor-current')).toHaveText('EXECUÇÃO');
    const evidence = await openAction(sup, 'add_evidence', 'Troca em andamento.');
    await evidence.getByTestId('evidence-input').setInputFiles(path.join(ASSETS, 'photo.jpg'));
    await expect(evidence.getByTestId('evidence-item')).toHaveAttribute('data-status', 'done', {
      timeout: 20_000,
    });
    await evidence.getByTestId('occ-action-confirm').click();
    await expect(evidence).toHaveCount(0);
    await expect(sup.getByTestId('occ-evidence-execution').getByTestId('media-open')).toHaveCount(
      1,
    );

    // A fake photo is refused by the server's content check.
    const bad = await openAction(sup, 'add_evidence');
    await bad.getByTestId('evidence-input').setInputFiles({
      name: 'falsa.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('this is not a jpeg at all'),
    });
    await expect(bad.getByTestId('evidence-item')).toHaveAttribute('data-status', 'failed', {
      timeout: 20_000,
    });
    await expect(bad.getByTestId('evidence-problem')).toHaveText(
      'O arquivo não corresponde ao formato informado.',
    );
    await bad.getByRole('button', { name: 'Cancelar' }).click();

    // --- coordinator: MONITORAMENTO + intervention; validation waits for CONCLUÍDO
    await expect(coord.getByTestId('occ-flow-supervisor-current')).toHaveText('EXECUÇÃO', {
      timeout: 15_000,
    });
    await confirmAction(coord, 'monitor');
    await expect(coord.getByTestId('occ-action-validate')).toHaveCount(0);
    await confirmAction(coord, 'observe', 'Intervenção: verificar também o reator.');
    await expect(coord.getByTestId('occ-history')).toContainText(
      'Intervenção: verificar também o reator.',
    );

    // --- CONCLUÍDO with completion evidence
    const complete = await openAction(sup, 'complete', 'Lâmpada e reator trocados.');
    await complete.getByTestId('evidence-input').setInputFiles(path.join(ASSETS, 'photo.jpg'));
    await expect(complete.getByTestId('evidence-item')).toHaveAttribute('data-status', 'done', {
      timeout: 20_000,
    });
    await complete.getByTestId('occ-action-confirm').click();
    await expect(complete).toHaveCount(0);
    await expect(sup.getByTestId('occ-flow-supervisor-current')).toHaveText('CONCLUÍDO');
    await expect(sup.getByTestId('occ-closed-banner')).toHaveCount(0); // not closed yet (BR-13)

    // Evidence review by the coordinator (signed URL of staff evidence).
    await expect(
      coord.getByTestId('occ-evidence-completion').getByTestId('media-open'),
    ).toHaveCount(1, {
      timeout: 15_000,
    });
    await coord.getByTestId('occ-evidence-completion').getByTestId('media-open').click();
    await expect(coord.getByTestId('media-image')).toBeVisible();
    expect(await coord.getByTestId('media-image').getAttribute('src')).toContain(
      '/storage/v1/object/sign/occurrence-evidence/',
    );
    await coord.getByTestId('media-viewer').getByRole('button', { name: 'Fechar' }).first().click();

    // --- CONCLUSÃO VALIDADA ⇒ OCORRÊNCIA ENCERRADA! on both screens
    await confirmAction(coord, 'validate', 'Conferido no local.');
    await expect(coord.getByTestId('occ-closed-banner')).toHaveText('OCORRÊNCIA ENCERRADA!');
    await expect(sup.getByTestId('occ-closed-banner')).toHaveText('OCORRÊNCIA ENCERRADA!', {
      timeout: 15_000,
    });

    // --- reopen (mandatory reason) keeps the history
    const reopen = await openAction(coord, 'reopen');
    await reopen.getByTestId('occ-action-confirm').click();
    await expect(reopen.getByTestId('occ-action-error')).toHaveText(
      'Informe o motivo da reabertura.',
    );
    await reopen.locator('#occ-note').fill('O reator voltou a falhar.');
    await reopen.getByTestId('occ-action-confirm').click();
    await expect(reopen).toHaveCount(0);
    await expect(coord.getByTestId('occ-closed-banner')).toHaveCount(0);
    await expect(coord.getByTestId('occ-flow-supervisor-current')).toHaveText('EXECUÇÃO');
    await expect(coord.getByTestId('occ-flow-coordinator-current')).toHaveText('MONITORAMENTO');
    const types = await coord
      .getByTestId('occ-event')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-type')));
    expect(types).toEqual([
      'created',
      'supervisor_status', // ASSUMIDO
      'coordinator_status', // CIENTE
      'supervisor_status', // EXECUÇÃO
      'observation', // evidence
      'coordinator_status', // MONITORAMENTO
      'observation', // intervention
      'supervisor_status', // CONCLUÍDO
      'coordinator_status', // CONCLUSÃO VALIDADA
      'closed',
      'reopened',
    ]);
    await expect(coord.getByTestId('occ-history')).toContainText('O reator voltou a falhar.');
    await expect(coord.getByTestId('occ-history')).toContainText('Ciclo 2');
    await expect(sup.getByTestId('occ-flow-supervisor-current')).toHaveText('EXECUÇÃO', {
      timeout: 15_000,
    });

    // Lists: the reopened marker and the closed filter.
    await coord.goto(`/app/occurrences/c/${world.a.condo.id}`);
    await expect(
      coord.locator(`[data-testid="occ-card"][data-protocol="${protocol}"]`),
    ).toContainText('Reaberta · ciclo 2');
    await sup.context().close();
    await coord.context().close();
  });
});

// ------------------------------------------------------------------------------ notifications
test.describe('notifications', () => {
  test('scope, read state, deep link through login, ADM read-only, no cross-condominium leak', async ({
    browser,
  }) => {
    const { protocol, occurrenceId } = await submitManifestation(world.a.token, {
      category: 'cleaning_reinforcement',
      observation: null,
    });

    // The encarregado of another condominium gets nothing and cannot open the link.
    const out = await newPage(browser);
    await loginAs(out, world.outsider);
    await expect(out.getByTestId('notification-count')).toHaveCount(0);
    await out.getByTestId('notification-bell').click();
    await expect(out.getByTestId('notification-panel')).not.toContainText(protocol);
    await out.goto(`/occurrences/${occurrenceId}`);
    await expect(out).toHaveURL(`/app/occurrences/${occurrenceId}`);
    await expect(out.getByText('Ocorrência não disponível.')).toBeVisible();
    await out.goto('/app/occurrences');
    await expect(out.getByTestId('occ-condo-card')).toHaveText([new RegExp(world.b.condo.name)]);
    await out.context().close();

    // Deep link while signed out → login → back to the occurrence; opening marks it read.
    const page = await newPage(browser);
    await page.goto(`/occurrences/${occurrenceId}`);
    await expect(page).toHaveURL('/login');
    await loginAs(page, world.sup2, false);
    await expect(page).toHaveURL(`/app/occurrences/${occurrenceId}`);
    await expect(page.getByTestId('occ-detail')).toContainText(protocol);
    await expect(page.getByTestId('occ-observation')).toHaveText('Sem observação do morador.');
    const { data: rows } = await serviceClient()
      .from('notifications')
      .select('read_at, recipient_id')
      .eq('occurrence_id', occurrenceId);
    await expect
      .poll(async () => {
        const { data } = await serviceClient()
          .from('notifications')
          .select('read_at')
          .eq('occurrence_id', occurrenceId)
          .eq('recipient_id', world.sup2.id)
          .single();
        return data?.read_at !== null;
      })
      .toBe(true);
    // Everyone with access was notified once (ADM, coordinators, encarregados), never the outsider.
    const recipients = new Set((rows ?? []).map((r) => r.recipient_id));
    expect(
      recipients.has(world.sup1.id) &&
        recipients.has(world.sup2.id) &&
        recipients.has(world.coord.id),
    ).toBe(true);
    expect(recipients.has(world.outsider.id)).toBe(false);
    expect(recipients.size).toBe((rows ?? []).length); // no duplicates
    await page.context().close();

    // ADM: sees it, may add observations, no status buttons.
    const adm = await newPage(browser);
    await adm.goto('/login');
    await adm.locator('#username').fill(user('admin').username);
    await adm.locator('#password').fill(E2E_PASSWORD);
    await adm.getByRole('button', { name: 'Entrar' }).click();
    await expect(adm).toHaveURL('/admin');
    await adm.goto(`/occurrences/${occurrenceId}`);
    await expect(adm).toHaveURL(`/admin/occurrences/${occurrenceId}`);
    const buttons = adm.getByTestId('occ-actions').getByRole('button');
    // ADM: no step-by-step status controls; observation and forced completion only (BR-103).
    await expect(buttons).toHaveText(['Adicionar observação', 'Forçar conclusão']);
    await confirmAction(adm, 'observe', 'ADM: acompanhando (duplicada?).');
    await expect(adm.getByTestId('occ-history')).toContainText('ADM: acompanhando (duplicada?).');
    await adm.context().close();
  });

  test('push permission: opt-in after login, denial keeps the app working, never re-prompted', async ({
    browser,
  }) => {
    // Headless browsers report Notification.permission = "denied" before anything is asked, so
    // the browser's own "Allow / Block" dialog cannot appear here. The undecided state and the
    // user's "Block" answer are simulated at the Web API boundary; everything else is real.
    const page = await newPage(browser);
    await page.addInitScript(() => {
      let state: NotificationPermission = 'default';
      Object.defineProperty(Notification, 'permission', { get: () => state });
      Notification.requestPermission = () => {
        state = 'denied';
        return Promise.resolve(state);
      };
    });
    await loginAs(page, world.sup1);
    const prompt = page.getByTestId('push-prompt');
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText('Receber avisos de ocorrências?');
    await prompt.getByTestId('push-prompt-enable').click();
    await expect(prompt).toHaveCount(0);
    await page.getByTestId('notification-bell').click();
    await expect(page.getByTestId('push-status')).toHaveText(
      'Bloqueadas pelo navegador. Para ativar, permita notificações para este site nas configurações do navegador.',
    );
    await expect(page.getByTestId('push-enable')).toHaveCount(0);
    // Internal notifications still work and the prompt does not come back.
    await expect(page.getByTestId('notification-list')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('role-badge')).toBeVisible();
    await expect(page.getByTestId('push-prompt')).toHaveCount(0);
    await page.goto('/app/occurrences');
    await expect(page.getByTestId('occ-condo-card').first()).toBeVisible();

    // "Agora não" also hides it for good; it can still be enabled later from the bell.
    const other = await newPage(browser);
    await other.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'default' });
    });
    await loginAs(other, world.sup2);
    await other.getByTestId('push-prompt-later').click();
    await other.reload();
    await expect(other.getByTestId('role-badge')).toBeVisible();
    await expect(other.getByTestId('push-prompt')).toHaveCount(0);
    await other.getByTestId('notification-bell').click();
    await expect(other.getByTestId('push-status')).toHaveText('Desativadas neste dispositivo.');
    await expect(other.getByTestId('push-enable')).toBeVisible();
    await page.context().close();
    await other.context().close();
  });

  test('the Service Worker shows a push with a lock-screen-safe payload and never follows foreign URLs', async () => {
    // The headless shell cannot display notifications; full Chromium (new headless) can.
    const browser = await chromium.launch({ channel: 'chromium' });
    const context = await browser.newContext({
      baseURL: 'http://127.0.0.1:3000',
      locale: 'pt-BR',
      permissions: ['notifications'],
    });
    const page = await context.newPage();
    await loginAs(page, world.coord);
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(scope).toBe('http://127.0.0.1:3000/');
    const occurrenceId = (await submitManifestation(world.a.token)).occurrenceId;

    // Deliver a push message to the real Service Worker (Chrome DevTools Protocol).
    const cdp = await context.newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    const registrationId = await new Promise<string>((resolve) => {
      cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
        const r = e.registrations.find(
          (x) => x.scopeURL === 'http://127.0.0.1:3000/' && !x.isDeleted,
        );
        if (r) resolve(r.registrationId);
      });
    });
    const payload = {
      title: 'Nova manifestação',
      body: 'Protocolo ZP-2612-ABCDEF. Toque para abrir.',
      url: `/occurrences/${occurrenceId}`,
      tag: `occurrence-${occurrenceId}`,
      notificationId: 'n-test',
    };
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: 'http://127.0.0.1:3000',
      registrationId,
      data: JSON.stringify(payload),
    });
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({
            title: n.title,
            body: n.body,
            tag: n.tag,
            data: n.data as unknown,
            silent: n.silent,
            vibrate: [...((n as Notification & { vibrate?: number[] }).vibrate ?? [])],
          })),
        ),
      )
      .toEqual([
        {
          title: payload.title,
          body: payload.body,
          tag: payload.tag,
          data: { url: payload.url, notificationId: 'n-test' },
          silent: false,
          vibrate: [], // default device behaviour: no custom vibration or sound
        },
      ]);
    // A payload with a foreign URL is never followed: the notification links to the app home.
    await cdp.send('ServiceWorker.deliverPushMessage', {
      origin: 'http://127.0.0.1:3000',
      registrationId,
      data: JSON.stringify({ title: 'x', url: 'https://evil.example/phish', tag: 'evil' }),
    });
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const list = await (
            await navigator.serviceWorker.ready
          ).getNotifications({ tag: 'evil' });
          return (list[0]?.data as { url?: string } | undefined)?.url ?? null;
        }),
      )
      .toBe('/');
    await context.close();
    await browser.close();
  });
});

// ------------------------------------------------------------------------------------ Web Push
test.describe('web push delivery', () => {
  test('outbox → dispatch-push → encrypted, VAPID-signed delivery; 410 revokes; failures recorded', async () => {
    test.setTimeout(90_000);
    const mock = await startMockPushService();
    try {
      const coordToken = await accessToken(world.coord.email);
      const supToken = await accessToken(world.sup1.email);
      const coordSub = mock.subscriber(`/push/coord-${RUN}`);
      const supSub = mock.subscriber(`/push/sup-${RUN}`);
      expect(
        (
          await rpcAs(coordToken, 'push_subscribe', {
            p_endpoint: coordSub.endpoint,
            p_p256dh: coordSub.p256dh,
            p_auth: coordSub.auth,
            p_user_agent: 'e2e',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await rpcAs(supToken, 'push_subscribe', {
            p_endpoint: supSub.endpoint,
            p_p256dh: supSub.p256dh,
            p_auth: supSub.auth,
            p_user_agent: 'e2e',
          })
        ).status,
      ).toBe(200);

      // New manifestation → both are notified → both devices receive one push each.
      const { protocol, occurrenceId } = await submitManifestation(world.a.token);
      const [toCoord] = await waitForPushes(mock.received, `/push/coord-${RUN}`, 1);
      const [toSup] = await waitForPushes(mock.received, `/push/sup-${RUN}`, 1);
      expect(
        toCoord,
        'no push reached the mock service (is PUSH_TEST_ENDPOINT_ORIGINS set?)',
      ).toBeTruthy();
      for (const [push, sub] of [
        [toCoord!, coordSub],
        [toSup!, supSub],
      ] as const) {
        expect(push.headers['content-encoding']).toBe('aes128gcm');
        expect(push.headers.ttl).toBe('86400');
        expect(push.headers.urgency).toBe('normal');
        expect(push.headers.topic).toBe(occurrenceId.replace(/-/g, ''));
        const claims = verifyVapid(String(push.headers.authorization), await vapidPublicKey());
        expect(claims.aud).toBe(MOCK_PUSH_ORIGIN);
        const payload = JSON.parse(sub.decrypt(push.body)) as Record<string, string>;
        expect(payload.title).toBe('Nova manifestação');
        expect(payload.body).toBe(`Protocolo ${protocol}. Toque para abrir.`);
        expect(payload.url).toBe(`/occurrences/${occurrenceId}`);
        // Lock-screen safe: no condominium, environment or resident text in the payload.
        expect(JSON.stringify(payload)).not.toMatch(/Condomínio|Hall|Lâmpada/);
      }

      // The actor never gets a push about their own action; ASSUMIDO goes to coordinators only.
      expect(
        (await rpcAs(supToken, 'occurrence_assume', { p_occurrence_id: occurrenceId })).status,
      ).toBe(204);
      const assumed = await waitForPushes(mock.received, `/push/coord-${RUN}`, 2);
      expect(JSON.parse(coordSub.decrypt(assumed[1]!.body)).title).toBe('Ocorrência assumida');
      await new Promise((r) => setTimeout(r, 1500));
      expect(mock.received.filter((r) => r.path === `/push/sup-${RUN}`)).toHaveLength(1);

      // 410 Gone from the push service → subscription revoked, attempt recorded, no retries.
      mock.statusFor.set(`/push/coord-${RUN}`, 410);
      expect(
        (
          await rpcAs(supToken, 'occurrence_add_observation', {
            p_occurrence_id: occurrenceId,
            p_note: 'x',
          })
        ).status,
      ).toBe(200);
      const coordAck = await accessToken(world.coord.email);
      expect(
        (await rpcAs(coordAck, 'occurrence_acknowledge', { p_occurrence_id: occurrenceId })).status,
      ).toBe(204);
      await expect
        .poll(() =>
          localSql(
            `select revoked_at is not null from public.push_subscriptions where endpoint = '${supSub.endpoint}'`,
          ),
        )
        .toBe('f');
      // CIENTE goes to the encarregado who assumed:
      const ackPush = await waitForPushes(mock.received, `/push/sup-${RUN}`, 2);
      expect(JSON.parse(supSub.decrypt(ackPush[1]!.body)).title).toBe('Coordenação ciente');
      expect(
        (await rpcAs(supToken, 'occurrence_start_execution', { p_occurrence_id: occurrenceId }))
          .status,
      ).toBe(204);
      await expect
        .poll(
          () =>
            localSql(
              `select revoked_at is not null from public.push_subscriptions where endpoint = '${coordSub.endpoint}'`,
            ),
          { timeout: 15_000 },
        )
        .toBe('t');
      expect(
        localSql(
          `select d.status || ':' || d.last_status from private.push_deliveries d join public.push_subscriptions s on s.id = d.subscription_id where s.endpoint = '${coordSub.endpoint}' order by d.id desc limit 1`,
        ),
      ).toBe('expired:410');

      // A subscription to a host that is not a push service is never contacted (no SSRF).
      const evil = 'https://169.254.169.254/latest/meta-data';
      expect(
        (
          await rpcAs(coordToken, 'push_subscribe', {
            p_endpoint: evil,
            p_p256dh: coordSub.p256dh,
            p_auth: coordSub.auth,
          })
        ).status,
      ).toBe(200);
      expect(
        (await rpcAs(supToken, 'occurrence_complete', { p_occurrence_id: occurrenceId })).status,
      ).toBe(204);
      await expect
        .poll(
          () =>
            localSql(
              `select d.status || ':' || coalesce(d.last_error, '') from private.push_deliveries d join public.push_subscriptions s on s.id = d.subscription_id where s.endpoint = '${evil}' order by d.id desc limit 1`,
            ),
          { timeout: 15_000 },
        )
        .toBe('failed:endpoint not allowed');
    } finally {
      await mock.close();
    }
  });
});

// -------------------------------------------------------------- attachments & API security
test.describe('attachments and server-side enforcement', () => {
  test('signed URLs: permission checked first, 5-minute expiry, private buckets, no cross-condominium access', async () => {
    const photo = await readFile(path.join(ASSETS, 'photo.jpg'));
    const { occurrenceId } = await submitManifestation(world.a.token, {
      files: [{ kind: 'photo', mime: 'image/jpeg', name: 'foto.jpg', bytes: photo }],
    });
    const { data: occ } = await serviceClient()
      .from('occurrences')
      .select('manifestation_id')
      .eq('id', occurrenceId)
      .single();
    const { data: att } = await serviceClient()
      .from('manifestation_attachments')
      .select('id, storage_path')
      .eq('manifestation_id', occ!.manifestation_id)
      .single();
    const { url, publishable } = assertLocalEnv();

    const supToken = await accessToken(world.sup1.email);
    const ok = await mediaAs(supToken, {
      action: 'url',
      source: 'resident',
      attachment_id: att!.id,
    });
    expect(ok.status).toBe(200);
    expect(ok.body!.expires_in).toBe(300);
    const signed = `${url}${ok.body!.url as string}`;
    const jwt = new URL(signed).searchParams.get('token')!;
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as {
      exp: number;
      iat: number;
    };
    expect(claims.exp - claims.iat).toBe(300);
    const file = await fetch(signed);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).equals(photo)).toBe(true);

    // Tampered or expired tokens are refused by Storage.
    expect(
      (await fetch(signed.replace(/token=[^&]+/, `token=${jwt.slice(0, -4)}AAAA`))).status,
    ).toBeGreaterThanOrEqual(400);
    const svcSigned = await serviceClient()
      .storage.from('manifestation-attachments')
      .createSignedUrl(att!.storage_path, 1);
    await new Promise((r) => setTimeout(r, 2500));
    expect((await fetch(svcSigned.data!.signedUrl)).status).toBeGreaterThanOrEqual(400);

    // Buckets are private: no public URL and no anonymous download.
    for (const bucket of ['manifestation-attachments', 'occurrence-evidence']) {
      const pub = await fetch(`${url}/storage/v1/object/public/${bucket}/${att!.storage_path}`);
      expect(pub.status).toBeGreaterThanOrEqual(400);
    }
    const anon = await fetch(
      `${url}/storage/v1/object/authenticated/manifestation-attachments/${att!.storage_path}`,
      {
        headers: { apikey: publishable!, Authorization: `Bearer ${publishable}` },
      },
    );
    expect(anon.status).toBeGreaterThanOrEqual(400);
    // Even a signed-in staff member cannot read the object directly (no storage policies).
    const direct = await fetch(
      `${url}/storage/v1/object/authenticated/manifestation-attachments/${att!.storage_path}`,
      {
        headers: { apikey: publishable!, Authorization: `Bearer ${supToken}` },
      },
    );
    expect(direct.status).toBeGreaterThanOrEqual(400);

    // Other condominium, anonymous caller, malformed input: no URL.
    const outToken = await accessToken(world.outsider.email);
    const denied = await mediaAs(outToken, {
      action: 'url',
      source: 'resident',
      attachment_id: att!.id,
    });
    expect(denied.status).toBe(404);
    expect(denied.body).toEqual({ error: 'not_found' });
    expect(
      (await mediaAs(null, { action: 'url', source: 'resident', attachment_id: att!.id })).status,
    ).toBe(401);
    expect(
      (await mediaAs(supToken, { action: 'url', source: 'nope', attachment_id: att!.id })).status,
    ).toBe(400);

    // Staff evidence: only the encarregado who assumed, only in EXECUÇÃO, real content only.
    const coordToken = await accessToken(world.coord.email);
    const upload = {
      action: 'upload',
      occurrence_id: occurrenceId,
      kind: 'photo',
      mime: 'image/jpeg',
      size: photo.length,
      name: 'e.jpg',
    };
    expect((await mediaAs(supToken, upload)).status).toBe(403); // not assumed yet
    expect(
      (await rpcAs(supToken, 'occurrence_assume', { p_occurrence_id: occurrenceId })).status,
    ).toBe(204);
    expect((await mediaAs(supToken, upload)).status).toBe(409); // before EXECUÇÃO
    expect(
      (await rpcAs(coordToken, 'occurrence_acknowledge', { p_occurrence_id: occurrenceId })).status,
    ).toBe(204);
    expect(
      (await rpcAs(supToken, 'occurrence_start_execution', { p_occurrence_id: occurrenceId }))
        .status,
    ).toBe(204);
    expect((await mediaAs(coordToken, upload)).status).toBe(403);
    expect((await mediaAs(await accessToken(world.sup2.email), upload)).status).toBe(403);
    expect(
      (await mediaAs(supToken, { ...upload, mime: 'application/pdf', name: 'x.pdf' })).status,
    ).toBe(422);
    expect((await mediaAs(supToken, { ...upload, size: 10 * 1024 * 1024 + 1 })).status).toBe(422);
    const slot = await mediaAs(supToken, upload);
    expect(slot.status).toBe(200);
    // Uploading into the signed slot works once; overwriting is refused.
    const put = (body: Buffer) =>
      fetch(`${url}${slot.body!.upload_url as string}`, {
        method: 'PUT',
        headers: { apikey: publishable!, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
        body: new Uint8Array(body),
      });
    const fake = Buffer.from('not really a jpeg');
    expect((await put(fake)).status).toBe(200);
    expect((await put(photo)).status).toBeGreaterThanOrEqual(400);
    const verify = await mediaAs(supToken, { action: 'verify', upload_id: slot.body!.upload_id });
    expect(verify.status).toBe(422);
    expect(verify.body).toEqual({ error: 'attachment_invalid' });
    // An unverified slot cannot be attached, and the fake file was deleted.
    const attach = await rpcAs(supToken, 'occurrence_add_observation', {
      p_occurrence_id: occurrenceId,
      p_note: 'x',
      p_uploads: [slot.body!.upload_id],
    });
    expect(attach.status).toBe(400);
    expect(attach.body!.code).toBe('23514');
    // Another user cannot verify someone else's slot.
    const slot2 = await mediaAs(supToken, upload);
    expect(
      (await mediaAs(coordToken, { action: 'verify', upload_id: slot2.body!.upload_id })).status,
    ).toBe(404);
  });

  test('direct API bypass attempts are refused by the database', async () => {
    const { occurrenceId } = await submitManifestation(world.a.token);
    const coordToken = await accessToken(world.coord.email);
    const supToken = await accessToken(world.sup1.email);
    const sup2Token = await accessToken(world.sup2.email);
    const outToken = await accessToken(world.outsider.email);
    const adminToken = await accessToken(user('admin').email);
    const code = async (token: string, fn: string, args: Record<string, unknown> = {}) =>
      (await rpcAs(token, fn, { p_occurrence_id: occurrenceId, ...args })).body?.code ?? 'ok';

    expect(await code(coordToken, 'occurrence_assume')).toBe('42501'); // coordinator ≠ encarregado flow
    expect(await code(adminToken, 'occurrence_assume')).toBe('42501'); // ADM read-only
    expect(await code(adminToken, 'occurrence_acknowledge')).toBe('42501');
    expect(await code(outToken, 'occurrence_assume')).toBe('P0002'); // other condominium
    expect(await code(supToken, 'occurrence_acknowledge')).toBe('42501');
    expect(await code(supToken, 'occurrence_assume')).toBe('ok');
    expect(await code(sup2Token, 'occurrence_start_execution')).toBe('42501'); // not the assignee
    expect(await code(supToken, 'occurrence_start_execution')).toBe('ZP409'); // no CIENTE yet
    expect(await code(coordToken, 'occurrence_validate')).toBe('ZP409'); // strict order
    expect(await code(coordToken, 'occurrence_reopen', { p_reason: 'x' })).toBe('ZP409');

    // No direct table writes, whatever the payload.
    const patch = await restAs(supToken, `occurrences?id=eq.${occurrenceId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        supervisor_status: 'completed',
        coordinator_status: 'completion_validated',
      }),
    });
    expect([401, 403]).toContain(patch.status);
    const ev = await restAs(supToken, 'occurrence_events', {
      method: 'POST',
      body: JSON.stringify({
        occurrence_id: occurrenceId,
        condominium_id: world.a.condo.id,
        cycle: 1,
        event_type: 'closed',
      }),
    });
    expect([401, 403]).toContain(ev.status);
    const del = await restAs(supToken, `occurrence_events?occurrence_id=eq.${occurrenceId}`, {
      method: 'DELETE',
    });
    expect([401, 403]).toContain(del.status);
    const notif = await restAs(supToken, `notifications?occurrence_id=eq.${occurrenceId}`, {
      method: 'PATCH',
      body: JSON.stringify({ read_at: null }),
    });
    expect([401, 403]).toContain(notif.status);
    // Reads are scoped: the outsider sees no occurrence, event or notification of condominium A.
    for (const table of [
      'occurrences',
      'occurrence_events',
      'notifications',
      'occurrence_attachments',
    ]) {
      const res = await restAs(outToken, `${table}?condominium_id=eq.${world.a.condo.id}&select=*`);
      expect(await res.json()).toEqual([]);
    }
    // Service-only functions are not callable by staff.
    for (const fn of [
      'push_claim_deliveries',
      'push_dispatch_secret',
      'occurrence_verify_upload',
    ]) {
      const res = await rpcAs(supToken, fn, {});
      expect([401, 403, 404]).toContain(res.status);
    }
    // dispatch-push requires the database-held secret.
    const wake = await fetch(`${assertLocalEnv().url}/functions/v1/dispatch-push`, {
      method: 'POST',
      headers: { 'x-dispatch-secret': 'guess' },
    });
    expect(wake.status).toBe(401);
  });

  test('deactivated and blocked accounts lose access immediately', async () => {
    const { occurrenceId } = await submitManifestation(world.a.token);
    const temp = await createStaff(`temp${Date.now() % 1000}`, 'supervisor', 'assigned', [
      world.a.condo.id,
    ]);
    const token = await accessToken(temp.email);
    expect((await rpcAs(token, 'notifications_mark_read', {})).status).toBe(200);
    await serviceClient()
      .from('profiles')
      .update({ suspended_at: new Date().toISOString(), suspension_reason: 'E2E' })
      .eq('id', temp.id);
    const res = await rpcAs(token, 'occurrence_assume', { p_occurrence_id: occurrenceId });
    expect(res.body?.code).toBe('42501');
    const list = await restAs(token, `occurrences?id=eq.${occurrenceId}`);
    expect(await list.json()).toEqual([]);
    // Back to active, then deactivated (left the company): same result, new events skip them.
    await serviceClient()
      .from('profiles')
      .update({ suspended_at: null, suspension_reason: null })
      .eq('id', temp.id);
    await serviceClient()
      .from('profiles')
      .update({ is_active: false, deactivated_at: new Date().toISOString() })
      .eq('id', temp.id);
    const fresh = await submitManifestation(world.a.token);
    const { data: n } = await serviceClient()
      .from('notifications')
      .select('id')
      .eq('occurrence_id', fresh.occurrenceId)
      .eq('recipient_id', temp.id);
    expect(n).toEqual([]);
  });
});

// --------------------------------------------------------------------------- i18n & mobile
test.describe('occurrence screens in other languages and on a phone', () => {
  test('en/es labels; official status labels unchanged; mobile layout without horizontal scroll', async ({
    browser,
  }) => {
    const { occurrenceId } = await submitManifestation(world.a.token);
    const page = await newPage(browser, {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await loginAs(page, world.coord);
    await page.goto(`/app/occurrences/${occurrenceId}`);
    await expect(page.getByTestId('occ-action-acknowledge')).toHaveText('Registrar CIENTE');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: /^Alterar idioma/ }).click();
    await page.getByRole('menuitemradio', { name: /English/ }).click();
    await expect(page.getByTestId('occ-action-acknowledge')).toHaveText('Register CIENTE');
    await expect(page.getByTestId('occ-flow-coordinator-current')).toHaveText('NOTIFICADO');
    await page.getByRole('button', { name: /^Change language/ }).click();
    await page.getByRole('menuitemradio', { name: /Español/ }).click();
    await expect(page.getByTestId('occ-action-acknowledge')).toHaveText('Registrar CIENTE');
    await expect(page.getByRole('heading', { name: 'Historial' })).toBeVisible();
    await page.getByRole('button', { name: /^Cambiar idioma/ }).click();
    await page.getByRole('menuitemradio', { name: /Português/ }).click();
    await page.context().close();
  });
});

test('PROTOCOL format sanity', () => {
  expect('ZP-2612-ABCDEF').toMatch(PROTOCOL);
});
