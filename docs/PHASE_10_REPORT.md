# Relatório final de aceitação — Fase 10

Data: 2026-12-07 · Branch `claude/zap-pro-connect-phase-01-aqg6yl` · versão **1.0.0**

> **Conclusão: o projeto NÃO está pronto para produção.** A implementação aprovada está concluída e foi verificada localmente e no CI, incluindo o instalador real do Windows. Porém itens críticos dependem de infraestrutura que ainda não existe e continuam sem verificação real:
> - domínio final;
> - projeto Supabase de produção;
> - provedor de e-mail;
> - DSN de monitoramento;
> - chave de assinatura do atualizador;
> - testes em aparelhos reais.
>
> Nada foi publicado e nenhum dado foi apagado ou reiniciado.

Legenda de status:
- **IV** = IMPLEMENTADO E VERIFICADO;
- **IAE** = IMPLEMENTADO, AGUARDANDO CONFIGURAÇÃO EXTERNA;
- **CAR** = CONFIGURADO, AGUARDANDO VERIFICAÇÃO REAL;
- **NI** = NÃO IMPLEMENTADO;
- **BL** = BLOQUEADO, COM MOTIVO.

| # | Item | Status | Evidência / observação |
|---|---|---|---|
| 1 | Commits | IV | Base da fase: `83ff846`. Commits da fase: `0fa8ea8`, `57dfdf0`, `db8b208`, `4d98ed9`, `6c9fcb7`, `aaa2819`, `cdbeffe`, `dc51007`, `2d87680`, `1bcd931`, `d6c6396` e o commit final deste relatório (ver `git log`). |
| 2 | Arquivos modificados | IV | ~155 arquivos (`git diff --stat 83ff846..HEAD`). Principais grupos: `web/src` (tema, monitoramento, desktop, QR, i18n), `supabase/functions` (CORS, monitoramento, `health`), `supabase/templates`, `desktop/`, `.github/workflows` (ci, desktop, uptime), `scripts/`, `docs/`. |
| 3 | Migrações | IV | 3 migrações, todas aditivas: `20261210100000_refresh_token_reuse_hardening`, `20261210100100_password_attempt_lockout`, `20261210100200_auth_locale_metadata`. Nenhuma migração já publicada foi alterada (verificado pelo teste de atualização). |
| 4 | Falhas de segurança corrigidas | IV | H-1 (reuso de refresh token encerra a sessão), M-1 (bloqueio por conta após 10 falhas), L-2 (CORS por allowlist), cabeçalhos de segurança/CSP em `vercel.json`, URL base de QR obrigatória. Testes E2E e pgTAP (SECURITY_AUDIT.md § P10-1). |
| 5 | Riscos de segurança restantes | CAR | Cabeçalhos reais no Vercel não observados (preview protegido por SSO; sem acesso às configurações); CAPTCHA desligado até haver chaves Turnstile; hook de senha precisa ser ativado no Supabase hospedado; sem pentest. Também não verificados: assinatura Authenticode, `cargo audit`. |
| 6 | E-mail (provedor, remetente, modelos) | IAE | Modelos "ZAP PRO \| CONNECT" (convite, recuperação, troca de e-mail, reautenticação) em pt-BR/en/es, conforme o idioma do destinatário; troca de e-mail confirma os dois endereços. Verificado **apenas no Mailpit local** (9 testes E2E). Provedor recomendado: Resend (conta não criada). Remetente `no-reply@<domínio-final>` aguarda o domínio, o SMTP e o DNS (SPF/DKIM/DMARC). Entrega em produção: **não verificada**. |
| 7 | Geração e resolução de QR | IV (local) / IAE | Exige URL base `https` absoluta e permanente. Localhost, IP, preview do Vercel e origem desktop são recusados com erro claro (teste no build de produção). Resolução pública testada sob a CSP. Tokens existentes nunca são regenerados. Falta o domínio final e a leitura de um QR impresso num celular real. |
| 8 | Notificações | IV (local) / CAR | In-app + realtime e Web Push com payload cifrado: E2E local das fases 05/06. Desktop: notificação nativa implementada, mas **não verificada** numa sessão interativa do Windows. Push em celulares reais: **não verificado**. |
| 9 | Cobertura de idiomas | IV | Teste de cobertura (AST): todas as chaves existem em pt-BR/en/es, nenhum texto fixo em JSX/atributos, e nenhum valor em inglês copiado do pt-BR fora da allowlist. |
| 10 | Modo escuro | IV | Sistema/Claro/Escuro, aplicado antes da renderização; 78 pares de tokens passam WCAG AA (`check:contrast`, no CI); etiqueta QR sempre preta sobre branco; 3 testes E2E; 20 capturas. |
| 11 | Testes mobile | IV (emulação) | 15 testes em **emulação Chromium** (iPhone SE, iPhone 13, Pixel 7, Galaxy S9+, iPad Mini). Encontraram e corrigiram um estouro de 3 px no login em telas de 320 px. **Nenhum aparelho real foi usado**, e o WebKit/Safari não foi testado. |
| 12 | Site no desktop | IV | Suíte E2E principal (Desktop Chrome): 97 aprovados e 1 pulado (opt-in de capturas), antes dos testes mobile; suíte de produção 4/4 com os cabeçalhos reais do `vercel.json`. |
| 13 | Instalador Windows real | IV | Run [47722884742](https://github.com/crewdete/zap/actions/runs/47722884742) em `windows-latest`, **20/20 verificações**: instalação silenciosa, registro, esquema `zappro://`, janela aberta, autostart desligado, instância única, deep link pelo SO, atualização 1.0.0→1.0.1 mantendo os dados, desinstalação mantendo os dados do usuário. Capturas reais em `docs/screenshots/phase-10/desktop-windows-*.png`. Instalador **sem assinatura Authenticode** (SmartScreen avisará). |
| 14 | Atualizador Tauri | IAE | Implementado e assinado. O CI gera e assina pacotes com uma chave **descartável**. O instalador 1.0.1 por cima do 1.0.0 preserva os dados. Atualização pela rede (`latest.json` hospedado) **não verificada**: faltam a chave definitiva e o host de download. |
| 15 | Monitoramento | CAR | Cliente compatível com Sentry, com remoção de dados pessoais, no web e no Edge; função `health`; workflow de uptime inativo até configurar. Provado com servidor de ingestão local (E2E). Entrega a um projeto Sentry/GlitchTip real **não verificada** (sem DSN). |
| 16 | Vercel `zappro` | IAE | `vercel.json` pronto e testado localmente. Deploys de preview do `zappro` aparecem como "success" nos commits. Configurações do projeto (Root Directory precisa ser a raiz, variáveis, domínio) **não puderam ser vistas nem alteradas** (sem token): lista exata em DEPLOYMENT.md § 2. Nenhuma publicação de produção foi feita. |
| 17 | Supabase | IAE | Configuração local completa (`config.jsonc`). Projeto de produção **não criado** (decisão e custo do proprietário); passo a passo em DEPLOYMENT.md § 3. |
| 18 | Backup e restauração | IV (local) / IAE | `scripts/restore-drill.sh`: dump lógico → destruição → restauração em stack nova, com dados idênticos e login funcionando (**APROVADO**, CI). Estratégia de produção (Pro + PITR, dump semanal, cópia do Storage) em BACKUPS.md: aguarda o projeto. |
| 19 | Preservação de dados | IV | `scripts/upgrade-test.sh`: a release anterior com dados reais, atualizada pelas migrações novas, fica com fingerprint idêntico, preferências preservadas e login funcionando (**APROVADO**, job CI). Base de desenvolvimento intacta (237 usuários / 366 ocorrências / 220 QR). |
| 20 | Suítes de teste | IV | Unitários 85/85; pgTAP 500/500; lint e tipos ok; E2E principal no CI 112 aprovados (inclui 15 mobile) + 1 opt-in; produção 4/4; demo 14 (+5 opt-in); Windows 20/20; upgrade e restauração aprovados. Nenhum teste foi desativado. |
| 21 | Links do CI | IV | Windows: [47722884742](https://github.com/crewdete/zap/actions/runs/47722884742). CI principal: [47724565374](https://github.com/crewdete/zap/actions/runs/47724565374) (3/3 jobs). |
| 22 | Capturas | IV | `docs/screenshots/phase-10/` (38 imagens): temas claro/escuro, mobile emulado, janelas reais do Windows. |
| 23 | Credenciais / infraestrutura externas faltando | BL | Bloqueado por falta de: domínio final; projeto Supabase de produção; provedor SMTP com DNS; chaves Turnstile; DSN Sentry/GlitchTip; chaves VAPID de produção; chave de assinatura do atualizador e host de download; certificado Authenticode (opcional); token/acesso às configurações do Vercel `zappro`. |
| 24 | Itens antes da publicação oficial | — | Lista de verificação em DEPLOYMENT.md § 4: configurar o Vercel e as variáveis; criar o Supabase e rodar `db push`, funções e segredos; ativar o hook de senha; confirmar um e-mail real de cada tipo; ver um evento no monitoramento; ativar o domínio e ler um QR num celular real; fazer testes em aparelhos reais (formulário, câmera, push); gerar o instalador com variáveis de produção, assinado e hospedado; ativar os backups e ensaiar a restauração num projeto hospedado descartável. |

## CI

- Windows desktop: run 47722884742, **success** (20/20).
- CI principal no commit `1bcd931`: run [47724565374](https://github.com/crewdete/zap/actions/runs/47724565374), **success**:
  - web: lint, tipos, unitários, build, varreduras;
  - pgTAP 500 + E2E 112/4/14;
  - atualização e restauração aprovadas.
- Os commits seguintes alteram apenas documentação.
