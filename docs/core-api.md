# Core API contract

The single source of truth for the data model, write contracts and pure-function signatures. Change this file first, then the server rules or backend, then the UI, then the tests (see the `contract-first` skill).

Pre-filled from the code on 2026-12-10 (`main` at `dade9d0`). Where this file and the code differ, the code was right on that date: fix this file.

## Data model

### PostgreSQL `usage_events` (gateway, one row per model call)
| Field | Type | Limits | Written by | Readable by |
|---|---|---|---|---|
| id | BIGSERIAL | PK | gateway | admin API |
| ts | TIMESTAMPTZ | default now() | gateway | admin API, `/v1/me/*` |
| user_id | TEXT | not null, LibreChat user id | gateway (from `x-user-id`) | admin API, own rows via `/v1/me/*` |
| user_email | TEXT | | gateway (from `x-user-email`) | admin API |
| conversation_id, message_id | TEXT | | gateway (headers) | admin API, `/v1/me/usage` |
| kind | TEXT | `chat`, `title` or `router` (the classifier call) | gateway | admin API |
| requested_model, provider, model, tier, route_reason | TEXT | requested_model not null | gateway | admin API, `/v1/me/usage` |
| input_tokens, cache_read_tokens, cache_write_tokens, output_tokens | INTEGER | default 0 | gateway | admin API, `/v1/me/usage` |
| cost_usd | NUMERIC(14,6) | default 0 | gateway (`pricing.ts`) | admin API, budget checks |
| cache_hit | BOOLEAN | default false | gateway | admin API |
| status | TEXT | not null: `ok`, `error`, `stopped`, `blocked` | gateway | admin API |
| error | TEXT | | gateway | admin API |
| latency_ms | INTEGER | | gateway | admin API |

No prompt or answer text is stored here. Indexes: `ts`, `(user_id, ts)`, `(user_id, conversation_id)`.

### PostgreSQL `budgets`
| Field | Type | Limits | Written by | Readable by |
|---|---|---|---|---|
| user_id | TEXT | PK | admin API | gateway |
| email | TEXT | | admin API | admin API |
| monthly_usd | NUMERIC(12,2) | ≥ 0 or null (= default `DEFAULT_USER_MONTHLY_USD`) | admin API | gateway, `/v1/me/budget` |
| mode | TEXT | `downgrade` or `block` or null (= `OVER_BUDGET_MODE`) | admin API | gateway |
| allowed_models | TEXT[] | null = all | admin API | gateway |
| updated_at | TIMESTAMPTZ | | admin API | |

### PostgreSQL `settings`
Key–value JSONB; the family monthly budget lives here (written by `PUT /admin/api/family`).

### MongoDB (LibreChat)
Users, conversations, messages, files: LibreChat's own schema, not changed by Home AI. `TODO(owner)`: nothing Home AI-specific is stored there yet.

## Write contracts

### `POST /v1/chat/completions` (gateway, OpenAI-compatible)
- Who: LibreChat only, `Authorization: Bearer <GATEWAY_API_KEY>`; headers `x-user-id` (required), `x-user-email`, `x-conversation-id`, `x-message-id`.
- Shape: OpenAI chat body; `model` = `auto` or a model id from `gateway/config/models.yaml`; `messages` array required.
- Server checks: API key (constant-time), budget (family and member, month in `BUDGET_TIMEZONE`), member's allowed models; over budget: `downgrade` gives the cheapest tier, `block` refuses.
- Effects: one `usage_events` row per provider call, also for stopped answers (tokens so far) and title calls.
- Errors: 401 invalid key, 400 missing model/messages or `x-user-id`; provider failure falls back to the next model of the tier.

### `PUT /admin/api/budgets/:userId`, `PUT /admin/api/family`
- Who: admin page, `Authorization: Bearer <GATEWAY_ADMIN_TOKEN>`; gateway port is bound to 127.0.0.1 (SSH tunnel only).
- Shape: budgets `{ email?, monthlyUsd: number ≥ 0 | null, mode: "downgrade" | "block" | null, allowedModels: string[] | null }`; family `{ monthlyUsd: number ≥ 0 | null }` (zod).
- Errors: 401, 400 with the zod message.

### `POST /api/homeai/invites` (LibreChat overlay route)
- Who: signed-in LibreChat admin role only (403 otherwise).
- Shape: `{ email }`. Returns an invite link built from the browser's origin.
- Errors: 400 invalid e-mail, 409 account exists, 500.

## Read paths
- `GET /v1/models` (gateway key): `auto` + configured models.
- `GET /v1/me/budget` (gateway key + `x-user-id`): the member's remaining budget (narrower of member and family).
- `GET /v1/me/usage?conversationId=` (gateway key + `x-user-id`): the member's calls in that conversation, with model labels.
- `GET /api/homeai/budget`, `GET /api/homeai/usage`, `GET /api/homeai/session` (LibreChat, signed in): proxy the two above with the signed-in user's id; the browser never reaches the gateway.
- `GET /admin/api/summary?month=`, `GET /admin/api/events.csv?month=` (admin token).
- `GET /healthz` (gateway, no auth).

## Pure logic (`gateway/src/`)
- `router.ts`: classifies a request into `simple` / `general` / `hard` (Haiku classifier, offline heuristic fallback) and orders the tier's models.
- `budget.ts`: budget status and the over-budget decision.
- `pricing.ts`: USD cost from token counts per model.
- `config.ts`: loads and validates `config/models.yaml` and env.

## Changelog
| Version | Section | Change |
|---|---|---|
| 2026-12-10 | all | First version, written from the code |
