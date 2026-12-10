#!/usr/bin/env node
/**
 * ZAP PRO | CONNECT — LOCAL DEMONSTRATION ENVIRONMENT (never production).
 *
 *   npm run demo              start the local stack, seed the demo data if missing, serve the demo app
 *   npm run demo -- --lan     same, reachable from another device on the same private network (iPad)
 *   npm run demo:reset        wipe the LOCAL database, re-seed the demo data, serve the demo app
 *   npm run demo:seed         seed only (local stack must be running)
 *   npm run demo:stop         stop the local Supabase stack
 *
 * Safety rules enforced here:
 *  - Every Supabase URL must be localhost / a private address: the script refuses anything else,
 *    so it can never write to a hosted (staging/production) project.
 *  - The local service key is read from `supabase status` and used only inside this process; it is
 *    never written to disk or into the web build. The web build receives public values only.
 *  - Demo identities are dedicated, fictional accounts on the reserved `.test` domain.
 *  - Nothing in auth, RLS, grants or business rules is changed: demo data is created through the
 *    same RPCs, Edge Functions and storage flows the real app uses.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { DEMO_PASSWORD, DEMO_STAFF, isLocalOrPrivateUrl } from './demo-data.mjs';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(WEB, '..');
const ASSETS = path.join(WEB, 'e2e', 'assets');
const SUPABASE = ['-y', 'supabase@3.5.0'];
const EXCLUDED = 'imgproxy,studio,logflare,vector,supavisor,postgres-meta';
const DB_CONTAINER = 'supabase_db_zap-pro-connect';
const EDGE_CONTAINER = 'supabase_edge_runtime_zap-pro-connect';
const ENV_FILE = path.join(WEB, '.env.demo.local');
const IS_WIN = process.platform === 'win32';

const args = process.argv.slice(2);
const command = args.find((a) => !a.startsWith('--')) ?? 'start';
const lan = args.includes('--lan');
const port = Number(args.find((a) => a.startsWith('--port='))?.split('=')[1] ?? 3000);

function log(msg) {
  console.log(`[demo] ${msg}`);
}

function fail(msg) {
  console.error(`[demo] ${msg}`);
  process.exit(1);
}

function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd ?? ROOT,
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: IS_WIN,
    input: opts.input,
  });
  if (res.status !== 0 && !opts.allowFail) {
    if (opts.capture) console.error(res.stderr);
    fail(`command failed: ${cmd} ${cmdArgs.join(' ')}`);
  }
  return res;
}

function supabase(cmdArgs, opts) {
  return run('npx', [...SUPABASE, ...cmdArgs], opts);
}

/** SQL on the LOCAL database container (used only for local-only housekeeping). */
function localSql(query) {
  const res = spawnSync(
    'docker',
    ['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
    { input: query, encoding: 'utf8' },
  );
  if (res.status !== 0) fail(`SQL failed: ${res.stderr}`);
  return res.stdout.trim();
}

function localStatus() {
  const res = supabase(['status', '-o', 'env'], { capture: true, allowFail: true });
  if (res.status !== 0) return null;
  const env = {};
  for (const line of res.stdout.split('\n')) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) env[m[1]] = m[2];
  }
  if (!env.API_URL || !env.PUBLISHABLE_KEY || !env.SECRET_KEY) return null;
  if (!isLocalOrPrivateUrl(env.API_URL)) fail(`refusing non-local Supabase at ${env.API_URL}`);
  return { url: env.API_URL, publishable: env.PUBLISHABLE_KEY, secret: env.SECRET_KEY };
}

function ensureStack() {
  let status = localStatus();
  if (!status) {
    log('starting the local Supabase stack (Docker)…');
    supabase(['start', '-x', EXCLUDED]);
    status = localStatus();
  }
  if (!status) fail('could not read the local Supabase status.');
  return status;
}

