# Telepítés

> Előtte: [előkészítés](elokeszites.md) (GCP-projekt, domain, API-kulcsok).

A rendszer egyetlen gépen fut Docker Compose-zal: első körben egy GCP virtuális gépen, később változtatás nélkül az otthoni Debian szerveren. Kívülről csak a Cloudflare Tunnelen át érhető el, nyitott port nélkül.

```
böngésző ──HTTPS──▶ Cloudflare ──tunnel──▶ cloudflared ──▶ LibreChat :3080 ──▶ Home AI gateway :8080 ──▶ Claude / Gemini / OpenAI
                                                              │                    │
                                                           MongoDB             PostgreSQL (napló, keretek; pgvector)
                                                           Meilisearch
```

| Szolgáltatás | Image | Feladat |
| --- | --- | --- |
| librechat | `librechat/librechat:v0.8.9` | Felület, belépés (passkey, 2FA), chatek, projektek, agentek |
| mongodb | `mongo:8.0.20` | A LibreChat adatai |
| meilisearch | `getmeili/meilisearch:v1.35.1` | Keresés a chatekben |
| postgres | `pgvector/pgvector:0.8.0-pg17-trixie` | A gateway naplója és keretei; később szemantikus cache és RAG |
| gateway | saját (`gateway/`) | Auto modellválasztás, tartalék szolgáltató, keretek, használati napló, admin oldal |
| cloudflared | `cloudflare/cloudflared:2026.12.0` | Elérés kívülről (`tunnel` profil) |

## 1. Helyi próba (kulcsok nélkül)

```bash
./scripts/init-env.sh                       # .env véletlen titkokkal
sed -i 's/^MOCK_PROVIDER=false/MOCK_PROVIDER=true/' .env
docker compose up -d --build
./scripts/create-admin.sh te@example.com "Neved" felhasznalonev
```

Ezután a http://localhost:3080 címen lehet belépni. `MOCK_PROVIDER=true` mellett a gateway nem hív szolgáltatót, csak visszaírja a kérdést a választott modell nevével, így a teljes folyamat (belépés, Auto választás, napló, keret) kulcsok és költség nélkül kipróbálható. Jelszavas belépésnél a rendszer az első alkalommal Authenticator-kód beállítását kéri.

## 2. GCP virtuális gép

Költséggel jár, ezért csak döntés után:

```bash
PROJECT=<gcp-projekt-azonosító> ./scripts/gcp/create-vm.sh
gcloud compute ssh home-ai --zone europe-west3-b --tunnel-through-iap
# a gépen:
curl -fsSL https://raw.githubusercontent.com/zsoltkerecsen/home-ai-platform/main/scripts/gcp/vm-setup.sh | bash
```

A `create-vm.sh` egy e2-medium gépet hoz létre Frankfurtban Debian 13-mal, napi lemezpillanatképpel, bejövő port nélkül (SSH csak a Google IAP-on át).

### Kipróbálás domain és tunnel nélkül

A LibreChat (3080) és a gateway (8080) a gépen csak a 127.0.0.1-en figyel, kívülről nem érhető el, ezért a `gcloud compute start-iap-tunnel` ezekre a portokra nem működik. SSH-porttovábbítással viszont igen. Cloud Shellben egy külön fülön futtasd, és hagyd futni:

```bash
gcloud compute ssh home-ai --zone europe-west3-b --tunnel-through-iap -- -N -L 3080:127.0.0.1:3080 -L 8081:127.0.0.1:8080
```

Ezután a Cloud Shell **Web Preview** menüjében a **Change port** opcióval nyisd meg a **3080**-as portot (ez a felület), vagy a **8081**-est, és a címhez írd hozzá: `/admin` (ez az admin oldal). Saját gépről, telepített gcloud mellett ugyanez a parancs működik; ott a böngészőben a `http://localhost:3080` és a `http://localhost:8081/admin` címet kell megnyitni.

## 3. Cím és Cloudflare Tunnel

A passkey a címhez (domainhez) kötődik, ezért a címet az első tag regisztrációja előtt kell véglegesen kiválasztani. Domain nélkül a Cloudflare ingyenes „quick tunnel” címe minden indításkor változik, ezért tartósan nem használható.

Feltétel: a domain a Cloudflare-en van ([előkészítés, 2. lépés](elokeszites.md#2-domain)). A cím a példában `ai.<domain>`.

**a) Tunnel létrehozása (Cloudflare dashboard)**

1. **Networking → Tunnels → Create Tunnel**. Név: `home-ai`, majd **Create Tunnel**.
2. A **Setup Environment** résznél válaszd a **Docker**-t. A megjelenő parancsból csak a `--token` utáni hosszú értéket másold ki: ez a tunnel tokenje. A parancsot ne futtasd, a Home AI saját `cloudflared` szolgáltatása indítja el.
3. A tunnel oldalán: **Routes → Add route → Published application**.
   - **Hostname**: aldomain `ai`, domain a listából.
   - **Service URL**: `http://librechat:3080` (a Compose-hálózaton belüli cím, nem `localhost`).
   - **Add route**.

**b) A gépen (SSH)**

```bash
cd /opt/home-ai
nano .env
```

Ezeket a sorokat írd át (a tokent csak ide, máshová ne másold):

```
DOMAIN_CLIENT=https://ai.<domain>
DOMAIN_SERVER=https://ai.<domain>
CLOUDFLARE_TUNNEL_TOKEN=<a tunnel tokenje>
```

