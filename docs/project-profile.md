# Project profile: Home AI

Every agent reads this file first. It holds the project's facts and the project-specific rules for agents. The generic rules live in the my-agents plugin; rules here win when they conflict, except for honesty and safety.

Pre-filled from the repository on 2026-12-10; owner answers added the same day. Items marked `TODO(owner)` still wait for Zsolt.

## Product
- What it is: a private, invite-only AI workspace for one family, similar to claude.ai. LibreChat v0.8.9 (own image with patches) is the UI; the Home AI gateway (`gateway/`) sits between LibreChat and the model providers and does Auto model routing, provider fallback, monthly USD budgets per member and per family, a usage log of every call, and an admin page. Runs as one Docker Compose stack on a GCP VM behind a Cloudflare Tunnel at `https://ai.kerecsen-home.com`. Plan and milestones: `docs/specifikacio.md`, `docs/merfoldkovek.md`.
- Users: 6 family members, invited by the admin (Zsolt); at least one member is a minor. Sign-in with password + 2FA or passkey.
- Platforms: web (desktop and mobile browsers).
- Languages: UI en (owner decision 2026-12-08, no Hungarian translation; models must understand any language), user docs hu, code comments and identifiers en, commit messages and PR descriptions hu, agent reports, `AGENT_LOG.md` and `metrics/` en (owner decision 2026-12-10), messages to the owner hu.

## Stack conventions
- Stack: LibreChat v0.8.9 (Node, React + Vite client, MongoDB, Meilisearch) as an image built from the official one plus `librechat/patches/*.patch` and `librechat/overlay/`; gateway in TypeScript on Node 22 (Fastify, zod, official Anthropic SDK, OpenAI SDK for Gemini/OpenAI), PostgreSQL 17 + pgvector; Docker Compose; GitHub Actions CI/CD to GHCR and the VM (Workload Identity Federation + IAP).
- Style additions or overrides to `coding-style`:
  - LibreChat is not forked: change existing LibreChat files only through `librechat/patches/` (git diff format, paths relative to `/app`), new files go in `librechat/overlay/`. A hunk that does not apply fails the build on purpose.
  - Provider keys are `GATEWAY_`-prefixed in `.env` so LibreChat never sees them; LibreChat may only reach models through the gateway.
  - Every user-visible string is English.
- Shared helpers that must be reused: gateway `safeEqual` / `bearer` (`gateway/src/auth.ts`), pricing in `gateway/src/pricing.ts`, budget logic in `gateway/src/budget.ts`, model tiers in `gateway/config/models.yaml`; e2e helpers in `e2e/tests/helpers.ts`; the fake model API `e2e/fake-upstream/server.mjs` (markers `[hard]`, `[overload]`, `[slow]`).

## Paths
- Project directory (the only place agents work): the repository root (in cloud sessions `/home/user/home-ai-platform`).
- Git mirror: none.
- Source: `gateway/src/`, `librechat/` (`overlay/`, `patches/`, `librechat.yaml`), `docker-compose.yml`, `scripts/`, `deploy/`.
- Pure logic library: `gateway/src/` (`router.ts`, `budget.ts`, `pricing.ts`, `config.ts`).
- Tests: unit `gateway/test/` (vitest); functional / regression / E2E `e2e/tests/` (Playwright on the whole stack with a fake model API); breaker `gateway/test/breaker/` and `e2e/tests/breaker/` (created by the first breaker run).
- Requirement map: `tests/requirements.json`.
- Reports: `docs/reports/` · Log: `AGENT_LOG.md` · Cycle metrics: `metrics/cycles.jsonl`.

## Never touch
- `.env` and any real secret; the production VM (`home-ai`, GCP project `home-ai-517119`), GCP/Cloudflare settings and GitHub repository settings or branch protection. Deployment happens only by merging to `main` (owner approval).
- `.github/workflows/deploy.yml` and `scripts/deploy/vm-deploy.sh` without an explicit owner request.
- `docs/specifikacio.md` decisions (D1…): change only with an owner decision.
- Persisted identifiers: Postgres tables and columns (`usage_events`, `budgets`, `settings`), compose project `home-ai` and its volume names (`mongo-data`, `pg-data`, `meili-data`, `librechat-*`), LibreChat user ids (the gateway keys budgets and logs by them), sign-in cookie names (`refreshToken`, `token_provider`, `session_hint`), GHCR image names `home-ai-librechat` / `home-ai-gateway`, the `Home AI` endpoint name and model ids in `librechat.yaml`.

