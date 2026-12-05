# Zap Pro Connect — Occurrence workflow (operational guide)

> Phase 05. How staff handle an occurrence, step by step. Rules: [BUSINESS_RULES.md § 4](BUSINESS_RULES.md#4-occurrence-lifecycle);
> data: [DATABASE_SCHEMA.md § 16–21](DATABASE_SCHEMA.md); notifications: [NOTIFICATION_SYSTEM.md](NOTIFICATION_SYSTEM.md).
> Screenshots: [`screenshots/phase-05/`](screenshots/phase-05/).

## 1. From the resident to an occurrence

1. A resident scans a QR Code, chooses one of the four categories, optionally writes an
   observation and adds photos/video, and receives a protocol (`ZP-YYMM-XXXXXX`).
2. The database creates the occurrence immediately (both flows NOTIFICADO) and notifies ADM,
   coordinators and encarregados with access to that condominium (bell + push if enabled).

## 2. Where staff find it

**Ocorrências** (side menu) → one card per accessible condominium with unread and open counts →
the condominium's list (filters: open / closed / all, category) → the occurrence detail. A push or
bell notification opens the detail directly (`/occurrences/<id>`, via login if needed).

The detail shows: protocol, category, condominium · environment · level; both flows with the
current step; who assumed; the resident's observation and attachments; staff evidence; the full
history (every cycle). Screens update live while open.

## 3. Encarregado

| Step | Button | Condition | Result |
|---|---|---|---|
| 1 | **Assumir** | flow NOTIFICADO | ASSUMIDO; the occurrence is now yours only (others can view, not act). |
| 2 | **Iniciar execução** | you assumed it **and** the coordination registered CIENTE | EXECUÇÃO. Until CIENTE the button is disabled with "Aguardando CIENTE da coordenação". |
| 3 | **Enviar evidências** | EXECUÇÃO | Photos/video of the work (up to 5 photos ≤ 10 MB and 1 video ≤ 100 MB / 120 s per send) with an optional note. |
| 4 | **Concluir** | EXECUÇÃO | CONCLUÍDO, optionally with completion evidence. |
| — | **Adicionar observação** | you assumed it | A note in the history (no status change). |

## 4. Coordinator

| Step | Button | Condition | Result |
|---|---|---|---|
| 1 | **Registrar CIENTE** | flow NOTIFICADO | CIENTE; the encarregado may now start execution. |
| 2 | **Iniciar monitoramento** | CIENTE | MONITORAMENTO. |
| — | **Adicionar observação** | any time | Intervention / instruction in the history (no notification). |
| 3 | **Validar conclusão** | MONITORAMENTO and encarregado CONCLUÍDO | CONCLUSÃO VALIDADA → **OCORRÊNCIA ENCERRADA!** |
| — | **Reabrir** | encarregado CONCLUÍDO (before or after validation); reason required | Encarregado → EXECUÇÃO, coordination → MONITORAMENTO, new cycle; history kept. |

Coordinators never change the encarregado flow.

## 5. ADM

Sees every condominium and occurrence, receives new-manifestation notifications, may add
observations, changes no status.

## 6. What is notified

New manifestation → ADM, coordinators, encarregados with access · ASSUMIDO, EXECUÇÃO, CONCLUÍDO →
coordinators · CIENTE → the assignee (all encarregados if nobody assumed) · closed, reopened →
assignee + coordinators · MONITORAMENTO and observations → nobody. Never the person who acted.
Push text on the lock screen contains only the event and the protocol.

## 7. Known limits (Phase 05)

- No transfer: if the encarregado who assumed leaves, the occurrence cannot be continued by
  someone else until a transfer rule is decided.
- No duplicate/spam handling; every submission is an occurrence.
- Video duration is checked in the browser only.
- Push on real devices depends on per-environment configuration (VAPID, dispatch URL, domain).
