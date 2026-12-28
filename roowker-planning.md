# Roowker (ZenRow 30 — 3-Dot Ghost Pacer PWA) — Development Plan
> **Context for AI IDE (Antigravity):** Build a progressive web application (PWA) using **Vue 3 (Composition API + `<script setup>`)**, **TypeScript**, and **Vite** that connects to an **inSPORTline ZenRow 30** magnetic rowing machine via the **Web Bluetooth API (FTMS)**. The core feature is a real-time, glanceable 3-dot visual race track comparing the user's live row against their historical **Personal Best (PR)** and **Average** (or **Last Session**) for a chosen target distance/time and magnetic resistance level.

---

## 1. Tech Stack & Architecture
* **Framework:** Vue 3 (`<script setup lang="ts">`), Vite, TypeScript
* **Styling:** Tailwind CSS (mobile-first, high-contrast dark mode for gym/indoor visibility; responsive **portrait + landscape** layouts for mounting a phone horizontally on the ZenRow 30 holder)
* **State & Persistence:** Pinia + **IndexedDB** (via `Dexie.js`) to store full 1Hz stroke-by-stroke session logs locally so ghost boats replay true pace curves rather than flat averages
* **PWA Support:** `vite-plugin-pwa` (standalone home-screen installation on Android Chrome, offline caching, and **Screen Wake Lock API** with automatic re-acquisition on `visibilitychange` while a workout is active)
* **Audio Feedback:** Browser-native **Web Audio API** (zero external audio dependencies) for lightweight, toggleable race cues
* **Hardware Interface:** Browser-native `navigator.bluetooth` (Web Bluetooth GATT)
* **Deployment / Testing Note:** Web Bluetooth requires a secure context (`localhost` or **HTTPS**). For live Android testing next to the rower, deploy early to an HTTPS host (e.g., GitHub Pages, Cloudflare Pages, or Tailscale HTTPS). 
   * Github Pages needs to be enabled manually before first push in the repo settings.

---

## 2. Bluetooth FTMS Integration (`src/composables/useFtmsRower.ts`)
The inSPORTline ZenRow 30 uses the standard Bluetooth Low Energy **Fitness Machine Service (FTMS)** protocol. *(Note: Device must NOT be paired in Android OS system Bluetooth settings; pairing happens directly in the browser).*

### GATT Specifications
* **Primary Service UUID:** `0x1826` (`00001826-0000-1000-8000-00805f9b34fb`)
* **Rower Data Characteristic UUID:** `0x2AD1` (`00002ad1-0000-1000-8000-00805f9b34fb`) — Subscribe via `startNotifications()`
* **Supported Resistance Level Range UUID:** `0x2AD6` (`00002ad6-0000-1000-8000-00805f9b34fb`) — Optional read on connect to detect OEM min/max/increment scaling (e.g., `1–32` raw vs. `0.1` resolution)
* **Fitness Machine Control Point UUID:** `0x2AD9` (`00002ad9-0000-1000-8000-00805f9b34fb`) — Optional write characteristic for requesting control (`OpCode 0x00`) and setting resistance level (`OpCode 0x04`)

### `0x2AD1` Rower Data Byte-Parser Logic (`src/utils/ftmsParser.ts`)
The `DataView` payload starts with a **16-bit little-endian Flags field** (bytes `0..1`). Fields appear sequentially only if their corresponding flag bit is active:

* **Bit 0 (`0x0001` — More Data):** `0` = Stroke Rate (`uint8`, `0.5` spm resolution) and Stroke Count (`uint16`) are present immediately at bytes `2..4`. `1` = split/continuation packet (those two fields are omitted in this notification).
* **Bit 1 (`0x0002`):** Average Stroke Rate (`uint8`, `0.5` spm resolution) present.
* **Bit 2 (`0x0004`):** Total Distance (`uint24`, 3 bytes little-endian, in meters) present.
* **Bit 3 (`0x0008`):** Instantaneous Pace (`uint16`, seconds per 500m) present.
* **Bit 4 (`0x0010`):** Average Pace (`uint16`, seconds per 500m) present.
* **Bit 5 (`0x0020`):** Instantaneous Power (`sint16`, watts) present.
* **Bit 6 (`0x0040`):** Average Power (`sint16`, watts) present.
* **Bit 7 (`0x0080`):** Resistance Level (`sint16`) present.
* **Bit 8 (`0x0100`):** Expended Energy (`uint16` total, `uint16`/hr, `uint8`/min) present.
* **Bit 9 (`0x0200`):** Heart Rate (`uint8`, bpm) present.
* **Bit 10 (`0x0400`):** Metabolic Equivalent (`uint8`) present.
* **Bit 11 (`0x0800`):** Elapsed Time (`uint16`, seconds) present.
* **Bit 12 (`0x1000`):** Remaining Time (`uint16`, seconds) present.

### Real-World FTMS Safeguards & Dev Tooling
1. **Partial Packet Merging:** Because FTMS rowers frequently split telemetry across consecutive notifications (`More Data = 1`), merge parsed fields into a persistent live telemetry state rather than overwriting absent fields with `0`.
2. **Delta-Based Session Tracking:** Capture baseline `startDistance`, `startStrokes`, and `startElapsedSec` when a workout starts (`sessionDist = rawDist - startDist`). If the rower's internal counter resets mid-session (`rawDist < lastRawDist`), preserve accumulated progress and continue summing deltas cleanly.
3. **BLE Raw Packet Inspector (Debug Drawer):** Include a toggleable debug drawer displaying live raw hex payloads, active flag bits, `0x2AD6` range values, and parsed fields so actual ZenRow 30 firmware quirks can be verified immediately on Day 1.
4. **Mock Rower Simulator Mode:** Built into `useFtmsRower.ts`, emitting realistic `0x2AD1` byte arrays (including optional split-packet mode) at ~1Hz (`24–30 spm`, `1:50–2:15 /500m` pace) so the UI and 3-dot race engine can be developed and tested on desktop without hardware connected.

---

## 3. Data Model & IndexedDB Schema (`src/db/database.ts`)
Because the ZenRow 30 has **32 manual/app-controlled magnetic resistance levels**, personal records and ghost comparisons are scoped to matching workout targets and resistance settings.

```ts
export interface TelemetryPoint {
  elapsedSec: number;
  distanceMeters: number;
  paceSec500m: number;
  strokeRate: number;
  strokeCount: number;
  watts: number;
  resistanceLevel: number;
  heartRate?: number;
}

export interface WorkoutSession {
  id?: number;
  date: string;                 // ISO timestamp
  targetType: 'distance' | 'time' | 'free';
  targetValue: number;          // e.g., 2000 (meters) or 900 (seconds)
  resistanceLevel: number;      // 1–32 (initial/predominant level)
  resistanceChanged: boolean;   // true if resistance changed mid-row
  completed: boolean;           // only completed rows count toward PR / Average ghosts
  totalDistanceMeters: number;
  totalTimeSec: number;
  totalStrokes: number;
  avgPaceSec500m: number;
  avgWatts: number;
  avgStrokeRate: number;
  avgHeartRate?: number;
  telemetry: TelemetryPoint[];  // 1Hz time-series for accurate ghost replay
}
```

### Ghost Qualification Rules
* Only sessions with `completed === true`, matching `targetType`, `targetValue`, and `resistanceLevel` (and `resistanceChanged === false` by default) are used to compute **PR** and **Historical Average** ghosts.
* Abandoned or partial sessions can still be saved to history (`completed: false`) without corrupting PRs or averages.

---

## 4. Core Feature: 3-Dot Visual Ghost Pacer (`src/components/GhostTrack.vue`)
A two-part SVG/Canvas race visual designed to stay readable and exciting on a phone screen at any distance (from `500m` sprints to `5000m` rows):

