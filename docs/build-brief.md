# Home AI – build brief

What to build, in the owner's terms. The architect keeps it current; each later version adds a section marked "owner-approved" once the owner confirms it. The full specification is `docs/specifikacio.md` (Hungarian); milestones are in `docs/merfoldkovek.md`.

## Goal and scope (v1.0 = milestone 1, done and live since 2026-12-09)
- Goal: a private, invite-only AI workspace for one family (6 members, one admin), like claude.ai, where every model call is logged and bound to a monthly budget.
- In scope: invite-only sign-in with 2FA or passkey; chat with Auto routing (Claude first, Gemini fallback) or a hand-picked model; budgets per member and family with downgrade or block; usage log; admin page; model, thinking and tokens under every answer; invite from the UI; sign-out on browser close and after 10 minutes idle; CI/CD to one GCP VM.
- Out of scope (later milestones): see "Next" below.

## Decisions that simplify the spec
- LibreChat v0.8.9 as the UI, extended by patches and overlay files instead of a full fork, so upstream upgrades stay a version bump plus patch fixes.
- One gateway in front of all providers: budgets, routing and logging live in one place, and LibreChat never holds provider keys.
- One VM with Docker Compose behind a Cloudflare Tunnel (no public ports).
- English-only UI (owner decision 2026-12-08).

## Repo layout
```
gateway/        TypeScript gateway (src/, test/, config/models.yaml)
librechat/      own LibreChat image (Dockerfile, librechat.yaml, patches/, overlay/)
e2e/            Playwright end-to-end tests, fake model API, run.sh
scripts/        env init, admin, invites, backup, GCP and deploy scripts
deploy/         Postgres init
docs/           specification, setup, CI/CD, milestones, agent-team files
```

## Auth and roles
- Members sign in to LibreChat (password + 2FA, or passkey); registration only through an admin invite.
- Roles: admin (Zsolt) and member. A child role is planned (milestone 2).
- LibreChat calls the gateway with a shared key and the member's id in `x-user-id`; the gateway admin API uses a separate admin token and is reachable only through an SSH tunnel.

## Data model
See `docs/core-api.md` for the exact contract. Summary:
- PostgreSQL: `usage_events` (one row per model call, no prompt text), `budgets` (per member), `settings` (family budget).
- MongoDB: LibreChat's own users, conversations and files.

## Security intent (must be enforced server-side)
- No model call without a member id, a budget check and a usage row.
- Provider keys only in the gateway; the browser never reaches the gateway.
- Only the admin invites; the admin page is not exposed to the internet.
- Members see only their own usage; the admin sees everyone's (spec D7), and the sign-in notice says so.

## Pure logic
- `gateway/src/router.ts` (tiering), `budget.ts` (budget decision), `pricing.ts` (cost), `config.ts` (model config validation).

## Screens and flows
| Screen | Who | What it does |
|---|---|---|
| Sign-in, sign-in notice | everyone | password + 2FA or passkey; accept the notice on first sign-in |
| Chat | members | model picker under the message box, budget in the top bar, thinking, model and tokens under each answer |
| Invite dialog (account menu) | admin | creates an invite link |
| Gateway admin page `/admin` | admin, via SSH tunnel | monthly spend per member and model, CSV export, budgets and allowed models |

## Requirements (ids used by tests/requirements.json)
| Id | Requirement |
|---|---|
| R1 | The model picker offers Auto and every gateway model, and sits in the message box |
| R2 | Auto picks the cheapest fitting model for simple questions and the strongest for hard tasks; images never go to the smallest model |
| R3 | A hand-picked model is used, and follow-ups stay in the same conversation |
| R4 | When Claude is overloaded, Gemini answers |
| R5 | Every model call is logged and attributed to a member, including titles and stopped answers |
| R6 | Over the monthly budget: block stops, downgrade gives the cheap model; the top bar shows the remaining budget and updates after an answer |
| R7 | Each answer shows its thinking, the model and the tokens that the gateway logged |
| R8 | The admin page sums up usage per member |
| R9 | Only the admin can invite, and the invite link registers a new member |
| R10 | Sign-in ends with the browser and after 10 minutes without activity, shared across tabs |

## Quality bar
- `gateway` and `e2e` CI checks green on the latest head of every PR; all suites green; no open must-fix or critical/high findings.
- Every new user-facing feature has e2e coverage.
- Performance: no target (owner 2026-12-10). Known limit: the LibreChat client build needs about 3 GB memory on the 4 GB VM.
- Accessibility and languages: English UI; models must understand any language.

## Next (milestone 2, from `docs/merfoldkovek.md`, not yet owner-approved as a cycle plan)
- Admin view of every chat with an audit log (spec D7); child role; "My usage" page and 80% warning; English UI regardless of browser language; semantic cache (pgvector); backups to Google Drive and the NAS.
