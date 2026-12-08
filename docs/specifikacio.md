# Családi AI Platform – Rendszerspecifikáció v0.2

2026-12-08 · Zsolt

> Ez a fájl a [Claude Docs dokumentum](https://claude.ai/artifact/9D6yR1HTPPNLN59hvJwBok) pillanatképe. Az élő, szerkeszthető változat ott van; a képek a `docs/images` mappában.

## Összefoglaló

A javaslat egy saját üzemeltetésű, csak meghívott családtagok által elérhető webes AI felület (munkanév: **Házi AI**), amely több modellszolgáltatót (Claude, Gemini, OpenAI) egy közös chat-, projekt-, tudásbázis-, agent- és Artifact-rendszer mögé rejt. A legfontosabb építészeti döntés: a modelleket **API-kulccsal** kell bekötni, nem a meglévő fogyasztói előfizetésekkel, mert előfizetéses bejelentkezést saját alkalmazásban jelenleg csak az OpenAI enged (jóváhagyással), az Anthropic kifejezetten tiltja, a Google pedig nem kínál; az előfizetések egy része viszont API-jóváírást ad (részletek a költség fejezetben).

**Célok**

- Egy felület, amelyen a család minden tagja ugyanúgy dolgozik, mint a claude.ai-on: projektek, chat-előzmény, fájlok, Artifactok.
- Automatikus modellválasztás, hogy egy egyszerű kérdés a legolcsóbb modellen fusson, egy nehéz feladat az erősebben.
- Saját tudásbázis és szemantikus cache, hogy az ismétlődő kérdések ne égessenek tokent.
- Közös munka: projekt megosztása, publikussá tétele a családon belül, közös folytatás.
- Saját agentek, amelyek ütemezve figyelnek (hirdetések, levelek, üzenetek) és jelentenek.
- Kis webes mini-alkalmazások építése és futtatása a felületen belül.

**Hatókörön kívül (v0.1)**: natív mobilalkalmazás (helyette telepíthető PWA), hangalapú csevegés, külső (nem családtag) felhasználók, nyilvános internetes megosztás.

**Döntések** (Zsolt válaszai alapján, 2026-12-08)

- D1. 6 felhasználó, köztük kiskorú is; a gyerek szerepkör és tartalomszűrő ezért MVP-követelmény.
- D2. Egy admin van: az, aki a családot létrehozza (most Zsolt). Ő hív meg mindenkit.
- D3. A „publikus” mindig csak a rendszeren belüli, bejelentkezett tagokat jelenti, sosem az internetet.
- D4. Bárhonnan elérhetőnek kell lennie; első körben Google Cloudon (GCP) fut. Az otthoni NAS és Debian szerver mentési célpont, később futtatási alternatíva.
- D5. A felület magyar és angol (tagonként választható), a modellek bármilyen nyelven válaszolnak.
- D6. A havi API-keret állítható: a család egészére és tagonként is.
- D7. Az admin láthatja a tagok promptjait és chatjeit; más tagok csak azt, amit megosztottak velük.
- D8. Egy rendszer egy családot szolgál ki (nincs több-családos működés).
- D9. A meglévő Claude, ChatGPT és Gemini előfizetéseket bejelentkezéssel szeretnéd bekötni; hogy ez szolgáltatónként mennyire lehetséges, az előfizetések fejezetben van.
- D10. Nincs saját domain; a választást a GCP-futtatás rész tárgyalja.
- D11. Előfizetések: Claude Max és Google AI Pro valamint a legalacsonyabb fizetős ChatGPT-csomag (API-jóváírás nélkül; a „Sign in with ChatGPT” csak Plus és Pro csomaggal használható). Ezért a Claude az elsődleges szolgáltató a havi 100 USD API-jóváírás miatt, a Gemini a beágyazást és a tartalékot adja a 10 USD jóváírásból, az OpenAI opcionális.

**Nyitott kérdések**

- [ ] A ChatGPT-csomag Go vagy Plus? Go esetén az előfizetés nem köthető be, az OpenAI csak külön API-egyenleggel használható.
- [ ] Az agenteknek mely fiókokhoz kell hozzáférni (Gmail, Messenger, WhatsApp, hirdetési oldalak)?
- [ ] Domain: vásároljunk egyet (javasolt), vagy maradjon az ingyenes Google-cím?

## Szerepkörök és jogosultságok

Minden objektum (projekt, chat, Artifact, agent, mini-app) alapból **privát**, a tulajdonosa dönt a megosztásról. Három láthatósági szint van, és a projekten belül három tagszerep.

**Rendszerszintű szerepkörök**

| Szerepkör | Mit tehet | Korlátok |
| --- | --- | --- |
| Admin | Meghív, letilt, API-kulcsokat kezel, felhasználónként token-kvótát állít, a teljes csapat használatát látja, modelleket engedélyez, auditnaplót lát | Minden promptot és chatet megnyithat (felügyelet, kiskorúak védelme); minden ilyen megtekintés auditnaplóba kerül, és a tagok a belépéskor tájékoztatást kapnak erről |
| Felnőtt tag | Minden funkció: projekt, agent, mini-app, megosztás | Saját havi kvóta |
| Gyerek tag | Chat, projekt, Artifact | Csak engedélyezett modellek, kisebb kvóta, agentet és külső fiókot nem köthet be, tartalomszűrő bekapcsolva |

A család létrehozója automatikusan admin lesz; az admin szerep később átadható egy másik felnőtt tagnak.

**Láthatósági szintek**

| Szint | Ki látja | Ki folytathatja a chatet |
| --- | --- | --- |
| Privát | Csak a tulajdonos | Csak a tulajdonos |
| Megosztott | A tulajdonos és a meghívott tagok | Szerkesztő szerepű tagok |
| Publikus (családon belül) | Minden bejelentkezett tag | Minden bejelentkezett tag, ha a tulajdonos engedi; különben csak olvas és lemásolhatja |

**Projekten belüli szerepek**: Tulajdonos (törölhet, átnevezhet, tagokat kezel), Szerkesztő (chatel, fájlt és Artifactot ad hozzá, tudást bővít), Olvasó (lát mindent, nem ír).

Szabályok:

- A meghívott ugyanazt látja, mint a tulajdonos: a teljes chat-előzményt, a projekt utasításait, fájljait, tudásbázisát és Artifactjait.
- Minden üzenet mellett látszik, ki írta és melyik modell válaszolt.
- Egy projekt chatjében bárki folytathat, de a projekt saját tudásbázisa és utasításai közösek, így mindenki ugyanazt a kontextust kapja.
- Az Artifact láthatósága független a projektétől: egy privát projektből is lehet egy Artifactot publikussá tenni, és fordítva.
- Az agentek mindig a létrehozójuk nevében és jogosultságaival futnak, egy megosztott agent nem kapja meg a tulajdonos postafiókját, csak az eredményeit.

### Kvóták és használatkövetés

Minden modellhívás tokenre pontosan naplózva van; az admin felhasználónként kvótát állít, a felhasználó a sajátját, az admin mindenkiét és az összesítést látja.

**Kvóta (admin állítja)**

- Mértékegység: token havonta, felhasználónként; mellette USD-egyenérték is látszik, mert egy Opus-token kb. 40-szer drágább egy Haiku-tokennél. Javaslat: a kvóta „súlyozott tokenben” számoljon (Haiku-egyenérték), hogy a drága modell gyorsabban fogyassza.
- Beállítható: havi kvóta, napi plafon (opcionális), engedélyezett modellek, agentek külön kvótája, valamint a teljes család havi API-kerete USD-ben; ennek elérésekor minden tag csak az olcsó modellt kapja, amíg az admin nem emel rajta.
- Elérésekor választható viselkedés: csak olcsó modell marad, vagy teljes tiltás a hónap végéig; a felhasználó kérhet pótkeretet, az admin egy kattintással jóváhagyja.
- Szemantikus cache-ből adott válasz nem fogy a kvótából.

**Mit lát a felhasználó** (Használatom oldal): elhasznált és maradék kvóta, napi bontás grafikonon, modellenként és projektenként, a legdrágább 10 beszélgetés, agentjei fogyasztása, előrejelzés a hónap végére.

**Mit lát az admin** (Admin › Használat oldal): a teljes csapat összesítése és felhasználónkénti bontása, modell- és szolgáltatónkénti költség, agentek fogyasztása, havi trend, riasztások (kvóta 80% és 100%, szokatlan kiugrás), CSV-export. Az admin minden hívás metaadatát látja (ki, mikor, melyik modell, hány token, melyik projekt); szükség esetén a beszélgetések szövegét is megnyithatja (naplózva); a többi tag csak a vele megosztott tartalmat látja.

**Naplózott mezők hívásonként**: időpont, felhasználó, projekt, chat vagy agent, szolgáltató, modell, bemeneti / kimeneti / cache-elt tokenek, USD költség, a router döntésének oka, cache-találat igen/nem.

## Funkciólista

Az MVP a chatet, projekteket, belépést, multi-modellt, kvótákat és Artifactokat tartalmazza; a tudásbázis, agentek és mini-appok a 2. és 3. körben jönnek. A prioritás javaslat, át lehet rendezni.

| # | Modul | Funkció | Prioritás |
| --- | --- | --- | --- |
| 1 | Belépés | Meghívó e-mail egyszer használható, 72 órás linkkel; regisztráció csak meghívóval | MVP |
| 2 | Belépés | Passkey (Face ID, Touch ID, Windows Hello, Android ujjlenyomat) mint elsődleges mód | MVP |
| 3 | Belépés | Tartalék: e-mail + jelszó + TOTP (Google/Microsoft Authenticator), 10 helyreállító kód | MVP |
| 4 | Belépés | Eszközlista, munkamenet visszavonása, admin letiltás | MVP |
| 5 | Navigáció | Bal oldali sáv: Új chat, Keresés, Projektek, Artifactok, Agentek, Mini-appok, Családi (publikus) tér | MVP |
| 6 | Projekt | Új chat indításakor automatikus projekt (vagy téma) létrehozás, a modell adja a nevet; később átnevezhető, áthelyezhető | MVP |
| 7 | Projekt | Projekt-utasítások (rendszerprompt), csatolt fájlok, több chat egy projekten belül | MVP |
| 8 | Chat | Streamelt válasz, Markdown, kód, képek és PDF feltöltése, üzenet szerkesztése és újragenerálása | MVP |
| 9 | Chat | Modellválasztó: Auto (alapértelmezett) vagy konkrét modell; minden válasz alatt modell neve és költsége | MVP |
| 10 | Chat | Modellváltás chat közben, az előzmény megmarad | MVP |
| 11 | Router | Automatikus feladatbesorolás (egyszerű / általános / nehéz / kép / kód) és a legolcsóbb megfelelő modell kiválasztása | MVP |
| 12 | Router | Tartalék szolgáltató, ha az első hibát ad vagy elérte a limitet | MVP |
| 13 | Költség | Felhasználónkénti token-kvóta (admin állítja), minden hívás naplózva, saját használati oldal, admin csapatnézet, figyelmeztetés 80%-nál | MVP |
| 14 | Megosztás | Projekt megosztása tagokkal (Olvasó / Szerkesztő), publikussá tétel a családon belül | MVP |
| 15 | Megosztás | Közös chat: több ember ír ugyanabba, élő frissítéssel, névvel jelölt üzenetekkel | MVP |
| 16 | Artifact | A válaszból mentett dokumentum, kód, HTML-oldal, kép; verziók, előnézet, letöltés | MVP |
| 17 | Artifact | Láthatóság: privát / megosztott / publikus; tárolás Google Drive-on | MVP |
| 18 | Keresés | Teljes szöveges és szemantikus keresés a saját és elérhető chatekben, Artifactokban | v2 |
| 19 | Tudás | Projekt- és családi tudásbázis: fájlok, jegyzetek, kiválasztott válaszok vektoros indexelése (RAG) | v2 |
| 20 | Tudás | Szemantikus cache: hasonló kérdésre korábbi válasz, token nélkül, jelölve „Mentett válasz” címkével | v2 |
| 21 | Tudás | „Emlékezz erre” gomb: válasz rögzítése a tudásbázisba | v2 |
| 22 | Agent | Agent definíció: név, cél (természetes nyelven), eszközök, ütemezés, értesítési csatorna, keret | v2 |
| 23 | Agent | Eszközök: webkeresés, weboldal figyelése, RSS, Gmail olvasása, Telegram/e-mail értesítés | v2 |
| 24 | Agent | Futási napló, eredmények a projektben, jóváhagyás kérése kockázatos lépés előtt (pl. levélküldés) | v2 |
| 25 | Mini-app | Chatből generált webes mini-alkalmazás (HTML/JS), izolált keretben futtatva, saját kis adattárral | v3 |
| 26 | Mini-app | Mini-app megosztása, indítópult a bal sávban, PWA-ként telepíthető | v3 |
| 27 | Agent | Messenger, WhatsApp, hirdetési portálok figyelése (ahol van hivatalos API vagy export) | v3 |
| 28 | Admin | Modellek engedélyezése szerepkörönként, auditnapló, mentés és visszaállítás | MVP |

Nyelv: a felület magyar és angol, a tag a beállításokban választ (alapból a böngésző nyelve). A modellek bármilyen nyelven értenek és válaszolnak; a rendszerprompt a tag nyelvén kéri a választ, ha ő mást nem ír.

A tudásbázis két különböző dolgot jelent, és érdemes külön kezelni: a **RAG** a saját dokumentumokból ad kontextust (csökkenti a hallucinációt, de tokent továbbra is használ), a **szemantikus cache** pedig az ismétlődő kérdésekre ad modellhívás nélküli választ. A cache csak „időtlen” kérdésekre működik biztonságosan (recept, definíció, útmutató), árfolyamra vagy hírekre nem.

## Képernyőtervek

A felület a claude.ai-hoz hasonló háromhasábos elrendezést követ: bal oldalon navigáció és projektek, középen a chat, jobbra a projekt kontextusa. A tervek drótvázak, a színek és ikonok később dőlnek el; asztali nézetet mutatnak, mobilon a bal és jobb panel lenyíló fiókká válik.

### Fő képernyő

![Fő képernyő](images/01-fo-kepernyo.png)

Minden üzenet mellett látszik a szerzője, minden válasz alatt a modell és a tokenszám; a modellválasztó alapból Auto, és a kvóta állása mindig látszik a bal sáv alján.

### Bejelentkezés és megosztás

![Bejelentkezés és megosztás](images/02-belepes-megosztas.png)

A passkey egyetlen érintéssel léptet be; a jelszó csak tartalék, és mindig kér második faktort. A megosztási ablakban a láthatóság és a tagok szerepe egy helyen állítható.

### Agent-szerkesztő

![Agent-szerkesztő](images/03-agent-szerkeszto.png)

A célból a rendszer javasolja az eszközöket és az ütemezést; aktiválás előtt egy próbafutás megmutatja, mit találna és mit küldene el.

### Használat és kvóta

![Használat és kvóta](images/04-hasznalat-kvota.png)

A számok példák. A tag a saját fogyasztását és előrejelzését látja, az admin a teljes család bontását, a 80% feletti tagokat kiemelve, és itt hagyja jóvá a pótkeret-kéréseket.

További képernyők, amelyek a fentiek mintáját követik: Artifact-galéria (szűrő: privát / megosztott / publikus), Családi tér (publikus projektek listája), Mini-app indítópult, Admin › Tagok és meghívók, Admin › Modellek és kulcsok, Beállítások › Eszközök és passkey-k.

## Storyboard

Hat tipikus út mutatja, hogyan használja a család a rendszert az első belépéstől a közös munkáig. A szereplők kitaláltak.

**1. Meghívás és első belépés (Anna, felnőtt tag)**

1. Az admin az Admin › Tagok oldalon beírja Anna e-mail címét, kiválasztja a „Felnőtt” szerepet és a havi kvótát.
2. Anna e-mailt kap egy 72 óráig érvényes linkkel.
3. A linkre kattintva megadja a nevét, majd a telefonja felajánlja a passkey mentését (Face ID).
4. Tartalékként beállít egy Authenticator-kódot, letölti a helyreállító kódokat.
5. Belépés után egy rövid bemutató mutatja a bal sávot és a modellválasztót; legközelebb csak Face ID kell.

**2. Chat, ami magától projektté válik (Anna)**

1. Anna az „Új chat” mezőbe írja: „Tervezzünk 4 napos tavaszi utat Toszkánába két gyerekkel.”
2. A router „általános” szintűnek sorolja, Sonnetet választ; a válasz alatt látszik: „Auto → Claude Sonnet · 1240 token”.
3. Az első válasz után a rendszer létrehozza a „Toszkánai utazás” projektet, és a chat oda kerül; a bal sávban megjelenik.
4. Anna a „Mentsd Artifactként” gombbal elmenti az útitervet; az Artifact a projekt jobb panelén jelenik meg, a fájl a Drive-ra kerül.

**3. Közös projekt (Anna és Zsolt)**

1. Anna a projekt fejlécében a „Megosztás” gombra kattint, kiválasztja Zsoltot, szerepe „Szerkesztő”.
2. Zsolt értesítést kap, megnyitja a projektet: látja a teljes chatet, a projekt-utasítást és az Artifactot.
3. Zsolt ugyanabban a chatben folytatja: „Nézz szállást Siennához, max 150 euro/éj.” Az üzenete mellett az ő neve látszik.
4. Anna élőben látja az új üzenetet és választ; az Artifact új verziója mindkettőjüknél frissül.
5. A költség annak a kvótájából fogy, aki az üzenetet küldte.

**4. Ismétlődő kérdés, token nélkül (Bence, gyerek tag)**

1. Bence megkérdezi: „Hogyan kell kiszámolni a kör területét?”
2. A rendszer beágyazást készít, és a családi cache-ben talál egy 0,95-nél hasonlóbb korábbi publikus kérdést.
3. Azonnal megjelenik a mentett válasz „Mentett válasz · 0 token” címkével, és egy „Kérek friss választ” gombbal.
4. Bence következő kérdése új, azt a router az olcsó modellre küldi.

**5. Agent hirdetésfigyelésre (Zsolt)**

1. Zsolt az Agentek › Új agent oldalon leírja: „Figyeld a használt Skoda Octavia kombi hirdetéseket, 2019 után, 6 millió alatt, 100 km-en belül.”
2. A rendszer javasol: eszköz „Weboldal figyelése” két kereső-URL-lel, ütemezés 2 óránként, értesítés Telegramon, modell: olcsó.
3. Zsolt egy próbafutást indít, megnézi a naplót és a találatokat, majd aktiválja.
4. Az agent csak az új, feltételnek megfelelő hirdetésekről küld üzenetet; a találatok táblázatos Artifactban gyűlnek.

**6. Kvóta és használat (admin)**

1. Bence eléri a havi kvótája 80%-át; ő és az admin is értesítést kap.
2. Bence a Használatom oldalon látja, hogy egy képelemzéses beszélgetés vitte el a keret nagy részét.
3. 100%-nál a rendszer csak az olcsó modellt engedi; Bence pótkeretet kér egy gombbal.
4. Az admin az Admin › Használat oldalon látja a család összesítését és Bence kérését, jóváhagy plusz 200 ezer tokent.

## Architektúra

Első körben egyetlen Google Cloud virtuális gép fut Docker Compose-zal (alkalmazásszerver, PostgreSQL pgvector-ral, Redis, háttérfolyamat), Cloudflare Tunnelen át bárhonnan elérhetően, nyitott port nélkül. Ugyanez a Compose-fájl később változtatás nélkül fut az otthoni Debian szerveren is; a Google Drive a fájlok, a NAS a mentések második helye.

![Architektúra](images/05-architektura.png)

Minden kérés a Cloudflare-en át érkezik, az alkalmazásszerver ellenőrzi a jogot, a router választ modellt, a kvóta-modul minden hívást naplóz; a háttérfolyamatok ugyanazt az adatbázist és Drive-ot használják.

### Futtatás GCP-n

| Változat | Összetétel | Becsült havi díj | Mikor |
| --- | --- | --- | --- |
| A (javasolt indulás) | 1 db Compute Engine e2-medium VM (2 vCPU, 4 GB), Docker Compose, napi lemezpillanatkép | kb. 25–35 USD (becslés, a GCP árkalkulátorban ellenőrizendő) | 6 főre bőven elég, legegyszerűbb, otthonra hordozható |
| B (menedzselt) | Cloud Run (felület és API) + Cloud Run Jobs és Cloud Scheduler (agentek) + Cloud SQL PostgreSQL pgvector-ral + Secret Manager | kb. 35–60 USD; csak a Cloud SQL db-g1-small 26 USD/hó europe-west1-ben ([forrás](https://www.bytebase.com/dbcost/cloudsql/instance/db-g1-small.md)) | Ha nem akarsz szervert karbantartani |

Régió: europe-west1 (Belgium) vagy europe-west3 (Frankfurt), hogy az adatok az EU-ban maradjanak. Mentés: napi titkosított adatbázis-mentés a Google Drive-ra és az otthoni NAS-ra is.

**Domain**: a passkey a domainhez kötődik, ezért egy domaint az elején érdemes véglegesen kiválasztani; későbbi csere esetén minden tagnak újra kell regisztrálnia a passkey-ét. Két lehetőség:

- Javasolt: saját domain vásárlása (évente néhány ezer forint, pl. Cloudflare-en), ezzel működik a Cloudflare Tunnel és Access, és később az otthoni szerverre költözés sem változtat a címen.
- Ingyenes: a Cloud Run saját `….run.app` címe HTTPS-sel (B változat). Hátrány: otthonra költözéskor változik a cím, és vele a passkey-k.

### Kiindulási alap: LibreChat fork

Javaslat: a [LibreChat](https://github.com/LibreChat-AI/LibreChat) forkjából indulunk, és a saját részeket lehetőleg külön szolgáltatásként építjük mellé, hogy a fork közel maradjon az eredetihez és a frissítéseket át tudjuk venni.

| Szempont | LibreChat | Open WebUI |
| --- | --- | --- |
| Licenc | MIT, szabadon átalakítható és átnevezhető | Saját licenc (BSD-3 + márkajelölési záradék), a logó és név cseréje engedélyhez kötött |
| Nyelv | TypeScript / Node + React (egyezik a tervünkkel) | Python + Svelte |
| Szolgáltatók | Claude, Gemini, OpenAI natívan, egy chatben váltható | Többségében OpenAI-kompatibilis kapcsolaton át |
| Belépés | Passkey, kötelezővé tehető TOTP, OAuth, regisztráció tiltható | TOTP alapból kikapcsolva, OAuth, LDAP |
| Kvóta | Felhasználónkénti token-egyenleg beépítve | Csak használati statisztika |
| Agentek | Agent-szerkesztő, MCP, megosztás felhasználókkal és csoportokkal; ütemezett agentek a 2026-os tervben | Eszközök és függvények Pythonban, MCP csak adminnak |
| Tudásbázis | Külön RAG-szolgáltatás pgvectorral | Erősebb: beépített hibrid keresés, újrarangsorolás |
| Admin | Böngészős admin felület, szerepkörök, csoportok, auditnapló | Szerepkörök, csoportok, engedélyek |

Források: [LibreChat GitHub](https://github.com/LibreChat-AI/LibreChat), [LibreChat 2026 roadmap](https://www.librechat.ai/blog/2026-02-18_2026_roadmap), [összehasonlítás](https://wz-it.com/en/blog/open-webui-vs-librechat-comparison/) (egy mindkettőt hosztoló cég blogja).

**Mit ad készen a LibreChat**: chat több modellel, passkey és 2FA, token-egyenleg, agentek MCP-vel, Artifactok, fájlkezelés, RAG, admin felület.

**Mit építünk hozzá, és hova**:

| Rész | Hol | Miért ott |
| --- | --- | --- |
| Modell-router (Auto), szemantikus cache, családi keret, részletes használati napló | Külön „Házi gateway” szolgáltatás, amelyet a LibreChat egy egyedi, OpenAI-kompatibilis modellként („Auto”) hív | A fork kódjához nem kell nyúlni, bármikor lecserélhető |
| Közös projektek: megosztás teljes előzménnyel, folytatás, publikus családi tér | A forkban | Ez a LibreChat adatmodelljét érinti; itt lesz a legtöbb saját kód |
| Meghívós regisztráció, gyerek szerepkör, admin-betekintés naplózva | A forkban, a meglévő szerepkör-rendszerre építve | Kis módosítás |
| Google Drive tárolás | Új fájltárolási stratégia a forkban | A LibreChat tároló-csatlakozói cserélhetők |
| Ütemezett agentek | Az upstream 2026-os megoldását várjuk meg; addig a gateway mellett egy kis ütemező | Ne írjuk meg kétszer |
| Mini-appok | Később, az Artifactok bővítéseként | v3 |
| Magyar felület | A LibreChat fordítási fájljai (a magyar fordítás teljessége ellenőrizendő) | Upstreamnek is visszaadható |

Következmény az architektúrára: a LibreChat MongoDB-t használ a chatekhez, a vektorokhoz pedig PostgreSQL + pgvector RAG-szolgáltatást, így a fenti „egy Postgres” helyett két adatbázis fut ugyanazon a VM-en; családi méretben ez a 4 GB-os gépen elfér. A gateway a saját adatait (napló, cache, keretek) a Postgresben tartja.

Hosszú távra: a fork élő marad, havonta átvesszük az upstream frissítéseit; a saját módosítások külön mappákban és változók mögött vannak. Ha egyszer a közös projektek és a mini-appok annyira eltávolodnak, hogy az átvétel több munka, mint haszon, a gateway és az adatok változatlanul vihetők egy saját felületre.

### Javasolt technológia

| Réteg | Javaslat | Alternatíva |
| --- | --- | --- |
| Felület | Next.js (React) + Tailwind, PWA | SvelteKit |
| Szerver | Node.js / TypeScript, Vercel AI SDK vagy LiteLLM a szolgáltatók egységes hívására | Python FastAPI + LiteLLM |
| Hitelesítés | Better Auth vagy Auth.js passkey + TOTP bővítménnyel | Authentik / Keycloak külön szolgáltatásként |
| Adatbázis | PostgreSQL 17 + pgvector | Supabase (menedzselt Postgres) |
| Sor, ütemező | Redis + BullMQ | pg-boss (csak Postgres) |
| Fájltár | Google Drive API (`drive.file`) | S3-kompatibilis tároló (pl. Cloudflare R2) |
| Elérés | Cloudflare Tunnel + Access | Tailscale (csak a család eszközeiről) |
| Futtatás | Docker Compose egy GCP VM-en (később az otthoni Debianon) | Cloud Run + Cloud SQL |

### Fő adatmodell

| Entitás | Fő mezők |
| --- | --- |
| User | e-mail, név, szerep (admin / felnőtt / gyerek), passkey-k, TOTP, havi kvóta, engedélyezett modellek |
| Invite | e-mail, szerep, token, lejárat, felhasználva |
| Project | név, tulajdonos, láthatóság (privát / megosztott / publikus), utasítások, automatikusan létrehozva igen/nem |
| ProjectMember | projekt, felhasználó, szerep (tulajdonos / szerkesztő / olvasó) |
| Conversation | projekt, cím, létrehozó |
| Message | beszélgetés, szerző (ember vagy modell), tartalom, modell, tokenek, költség, cache-találat |
| Artifact | projekt, típus, Drive fájl-azonosító, verzió, láthatóság |
| KnowledgeChunk | forrás (fájl / üzenet / jegyzet), láthatósági kör, szöveg, vektor |
| CacheEntry | kérdés-vektor, válasz, láthatósági kör, modell, lejárat, találatszám |
| Agent | tulajdonos, cél, eszközök, ütemezés, értesítés, kvóta, állapot |
| AgentRun | agent, kezdet, vége, napló, találatok, tokenek |
| MiniApp | projekt, kód (Drive), adattár, láthatóság |
| UsageEvent | időpont, felhasználó, projekt, forrás (chat / agent), modell, tokenek, USD |

### Modell-router

1. Szabályok először: ha a felhasználó modellt választott, azt kapja (ha a szerepe és a kvótája engedi); kép, hosszú dokumentum vagy kód jelenléte eleve szűkíti a kört.
2. Besorolás: a legolcsóbb modell egy rövid hívásban (kb. 0,0001 USD) eldönti, hogy a kérés egyszerű, általános vagy nehéz.
3. Kiválasztás: a szinthez tartozó legolcsóbb elérhető modell, az árakat és a sorrendet az admin állítja.
4. Tartalék: hiba vagy limit esetén a következő szolgáltató.
5. Felfelé lépés: ha a felhasználó „Jobb választ kérek” gombot nyom, egy szinttel erősebb modell válaszol, és ez visszajelzésként kerül a router naplójába.

### Szemantikus cache

1. A kérdésből beágyazás készül, a keresés csak azokban a bejegyzésekben fut, amelyeket a kérdező láthat (saját, projekt, családi publikus).
2. 0,95 feletti hasonlóságnál a mentett válasz jelenik meg, jelölve; 0,85 és 0,95 között a modell a mentett választ kontextusként kapja (olcsóbb modell is elég).
3. Nem kerül cache-be: időérzékeny kérdés (a besoroló jelöli), személyes adatot tartalmazó válasz, fájlhoz kötött kérdés.
4. Mellette mindig bekapcsolt a szolgáltatói prompt-cache a hosszú projekt-utasításokra és előzményre.

### Agentek és mini-appok

- Az agent egy tárolt cél + eszközlista + ütemezés; az ütemező a worker sorába teszi, a futás eszközhívásos ciklus (a modell eszközt hív, a szerver végrehajtja, az eredményt visszaadja).
- Az eszközök zárt listából választhatók, mindegyik jogosultság-ellenőrzött; új eszköz kódként kerül be (később MCP-szerverként is beköthető).
- Az állapot (mit látott már) az adatbázisban van, így csak az újdonságról értesít.
- A mini-app egy HTML/JS csomag, amelyet a modell generál Artifactként; külön aldomainen, sandboxolt iframe-ben fut, és egy szűk API-n kap kulcs-érték adattárat és opcionálisan modellhívást a felhasználó kvótájából.

## Előfizetések, Google Drive és költség

A havi API-költség egy 6 fős családnál automatikus modellválasztással nagyjából **20–30 USD**, és ezt a meglévő előfizetések egy része API-jóváírásként akár teljesen fedezheti. Bejelentkezéssel csak a ChatGPT-előfizetés köthető be (OpenAI-jóváhagyás után), a Claude és a Gemini API-kulccsal, amely mögé az előfizetés havi jóváírása kerül.

### Előfizetés bekötése bejelentkezéssel

Az Admin › Szolgáltatók oldalon minden szolgáltatóhoz egy „Bekötés” gomb van; amit a szolgáltató enged, az bejelentkezéssel megy, a többi egy, az előfizetésedhez kapcsolt API-kulccsal.

| Szolgáltató | Bejelentkezés az előfizetéssel | Mit javaslok |
| --- | --- | --- |
| OpenAI (ChatGPT Plus / Pro) | **Lehetséges.** „Sign in with ChatGPT” (OAuth, PKCE), a használat a csomag Codex-keretéből fogy. Saját gépen futó nyílt forrású alkalmazásnak nem kell jóváhagyás; webes, hosztolt alkalmazásnak az OpenAI űrlapján kell jelentkezni, jelenleg korlátozott próba ([forrás](https://flaviocopes.com/sign-in-with-chatgpt/), [forrás](https://www.eesel.ai/blog/sign-in-with-chatgpt)). Korlát: nincs fájlkeresés és képgenerálás, saját eszközök működnek. | Jelentkezzünk; amíg nincs jóváhagyás, API-kulcs. Pro csomagnál az API-jóváírás is elérhető. |
| Anthropic (Claude Pro / Max / Ultra) | **Nem megengedett.** A Free, Pro és Max fiókok OAuth-tokenje csak a Claude Code-ban és a claude.ai-on használható, más termékben a fogyasztói feltételek megsértése ([forrás](https://assets.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access/)). | API-kulcs abból a Console-szervezetből, amelyhez a Max / Ultra csomag havi 100 / 200 USD jóváírását kapcsolod. Pro mellett nincs jóváírás. |
| Google (Google AI Pro / Ultra) | **Nincs hivatalos mód.** A Google 2026. június 18-ától a Gemini CLI-ban is megszüntette az előfizetéses bejelentkezést; az előfizetési előnyök fejlesztői használatra csak az AI Studio felületén belül érvényesek ([forrás](https://enjoy.dev/blog/google-ai-subscription-other-apps/), másodlagos forrás). | Gemini API-kulcs az AI Studióból, a csomag havi 10 / 40 / 100 USD Cloud-jóváírásával. |

Nem hivatalos kerülőutak léteznek (pl. a Claude Code tokenjének átvétele), de ezek a feltételekbe ütköznek, a fiók letiltását kockáztatják és bármikor leállhatnak, ezért nem javaslom őket. A rendszer úgy épül, hogy ha egy szolgáltató később megnyitja a bejelentkezést, az csak egy új „bekötési mód” legyen, a router és a kvóták változatlanok maradjanak.

### Mit ad az előfizetés az API-hoz

| Szolgáltató | Csomag | Havi API-jóváírás | Megjegyzés |
| --- | --- | --- | --- |
| Anthropic | Claude Pro | nincs | API-kulcsot külön kell feltölteni (min. 5 USD) |
| Anthropic | Claude Max / Ultra | 100 / 200 USD | Egy Console-szervezethez kötve, nem gördül át ([forrás](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)) |
| Google | Google AI Pro | 10 USD | Csak a fő előfizetőnek, fizetős Gemini API-kulccsal, 12 hónapig él ([forrás](https://aistudio.google.com/docs/google-ai-plans)) |
| Google | Google AI Ultra | 40 vagy 100 USD | Mint fent |
| Google | Bármely | ingyenes API-szint | Kis forgalomra elég, de az ingyenes szinten a Google a kéréseket felhasználhatja fejlesztésre: családi adatra nem ajánlott |
| OpenAI | ChatGPT Plus | nincs | Külön API-egyenleg kell |
| OpenAI | ChatGPT Pro | 100–500 USD | 2026. október 28. óta, csomagtól függően ([forrás](https://fourweekmba.com/ai-chatgpt-pro-now-includes-api-credits-equal-to-its-full-price/)) |

Nyitott kérdés: melyik csomagjaid vannak pontosan? Ha például Claude Max van, akkor a Claude legyen az elsődleges szolgáltató, mert a jóváírás bőven fedezi a családi használatot.

### Modellszintek az automatikus választáshoz

| Szint | Mire | Elsődleges modell | Ár (bemenet / kimenet, USD per 1M token) |
| --- | --- | --- | --- |
| Olcsó | Rövid kérdés, fordítás, összefoglalás, besorolás, agent-figyelés | Claude Haiku 5.5 | 0,10 / 0,50 |
| Olcsó (tartalék) | Mint fent | gpt-6-luna | 0,05 / 0,25 |
| Általános | Írás, tervezés, kód, dokumentumelemzés | Claude Sonnet 5.5 | 2 / 10 |
| Általános (tartalék) | Mint fent, hosszú videó/kép | Gemini 3.8 Flash | 0,75 / 3,75 (2026. dec. 31-ig) |
| Erős | Nehéz érvelés, nagy kód, mini-app generálás | Claude Opus 5.5 | 4 / 20 |
| Beágyazás | Tudásbázis és cache vektorok | Gemini Embedding 2 | 0,20 (csak bemenet) |

Források: [Claude árak](https://platform.claude.com/docs/en/about-claude/pricing), [Gemini árak](https://ai.google.dev/pricing), [OpenAI árak](https://developers.openai.com/api/docs/pricing). Az árak gyakran változnak, ezért a router a modellt és az árat konfigurációból olvassa, nem a kódból.

### Becsült havi költség

Feltételezés: 6 felhasználó, fejenként napi 20 üzenet (havonta kb. 3600), üzenetenként átlagosan 3000 bemeneti és 600 kimeneti token, 70% olcsó, 25% általános, 5% erős szinten; plusz 5 óránként futó agent.

| Tétel | Becslés (USD / hó) |
| --- | --- |
| Olcsó szint (2520 üzenet) | 1,5 |
| Általános szint (900 üzenet) | 11 |
| Erős szint (180 üzenet) | 4,5 |
| Agentek (kb. 3600 futás, olcsó modellen) | 3–5 |
| Beágyazás, cache | < 1 |
| **Összesen API** | **kb. 20–25** |
| GCP-futtatás (A változat, becslés) | 25–35 |

A szemantikus cache és a prompt-cache (a Claude a gyorsítótárazott bemenetet 90–95%-kal olcsóbban számolja) tovább csökkenti ezt. A valódi szám az első hónap naplóiból derül ki.

**A te csomagjaiddal** (Claude Max + Google AI Pro): a Claude Max havi 100 USD API-jóváírása a becsült 20–25 USD API-költség többszörösét fedezi, a Google AI Pro 10 USD jóváírása a beágyazást és a Gemini-tartalékot. A modellhívások tehát várhatóan nem járnak külön költséggel; ami biztosan fizetendő, az a GCP-futtatás (kb. 25–35 USD/hó) és a domain. A jóváírások nem gördülnek át (a Claude-é havonta lejár), ezért a router a Claude-ot részesíti előnyben, és a családi keret alapértéke 100 USD lehet.

### Google Drive szerepe

A Drive jó **fájltárnak**, de nem alkalmas **adatbázisnak** vagy **vektorindexnek**: nincs benne lekérdezés, tranzakció, és minden olvasás hálózati hívás (100–500 ms) kvótával. Ezért a javaslat a felosztás:

| Adat | Hol | Miért |
| --- | --- | --- |
| Artifactok tartalma, feltöltött fájlok, generált képek | Google Drive, egy alkalmazás-mappában | Sok hely, olcsó, böngészhető, Google oldali verziózás |
| Napi titkosított adatbázis-mentés | Google Drive | Külső helyen lévő másolat |
| Archivált chatek (JSON export) | Google Drive | Hosszú távú megőrzés, könnyű visszaállítás |
| Felhasználók, projektek, üzenetek, jogok, metaadatok | PostgreSQL | Gyors lekérdezés, tranzakciók, jogosultság-ellenőrzés |
| Vektorok (tudásbázis, szemantikus cache) | PostgreSQL + pgvector | Egy adatbázis, egy mentés; családi méretben bőven elég |
| Aktív kontextus, munkamenetek, sorok | Redis vagy a Postgres maga | Milliszekundumos elérés |

Gyakorlati tudnivalók a Drive-hoz:

- A rendszer egyetlen szolgáltatásfiókként, a te Google-fiókodon keresztül ír a Drive-ra; a családtagok nem kapnak közvetlen Drive-megosztást, a jogokat az alkalmazás kezeli. Így a Drive-mappa átnevezése vagy megosztása nem kerüli meg a platform jogosultságait.
- A `drive.file` hatókör elég (az alkalmazás csak a saját maga által létrehozott fájlokat látja); ez nem „érzékeny” hatókör, így nem kell Google-ellenőrzés. Ellenőrizendő a beállításkor: „Testing” állapotú OAuth-alkalmazásnál a hozzáférés 7 naponta lejár, ezért „In production” állapotba kell tenni.
- Az összes családi fájl a te tárhelyedet fogyasztja és a te fiókodban van: a te Google-fiókod biztonsága az egész rendszer biztonsága lesz (erős 2FA rajta kötelező).
- A tartalom az alkalmazásban titkosítható feltöltés előtt, ha nem szeretnéd, hogy a Drive-on olvasható legyen. Hátrány: a Drive felületén akkor nem lehet böngészni.

## Biztonság, ütemterv, következő lépések

A rendszer kifelé csak egy bejelentkező oldalt mutat, minden más hitelesítés mögött van; a GCP-gépen sincs nyitott port, a forgalom Cloudflare Tunnelen érkezik, így bárhonnan elérhető, de csak a bejelentkező oldalig.

**Biztonsági intézkedések**

- Passkey (WebAuthn) elsődleges belépés; jelszó csak TOTP-vel együtt; rövid életű munkamenet-süti (HttpOnly, SameSite=Strict).
- Meghívó nélkül nincs regisztráció; sikertelen belépések korlátozása; opcionálisan Cloudflare Access előszűrő csak a család e-mail címeire.
- Az API-kulcsok és külső fiók-tokenek titkosítva az adatbázisban, a böngésző sosem látja őket.
- Jogosultság-ellenőrzés minden lekérdezésnél a szerveren (sor szintű biztonság a Postgresben), a vektorkeresés is csak a felhasználó által látható tartalmon fut.
- A szemantikus cache csak azonos láthatósági körön belül ad vissza választ: egy privát chat válasza sosem jelenik meg másnak.
- Mini-appok külön domainről, sandboxolt iframe-ben futnak, nem férnek a fő alkalmazás sütijeihez.
- Agentek: külső hatású lépés (levél küldése, vásárlás, üzenet) csak emberi jóváhagyással; a beolvasott tartalom (levél, hirdetés) adatként kezelendő, nem utasításként (prompt injection elleni védelem).
- Gmail-figyeléshez a Google „korlátozott” hatókört kér, ami nyilvános alkalmazásnál biztonsági auditot igényel; családi használatra egyszerűbb az IMAP alkalmazásjelszóval vagy egy továbbítási szabály egy külön figyelő postafiókba.
- Auditnapló: belépés, megosztás, láthatóság változása, agent-futás, admin művelet.
- Napi titkosított mentés Drive-ra, havonta egy próba-visszaállítás.

**Ütemterv (egy fejlesztő, részmunkaidőben, AI-segítséggel; becslés)**

| Fázis | Tartalom | Becsült idő |
| --- | --- | --- |
| 0. Alapok | Szerver, domain, alagút, adatbázis, mentés, API-kulcsok | 1 hét |
| 1. MVP | Belépés passkey-jel, chat, projektek, multi-modell router, kvóták, Artifactok Drive-on, megosztás | 4–6 hét |
| 2. Tudás és agentek | RAG, szemantikus cache, keresés, agent-szerkesztő, ütemező, Telegram/e-mail értesítés | 4–6 hét |
| 3. Mini-appok | App-generálás, sandbox, adattár, PWA | 3–4 hét |

**Következő lépések**

- [x] Válaszok az alapkérdésekre (létszám, admin, hosztolás, nyelv, keret, admin-láthatóság).
- [ ] Válasz a maradék nyitott kérdésekre (előfizetési csomagok, agent-fiókok, több család, domain).
- [ ] Döntés az alapról: javaslat a LibreChat fork + külön Házi gateway (lásd Architektúra › Kiindulási alap).
- [ ] GCP-projekt, API-kulcsok létrehozása mindhárom szolgáltatónál, költségkorlát a szolgáltatói konzolokon is.
- [ ] Az MVP elindítása ebben a repóban.
