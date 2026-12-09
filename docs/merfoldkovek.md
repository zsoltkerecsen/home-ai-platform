# Mérföldkövek

## 1. mérföldkő: működő alap (ez a PR)

Cél: egy GCP-re telepíthető rendszer, amelyben a család meghívóval belép, chatel, a rendszer magától választ modellt, és minden hívás költsége naplózva van és kerethez kötött.

**Benne van**

- LibreChat v0.8.9 (2026. november 17-i kiadás) rögzített verzióval, saját konfigurációval: regisztráció csak meghívóval, kötelező második faktor jelszavas belépésnél, passkey, belépéskori tájékoztató az admin-betekintésről és a naplózásról, egyetlen „Home AI” végpont „Auto” alapmodellel.
- Home AI gateway (TypeScript, `gateway/`), OpenAI-kompatibilis végponttal:
  - Auto modellválasztás: a Claude Haiku 5.5 (kb. 0,0001 USD/hívás) besorolja a kérést egyszerű / általános / nehéz szintre; ha nem elérhető, egy offline heurisztika dönt.
  - Szintenként rendezett modell-lista a `gateway/config/models.yaml`-ban: Claude elöl (Max-jóváírás), Gemini tartalékként. Hiba vagy limit esetén a következő modell válaszol.
  - Claude: a hivatalos Anthropic SDK-val, adaptív gondolkodással (szintenként low / medium / high erővel), automatikus prompt-cache-sel, a Sonnet és az Opus esetén a szolgáltató oldali tartalékkal elutasítás esetére. Gemini és OpenAI: OpenAI-kompatibilis hívással.
  - Havi USD-keret a családra és tagonként; felette „csak olcsó modell” vagy tiltás; tagonként engedélyezett modell-lista.
  - Minden hívás naplózva: időpont, tag, beszélgetés, kért és válaszoló modell, szint, a döntés oka, bemeneti / cache / kimeneti token, USD, állapot, késleltetés.
  - Admin oldal: család és tagok havi költése, modellenkénti és napi bontás, CSV-export, keretek és engedélyezett modellek szerkesztése.
- Docker Compose (LibreChat, MongoDB, Meilisearch, PostgreSQL + pgvector, gateway, Cloudflare Tunnel), szkriptek: titkok generálása, első admin, meghívó link e-mail nélkül is, mentés.
- GCP-telepítési szkriptek és útmutató ([telepites.md](telepites.md)); ezek még nincsenek lefuttatva.

**Ellenőrizve**: a gateway 31 automata tesztje (fordítás Claude-formátumra, router, tartalék, keretek, HTTP, PostgreSQL-lekérdezések). A teljes rendszer helyben, böngészőből: belépés, tájékoztató elfogadása, chat az Auto modellel a gatewayen át, napló a PostgreSQL-ben, admin oldal, tiltás keret felett. Valódi Claude- és Gemini-hívás még nem volt, mert ehhez API-kulcs kell.

**Ismert korlátok**

- A felület nyelve angol (Zsolt döntése, 2026-12-08). A LibreChat viszont a böngésző nyelvét követi, és magyar böngészőben a hiányos (kb. 19%-os) magyar fordítás jelenik meg, vegyesen az angollal. Amíg a fork ezt át nem állítja, a beállításokban egyszer angolra kell váltani (Settings → General → Language → English).
- A tag a saját fogyasztását még nem látja a felületen (csak az admin oldal van kész); a válasz alatt a modell neve látszik, a költség még nem.
- A beszélgetés-címek generálása is a tag keretéből fogy, és tiltásnál a cím is a figyelmeztetés szövege lesz.
- Az admin beszélgetés-megtekintésének naplózása még nincs kész (a tájékoztató már ezt ígéri, ezért ez a 2. kör első feladata).
- A Gemini-árak harmadik féltől származó összesítésből vannak; élesítés előtt a Google árlapján ellenőrizendők.

### Kiegészítés: saját LibreChat image (2026-12-09)

A LibreChat a hivatalos image-re épülő saját image-ként fut (`librechat/`: patchek és saját fájlok, csak a felület épül újra). Ebben:

- a modellválasztó a beviteli mező alatt, jobbra van, és mindig mutatja a modellt; Auto módban azt is, melyik modellt választotta az utolsó válaszhoz;
- a felső sávban a hónapból még elérhető keret látszik (a tag és a család keretéből a szűkebb), keret felett figyelmeztetéssel;
- minden válasz alatt: melyik modell írta, hány bemeneti és kimeneti token, mennyibe került; a gondolkodás alapból kinyitva látszik (Claude és Gemini);
- az admin a felületről hív meg tagot (bal alsó menü, Invite a family member).

## 2. mérföldkő: a család saját funkciói (LibreChat fork)

Itt kezdődik a fork-kód: a LibreChat forrása `librechat/` alá kerül, a saját módosítások külön mappákban.

1. Admin-betekintés minden chatbe, auditnaplóval (spec D7).
2. Gyerek szerepkör: engedélyezett modellek, tartalomszűrő, kisebb keret, agent és külső fiók nélkül.
3. „Használatom” oldal a felületen, a válasz alatt modell és költség, figyelmeztetés 80%-nál, pótkeret-kérés.
4. A felület alapnyelve mindig angol legyen, a böngésző nyelvétől függetlenül.
5. Szemantikus cache a gatewayben (pgvector), „Mentett válasz · 0 token” jelöléssel.
6. Mentések Google Drive-ra és a NAS-ra.

## 3. mérföldkő

Közös projektek teljes előzménnyel és élő közös chattel, családi publikus tér, Artifactok Google Drive-on, ütemezett agentek (a LibreChat v0.8.9 ütemező motorjára építve), mini-appok.
