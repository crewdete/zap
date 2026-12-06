import { execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { assertLocalEnv, serviceClient, user } from './helpers';
import { accessToken } from './phase05helpers';

/**
 * Phase 10 — transactional e-mails (docs/EMAIL.md) through the REAL local Auth server and its
 * local mail catcher (Mailpit). This proves templates, language, links, expiry, single use,
 * failure and retry handling. It does NOT prove production delivery: that needs the real SMTP
 * provider and a real received message (docs/EMAIL.md § 6).
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

const MAILPIT = 'http://127.0.0.1:54324';
const BRAND = 'ZAP PRO | CONNECT';
const NEW_PASSWORD = 'Novo-Teste-2026x';
const RUN = Date.now().toString(36);

interface Mail {
  ID: string;
  From: { Address: string; Name: string };
  To: { Address: string }[];
  Subject: string;
  HTML: string;
  Text: string;
}

async function mailsTo(addr: string): Promise<Mail[]> {
  const list = (await (
    await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${addr}"`)}`)
  ).json()) as { messages?: { ID: string }[] };
  return Promise.all(
    (list.messages ?? []).map(
      async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Mail,
    ),
  );
}

/** Newest message to `addr` (optionally the newest with exactly `subject`). */
async function waitMail(addr: string, subject?: string): Promise<Mail> {
  let found: Mail | undefined;
  await expect
    .poll(
      async () => {
        const mails = await mailsTo(addr); // newest first
        found = subject ? mails.find((m) => m.Subject === subject) : mails[0];
        return Boolean(found);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return found!;
}

const linkIn = (html: string) => /href="([^"]+)"/.exec(html)![1]!.replace(/&amp;/g, '&');
const tokenHash = (link: string) => new URL(link).searchParams.get('token_hash')!;

function anon() {
  const { url, publishable } = assertLocalEnv();
  return createClient(url, publishable!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function adminUsers(body: Record<string, unknown>) {
  const { url, publishable } = assertLocalEnv();
  const res = await fetch(`${url}/functions/v1/admin-users`, {
    method: 'POST',
    headers: {
      apikey: publishable!,
      Authorization: `Bearer ${await accessToken(user('admin').email)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function sql(query: string): string {
  return execFileSync('docker', [
    'exec',
    'supabase_db_zap-pro-connect',
    'psql',
    '-U',
    'postgres',
    '-Atc',
    query,
  ])
    .toString()
    .trim();
}

const EXPECT = {
  'pt-BR': {
    invite: `${BRAND} — Convite de acesso`,
    recovery: `${BRAND} — Redefinição de senha`,
    change: `${BRAND} — Confirme a alteração de e-mail`,
    expiry: 'expira em 1 hora e só pode ser usado uma vez',
    warning: 'Se você não',
  },
  en: {
    invite: `${BRAND} — Access invitation`,
    recovery: `${BRAND} — Password reset`,
    change: `${BRAND} — Confirm your e-mail change`,
    expiry: 'expires in 1 hour and can be used only once',
    warning: 'If you ',
  },
  es: {
    invite: `${BRAND} — Invitación de acceso`,
    recovery: `${BRAND} — Restablecimiento de contraseña`,
    change: `${BRAND} — Confirme el cambio de correo`,
    expiry: 'caduca en 1 hora y solo puede usarse una vez',
    warning: 'Si no',
  },
} as const;

const invited: Record<string, { email: string; id: string }> = {};

for (const locale of ['pt-BR', 'en', 'es'] as const) {
  test(`invite e-mail in ${locale}: recipient, sender, subject, language, link, expiry, warning`, async () => {
    const email = `p10-inv-${locale.toLowerCase()}-${RUN}@zap.test`;
    const r = await adminUsers({
      action: 'invite',
      email,
      full_name: `P10 Invite ${locale}`,
      role: 'coordinator',
      condominium_scope: 'all',
      condominium_ids: [],
      redirect_to: 'http://127.0.0.1:3000/reset-password',
      locale,
    });
    expect(r.status).toBe(200);
    expect(r.body.invitation_sent).toBe(true);
    invited[locale] = { email, id: String(r.body.user_id) };

    const mail = await waitMail(email);
    expect(mail.To.map((t) => t.Address)).toEqual([email]);
    expect(mail.From.Address).toBeTruthy(); // local catcher default; production sender in docs/EMAIL.md
    expect(mail.Subject).toBe(EXPECT[locale].invite);
    expect(mail.Text).toContain(BRAND);
    expect(mail.Text).toContain(email);
    expect(mail.Text).toContain(EXPECT[locale].expiry);
    expect(mail.Text).toContain(EXPECT[locale].warning);
    const link = linkIn(mail.HTML);
    expect(link).toMatch(
      /^http:\/\/127\.0\.0\.1:3000\/reset-password\?token_hash=[0-9a-f]+&type=invite$/,
    );
    // The profile and the Auth metadata carry the chosen language.
    expect(sql(`select preferred_locale from public.profiles where email = '${email}'`)).toBe(
      locale,
    );
    expect(
      sql(`select raw_user_meta_data->>'locale' from auth.users where email = '${email}'`),
    ).toBe(locale);
  });
}

test('invite completion: the link signs the person in once, the password is set, the link cannot be reused', async () => {
  const { email } = invited.en!;
  const link = linkIn((await waitMail(email)).HTML);
  const hash = tokenHash(link);
  const c = anon();
  const v = await c.auth.verifyOtp({ type: 'invite', token_hash: hash });
  expect(v.error).toBeNull();
  expect(v.data.session).not.toBeNull();
  expect((await c.auth.updateUser({ password: NEW_PASSWORD })).error).toBeNull();
  const again = await anon().auth.verifyOtp({ type: 'invite', token_hash: hash });
  expect(again.error).not.toBeNull();
  const signIn = await anon().auth.signInWithPassword({ email, password: NEW_PASSWORD });
  expect(signIn.error).toBeNull();
});

test('recovery e-mail follows the language chosen later in the app (es), and expires after 1 hour', async () => {
  const { email, id } = invited['pt-BR']!;
  // The person switches the app to Spanish (as the app does: own profile row).
  await serviceClient().from('profiles').update({ preferred_locale: 'es' }).eq('id', id);
  expect(sql(`select raw_user_meta_data->>'locale' from auth.users where id = '${id}'`)).toBe('es');

  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const req = await anon().auth.resetPasswordForEmail(email, {
    redirectTo: 'http://127.0.0.1:3000/reset-password',
  });
  expect(req.error).toBeNull();
  const mail = await waitMail(email);
  expect(mail.Subject).toBe(EXPECT.es.recovery);
  expect(mail.Text).toContain(EXPECT.es.expiry);
  const link = linkIn(mail.HTML);
  expect(link).toMatch(/\/reset-password\?token_hash=[0-9a-f]+&type=recovery$/);

  // Expiry (auth.email.otp_expiry = 3600 s): age the request by 61 minutes.
  sql(
    `update auth.users set recovery_sent_at = now() - interval '61 minutes' where id = '${id}';` +
      ` update auth.one_time_tokens set created_at = now() - interval '61 minutes' where user_id = '${id}'`,
  );
  const expired = await anon().auth.verifyOtp({ type: 'recovery', token_hash: tokenHash(link) });
  expect(expired.error).not.toBeNull();
});

test('recovery link works once (single use); a second request within 1 s is throttled', async () => {
  const { email } = invited.es!;
  await fetch(`${MAILPIT}/api/v1/messages`, { method: 'DELETE' });
  const c = anon();
  expect(
    (
      await c.auth.resetPasswordForEmail(email, {
        redirectTo: 'http://127.0.0.1:3000/reset-password',
      })
    ).error,
  ).toBeNull();
  const quick = await c.auth.resetPasswordForEmail(email, {
    redirectTo: 'http://127.0.0.1:3000/reset-password',
  });
  // auth.email.max_frequency = 1s per user
  expect(quick.error?.status).toBe(429);
  const mail = await waitMail(email);
  expect(mail.Subject).toBe(EXPECT.es.recovery);
  const hash = tokenHash(linkIn(mail.HTML));
  expect((await anon().auth.verifyOtp({ type: 'recovery', token_hash: hash })).error).toBeNull();
  expect(
    (await anon().auth.verifyOtp({ type: 'recovery', token_hash: hash })).error,
  ).not.toBeNull();
});

test('a user without a stored language receives Portuguese (fallback)', async () => {
  const email = `p10-nolocale-${RUN}@zap.test`;
  const { data, error } = await serviceClient().auth.admin.createUser({
    email,
    password: 'Local-Test-Passw0rd',
    email_confirm: true,
  });
  expect(error).toBeNull();
  try {
    expect(
      sql(
        `select coalesce(raw_user_meta_data->>'locale', '∅') from auth.users where email = '${email}'`,
      ),
    ).toBe('∅');
    await anon().auth.resetPasswordForEmail(email, {
      redirectTo: 'http://127.0.0.1:3000/reset-password',
    });
    expect((await waitMail(email)).Subject).toBe(EXPECT['pt-BR'].recovery);
  } finally {
    await serviceClient().auth.admin.deleteUser(data.user!.id);
  }
});

test('e-mail change: both addresses receive the confirmation in the user language; confirmed once', async () => {
  const { email } = invited.en!;
  const newEmail = `p10-new-${RUN}@zap.test`;
  const c = anon();
  expect((await c.auth.signInWithPassword({ email, password: NEW_PASSWORD })).error).toBeNull();
  expect((await c.auth.updateUser({ email: newEmail })).error).toBeNull();
  const toOld = await waitMail(email, EXPECT.en.change);
  const toNew = await waitMail(newEmail, EXPECT.en.change);
  for (const m of [toOld, toNew]) {
    expect(m.Subject).toBe(EXPECT.en.change);
    expect(m.Text).toContain(email);
    expect(m.Text).toContain(newEmail);
    expect(m.Text).toContain(EXPECT.en.expiry);
    expect(m.Text).toContain('If you did not request this change');
  }
  // double_confirm_changes: both links must be followed.
  const follow = async (link: string) =>
    (await fetch(link, { redirect: 'manual' })).headers.get('location') ?? '';
  const first = await follow(linkIn(toOld.HTML));
  expect(first).not.toContain('error');
  // One confirmation is not enough: the address is unchanged until the other link is followed.
  expect(sql(`select email from auth.users where id = '${invited.en!.id}'`)).toBe(email);
  const second = await follow(linkIn(toNew.HTML));
  expect(second).not.toContain('error');
  expect(sql(`select email from auth.users where id = '${invited.en!.id}'`)).toBe(newEmail);
  // single use
  expect(await follow(linkIn(toNew.HTML))).toContain('error');
});

test('delivery failure: the account is kept, the admin is told, and resending succeeds once mail is back', async () => {
  const email = `p10-fail-${RUN}@zap.test`;
  execFileSync('docker', ['stop', 'supabase_inbucket_zap-pro-connect']);
  let userId: string;
  try {
    const r = await adminUsers({
      action: 'invite',
      email,
      full_name: 'P10 Delivery Failure',
      role: 'coordinator',
      condominium_scope: 'all',
      condominium_ids: [],
      redirect_to: 'http://127.0.0.1:3000/reset-password',
      locale: 'pt-BR',
    });
    expect(r.status).toBe(200);
    expect(r.body.invitation_sent).toBe(false);
    userId = String(r.body.user_id);
    expect(sql(`select count(*) from public.profiles where id = '${userId}'`)).toBe('1');
  } finally {
    execFileSync('docker', ['start', 'supabase_inbucket_zap-pro-connect']);
  }
  await expect
    .poll(async () => (await fetch(`${MAILPIT}/api/v1/messages`).catch(() => null))?.status ?? 0, {
      timeout: 30_000,
    })
    .toBe(200);
  await new Promise((r) => setTimeout(r, 1500)); // per-user max_frequency
  const retry = await adminUsers({
    action: 'resend_access_email',
    user_id: userId,
    redirect_to: 'http://127.0.0.1:3000/reset-password',
  });
  expect(retry.status).toBe(200);
  expect((await waitMail(email)).Subject).toBe(EXPECT['pt-BR'].invite);
});