## Commands
| Purpose | Command |
|---|---|
| Install | `cd gateway && npm ci`; `cd e2e && npm ci && npx playwright install --with-deps chromium` |
| Dev / run | `scripts/init-env.sh` once, then `docker compose up -d --build` (UI on 127.0.0.1:3080, gateway on 127.0.0.1:8080) |
| Build | `cd gateway && npm run build`; images: `docker compose build gateway librechat` |
| All regression tests | `cd gateway && npm run typecheck && npm test`, then `e2e/run.sh` |
| Unit | `cd gateway && npm test` (the 3 Postgres tests run only with `TEST_DATABASE_URL`) |
| Types | `cd gateway && npm run typecheck` |
| Rules / contract | n/a (no separate contract test; the gateway tests cover the API) |
| Functional / E2E | `e2e/run.sh` (filter: `e2e/run.sh -g "<name>"`; debug: `KEEP=1 e2e/run.sh`) |
| Load | none (no performance target, owner 2026-12-10) |
| Breaker suite | `cd gateway && npx vitest run test/breaker`; `e2e/run.sh tests/breaker` |
| Test report (coverage + requirements) | none yet; CI job logs give the counts |
| Coverage XML for diff coverage | none yet (vitest coverage is not configured) |
| Mutation test (weekly, report-only) | none yet |
| Deploy (owner request only) | merge to `main`: `ci` builds and tests, `deploy` puts the tested images on the VM with health check and rollback |

Last verified 2026-12-10 in a cloud sandbox: `npm run typecheck` OK, `npm test` 46 passed, 3 skipped (Postgres) of 49. CI runs all 49 plus 23 e2e tests.

## Ports (one set per agent, so agents can run in parallel)
| Agent | Ports |
|---|---|
| verifier / testers | e2e stack on 127.0.0.1: LibreChat 3080, gateway 8080, fake model API 9000; compose project `home-ai-e2e` |
| breaker | gateway unit tests need no ports. The e2e ports and compose project are fixed in `e2e/run.sh`, so only one e2e run at a time; until they are made configurable the breaker runs e2e after the verifier, not in parallel |

## Roles for this project
On: architect, maker, reviewer, breaker, verifier, judge, techwriter, healer (owner confirmed 2026-12-10).
Off: simplifier, unit-tester, functional-tester, regression-tester.
Notes: for LibreChat UI changes the maker must also extend `e2e/tests/` (owner request 2026-12-09: every new feature gets e2e coverage).
Fix round limit: 3.
CI gates not applicable / not yet present (`ci-gates`):
- 1 Format, 2 Lint: not configured yet; the owner approved adding them (2026-12-10), next PR.
- 4b Diff coverage, 9 Report: no coverage XML yet; approved, next PR.
- 5 Rules / contract: n/a, the API contract is covered by the gateway tests.
- 8 Security: no dependency audit or secret scan in CI yet; approved, next PR.
- Branch protection on `main`: ruleset "main" active (checked 2026-12-10): pull request required (0 approvals), required checks `gateway` and `e2e`, force push and deletion blocked.

## Quality dashboard
- Weekly report: `.github/workflows/quality-report.yml` (Mondays 05:17 UTC and on demand) runs `scripts/quality_report.py` and publishes to GitHub Pages (`TODO(owner)`: Settings › Pages › Source: GitHub Actions).
- Escaped defects: issue form `.github/ISSUE_TEMPLATE/escaped-defect.yml`, label `escaped`.
- Targets: `docs/quality-targets.json` (defaults). No performance target (owner 2026-12-10).

## Privacy and data
- Personal data stored: chat content, files and accounts in MongoDB and LibreChat volumes; per-call usage log (user id, e-mail, conversation and message id, model, tokens, cost, no prompt text) and budgets in PostgreSQL; all on the VM disk. Family members include a minor.
- What leaves the server: prompts and attachments go to the model providers (Anthropic, Google, OpenAI) through the gateway only; the admin page is reachable only through an SSH tunnel; the UI only through the Cloudflare Tunnel.
- The admin may read every member's chats (spec D7); the sign-in notice in `librechat/librechat.yaml` (`termsOfService.modalContent`) says so and must stay in sync with what the system really does (logging, admin access, budgets).
- Tests never use real keys or real family data: e2e uses fake keys and the fake model API.

## Accepted risks (owner-approved)
| Id | Risk | Mitigation | Approved |
|---|---|---|---|

## Project rules for agents
The healer maintains this section. One rule per line, with its evidence in brackets.

### All agents
- Before reporting a PR ready: rebased on `main`, the `gateway` and `e2e` checks ran on the latest head, and the tests really cover the new feature; report which tests ran and their counts [Zsolt 2026-12-10: "not green color but the right tests run"; PR 11 CI ran on a head without PR 8].
- Reply to the owner in Hungarian.

### architect
- 

### maker
- Every new user-facing feature extends `e2e/tests/` [Zsolt 2026-12-09].

### reviewer / simplifier
- 

### breaker
- Standing attack classes for this project: budget bypass (direct gateway calls, spoofed `x-user-id`, title and stopped calls), model allow-list bypass, invite and registration abuse, session and idle logout, admin page exposure, prompt data leaking to the wrong member.

### verifier / testers
- 

### judge
- 

### techwriter
- Audience: Zsolt (technical, runs things from Cloud Shell) for `docs/`; non-technical family members for anything in the UI.
- Deliverables: `README.md`, `docs/telepites.md`, `docs/ci-cd.md`, `docs/merfoldkovek.md`, the component READMEs; Hungarian, short plain sentences.
