# Home AI – családi AI platform

Privát, csak meghívott családtagok által elérhető, claude.ai-hoz hasonló AI felület: projektek, közös chat, több modell (Claude, Gemini, OpenAI) automatikus választással, saját tudásbázis és szemantikus cache, agentek, mini-appok, Artifactok Google Drive-on, admin által kezelt token-kvóták.

## Dokumentáció

- [Előkészítés](docs/elokeszites.md): GCP-projekt, domain, Claude- és Gemini-kulcs beszerzése.
- [Telepítés](docs/telepites.md): helyi próba, GCP, Cloudflare Tunnel, tagok, admin oldal, mentés.
- [CI/CD](docs/ci-cd.md): tesztek, image-build és automatikus telepítés költség nélkül.
- [Mérföldkövek](docs/merfoldkovek.md): mi van kész, mi jön.
- [Rendszerspecifikáció](docs/specifikacio.md): célok, jogosultságok, kvóták, funkciólista, képernyőtervek, storyboard, architektúra, költség.
- Élő, szerkeszthető változat: [Claude Docs](https://claude.ai/artifact/9D6yR1HTPPNLN59hvJwBok).

## Felépítés

| Mappa | Tartalom |
| --- | --- |
| `docker-compose.yml`, `.env.example` | A teljes rendszer egy gépen |
| `librechat/` | LibreChat konfiguráció (v0.8.9) és a Home AI saját módosításai a felületen (patchek, saját image) |
| `gateway/` | Home AI gateway: Auto modellválasztás, tartalék szolgáltató, keretek, használati napló, admin oldal |
| `scripts/` | Titkok, első admin, meghívó, mentés, GCP-gép |
| `deploy/` | Adatbázis-inicializálás |

## Állapot

1. mérföldkő: működő alap, helyben kipróbálva, GCP-re még nincs telepítve. Részletek: [docs/merfoldkovek.md](docs/merfoldkovek.md).
