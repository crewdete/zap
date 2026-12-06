#!/usr/bin/env node
/**
 * Generates the Supabase Auth e-mail templates in supabase/templates/ (docs/EMAIL.md).
 *
 *   node scripts/email-templates.mjs          write the templates and print the subjects
 *   node scripts/email-templates.mjs --check  fail if a committed template is out of date (CI)
 *
 * Each template is ONE Go template rendered by Supabase Auth with the recipient's metadata as
 * `.Data`; `.Data.locale` (pt-BR | en | es, kept in sync with profiles.preferred_locale by
 * migration 20261210100200) selects the language, pt-BR when absent. Subjects use the same
 * switch (supabase/config.jsonc → auth.email.template.*.subject, printed by this script).
 *
 * No external images, fonts or tracking. No support contact is printed: none is configured
 * yet (docs/EMAIL.md § 5) — add one here when the owner provides it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const OUT = resolve(here, '..', '..', 'supabase', 'templates');
const BRAND = 'ZAP PRO | CONNECT';
const LOCALES = ['pt-BR', 'en', 'es'];

/** Link expiry follows auth.email.otp_expiry = 3600 s (supabase/config.jsonc). */
const T = {
  invite: {
    link: '{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=invite',
    'pt-BR': {
      subject: 'Convite de acesso',
      title: 'Você recebeu um convite',
      why: 'Um administrador da {brand} criou um acesso para você ({{ .Email }}) na plataforma de gestão de ocorrências dos condomínios.',
      action: 'Para ativar sua conta, crie sua senha:',
      button: 'Criar minha senha',
      expiry:
        'Este link expira em 1 hora e só pode ser usado uma vez. Se ele expirar, peça ao administrador para reenviar o convite.',
      warning:
        'Se você não esperava este convite, ignore este e-mail. Nenhuma conta é ativada sem a criação de uma senha.',
    },
    en: {
      subject: 'Access invitation',
      title: 'You have been invited',
      why: 'An administrator of {brand} created access for you ({{ .Email }}) on the condominium incident management platform.',
      action: 'To activate your account, create your password:',
      button: 'Create my password',
      expiry:
        'This link expires in 1 hour and can be used only once. If it expires, ask the administrator to resend the invitation.',
      warning:
        'If you were not expecting this invitation, ignore this e-mail. No account is activated until a password is created.',
    },
    es: {
      subject: 'Invitación de acceso',
      title: 'Ha recibido una invitación',
      why: 'Un administrador de {brand} creó un acceso para usted ({{ .Email }}) en la plataforma de gestión de incidencias de los condominios.',
      action: 'Para activar su cuenta, cree su contraseña:',
      button: 'Crear mi contraseña',
      expiry:
        'Este enlace caduca en 1 hora y solo puede usarse una vez. Si caduca, pida al administrador que reenvíe la invitación.',
      warning:
        'Si no esperaba esta invitación, ignore este correo. Ninguna cuenta se activa sin crear una contraseña.',
    },
  },
  recovery: {
    link: '{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery',
    'pt-BR': {
      subject: 'Redefinição de senha',
      title: 'Redefinição de senha',
      why: 'Recebemos uma solicitação para redefinir a senha da sua conta {brand} ({{ .Email }}).',
      action: 'Para escolher uma nova senha, use o botão abaixo:',
      button: 'Redefinir senha',
      expiry: 'Este link expira em 1 hora e só pode ser usado uma vez.',
      warning:
        'Se você não fez esta solicitação, ignore este e-mail: sua senha atual continua válida. Se receber mensagens como esta repetidamente, avise o administrador.',
    },
    en: {
      subject: 'Password reset',
      title: 'Password reset',
      why: 'We received a request to reset the password of your {brand} account ({{ .Email }}).',
      action: 'To choose a new password, use the button below:',
      button: 'Reset password',
      expiry: 'This link expires in 1 hour and can be used only once.',
      warning:
        'If you did not make this request, ignore this e-mail: your current password remains valid. If you receive messages like this repeatedly, tell the administrator.',
    },
    es: {
      subject: 'Restablecimiento de contraseña',
      title: 'Restablecimiento de contraseña',
      why: 'Recibimos una solicitud para restablecer la contraseña de su cuenta {brand} ({{ .Email }}).',
      action: 'Para elegir una nueva contraseña, use el botón de abajo:',
      button: 'Restablecer contraseña',
      expiry: 'Este enlace caduca en 1 hora y solo puede usarse una vez.',
      warning:
        'Si no hizo esta solicitud, ignore este correo: su contraseña actual sigue siendo válida. Si recibe mensajes como este repetidamente, avise al administrador.',
    },
  },
  email_change: {
    link: '{{ .ConfirmationURL }}',
    'pt-BR': {
      subject: 'Confirme a alteração de e-mail',
      title: 'Alteração de e-mail',
      why: 'Recebemos uma solicitação para alterar o e-mail da sua conta {brand} de {{ .Email }} para {{ .NewEmail }}.',
      action: 'Para confirmar a alteração, use o botão abaixo:',
      button: 'Confirmar novo e-mail',
      expiry:
        'Este link expira em 1 hora e só pode ser usado uma vez. A alteração só é concluída depois da confirmação.',
      warning:
        'Se você não pediu esta alteração, não clique no botão e avise o administrador imediatamente.',
    },
    en: {
      subject: 'Confirm your e-mail change',
      title: 'E-mail change',
      why: 'We received a request to change the e-mail of your {brand} account from {{ .Email }} to {{ .NewEmail }}.',
      action: 'To confirm the change, use the button below:',
      button: 'Confirm new e-mail',
      expiry:
        'This link expires in 1 hour and can be used only once. The change is completed only after confirmation.',
      warning:
        'If you did not request this change, do not click the button and tell the administrator immediately.',
    },
    es: {
      subject: 'Confirme el cambio de correo',
      title: 'Cambio de correo electrónico',
      why: 'Recibimos una solicitud para cambiar el correo de su cuenta {brand} de {{ .Email }} a {{ .NewEmail }}.',
      action: 'Para confirmar el cambio, use el botón de abajo:',
      button: 'Confirmar nuevo correo',
      expiry:
        'Este enlace caduca en 1 hora y solo puede usarse una vez. El cambio solo se completa tras la confirmación.',
      warning:
        'Si no solicitó este cambio, no haga clic en el botón y avise al administrador de inmediato.',
    },
  },
  reauthentication: {
    code: '{{ .Token }}',
    'pt-BR': {
      subject: 'Código de confirmação',
      title: 'Confirme sua identidade',
      why: 'Uma ação sensível foi solicitada na sua conta {brand} ({{ .Email }}).',
      action: 'Digite este código no aplicativo para continuar:',
      expiry: 'O código expira em 1 hora e só pode ser usado uma vez.',
      warning:
        'Se você não solicitou este código, ignore este e-mail e considere alterar sua senha.',
    },
    en: {
      subject: 'Confirmation code',
      title: 'Confirm your identity',
      why: 'A sensitive action was requested on your {brand} account ({{ .Email }}).',
      action: 'Enter this code in the app to continue:',
      expiry: 'The code expires in 1 hour and can be used only once.',
      warning:
        'If you did not request this code, ignore this e-mail and consider changing your password.',
    },
    es: {
      subject: 'Código de confirmación',
      title: 'Confirme su identidad',
      why: 'Se solicitó una acción sensible en su cuenta {brand} ({{ .Email }}).',
      action: 'Introduzca este código en la aplicación para continuar:',
      expiry: 'El código caduca en 1 hora y solo puede usarse una vez.',
      warning: 'Si no solicitó este código, ignore este correo y considere cambiar su contraseña.',
    },
  },
};

