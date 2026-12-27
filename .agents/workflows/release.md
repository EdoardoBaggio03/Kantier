# Procedura Standard di Rilascio — KANTIER

Usa questo workflow ogni volta che l'utente chiede di rilasciare una nuova versione (es. *"rilascia la vX.Y.Z"*, *"rilascia una patch/minor"*).

## Regole non negoziabili
- **NON modificare MAI** `"identifier": "it.kantier.app"` in `src-tauri/tauri.conf.json`.
- **NON lanciare MAI** `npm run tauri build` in locale durante una release: la compilazione e la firma degli installer sono affidate a GitHub Actions (`.github/workflows/release.yml`).
- **Verifica endpoint updater:** `src-tauri/tauri.conf.json` deve puntare esattamente a:
  `https://github.com/EdoardoBaggio03/Kantier/releases/latest/download/latest.json` (con la `K` maiuscola).
- **STOP immediato su violazione privacy:** se anche un solo file o stringa personale compare nei file modificati/nuovi/staged, **fermati prima di committare** e avvisa l'utente.

---

## Step di Rilascio (in ordine rigoroso)

### 1. Audit Privacy (obbligatorio prima di qualsiasi `git add` / `git commit`)
1. Controlla `git status --short -uall`: verifica che **nessun** percorso vietato sia presente:
   - `docs/foto-cantiere/`, `docs/progetti/`, `docs/_tmp/`, `scripts/pdf-import/`, `STATE.md`
   - `*.heic`, `*.HEIC`, `*.pdf`, `*.key`, `*.key.pub`, `.env*`
   - `public/*.kantier.json` diversi da `public/demo-*.kantier.json`
2. Scansiona tutti i file di testo nuovi/modificati (escludendo asset binari e lockfile) per verificare **0 occorrenze** di dati personali (nomi di progetti privati, indirizzi/località reali, percorsi assoluti di sistema o credenziali).

### 2. Allineamento Versione (`X.Y.Z`)
Aggiorna la versione su tutti i file di progetto in sincronia:
1. `npm version <X.Y.Z> --no-git-tag-version` (aggiorna `package.json` e `package-lock.json`).
2. `src-tauri/tauri.conf.json` → campo `"version": "<X.Y.Z>"`.
3. `src-tauri/Cargo.toml` → campo `version = "<X.Y.Z>"`.
4. Aggiorna `src-tauri/Cargo.lock` eseguendo `cargo check` (o `cargo update -w`) in `src-tauri/`.

### 3. Controlli Tecnici (0 errori)
Esegui in PowerShell (concatenando con `;`):
1. `npx tsc --noEmit` (TypeScript `strict`, 0 errori).
2. `npm run build` (build produzione Vite, 0 errori).
3. `Push-Location src-tauri; cargo check; Pop-Location` — **obbligatorio** quando sono cambiati file Rust, `tauri.conf.json`, `Cargo.toml`, capabilities, icone o bump di versione.

### 4. Commit e Push su `main`
1. Riesegui un ultimo `git status --short` e `git diff --cached --name-only` dopo `git add -A` per confermare la pulizia privacy sullo staging.
2. `git commit -m "Release v<X.Y.Z>: <riepilogo sintetico>"`
3. `git push origin main`

### 5. Tag e Avvio Release GitHub Actions
1. `git tag v<X.Y.Z>`
2. `git push origin v<X.Y.Z>`

### 6. Verifica Workflow GitHub Actions
Se il plugin GitHub (`gh`) è disponibile e autenticato, verifica che il workflow `release.yml` su `EdoardoBaggio03/Kantier` sia partito senza errori immediati:
```powershell
gh run list -R EdoardoBaggio03/Kantier --workflow release.yml --limit 3
```
Riporta all'utente lo stato del commit, del push, del tag e del run di GitHub Actions.
