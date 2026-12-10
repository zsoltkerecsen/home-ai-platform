# Home AI LibreChat

A LibreChat v0.8.9 hivatalos image-ére épülő saját image (`Dockerfile`). Nem teljes fork: a hivatalos
image már tartalmazza a teljes forrást, erre kerülnek rá a módosítások, majd csak a webes felület épül
újra (kb. 10 másodperc a fordítás, a fejlesztői csomagok letöltésével együtt néhány perc).

| Hely | Mi van benne |
| --- | --- |
| `librechat.yaml` | A LibreChat konfigurációja (végpont, modellek, fejlécek a gatewaynek) |
| `overlay/` | Saját, új fájlok, a `/app` alatti útvonalukon: `client/src/components/HomeAi/` (felület), `api/server/routes/homeai.js` (szerver) |
| `patches/home-ai.patch` | A LibreChat meglévő fájljainak módosításai, `git diff` formában |
| `patches/version.patch` | A verziószám a belépő képernyőn és a fiókmenüben (külön fájl, a `home-ai.patch` után alkalmazódik) |
| `apply-patches.mjs` | A patch alkalmazása építéskor (az image-ben nincs `patch` és `git`); ha egy rész nem illeszkedik, az építés leáll |

## Mit módosít

- **Modellválasztó a beviteli mező alatt** (`Composer/Bar.tsx`, `ModelSelector.tsx`, `CustomMenu.tsx`): ugyanaz a választó, mint eddig fent (`data-testid="model-selector-button"`), csak a küldés gomb mellett; Auto módban mellé írja, melyik modell válaszolt utoljára.
- **Keret a felső sávban** (`Header.tsx`, `HomeAi/BudgetIndicator.tsx`): a modellválasztó helyén a hónapból még elérhető USD-keret.
- **Modell és tokenek minden válasz alatt** (`Content/register.tsx`, `HomeAi/AnswerInfo.tsx`): a gateway naplójából, a válasz üzenet azonosítója alapján (`x-message-id` fejléc).
- **Gondolkodás alapból kinyitva** (`store/showThinking.ts`); a beállításokban kikapcsolható.
- **Meghívás a felületről** (`Nav/AccountSettings.tsx`, `HomeAi/InviteDialog.tsx`, `routes/homeai.js`): csak adminnak; a link a böngésző aktuális címéből készül.
- **Kiléptetés böngészőbezáráskor és tétlenségkor** (`hooks/AuthContext.tsx`, `HomeAi/IdleLogout.tsx`, `api/server/index.js`, `middleware/homeaiSessionCookies.js`): a belépési sütik (`refreshToken`, `token_provider`, `session_hint`) lejárati dátum nélküliek, így a böngésző bezárásakor elvesznek; a felület `IDLE_LOGOUT_MINUTES` (alapból 10) perc kattintás, gépelés, görgetés és egérmozgás nélkül kiléptet. Az utolsó aktivitás ideje a localStorage-ben van, így a fülek közösen számolnak, és ha a böngésző visszaállítja a régi munkamenetet, a régi idő miatt azonnal kiléptet.
- **`/api/homeai` szerver útvonal** (`api/server/index.js`, `routes/homeai.js`): a tag saját keretét és használatát kérdezi le a gatewaytől (`/v1/me/budget`, `/v1/me/usage`) a `GATEWAY_API_KEY`-jel, a bejelentkezett tag azonosítójával; a böngésző a gatewayt közvetlenül nem éri el.

## A patch módosítása

```bash
# a hivatalos image forrásából egy munkapéldány, git-tel
mkdir -p /tmp/lc && docker create --name lc docker.io/librechat/librechat:v0.8.9
docker cp lc:/app/client/src /tmp/lc/client-src && docker cp lc:/app/api/server /tmp/lc/api-server && docker rm lc
# ... a fájlok szerkesztése után a különbség a patches/home-ai.patch-be kerül, a/ és b/ előtaggal,
# az /app-hoz képesti útvonallal (pl. a/client/src/components/Chat/Header.tsx)
```

Új LibreChat-verzióra váltáskor a `LIBRECHAT_IMAGE` változik a `Dockerfile`-ban; ha egy patch-rész nem
illeszkedik, az építés megmondja, melyik, és azt kell az új forráshoz igazítani. Az e2e teszt
(`e2e/run.sh`) végigpróbálja a módosított felületet.