const COMMON = {
  'pt-BR': {
    fallback: 'Se o botão não funcionar, copie e cole este endereço no navegador:',
    auto: 'Mensagem automática da {brand}. Não responda a este e-mail.',
  },
  en: {
    fallback: 'If the button does not work, copy and paste this address into your browser:',
    auto: 'Automatic message from {brand}. Do not reply to this e-mail.',
  },
  es: {
    fallback: 'Si el botón no funciona, copie y pegue esta dirección en su navegador:',
    auto: 'Mensaje automático de {brand}. No responda a este correo.',
  },
};

const brand = (s) => s.replaceAll('{brand}', BRAND);
const P = (style, text) => `<p style="margin:0 0 16px;${style}">${brand(text)}</p>`;

function body(kind, locale) {
  const t = T[kind][locale];
  const c = COMMON[locale];
  const parts = [
    `<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#1C1C1A;">${t.title}</h1>`,
    P('', t.why),
    P('', t.action),
  ];
  if (T[kind].code) {
    parts.push(
      `<p style="margin:0 0 16px;font-family:Consolas,Menlo,monospace;font-size:28px;letter-spacing:6px;font-weight:700;color:#1C1C1A;">${T[kind].code}</p>`,
    );
  } else {
    parts.push(
      `<p style="margin:0 0 24px;"><a href="${T[kind].link}" style="display:inline-block;background:#1C1C1A;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:6px;">${t.button}</a></p>`,
    );
  }
  parts.push(P('color:#5C5C57;font-size:14px;', t.expiry));
  parts.push(
    `<p style="margin:0 0 16px;padding:12px;border-left:3px solid #C2410C;background:#FFF7ED;color:#1C1C1A;font-size:14px;">${brand(t.warning)}</p>`,
  );
  if (!T[kind].code) {
    parts.push(
      `<p style="margin:0 0 4px;color:#6B6B65;font-size:12px;">${c.fallback}</p>`,
      `<p style="margin:0 0 16px;color:#6B6B65;font-size:12px;word-break:break-all;">${T[kind].link}</p>`,
    );
  }
  parts.push(
    `<p style="margin:16px 0 0;padding-top:16px;border-top:1px solid #E3E3DE;color:#6B6B65;font-size:12px;">${brand(c.auto)}</p>`,
  );
  return parts.join('\n          ');
}