async function waitForFunctions(status) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${status.url}/functions/v1/public-form`, {
        method: 'POST',
        headers: { apikey: status.publishable, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve', token: 'demo-health-check-000000' }),
      });
      if (res.status < 500) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  fail('Edge Functions did not become ready.');
}

/** The computer's address on the home/office network (override with --host=<ip>). */
function lanAddress() {
  const override = args.find((a) => a.startsWith('--host='))?.split('=')[1];
  if (override) return isLocalOrPrivateUrl(`http://${override}`) ? override : null;
  const candidates = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    // Skip container/virtual bridges: another device cannot reach them.
    if (/^(docker|br-|veth|virbr|vmnet|utun|lo)/i.test(name)) continue;
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && isLocalOrPrivateUrl(`http://${a.address}`))
        candidates.push(a.address);
    }
  }
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  return candidates.sort((x, y) => rank(x) - rank(y))[0] ?? null;
}

// ---------------------------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------------------------

/**
 * Building structures: the vertical stack TOP → BOTTOM (floors, TÉRREO, garages — that is how
 * the structure RPC reads it). Leisure areas are independent levels (Phase 08): wherever they
 * appear in the list, only their relative order matters and they never take a number.
 */
const CONDOMINIUMS = [
  {
    key: 'C1',
    name: 'Residencial Jardim Botânico (DEMO)',
    address: 'Av. das Palmeiras, 1200 — Campinas/SP (endereço fictício)',
    levels: [
      { kind: 'leisure', name: 'Rooftop' },
      ...Array.from({ length: 12 }, () => ({ kind: 'floor' })),
      { kind: 'ground' },
      { kind: 'garage' },
      { kind: 'garage' },
    ],
    environments: [
      ['Portaria', 'ground'],
      ['Hall social', 'ground'],
      ['Elevador social', 'ground'],
      ['Corredor do 7º andar', 'floor', 7],
      ['Garagem G1', 'garage', 1],
      ['Garagem G2', 'garage', 2],
      ['Piscina', 'leisure', 'Rooftop'],
    ],
  },
  {
    key: 'C2',
    name: 'Condomínio Vila Serena (DEMO)',
    address: 'Rua dos Ipês, 85 — Belo Horizonte/MG (endereço fictício)',
    levels: [
      { kind: 'floor' },
      { kind: 'floor' },
      { kind: 'floor' },
      { kind: 'floor' },
      { kind: 'ground' },
      { kind: 'leisure', name: 'Área de lazer' },
    ],
    environments: [
      ['Portaria', 'ground'],
      ['Corredor do 2º andar', 'floor', 2],
      ['Playground', 'leisure', 'Área de lazer'],
      ['Churrasqueira', 'leisure', 'Área de lazer'],
      ['Salão de festas', 'leisure', 'Área de lazer'],
    ],
  },
  {
    key: 'C3',
    name: 'Edifício Mirante do Lago (DEMO)',
    address: 'Rua Lagoa Azul, 410 — Curitiba/PR (endereço fictício)',
    levels: [
      ...Array.from({ length: 20 }, () => ({ kind: 'floor' })),
      { kind: 'leisure', name: 'Mezanino' },
      { kind: 'ground' },
      { kind: 'garage' },
      { kind: 'garage' },
      { kind: 'garage' },
    ],
    environments: [
      ['Hall de entrada', 'ground'],
      ['Elevador de serviço', 'ground'],
      ['Academia', 'leisure', 'Mezanino'],
      ['Corredor do 15º andar', 'floor', 15],
      ['Garagem G3', 'garage', 3],
    ],
  },
  {
    key: 'C4',
    name: 'Residencial Parque das Acácias (DEMO)',
    address: 'Alameda das Acácias, 22 — Recife/PE (endereço fictício)',
    levels: [{ kind: 'leisure', name: 'Clube' }, { kind: 'ground' }, { kind: 'garage' }],
    environments: [
      ['Portaria', 'ground'],
      ['Quadra poliesportiva', 'leisure', 'Clube'],
      ['Espaço pet', 'leisure', 'Clube'],
      ['Bicicletário', 'garage', 1],
      ['Garagem coberta', 'garage', 1],
    ],
  },
];

