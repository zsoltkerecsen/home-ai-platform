# Home AI gateway

OpenAI-kompatibilis szolgáltatás a LibreChat és a modellszolgáltatók között.

- `POST /v1/chat/completions`: streamelve és anélkül. Kötelező fejlécek: `Authorization: Bearer <GATEWAY_API_KEY>`, `x-user-id`; opcionális: `x-user-email`, `x-conversation-id`.
- `GET /v1/models`: `auto` és a `config/models.yaml` modelljei.
- `GET /admin`: használati és keret-oldal (`GATEWAY_ADMIN_TOKEN`); API: `/admin/api/summary`, `/admin/api/events.csv`, `PUT /admin/api/budgets/:userId`, `PUT /admin/api/family`.
- `GET /healthz`

Egy kérés útja: keret-ellenőrzés (családi és tagi havi USD) → szint (felhasználó választotta, vagy Auto esetén a besoroló) → a szint modell-listája sorban, hibánál a következő → napló a PostgreSQL `usage_events` táblájába.

```bash
npm ci
npm test                                   # egységtesztek
TEST_DATABASE_URL=postgres://... npm test  # + PostgreSQL-tesztek egy eldobható adatbázison
npm run dev                                # helyi futtatás (DATABASE_URL, GATEWAY_API_KEY, GATEWAY_ADMIN_TOKEN kell)
```
