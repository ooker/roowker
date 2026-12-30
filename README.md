# Roowker

**Roowker** is a local-first, dark-mode **Progressive Web App (PWA)** for Bluetooth **FTMS** rowing machines (built and tested with the **inSPORTline ZenRow 30**). It turns indoor rowing sessions into a live visual race against your own past performances and doubles as a full-screen real-time erg monitor—no account, cloud sync, or native app store install required.

🌐 **Live PWA:** https://ooker.github.io/roowker/

> [!IMPORTANT]
> **Do not pair your rowing machine in your phone's / OS Bluetooth settings.** Make sure it isn't connected to another fitness app (such as Kinomap or FitShow), then pair directly inside the browser using **Connect BLE** button.

---

## Screenshots

### 3-Dot Ghost Pacer (`Row` View)
![Roowker 3-Dot Ghost Pacer race screen](src/docs/screenshots/roowker__row-screen.png)

| Live Erg Monitor (`Monitor` View) | Workout Setup (`Row` Setup) |
| :---: | :---: |
| ![Roowker Live Erg Monitor dashboard](src/docs/screenshots/roowker__monitor-screen.png) | ![Roowker Workout Setup screen](src/docs/screenshots/roowker__setup-screen.png) |

---

## Features

### 🏁 3-Dot Ghost Pacer (`Row` Tab)
* **Race your real pace curves:** Compares **You** (cyan) in real time against your **Personal Best / PR** (gold) and **Historical Average** or **Last Session** (amber) for the exact same workout target and magnetic resistance level (`1–32`).
* **Zoomed relative lane + slim progress line:** Keeps small meter leads (`+5m` / `-8m`) clearly visible at any distance, with large high-contrast PR & Average gap banners above the track and a sleek course progress hairline integrated along the bottom edge.
* **First-run fallback:** When no history exists for a target + resistance level yet, set a manual target `/500m` split to race against until your first completed row unlocks the PR ghost.
* **Pull-to-Start armed mode:** Tap **Ready**, strap into the footplates, and grab the handle—the clock and ghosts launch automatically on your first stroke.
* **Tappable Distance & Time cards:** Tap **Distance** or **Time** before or during a workout to toggle between **Covered / Elapsed** and **Remaining / Estimated Finish** (preferences saved automatically).
* **Toggleable audio cues:** Subtle Web Audio chimes when overtaking Average, taking the lead over PR, crossing each `500m` split, and entering the final push.
* **Post-row summary:** Celebratory **NEW PR!** banner plus a `500m` split-by-split comparison against your previous record.

### 📊 Live Erg Monitor (`Monitor` Tab)
* **All metrics at once—no cycling LCD:** Shows every incoming FTMS metric simultaneously on one screen, with **Pace (`/500m`)**, **Time Rowed**, and **Calories (`kcal` + `kcal/hr`)** emphasized across the top.
* **Full live telemetry grid:** Distance, Speed (`km/h`), Power (`W`), Stroke Rate (`spm`), Total Strokes + `m/stroke`, interactive `- / +` Resistance control, plus Heart Rate and MET tiles automatically shown when transmitted by the rower.
* **Optional Save to History:** Reset the local trip counters anytime with **Reset Trip**, or tap **Save to History** to log a casual monitor session as a `Free Row` (complete with pace chart and `500m` splits).