const LONG_OBSERVATION =
  'Desde a semana passada a lâmpada do corredor do 7º andar pisca o tempo todo e, à noite, ' +
  'apaga por completo por vários minutos. Moradores idosos estão com dificuldade para chegar ' +
  'até o elevador e já houve um tropeço perto da escada. O interruptor próximo ao apartamento ' +
  '72 também está solto e faz um pequeno estalo quando acionado. Peço que verifiquem a ' +
  'instalação elétrica com cuidado, se possível ainda esta semana, e que avisem os moradores ' +
  'do andar quando o serviço for feito. Obrigado pela atenção. (Texto fictício de demonstração.)';

/** [category, observation | null] — fictional texts. */
const TEXTS = {
  // Generic texts (the environment is chosen at random, so no text names a specific place).
  cleaning_reinforcement: [
    'Piso molhado e escorregadio.',
    'Lixeira transbordando desde ontem.',
    'Vidros com muitas marcas de mão.',
    'Folhas acumuladas perto do ralo; quando chove a água empoça e fica difícil passar por aqui sem molhar os pés.',
    'Cheiro forte no ambiente desde a manhã.',
    'Areia e sujeira espalhadas pelo chão depois do fim de semana.',
    null,
  ],
  caretaking_attention: [
    'Lâmpada queimada.',
    'Porta corta-fogo fechando devagar demais; fica aberta por muito tempo e o barulho da batida assusta quem está perto.',
    'Torneira pingando.',
    'Interfone com chiado.',
    'Grade de proteção solta.',
    'Tela de proteção rasgada.',
    LONG_OBSERVATION,
    null,
  ],
  improvement_suggestion: [
    'Sugiro instalar um suporte para guarda-chuvas.',
    'Seria ótimo ter mais bancos à sombra neste espaço.',
    'Que tal um quadro de avisos digital? Facilitaria saber dos horários de manutenção e das reservas dos espaços.',
    'Colocar sinalização no piso.',
    null,
  ],
  compliment: [
    'Parabéns pela limpeza, ficou impecável!',
    'A equipe foi muito atenciosa com a minha mãe.',
    'Ambiente muito bem organizado, obrigado.',
    null,
  ],
};

const STAFF_NOTES = {
  start: ['Equipe a caminho.', 'Material separado, iniciando o serviço.', null],
  complete: [
    'Serviço concluído e área liberada.',
    'Lâmpada trocada e interruptor fixado.',
    'Limpeza feita e lixeira substituída.',
    'Ajuste feito; testado com o morador.',
  ],
  observation: [
    'Aguardando peça de reposição do fornecedor.',
    'Morador avisado sobre o horário do serviço.',
    'Precisamos de escada maior; reagendado para amanhã cedo.',
  ],
  reopen: [
    'Morador informou que o problema voltou.',
    'Conclusão sem evidência suficiente; refazer e registrar foto.',
  ],
  ack: ['Ciente. Acompanhando.', null],
  validate: ['Conclusão validada.', null],
};

// Workflow stages. E = encarregado, K = coordinator.
const STAGES = {
  new: [],
  ack: ['K:ack'],
  assumed: ['E:assume'],
  assumed_ack: ['E:assume', 'K:ack'],
  executing: ['E:assume', 'K:ack', 'E:start'],
  executing_obs: ['E:assume', 'K:ack', 'E:start', 'K:monitor', 'E:observation'],
  completed: ['E:assume', 'K:ack', 'E:start', 'E:complete'],
  monitoring: ['E:assume', 'K:ack', 'E:start', 'K:monitor', 'E:complete'],
  closed: ['E:assume', 'K:ack', 'E:start', 'K:monitor', 'E:complete', 'K:validate'],
  reopened: ['E:assume', 'K:ack', 'E:start', 'K:monitor', 'E:complete', 'K:validate', 'K:reopen'],
  reclosed: [
    'E:assume',
    'K:ack',
    'E:start',
    'K:monitor',
    'E:complete',
    'K:validate',
    'K:reopen',
    'E:complete',
    'K:validate',
  ],
};

/** Deterministic pseudo-random numbers so every reset produces the same demo. */
function rng(seed) {
  let s = Math.imul(seed ^ 0x9e3779b9, 2654435761) >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 2 ** 32;
  };
}

function pick(list, r) {
  return list[Math.floor(r() * list.length)];
}