Indítás a tunnellel (a LibreChat is újraindul, hogy az új címet használja):

```bash
docker compose --profile tunnel up -d
docker compose logs --tail 20 cloudflared   # "Registered tunnel connection" sorokat kell látni
```

Ha a quick tunnel (`trycloudflare.com`) még fut egy másik ablakban, állítsd le (Ctrl+C).

**c) Ellenőrzés**

- A dashboardon a tunnel állapota **Healthy**.
- A `https://ai.<domain>` címen bejön a belépés, belépés után a modellválasztóban ott az **Auto** és a modellek, és egy üzenetre válasz jön.
- Passkeyt csak ezen a címen regisztrálj.

## 4. Kulcsok és keretek (`.env`)

| Változó | Mi ez |
| --- | --- |
| `GATEWAY_ANTHROPIC_API_KEY` | Claude API-kulcs abból a Console-szervezetből, amelyhez a Max-csomag API-jóváírása tartozik |
| `GATEWAY_GOOGLE_API_KEY` | Gemini API-kulcs az AI Studióból |
| `GATEWAY_OPENAI_API_KEY` | Opcionális |
| `DEFAULT_USER_MONTHLY_USD` | Alapértelmezett havi keret tagonként |
| `FAMILY_MONTHLY_USD` | A család teljes havi kerete; elérésekor mindenki csak az olcsó modellt kapja |
| `OVER_BUDGET_MODE` | Tagi keret felett: `downgrade` (csak olcsó modell) vagy `block` (tiltás) |

A szolgáltatói kulcsok szándékosan `GATEWAY_` előtagot kapnak: így csak a gateway látja őket, és a LibreChat nem tudja a keretet és a naplót megkerülve hívni a szolgáltatókat.

## 5. Tagok

```bash
./scripts/create-admin.sh <email> "<Név>" <felhasználónév>   # az első fiók automatikusan admin
./scripts/invite.sh anna@example.com                          # meghívó link, 7 napig érvényes
```

A legegyszerűbb a felületről: az admin a bal alsó sarokban a saját nevére kattint, majd **Invite a family member**, beírja a tag e-mail címét, és a kapott linket elküldi neki (másolás gomb). A link abból a címből készül, amelyen az admin éppen a Home AI-t nyitja meg, így ideiglenes tunnel-címmel és saját domainnel is működik; ha a cím közben megváltozik, új linket kell kérni. A link egyszer használható, csak arra az e-mail címre, 7 napig.

Parancssorból: e-mail szolgáltatás nélkül az `invite.sh` kiírja a linket (a `.env` `DOMAIN_CLIENT` címével), ezt kell elküldeni a tagnak. Ha a `.env`-ben be van állítva e-mail (pl. Gmail alkalmazásjelszóval), a LibreChat maga küldi a meghívót.

## 6. Használat és keretek (admin)

Az admin oldal csak a gépről érhető el, kívülről nem:

```bash
gcloud compute ssh home-ai --zone europe-west3-b --tunnel-through-iap -- -N -L 8081:127.0.0.1:8080
# böngészőben: http://localhost:8081/admin  (Cloud Shellben: Web Preview, 8081-es port, majd /admin)
# belépés: GATEWAY_ADMIN_TOKEN (a gépen: grep GATEWAY_ADMIN_TOKEN /opt/home-ai/.env)
```

Itt látszik a család és a tagok havi költése, modellenkénti és napi bontás, CSV-export, és itt állítható a családi keret, a tagonkénti keret, a keret feletti viselkedés és a tag számára engedélyezett modellek (pl. kiskorúnak csak az olcsó modell).

A modellek, árak és a router sorrendje a `gateway/config/models.yaml` fájlban van; módosítás után: `docker compose restart gateway`.

## 7. Mentés

```bash
./scripts/backup.sh     # MongoDB, PostgreSQL és a feltöltött fájlok a ./backups mappába, 14 nap megőrzéssel
```

Javasolt napi cron a gépen: `15 3 * * * /opt/home-ai/scripts/backup.sh >> /var/log/home-ai-backup.log 2>&1`. A mentések Google Drive-ra és az otthoni NAS-ra másolása a 2. mérföldkő része.

## 8. Frissítés

Automatikus: a `main` ágra mergelt, tesztelt változás magától felkerül a gépre, sikertelen ellenőrzésnél visszaáll az előző verzió. Beállítás és részletek: [ci-cd.md](ci-cd.md).

Kézzel (ha az automatikus telepítés nincs beállítva):

```bash
git checkout main && git pull
docker compose --profile tunnel up -d --build
```

Kézi frissítésnél a LibreChat a gépen épül: a hivatalos v0.8.9 image-re kerülnek rá a Home AI módosításai (`librechat/Dockerfile`, részletek a [librechat/README.md](../librechat/README.md)-ben). Az első építés 3–5 perc, és kb. 3 GB memóriát kér; a 4 GB-os gépen a swap miatt is lassabb lehet. Ha az építés „Killed” hibával leáll, előtte állítsd le a LibreChatet: `docker compose stop librechat`, majd újra `docker compose --profile tunnel up -d --build`.

A LibreChat verziója a `librechat/Dockerfile`-ban rögzített (`LIBRECHAT_IMAGE`); új verzióra váltás előtt a kiadási jegyzetet és a `librechat.yaml` `version` mezőjét kell ellenőrizni, és a patcheknek az új forráson is illeszkedniük kell.