### ⚙️ Hardware, Controls & Persistence
* **Direct Web Bluetooth FTMS (`0x1826`):** Reads `0x2AD1` Rower Data (including split-packet merging and delta-based distance/stroke tracking), reads `0x2AD6` Supported Resistance Range & `0x2ACC` Features, and sets resistance levels directly on the machine via `0x2AD9` Fitness Machine Control Point.
* **Customizable favorite presets:** Comes with starter presets (`500m`, `1000m`, `1500m`, `2000m`, `3000m`, `15 min`, and pinned `Free Row`), with an **Edit** mode to remove presets and **+ Custom** to save your own distance or time favorites.
* **Landscape Fullscreen & Wake Lock:** 1-tap **Landscape** fullscreen toggle in the header (plus an optional auto-switch toggle when starting a row), and automatic Screen Wake Lock so your phone screen never dims mid-session.
* **100% local History & JSON Backup (`History` Tab):** Full 1Hz session logs stored locally in IndexedDB (`Dexie.js`), PR leaderboard grouped by preset & resistance, expandable SVG pace curves and `500m` split tables, and **Export / Import JSON** backup.
* **Built-in Simulator & BLE Packet Inspector:** Test the entire app on desktop without a rower using **Simulator Mode**, or open the top-right **Bug** icon to inspect live raw `0x2AD1` hex packets and `0x2AD9` Control Point TX/RX logs.

---

## Compatibility & Requirements

* **Supported Browsers:** Chrome or Edge on **Android** and **Desktop** (Web Bluetooth requires **HTTPS** or `localhost`).
  * *Note:* iOS Safari does not natively support Web Bluetooth (on iOS, a Web Bluetooth browser such as Bluefy is required).
* **Supported Rowers:** Any Bluetooth Low Energy rowing machine implementing the standard **FTMS (`0x1826`)** Rower Data (`0x2AD1`) service. Built and tested on the **inSPORTline ZenRow 30**.
* **Important Bluetooth Pairing Tip:** Do **not** pair the rowing machine in Android's system Bluetooth settings, and make sure no other fitness app (such as Kinomap or FitShow) is currently connected to it. Pair directly inside Roowker using **Connect BLE**.

---

## How to Use

### 1. Install on Your Phone (Optional, Recommended)
1. Open https://ooker.github.io/roowker/ in **Android Chrome**.
2. Tap Chrome's menu (**⋮**) → **Install app** / **Add to Home screen** for a standalone app experience and offline caching.

### 2. Race Against Your Ghosts (`Row` Tab)
1. Wake up your rowing machine and tap **Connect BLE** (or tap **Simulator** to try it without hardware).
2. Pick a **Workout Target** preset (or tap **+ Custom** to save your own favorite, or **Edit** to remove presets you don't use).
3. Choose your **ZenRow Resistance Level (`1–32`)**—Roowker sends it directly to the rower.
4. *(Optional)* Tap **Landscape** in the top bar (or enable **Auto-switch to fullscreen landscape**).
5. Tap **Ready — Pull to Start**, strap in, and take your first stroke to launch the race.
6. Tap the **Distance** or **Time** tiles anytime to switch between elapsed/covered and remaining/estimated views.

### 3. Use as a Full-Screen Erg Dashboard (`Monitor` Tab)
1. Switch to the **Monitor** tab and connect your rower (if not already connected).
2. Start pulling—the trip timer, distance, pace, speed, strokes, power, and calories update live on one screen without cycling.
3. Use **Reset Trip** to zero your counters or **Save to History** to keep the session.

### 4. Back Up Your History (`History` Tab)
All workout history lives in your browser's local IndexedDB storage. Use **Export JSON** periodically to save a backup file, and **Import JSON** to restore or move your data to another device (duplicates are skipped automatically).

---

## Local Development

```bash
# Install dependencies
npm install

# Start dev server (with HMR)
npm run dev

# Run unit tests (FTMS parser & ghost curve engine)
npm test

# Type-check and build production PWA into ./dist
npm run build
```

### Deploying to GitHub Pages
This repository includes [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which automatically runs tests, builds `./dist`, and deploys to GitHub Pages on every push to `main`. In your fork/repo, set **Settings → Pages → Source** to **GitHub Actions**.

---

## Tech Stack

* **Frontend:** Vue 3 (`<script setup lang="ts">`), TypeScript, Vite, Tailwind CSS
* **State & Storage:** Pinia, Dexie.js (IndexedDB)
* **PWA & Browser APIs:** `vite-plugin-pwa`, Web Bluetooth API (FTMS), Screen Wake Lock API, Fullscreen & Screen Orientation APIs, Web Audio API
* **Testing:** Vitest