async function seed(status) {
  const svc = createClient(status.url, status.secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const already = localSql(
    `select count(*) from public.profiles where username = '${DEMO_STAFF[0].username}'`,
  );
  if (already !== '0') {
    log('demo data already present (use `npm run demo:reset` for a fresh copy).');
    return;
  }
  const others = localSql("select count(*) from public.condominiums where name not like '%(DEMO)'");
  if (others !== '0')
    log(
      `note: the local database also holds ${others} non-demo condominium(s) (local test data). ` +
        'Run `npm run demo:reset` for a database with demo data only.',
    );

  const anon = { apikey: status.publishable, 'Content-Type': 'application/json' };
  const tokens = {};

  async function signIn(email) {
    const res = await fetch(`${status.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: anon,
      body: JSON.stringify({ email, password: DEMO_PASSWORD }),
    });
    const body = await res.json();
    if (!body.access_token) fail(`demo sign-in failed for ${email}`);
    return body.access_token;
  }

  async function rpc(token, fn, body) {
    const res = await fetch(`${status.url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { ...anon, Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) fail(`${fn} failed (${res.status}): ${text}`);
    return text ? JSON.parse(text) : null;
  }

  async function putFile(uploadUrl, mime, bytes) {
    const res = await fetch(`${status.url}${uploadUrl}`, {
      method: 'PUT',
      headers: { apikey: status.publishable, 'Content-Type': mime, 'x-upsert': 'false' },
      body: new Uint8Array(bytes),
    });
    if (!res.ok) fail(`upload failed (${res.status}): ${await res.text()}`);
  }

  async function fn(name, body, token) {
    const res = await fetch(`${status.url}/functions/v1/${name}`, {
      method: 'POST',
      headers: { ...anon, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) fail(`${name} ${body.action} failed (${res.status}): ${JSON.stringify(json)}`);
    return json;
  }

  // 1. Demo staff (dedicated fictional accounts).
  log('creating demo staff accounts…');
  const staff = {};
  for (const s of DEMO_STAFF) {
    const { data, error } = await svc.auth.admin.createUser({
      email: s.email,
      password: DEMO_PASSWORD,
      email_confirm: true,
    });
    if (error) fail(`create ${s.email}: ${error.message}`);
    staff[s.key] = { ...s, id: data.user.id };
  }
  const admin = staff.admin;
  const { error: pe } = await svc.from('profiles').insert({
    id: admin.id,
    full_name: admin.name,
    username: admin.username,
    email: null,
    role: 'admin',
    condominium_scope: 'all',
    is_active: true,
    preferred_locale: 'pt-BR',
  });
  if (pe) fail(`admin profile: ${pe.message}`);
  tokens.admin = await signIn(admin.email);

  // 2. Condominiums with their structure, through the same admin RPC the app uses.
  log('creating demo condominiums, structures, environments and QR Codes…');
  const condos = {};
  for (const c of CONDOMINIUMS) {
    const id = await rpc(tokens.admin, 'admin_create_condominium', {
      p_name: c.name,
      p_address: c.address,
      p_levels: c.levels.map((l) => (l.kind === 'leisure' ? l : { kind: l.kind })),
    });
    const { data: levels, error } = await svc
      .from('condominium_level_labels')
      .select('id, kind, name, number')
      .eq('condominium_id', id);
    if (error) fail(error.message);
    const envs = [];
    for (const [i, [envName, kind, ref]] of c.environments.entries()) {
      const level = levels.find(
        (l) =>
          l.kind === kind &&
          (kind === 'ground' ||
            (kind === 'leisure' ? l.name === ref : Math.abs(Number(l.number)) === Number(ref))),
      );
      if (!level) fail(`level ${kind} ${ref ?? ''} not found in ${c.name}`);
      const { data: env, error: e1 } = await svc
        .from('environments')
        .insert({
          condominium_id: id,
          name: envName,
          level_id: level.id,
          sort_order: i,
          created_by: admin.id,
        })
        .select('id')
        .single();
      if (e1) fail(e1.message);
      const { data: qr, error: e2 } = await svc
        .from('qr_codes')
        .insert({ environment_id: env.id, label: 'DEMO', created_by: admin.id })
        .select('public_token')
        .single();
      if (e2) fail(e2.message);
      envs.push({ id: env.id, name: envName, token: qr.public_token });
    }
    condos[c.key] = { id, name: c.name, envs };
  }

  // 3. Remaining staff profiles and their condominium assignments.
  for (const s of DEMO_STAFF.filter((x) => x.key !== 'admin')) {
    const assigned = s.scope === 'assigned';
    const { error } = await svc.from('profiles').insert({
      id: staff[s.key].id,
      full_name: s.name,
      username: s.username,
      email: null,
      role: s.role,
      condominium_scope: s.scope,
      is_active: !assigned,
      deactivated_at: assigned ? new Date().toISOString() : null,
      preferred_locale: 'pt-BR',
    });
    if (error) fail(`${s.email}: ${error.message}`);
    for (const key of s.condominiums) {
      const { error: e2 } = await svc
        .from('user_condominiums')
        .insert({ user_id: staff[s.key].id, condominium_id: condos[key].id });
      if (e2) fail(e2.message);
    }
    if (assigned) {
      const { error: e3 } = await svc
        .from('profiles')
        .update({ is_active: true, deactivated_at: null })
        .eq('id', staff[s.key].id);
      if (e3) fail(e3.message);
    }
    tokens[s.key] = await signIn(s.email);
  }

  // 4. Resident submissions through the real public form, then the staff workflow.
  const photo = await readFile(path.join(ASSETS, 'photo.jpg'));
  const video = await readFile(path.join(ASSETS, 'clip.mp4'));
  const supervisorsFor = {
    C1: ['supervisor', 'supervisor2'],
    C2: ['supervisor'],
    C3: ['supervisor3', 'supervisor2'],
    C4: ['supervisor4'],
  };
  const coordinatorsFor = {
    C1: ['coordinator'],
    C2: ['coordinator', 'coordinator2'],
    C3: ['coordinator'],
    C4: ['coordinator2', 'coordinator'],
  };
  const plan = buildPlan();
  log(`submitting ${plan.length} demo manifestations through the public form…`);
  const spread = [];
  const compliments = [];
  for (const [index, item] of plan.entries()) {
    const r = rng(1000 + index);
    const condo = condos[item.condo];
    const env = condo.envs[item.env % condo.envs.length];
    const uploads = [];
    for (const f of item.files) {
      const bytes = f === 'video' ? video : photo;
      const mime = f === 'video' ? 'video/mp4' : 'image/jpeg';
      const slot = await fn('public-form', {
        action: 'upload',
        token: env.token,
        kind: f,
        mime,
        size: bytes.length,
        name: f === 'video' ? 'video.mp4' : 'foto.jpg',
      });
      await putFile(slot.upload_url, mime, bytes);
      uploads.push(slot.upload_id);
    }
    localSql('delete from private.public_submission_attempts');
    const { protocol } = await fn('public-form', {
      action: 'submit',
      token: env.token,
      category: item.category,
      observation: item.observation,
      submission_key: crypto.randomUUID(),
      attachments: uploads,
    });
    // Compliments and suggestions have no workflow (BR-107, BR-109): the manifestation only,
    // shown under Elogios e Sugestões.
    if (item.category === 'compliment' || item.category === 'improvement_suggestion') {
      compliments.push({ protocol, daysAgo: item.daysAgo, seed: 7 + index * 13 });
      continue;
    }
    const { data: occ } = await svc
      .from('occurrences')
      .select('id')
      .eq('protocol', protocol)
      .single();
    const E = pick(supervisorsFor[item.condo], r);
    const K = pick(coordinatorsFor[item.condo], r);
    const steps = STAGES[item.stage];
    for (const step of steps) {
      const [who, action] = step.split(':');
      const token = tokens[who === 'E' ? E : K];
      const id = occ.id;
      if (action === 'assume') await rpc(token, 'occurrence_assume', { p_occurrence_id: id });
      else if (action === 'ack')
        await rpc(token, 'occurrence_acknowledge', {
          p_occurrence_id: id,
          p_note: pick(STAFF_NOTES.ack, r),
        });
      else if (action === 'start')
        await rpc(token, 'occurrence_start_execution', {
          p_occurrence_id: id,
          p_note: pick(STAFF_NOTES.start, r),
        });
      else if (action === 'monitor')
        await rpc(token, 'occurrence_monitor', { p_occurrence_id: id });
      else if (action === 'observation')
        await rpc(token, 'occurrence_add_observation', {
          p_occurrence_id: id,
          p_note: pick(STAFF_NOTES.observation, r),
        });
      else if (action === 'complete') {
        const evidence = [];
        if (item.evidence || r() < 0.45) {
          const slot = await fn(
            'occurrence-media',
            {
              action: 'upload',
              occurrence_id: id,
              kind: 'photo',
              mime: 'image/jpeg',
              size: photo.length,
              name: 'evidencia.jpg',
            },
            token,
          );
          await putFile(slot.upload_url, 'image/jpeg', photo);
          await fn('occurrence-media', { action: 'verify', upload_id: slot.upload_id }, token);
          evidence.push(slot.upload_id);
        }
        await rpc(token, 'occurrence_complete', {
          p_occurrence_id: id,
          p_note: pick(STAFF_NOTES.complete, r),
          p_uploads: evidence.length ? evidence : null,
        });
      } else if (action === 'validate')
        await rpc(token, 'occurrence_validate', {
          p_occurrence_id: id,
          p_note: pick(STAFF_NOTES.validate, r),
        });
      else if (action === 'reopen')
        await rpc(token, 'occurrence_reopen', {
          p_occurrence_id: id,
          p_reason: pick(STAFF_NOTES.reopen, r),
        });
    }
    spread.push({ id: occ.id, daysAgo: item.daysAgo, seed: 7 + index * 13 });
    if ((index + 1) % 10 === 0) log(`  ${index + 1}/${plan.length}`);
  }

  // 5. Spread the history over the last weeks (local housekeeping, replica mode so the
  //    append-only guards are not involved) and mark older notifications as read.
  log('spreading the demo history over the last 60 days…');
  spreadHistory(spread);
  spreadCompliments(compliments);
  localSql('delete from private.public_submission_attempts');

  const forms = CONDOMINIUMS.map((c) => {
    const e = condos[c.key].envs[0];
    return { label: `${condos[c.key].name} — ${e.name}`, token: e.token };
  });
  await writeFile(path.join(WEB, '.demo-forms.json'), JSON.stringify(forms, null, 2));
  log('demo data ready.');
}

/** The demo dataset: deterministic list of submissions and their workflow stage. */
function buildPlan() {
  const r = rng(42);
  // Weighted: cleaning 3, caretaking 4, suggestion 2, compliment 1.
  const categories = [
    ...Array(3).fill('cleaning_reinforcement'),
    ...Array(4).fill('caretaking_attention'),
    ...Array(2).fill('improvement_suggestion'),
    'compliment',
  ];
  const condoKeys = ['C1', 'C1', 'C2', 'C3', 'C3', 'C4'];
  const plan = [];
  // Distribution of stages (open ones mostly recent; closed ones spread over 60 days).
  const stageMix = [
    ...Array(26).fill('closed'),
    ...Array(4).fill('reclosed'),
    ...Array(8).fill('new'),
    ...Array(3).fill('ack'),
    ...Array(3).fill('assumed'),
    ...Array(4).fill('assumed_ack'),
    ...Array(5).fill('executing'),
    ...Array(3).fill('executing_obs'),
    ...Array(3).fill('completed'),
    ...Array(3).fill('monitoring'),
    ...Array(3).fill('reopened'),
  ];
  for (const [i, stage] of stageMix.entries()) {
    const category = pick(categories, r);
    const observation = pick(TEXTS[category], r);
    const closed = stage === 'closed' || stage === 'reclosed';
    const daysAgo = closed
      ? 2 + Math.floor(r() * 56)
      : stage === 'new' || stage === 'ack'
        ? Math.floor(r() * 3)
        : 1 + Math.floor(r() * 12);
    plan.push({
      condo: condoKeys[i % condoKeys.length],
      env: Math.floor(r() * 7),
      category,
      observation: observation === LONG_OBSERVATION ? TEXTS.caretaking_attention[0] : observation,
      stage,
      daysAgo,
      files: r() < 0.25 ? ['photo'] : [],
    });
  }
  // Featured, recent items used in the walkthrough (today).
  plan.push(
    {
      condo: 'C1',
      env: 3,
      category: 'caretaking_attention',
      observation: LONG_OBSERVATION,
      stage: 'executing_obs',
      daysAgo: 0,
      files: ['photo', 'photo'],
    },
    {
      condo: 'C1',
      env: 1,
      category: 'cleaning_reinforcement',
      observation: 'Piso do hall molhado e escorregadio logo na entrada.',
      stage: 'new',
      daysAgo: 0,
      files: [],
    },
    {
      condo: 'C2',
      env: 2,
      category: 'caretaking_attention',
      observation: 'Balanço do playground com corrente enferrujada.',
      stage: 'monitoring',
      daysAgo: 1,
      files: ['video'],
      evidence: true,
    },
    {
      condo: 'C4',
      env: 1,
      category: 'compliment',
      observation: 'A quadra ficou ótima depois da pintura. Parabéns à equipe!',
      stage: 'closed',
      daysAgo: 1,
      files: ['photo'],
      evidence: true,
    },
    {
      condo: 'C3',
      env: 2,
      category: 'improvement_suggestion',
      observation: null,
      stage: 'new',
      daysAgo: 0,
      files: [],
    },
  );
  return plan;
}

/** Submission dates of compliments and suggestions over the same window (no history). */
function spreadCompliments(items) {
  if (!items.length) return;
  const values = items.map((x) => `('${x.protocol}', ${x.daysAgo}, ${x.seed})`).join(',');
  localSql(`
    set session_replication_role = replica;
    do $$
    declare r record; t timestamptz;
    begin
      for r in select * from (values ${values}) v(protocol, days_ago, seed) loop
        perform setseed(((r.seed % 1000) / 1000.0)::float8);
        t := least(now() - interval '5 minutes', date_trunc('day', now() - make_interval(days => r.days_ago))
             + make_interval(hours => 7 + floor(random() * 11)::int, mins => floor(random() * 60)::int));
        update public.manifestations set submitted_at = t where protocol = r.protocol;
        update public.manifestation_attachments a set created_at = t
          from public.manifestations m where m.protocol = r.protocol and a.manifestation_id = m.id;
        update public.notifications n set created_at = t
          from public.manifestations m where m.protocol = r.protocol and n.manifestation_id = m.id;
      end loop;
    end $$;
  `);
}

function spreadHistory(items) {
  const values = items.map((x) => `('${x.id}'::uuid, ${x.daysAgo}, ${x.seed})`).join(',');
  localSql(`
    set session_replication_role = replica;
    do $$
    declare
      r record; ev record; t timestamptz; gap interval; overflow interval;
    begin
      for r in select * from (values ${values}) v(id, days_ago, seed) loop
        perform setseed(((r.seed % 1000) / 1000.0)::float8);
        t := date_trunc('day', now() - make_interval(days => r.days_ago))
             + make_interval(hours => 7 + floor(random() * 11)::int, mins => floor(random() * 60)::int);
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
            when ev.event_type = 'reopened' then make_interval(hours => 6 + floor(random() * 40)::int)
            else make_interval(mins => 10 + floor(random() * 50)::int)
          end;
          t := t + gap;
          update public.occurrence_events set created_at = t where id = ev.id;
        end loop;
        -- Never in the future: shift the whole history back if needed.
        overflow := t - (now() - make_interval(mins => 5 + floor(random() * 30)::int));
        if overflow > interval '0' then
          update public.occurrence_events set created_at = created_at - overflow
           where occurrence_id = r.id;
        end if;
        update public.occurrences o set
          opened_at = (select min(created_at) from public.occurrence_events where occurrence_id = r.id),
          last_event_at = (select max(created_at) from public.occurrence_events where occurrence_id = r.id),
          closed_at = case when o.closed_at is null then null else
            (select max(created_at) from public.occurrence_events where occurrence_id = r.id and event_type = 'closed') end
        where o.id = r.id;
        update public.manifestations m set submitted_at = o.opened_at
          from public.occurrences o where o.id = r.id and m.id = o.manifestation_id;
        update public.manifestation_attachments a set created_at = o.opened_at
          from public.occurrences o where o.id = r.id and a.manifestation_id = o.manifestation_id;
        update public.occurrence_attachments a set created_at = e.created_at
          from public.occurrence_events e where a.occurrence_id = r.id and e.id = a.event_id;
        update public.notifications n set
          created_at = e.created_at,
          read_at = case when e.created_at < now() - interval '2 days' then e.created_at + interval '3 hours' end
          from public.occurrence_events e where n.occurrence_id = r.id and e.id = n.event_id;
      end loop;
    end $$;
  `);
}

// ---------------------------------------------------------------------------------------------
// Web build / serve
// ---------------------------------------------------------------------------------------------

async function writeDemoEnv(status) {
  const host = lan ? lanAddress() : '127.0.0.1';
  if (lan && !host)
    fail("no private network address found for --lan (pass --host=<this computer's IP>).");
  const apiUrl = status.url.replace(/\/\/(127\.0\.0\.1|localhost)/, `//${host}`);
  if (!isLocalOrPrivateUrl(apiUrl)) fail(`refusing non-local Supabase URL ${apiUrl}`);
  const formsFile = path.join(WEB, '.demo-forms.json');
  const forms = existsSync(formsFile) ? await readFile(formsFile, 'utf8') : '[]';
  const lines = [
    '# Written by web/scripts/demo.mjs — LOCAL DEMO ONLY. Public values only (no secret key).',
    'VITE_DEMO_MODE=true',
    `VITE_SUPABASE_URL=${apiUrl}`,
    `VITE_SUPABASE_PUBLISHABLE_KEY=${status.publishable}`,
    `VITE_PUBLIC_FORM_BASE_URL=http://${host}:${port}`,
    `VITE_DEMO_PASSWORD=${DEMO_PASSWORD}`,
    `VITE_DEMO_FORMS=${JSON.stringify(JSON.parse(forms))}`,
    '',
  ];
  await writeFile(ENV_FILE, lines.join('\n'));
  return host;
}

async function buildAndServe(status) {
  const host = await writeDemoEnv(status);
  log('building the demo web app…');
  run('npx', ['vite', 'build', '--mode', 'demo', '--outDir', 'dist-demo'], { cwd: WEB });
  const bindHost = lan ? '0.0.0.0' : '127.0.0.1';
  log('');
  log(`Demo ready:  http://${host}:${port}/demo`);
  if (lan) log('Open that address on the iPad (same Wi-Fi). Do not use on public networks.');
  log(`Password for every demo account: ${DEMO_PASSWORD}`);
  log('Press Ctrl+C to stop the web server (`npm run demo:stop` stops the database).');
  const child = spawn(
    'npx',
    [
      'vite',
      'preview',
      '--mode',
      'demo',
      '--outDir',
      'dist-demo',
      '--host',
      bindHost,
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: WEB, stdio: 'inherit', shell: IS_WIN },
  );
  child.on('exit', (code) => process.exit(code ?? 0));
}

// ---------------------------------------------------------------------------------------------

if (command === 'stop') {
  supabase(['stop']);
} else if (command === 'seed') {
  const status = localStatus() ?? fail('local stack not running (run `npm run demo`).');
  await waitForFunctions(status);
  await seed(status);
  await writeDemoEnv(status);
} else if (command === 'reset') {
  const status = ensureStack();
  log('resetting the LOCAL database (local Docker stack only)…');
  supabase(['db', 'reset']);
  run('docker', ['restart', EDGE_CONTAINER], { capture: true });
  await waitForFunctions(status);
  await seed(status);
  if (!args.includes('--no-serve')) await buildAndServe(status);
  else await writeDemoEnv(status);
} else if (command === 'start') {
  const status = ensureStack();
  await waitForFunctions(status);
  await seed(status);
  await buildAndServe(status);
} else {
  fail(`unknown command "${command}" (start | reset | seed | stop)`);
}