### Visual Layout (Two-Part Track)
1. **Zoomed Relative Gap Lane (Primary Focus):** Centered on **You** (or dynamically fitted to the pack with a minimum window such as `±50m`), so a `+5m` lead or `-8m` deficit against your PR is always clearly visible instead of all 3 dots overlapping on long rows.
2. **Full-Course Overview Bar (Secondary Strip):** A slim `0% → 100%` progress bar underneath showing overall course completion:
   * **Distance Mode:** Fixed `0m → targetDistance`.
   * **Time-Trial Mode:** Anchored to elapsed time (`0 → targetTime`) on the overview bar (or dynamically scaled to `max(prDist, avgDist, currentDist) * 1.05`) while the zoomed lane shows exact meter gaps against ghosts at `currentElapsedSec`.
3. **60fps Smooth Animation:** Interpolate dot positions with `requestAnimationFrame` between 1Hz BLE updates so motion feels fluid rather than ticking once per second.

### The 3 Dots
1. **Dot 1 — You Now (Bright Cyan/Emerald, largest):** Shows live split (`mm:ss / 500m`), stroke rate (`spm`), and exact delta (`+12m` / `-8m` and `±sec`) relative to PR and secondary ghost.
2. **Dot 2 — Personal Best / PR (Gold):** Queries IndexedDB for the fastest completed session (distance mode) or furthest completed session (time mode) matching `targetType`, `targetValue`, and `resistanceLevel`, interpolating its `telemetry` array at `currentElapsedSec`.
3. **Dot 3 — Historical Average or Last Session (Amber/White, user-selectable):**
   * **Historical Average (Distance Mode):** Computed **by distance** — average `elapsedSec` across all qualifying sessions at fixed distance checkpoints (e.g., every `10m` from `0` to `targetValue`), then inverted back to `distance(t)`. This prevents faster sessions from distorting the tail and guarantees the Average dot finishes at your true mean finish time.
   * **Historical Average (Time Mode):** Average `distanceMeters` across qualifying sessions at each `1s` checkpoint (`0..targetValue`).
   * **Last Session Option:** Allow swapping Dot 3 to your most recent qualifying row (helpful on recovery days or when returning from a break).
4. **First-Run Fallback:** If no qualifying sessions exist for a given preset + resistance combination, let the user set a manual **Target 500m Split** for the pacing dot and hide the PR dot until 1 completed workout is logged.

---

## 5. Rowing UX & Light Gamification
* **Armed / "Pull to Start" Mode:** After tapping **Ready**, the app enters an armed state and automatically starts the workout clock on the first detected stroke (`strokeRate > 0` or distance delta) so you can strap in and grab the handle comfortably. Includes manual Start/Pause/Resume controls as fallback.
* **Portrait & Landscape Active Screen:** Adapts automatically when mounted horizontally on the ZenRow 30 device holder — wide 3-dot race track across the top, large high-contrast metric tiles across the bottom.
* **Toggleable Audio Cues (Web Audio API):** Subtle, glance-free chimes (with a quick mute toggle on the active screen) for:
  * Overtaking **Average / Last Session**
  * Taking the lead over **PR**
  * Crossing each **500m split**
  * Entering the **final 250m** (or final 60s in time mode)
* **Post-Row Summary & Split Breakdown:** Celebratory **NEW PR!** banner when beaten, plus a 500m split-by-split comparison table against your previous PR and Average.

---

## 6. Step-by-Step Implementation Roadmap
### Phase 1: Project Scaffold, PWA & Wake Lock
1. Initialize Vite + Vue 3 + TypeScript + Tailwind CSS.
2. Install `dexie`, `pinia`, `lucide-vue-next`, and `vite-plugin-pwa`.
3. Configure `vite.config.ts` with `VitePWA` manifest (`display: 'standalone'`, `orientation: 'any'`, dark theme color) and app icons.
4. Implement `useWakeLock` using `navigator.wakeLock.request('screen')` with automatic re-acquisition on `visibilitychange`.
5. Set up an HTTPS deploy target (e.g., GitHub Pages or Cloudflare Pages workflow) so Android Chrome Web Bluetooth can be tested early.