const SWITCH = (blocks) =>
  `{{ $l := or .Data.locale "pt-BR" }}{{ if eq $l "en" }}${blocks.en}{{ else if eq $l "es" }}${blocks.es}{{ else }}${blocks['pt-BR']}{{ end }}`;

function template(kind) {
  const lang = { 'pt-BR': 'pt-BR', en: 'en', es: 'es' };
  const blocks = Object.fromEntries(
    LOCALES.map((l) => [
      l,
      `
<div lang="${lang[l]}" style="background:#FAFAF7;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1C1C1A;line-height:22px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E3E3DE;border-radius:8px;">
    <tr>
      <td style="padding:20px 24px;border-bottom:1px solid #E3E3DE;font-weight:700;font-size:15px;letter-spacing:1px;">${BRAND}</td>
    </tr>
    <tr>
      <td style="padding:24px;">
          ${body(kind, l)}
      </td>
    </tr>
  </table>
</div>
`,
    ]),
  );
  return `<!-- ${BRAND} — ${kind} e-mail (pt-BR / en / es by .Data.locale).
     GENERATED by web/scripts/email-templates.mjs — edit the script, not this file.
     Keep in sync with the production Supabase project (docs/EMAIL.md). -->
${SWITCH(blocks)}
`;
}

export function subject(kind) {
  const s = Object.fromEntries(LOCALES.map((l) => [l, `${BRAND} — ${T[kind][l].subject}`]));
  return SWITCH(s);
}

export const KINDS = Object.keys(T);

const check = process.argv.includes('--check');
let stale = 0;
for (const kind of KINDS) {
  const file = resolve(OUT, `${kind}.html`);
  const html = template(kind);
  if (check) {
    let current = '';
    try {
      current = readFileSync(file, 'utf8');
    } catch {
      // missing counts as stale
    }
    if (current !== html) {
      console.error(
        `stale: supabase/templates/${kind}.html (run node web/scripts/email-templates.mjs)`,
      );
      stale++;
    }
  } else {
    writeFileSync(file, html);
    console.log(`${kind}.subject = ${subject(kind)}`);
  }
}
if (check) {
  const config = readFileSync(resolve(OUT, '..', 'config.jsonc'), 'utf8');
  for (const kind of KINDS) {
    if (!config.includes(JSON.stringify(subject(kind)))) {
      console.error(`stale: config.jsonc subject of ${kind}`);
      stale++;
    }
  }
  if (stale) process.exit(1);
  console.log('E-mail templates and subjects are up to date.');
}
