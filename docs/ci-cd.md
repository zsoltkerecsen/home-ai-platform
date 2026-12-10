# CI/CD: teszt, build és telepítés költség nélkül

Minden változás pull requesten (PR) át kerül a `main` ágra. A gép a teszten átment, a GitHubon épített image-eket kapja meg, és ha az új verzió nem egészséges, magától visszaáll az előzőre.

```
PR ──► ci: gateway-tesztek + image-build + e2e teszt ──► merge (csak zöld teszttel)
main ──► ci: ugyanez, és a tesztelt image-ek GHCR-be ──► deploy: VM frissítés, ellenőrzés, kell esetén visszaállás
```

## Mi miért ingyenes

| Elem | Miért nem kerül pénzbe |
| --- | --- |
| GitHub Actions | A repó publikus: a GitHub saját futtatói publikus repóban korlátlanul ingyenesek. |
| Image-ek (GHCR) | A GitHub Container Registry tárhelye és forgalma jelenleg ingyenes ([GitHub-dokumentáció](https://docs.github.com/en/billing/concepts/product-billing/github-packages)). A régi verziókat a ci törli, image-enként a legutóbbi 10 marad meg. |
| Build cache | A GitHub Actions cache repónként 10 GB-ig ingyenes, a fölötte lévő régi bejegyzéseket a GitHub magától törli. |
| Workload Identity Federation | Ingyenes GCP-szolgáltatás. A GitHub minden futáskor rövid életű tokennel igazolja magát a Google felé, tárolt kulcs nincs. |
| IAP SSH és OS Login | Ingyenes. Az SSH-kulcs a futáskor készül, és 30 perc után lejár. |
| A gép | A letöltés a VM-re bejövő forgalom, az nem díjköteles. A gép már nem épít, így kevesebb CPU-t és memóriát használ. |

Ha a repó egyszer privát lesz: a privát repók havi 2000 ingyenes perce (kb. 12 USD keret) ehhez elég, de a GHCR privát tárhelye már beleszámíthat az 500 MB-os ingyenes keretbe. Akkor érdemes a GitHub Billing oldalán 0 USD-os költségkeretet beállítani, hogy semmi ne mehessen fizetősbe.

## A részek

- `.github/workflows/ci.yml`
  - `gateway`: a gateway típusellenőrzése és tesztjei valódi Postgresszel.
  - `e2e`: megépíti a gateway és a LibreChat image-et (rétegcache-sel, így változatlan LibreChat esetén nincs újabb vite build), és ezeken az image-eken futtatja a teljes e2e tesztet. A `main` ágon a tesztelt image-eket feltölti ide: `ghcr.io/zsoltkerecsen/home-ai-librechat:<commit>` és `ghcr.io/zsoltkerecsen/home-ai-gateway:<commit>`.
  - `cleanup`: image-enként a legutóbbi 10 verzió marad a GHCR-ben.
- `.github/workflows/deploy.yml`: a sikeres `main` ci után indul (vagy kézzel: Actions → deploy → Run workflow, megadható egy korábbi commit is, így lehet kézzel visszaállni). Belép a VM-re, rövid időre beengedi a GHCR-be, és lefuttatja a `scripts/deploy/vm-deploy.sh`-t az új verzióból.
- `scripts/deploy/vm-deploy.sh`: letölti az image-eket, félreteszi a futó image-eket `:rollback` néven, átáll a commitra, újraindít, és ellenőrzi, hogy a LibreChat (`/health`) és a gateway (`/healthz`) válaszol. Ha nem, visszaáll az előző commitra és image-ekre, és hibával kilép, így a GitHub e-mailt küld a sikertelen futásról.

A gép a `main` egy adott commitján áll (detached HEAD). A gépen kézzel módosított, verziókövetett fájlok (pl. `gateway/config/models.yaml`) megmaradnak; ha ütköznének az új verzióval, a telepítés még a váltás előtt leáll.

## Verziószám

A felület a futó verziót `főverzió.alverzió.build` alakban mutatja (pl. `Home AI v1.0.57`): a belépő képernyő jobb alsó sarkában és a bal alsó fiókmenü alján.

- `főverzió.alverzió`: a repó gyökerében lévő `VERSION` fájl (most `1.0`). Nagyobb változásnál kézzel kell átírni, egy PR részeként.
- `build`: a ci futás sorszáma (`github.run_number`). Mindig nő, de ugrálhat, mert a PR-ok futásai is számolnak. Egy commit újrafuttatása ugyanazt a számot adja.
- A ci a számot `APP_VERSION` build argumentumként mindkét image-be beégeti (`HOMEAI_VERSION` környezeti változó). A LibreChat a `/api/homeai/version` címen adja vissza (belépés nélkül is), a gateway a `/healthz` válaszában. A GHCR-ben az image a commit mellett a verziószámmal is megtalálható.
- A kliens buildje nem függ a verziótól, így a cache megmarad, és új verzió nem jelent új vite buildet.
- Helyben (`docker compose up --build`) épített image `dev` verziót mutat, hacsak nem adsz meg `APP_VERSION`-t. Az e2e teszt `VERSION` + `.0` értékkel épít, és ellenőrzi, hogy a felület pontosan ezt írja ki.

## Egyszeri beállítás

Amíg az alábbiak nincsenek kész, a deploy hibával leáll, és kiírja, mi hiányzik; a gépen nem változik semmi. A két érték lehet repó- vagy környezeti változó (Variables), vagy azonos nevű Secret is.

### 1. GCP (Cloud Shellben, egyben bemásolható)

```bash
PROJECT=home-ai-517119
ZONE=europe-west3-b
VM=home-ai
REPO_ID=1488042311   # a zsoltkerecsen/home-ai-platform repó állandó azonosítója
gcloud config set project $PROJECT
PROJECT_NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
SA=github-deploy@$PROJECT.iam.gserviceaccount.com
VM_SA=$(gcloud compute instances describe $VM --zone $ZONE --format='value(serviceAccounts[0].email)')

gcloud services enable iamcredentials.googleapis.com sts.googleapis.com iap.googleapis.com oslogin.googleapis.com

# A GitHub Actions saját fiókja a GCP-ben, kulcs nélkül
gcloud iam service-accounts create github-deploy --display-name="GitHub Actions deploy"

# A GitHub igazolhatja magát, de csak ez a repó, csak a main ág és csak a production környezet
gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc home-ai-platform \
  --location=global --workload-identity-pool=github --display-name="home-ai-platform" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref,attribute.environment=assertion.environment" \
  --attribute-condition="assertion.repository_id=='$REPO_ID' && assertion.ref=='refs/heads/main' && assertion.environment=='production'"
gcloud iam service-accounts add-iam-policy-binding $SA \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$REPO_ID"

# Jogosultságok: csak a home-ai gépre léphet be (sudo-val, a dockerhez), IAP-n át
gcloud compute instances add-iam-policy-binding $VM --zone $ZONE \
  --member="serviceAccount:$SA" --role=roles/compute.osAdminLogin
gcloud iam service-accounts add-iam-policy-binding $VM_SA \
  --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser
gcloud projects add-iam-policy-binding $PROJECT \
  --member="serviceAccount:$SA" --role=roles/iap.tunnelResourceAccessor --condition=None
gcloud projects add-iam-policy-binding $PROJECT \
  --member="serviceAccount:$SA" --role=roles/compute.viewer --condition=None

echo
echo "GCP_WIF_PROVIDER = projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/home-ai-platform"
echo "GCP_DEPLOY_SA    = $SA"
```

A végén kiírt két értéket kell a GitHubon beállítani. Ezek nem titkok, csak azonosítók.

### 2. GitHub (a repó Settings oldalán)

1. **Environments → New environment**, neve `production`. A *Deployment branches and tags* résznél: *Selected branches and tags* → `main`.
2. **Secrets and variables → Actions → Variables → New repository variable**, háromszor:
   - `GCP_WIF_PROVIDER`: az 1. lépés végén kiírt `projects/…/providers/home-ai-platform` érték
   - `GCP_DEPLOY_SA`: `github-deploy@home-ai-517119.iam.gserviceaccount.com`
   - `PUBLIC_URL`: `https://ai.kerecsen-home.com` (a telepítés végén ezt is ellenőrzi, a Cloudflare Tunnelen át)
3. **Rules → Rulesets → New ruleset → New branch ruleset**: név `main`, *Enforcement status*: Active, *Target branches*: Include default branch. Bekapcsolandó:
   - *Restrict deletions* és *Block force pushes*
   - *Require a pull request before merging* (jóváhagyás: 0, mert egyedül dolgozol)
   - *Require status checks to pass* → *Add checks*: `gateway` és `e2e` (akkor jelennek meg a listában, ha a ci egyszer már lefutott egy PR-on).

### 3. A VM

Semmi teendő: a gépen már van OS Login, IAP-tűzfalszabály, Docker és git. Az első telepítéskor a mostani, gépen épített image-ek lesznek a `:rollback` változatok.

## Ha valami elromlik

- A deploy hibájáról a GitHub e-mailt küld. A futás naplójában látszik, melyik lépés bukott el, és ha a health check, akkor a LibreChat és a gateway utolsó naplósorai is.
- Kézi visszaállás egy korábbi verzióra: Actions → deploy → Run workflow, `sha` = a korábbi `main` commit teljes azonosítója (a legutóbbi 10 image-e megvan).
- Ha a deploy nem fut (pl. a GCP-beállítás hiányzik), a régi kézi mód továbbra is működik: `git checkout main && git pull && docker compose --profile tunnel up -d --build`.
