<p align="center">
  <img src="docs/assets/kantier-icon.svg" alt="KANTIER Logo" width="88" height="88" />
</p>

<h1 align="center">KANTIER</h1>

<p align="center">
  Applicazione desktop open source <strong>CAD/BIM 2D &amp; 3D</strong> per la progettazione di planimetrie multi-piano, studio degli arredi, modellazione impianti (MEP) e computo metrico preliminare.
</p>

Funziona **100% offline** sia nel browser in locale sia come applicazione desktop nativa Windows con **Tauri v2** (con supporto agli aggiornamenti automatici firmati via GitHub Releases).

---

## Funzionalità principali
- **Editor 2D CAD (Konva):** disegno murature e aperture con snap magnetico, calibrazione scala da immagini/PDF locali, gestione multi-piano e viste in split 2D/3D.
- **Motore 3D (Three.js / React Three Fiber):** estrusione muri con forature per porte e finestre, solai, modalità Raggi X per ispezione impianti e posizionamento arredi parametrici o modelli `.glb`/`.gltf` locali.
- **Impianti MEP e Verifiche Preliminari:** nodi e tracciati elettrici, dati/TV, idraulici, riscaldamento e gas con controlli preliminari (CEI 64-8, UNI 7129, DM 05/07/1975) e rilevamento interferenze.
- **Computo Metrico (BOM) ed Export:** stima superfici, metri lineari, listino prezzi personalizzabile, export CSV, pianta 2D PNG, prospetti parete quotati e salvataggio/caricamento file `.kantier.json`.
- **Progetto dimostrativo incluso:** al primo avvio carica automaticamente `public/demo-bilocale.kantier.json` per esplorare subito l'editor.

---

## Stack tecnologico
- **Desktop:** [Tauri v2](https://v2.tauri.app/) (Rust, `plugin-fs`, `plugin-dialog`, `plugin-updater`, `plugin-process`)
- **Frontend:** React 18, TypeScript (`strict`), Vite 6, Tailwind CSS
- **Grafica 2D / 3D:** Konva (`react-konva`), Three.js (`@react-three/fiber`, `@react-three/drei`)
- **Stato e Persistenza:** Zustand 5 + Zundo (undo/redo), `localStorage` e IndexedDB

---

## Avvio in locale

Requisiti: **Node.js 20+** e **npm** (per la build desktop servono anche [Rust](https://rustup.rs/) e Visual Studio C++ Build Tools su Windows).

```powershell
# 1. Installa le dipendenze
npm install

# 2. Avvia in modalità web locale (http://localhost:1420)
npm run dev

# 3. Oppure avvia come app desktop nativa Tauri v2
npm run tauri dev
```

### Controlli di qualità e build
```powershell
npm run typecheck     # npx tsc --noEmit
npm run build         # build produzione frontend
npm run tauri build   # genera installer Windows (.msi / .exe)
```

---

## Avvertenza tecnica
Le verifiche normative e il computo metrico generati da KANTIER hanno finalità di **supporto preliminare alla progettazione** e non sostituiscono calcoli esecutivi, pratiche edilizie né certificazioni di professionisti e installatori abilitati.

## Licenza
Rilasciato sotto licenza [MIT](LICENSE).
