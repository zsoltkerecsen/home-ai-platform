# End-to-end teszt

A teljes rendszert böngészőből próbálja ki: LibreChat → gateway (keret, router, tartalék modell, napló) →
a hivatalos Claude/Gemini SDK → egy **hamis modell-API** (`fake-upstream/server.mjs`). Így nem kell hozzá
API-kulcs, és nincs költsége, de a gateway valódi szolgáltatói kódja fut.

```bash
e2e/run.sh              # felépít, elindít, tesztel, majd törli a tesztkörnyezetet
KEEP=1 e2e/run.sh       # a tesztkörnyezet futva marad (hibakereséshez)
e2e/run.sh -g "budget"  # csak a nevében "budget"-et tartalmazó tesztek
```

Saját Compose-projektet (`home-ai-e2e`), saját env fájlt (`e2e/.env.e2e`) és saját köteteket használ,
a valódi `.env`-hez nem nyúl. A 3080-as, 8080-as és 9000-es port kell hozzá a 127.0.0.1-en,
ezért éles gépen ne futtasd. A GitHubon minden PR-nál és a `main` minden változásánál lefut (`.github/workflows/ci.yml`, `e2e` job), a CI-ben épített image-eken; csak zöld teszttel lehet mergelni.

A hamis API viselkedését az üzenetbe írt jelölők vezérlik: `[hard]` (a router nehéz feladatnak látja),
`[overload]` (a Claude 529-cel válaszol, a Geminire kell átállni), `[slow]` (lassan jön a válasz,
leállítható). Minden válasz `FAKE <modell>: <kérdés>`, így a teszt látja, melyik modell válaszolt; előtte
„Fake thinking of <modell>.” gondolkodás jön (Claude: thinking blokk, Gemini: `<thought>` címke).

A `tests/chat.spec.ts` a gateway útját nézi (Auto, tartalék, keret, napló), a `tests/ui.spec.ts` a Home AI
saját felületét (modellválasztó a beviteli mező alatt, keret a felső sávban, gondolkodás, modell és tokenek a
válaszok alatt, meghívás), és mindig összeveti a gateway naplójával. A `tests/session.spec.ts` a kiléptetést nézi (munkameneti sütik, 10 perc tétlenség a Playwright álórájával, visszaállított régi munkamenet, közös tétlenségi idő több fül között). A `run.sh` a gatewayt és a saját
LibreChat image-et is felépíti.