### Phase 2: FTMS Parser, Debug Inspector & Hardware Simulator
1. Build `src/utils/ftmsParser.ts` with unit tests covering all `0x2AD1` flag combinations, split packets (`More Data = 1`), and `0x2AD6` resistance range parsing.
2. Build `src/composables/useFtmsRower.ts` handling:
   * `navigator.bluetooth.requestDevice({ filters: [{ services: [0x1826] }] })`
   * Split-packet state merging and delta-based session distance/time tracking with reset resilience
   * Auto-reconnect / disconnect error handling
   * Optional `readResistanceRange()` (`0x2AD6`) and `setResistance(level)` (`0x2AD9`)
   * Toggleable **Simulator Mode** emitting realistic `0x2AD1` telemetry
3. Build a toggleable **BLE Raw Packet Inspector** drawer to verify real ZenRow 30 packets on Day 1.

### Phase 3: Ghost Engine, Workout Setup & Live 3-Dot Race UI
1. Build the Dexie database (`src/db/database.ts`) and ghost curve utilities (PR interpolation, distance-indexed Historical Average curve, Last Session loader, manual target split fallback).
2. **Pre-Row Setup Screen:**
   * Select workout preset (`500m`, `1000m`, `1500m`, `2000m`, `3000m`, `15 min`, `30 min`, or `Custom`).
   * Select **ZenRow Resistance Level (`1–32`)** (auto-synced if FTMS reports it, or manual selector).
   * Choose Dot 3 ghost (**Historical Average** vs. **Last Session**) and preview loaded PR / Average stats.
3. **Active Row Screen (`GhostTrack.vue` + Metrics + Audio):**
   * **Armed / Pull to Start** workflow + Pause/Finish controls.
   * Two-part 3-dot visual track (zoomed relative gap lane + full-course overview bar) with 60fps interpolation.
   * Responsive portrait & landscape high-contrast metric cards: `Current Pace (/500m)`, `Distance`, `Time`, `Stroke Rate (SPM)`, `Watts` (plus `HR` if present).
   * Toggleable Web Audio API split/overtake cues.
   * Automatic finish trigger when `distance >= targetValue` (or `time >= targetValue`), saving `completed: true` to IndexedDB and showing the post-row summary with 500m splits and NEW PR celebration.

### Phase 4: History, PR Table & Data Backup
1. **History View:** Filter past sessions by preset and resistance level; view PR leaderboard by resistance, 500m split comparisons, and pace charts (with completed vs. partial session badges).
2. **JSON Export / Import:** Backup and restore IndexedDB sessions as a `.json` file (with schema validation and duplicate protection) so workout history is never lost if browser storage is cleared.

---





## 28.12.2026 Update

Everything works quite well so far. I have made some notes while using the app that consider some UI and UX changes.

### Rowing screen

- There are numbers that show distance to PR and Average in meters above the main 3-dot race track. Right now they are quite small and not very visible. They should be larger and more prominent. 
- The narrow bar below the main 3-dot view has dots too, but I almost never look at them. We may loose the dots from this bar and make it even narrower. Let it just show the overall progress. Also I think we don't need the label 'Course progress' and the extra remainint distance above it. This narrow bar could be visually part of a main 3-dot view, just a narrow colored line that grows while rowing. So we have more room for distance difference numbers in previous point.
- Main distance and time areas. Right now it shows how many time is gone and how many meters covered. Below them is very small how many is left. But it is so small that i hardly see it. I thought it would be neat to make the numbers toggeable - if I tap them the time or distance toggle between how much is gone vs how much is still left. I can do this before I start workout or even during it.

### Main/setup screen

- Workout targets. I thought maybe not to provide targets by ourselves, but let user mark their custom targets as favourites and then those appear in the main race setup screen? The Free Row can be there by default. Or maybe people need some presets there as tips when starting first time? Anyway, even if the presets are there, people should be able to remove them and add their own preferred presets.

---

v261228-001