# Előkészítés a telepítés előtt

Három dolog kell, mielőtt a Home AI felkerülhet a GCP-re: egy Google Cloud projekt, egy domain és két API-kulcs. Mindegyik egy-egy böngészős lépéssor, programozni nem kell hozzá. Ha megvannak, a [telepítési útmutató](telepites.md) következik.

A kulcsokat és a jelszavakat senkinek ne küldd el chatben vagy e-mailben. A telepítéskor a gépen te magad írod be őket a `.env` fájlba.

## 1. Google Cloud projekt

1. Nyisd meg a [Google Cloud Console](https://console.cloud.google.com/)-t azzal a Google-fiókkal, amelyen a számlázást szeretnéd. Új fiók esetén a Google általában próbakeretet ad az első hónapokra.
2. Hozz létre egy projektet: [New project](https://console.cloud.google.com/projectcreate). A neve lehet `home-ai`. Jegyezd fel a **Project ID**-t, ez kell majd a telepítéshez (pl. `home-ai-123456`).
3. Kapcsold be a számlázást: [Billing](https://console.cloud.google.com/billing). Ha még nincs számlázási fiók, hozz létre egyet bankkártyával, és kapcsold a projekthez.
4. Állíts be költségriasztást: Billing → **Budgets & alerts** → Create budget, például havi 40 USD, értesítés 50%, 90% és 100%-nál. A riasztás csak e-mailt küld, a gépet nem állítja le.
5. Kapcsold be a Compute Engine-t: [Compute Engine API](https://console.cloud.google.com/apis/library/compute.googleapis.com) → Enable.

A gépet a legegyszerűbb a böngészőből indítható **Cloud Shell**-ből létrehozni (a Console jobb felső sarkában a `>_` ikon). Ebben a `gcloud` már be van jelentkezve, így a [telepítési útmutató](telepites.md) 2. lépésének parancsai közvetlenül futtathatók.

Várható költség: egy e2-medium gép 30 GB lemezzel kb. 25–35 USD havonta. Pontosabb becslést a [GCP árkalkulátor](https://cloud.google.com/products/calculator) ad.

## 2. Domain

A passkey (Face ID, ujjlenyomat) mindig egy címhez kötődik. Ha a cím később megváltozik, minden tagnak újra kell regisztrálnia. Ezért kell egy saját domain, amelyet a Cloudflare kezel. A Cloudflare Tunnel így ingyen ad tartós HTTPS-címet, és nem kell portot nyitni.

1. Regisztrálj ingyenes fiókot a [Cloudflare](https://dash.cloudflare.com/sign-up)-en.
2. Vásárolj domaint:
   - **Cloudflare Registrar** (egyszerűbb): Dashboard → Domains → Register / Buy a domain (a menü neve változhat). Önköltségi áron adják, felár nélkül megújítva: egy `.com` 2026 decemberében kb. évi 11 USD. A domain automatikusan a Cloudflare-en lesz.
   - **`.hu` domain** (ha ez kell): a Cloudflare Registrar nem minden végződést árul, ezért egy magyar regisztrátornál kell megvenni. Utána a Cloudflare-ben: Add a site → add meg a domaint → a regisztrátornál írd át a névszervereket a Cloudflare által megadottakra.
3. A cím pl. `ai.<domain>` lesz. Ezt a tunnel létrehozásakor állítjuk be, a [telepítési útmutató](telepites.md) 3. lépése szerint.

## 3. Claude API-kulcs (a Max-csomag jóváírásával)

A Max-előfizetés havi API-jóváírást ad, de ez csak a Claude Console-ban létrehozott API-kulccsal használható.

1. Lépj be a [Claude Console](https://platform.claude.com/)-ba ugyanazzal a fiókkal, amelyen a Max-előfizetés van. Ha még nincs Console-szervezeted, a belépéskor létrejön.
2. Kösd a jóváírást a szervezethez: [claude.ai → Settings → Billing](https://claude.ai/settings/billing) → **API credits** → **Link organization**, majd válaszd ki a Console-szervezetet. Fontos: csak egy szervezet köthető hozzá, és ezt később csak az ügyfélszolgálat tudja módosítani ([leírás](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-and-team-plans)).
3. A jóváírás a Console **Billing** oldalán jelenik meg. Nem vihető át a következő hónapra, a felhasználatlan rész a számlázási ciklus végén elvész.
4. Hozz létre kulcsot: Console → **API keys** → Create key, a neve lehet `home-ai`. A kulcs `sk-ant-…`-tal kezdődik, és csak egyszer látszik, ezért mentsd el egy jelszókezelőbe.
5. Ajánlott: a Console-ban állíts be havi költési korlátot (Limits), hogy a jóváíráson felül ne fusson el sok pénz.

## 4. Gemini API-kulcs (a Google AI Pro jóváírásával)

1. Lépj be a [Google AI Studio](https://aistudio.google.com/)-ba azzal a fiókkal, amelyen a Google AI Pro-előfizetés van.
2. Ha a bal oldali menüben megjelenik a jóváírás (Claim Google Cloud Credits), kattints rá. A folyamat létrehozza a Google Developer Program-profilt és egy Cloud-számlázási fiókot, majd a **Redeem and Continue** gombbal beváltja a jóváírást ([Google leírása](https://blog.google/innovation-and-ai/technology/developers-tools/google-cloud-credits-gdp-ai-studio/)).
3. Hozz létre kulcsot: AI Studio → **Get API key** → Create API key. Válaszd ugyanazt a projektet, amelyhez a jóváírás tartozik.
4. A Google a fizetős szint használatához legalább 5 USD előre fizetett egyenleget kér, és a jóváírás csak e mellett fogy. Az egyenleg és a felhasználás az [AI Studio Billing](https://aistudio.google.com/billing) oldalon látszik.

## Ha megvan mind a négy

Szólj, és együtt végigmegyünk a [telepítési útmutatón](telepites.md). A gép létrehozását és a kulcsok beírását te végzed a Cloud Shellben, mert ezekhez a te fiókjaid kellenek. A parancsokat és a lépéseket én adom.
