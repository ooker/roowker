<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Bluetooth,
  BookmarkCheck,
  Check,
  Cpu,
  Flame,
  Gauge,
  Heart,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Sun,
  Timer,
  Zap,
} from 'lucide-vue-next'
import type { LiveTelemetry, TelemetryPoint } from '../types/workout'
import { saveWorkoutSession } from '../db/database'
import { useFtmsRower } from '../composables/useFtmsRower'
import { useWakeLock } from '../composables/useWakeLock'
import { useWorkoutStore } from '../stores/workoutStore'
import { formatDistance, formatDuration, formatPace } from '../utils/formatters'

const rower = useFtmsRower()
const store = useWorkoutStore()
const wakeLock = useWakeLock()

// Local trip state (delta-based so machine counter quirks never mess up the monitor)
const tripActive = ref(false)
const tripElapsedSec = ref(0)
const tripDistanceMeters = ref(0)
const tripStrokes = ref(0)
const tripMachineKcal = ref(0)
const tripEstimatedKcal = ref(0)
const tripInitialResistance = ref(store.resistanceLevel)
const tripResistanceChanged = ref(false)
const tripTelemetry = ref<TelemetryPoint[]>([])
const savedBanner = ref<string | null>(null)
const isSaving = ref(false)

let lastRawDist = 0
let lastRawStrokes = 0
let lastRawKcal: number | null = null
let tripStartPerfMs = 0
let lastPacketPerfMs = 0
let lastLoggedWholeSec = -1
let clockTimer: ReturnType<typeof setInterval> | null = null
let unsubscribeTelemetry: (() => void) | null = null

function snapshotBaselines() {
  const t = rower.telemetry.value
  lastRawDist = t.rawDistanceMeters
  lastRawStrokes = t.strokeCount
  lastRawKcal = t.totalEnergyKcal ?? null
}

function resetTrip() {
  tripActive.value = false
  tripElapsedSec.value = 0
  tripDistanceMeters.value = 0
  tripStrokes.value = 0
  tripMachineKcal.value = 0
  tripEstimatedKcal.value = 0
  tripInitialResistance.value = rower.telemetry.value.resistanceLevel ?? store.resistanceLevel
  tripResistanceChanged.value = false
  tripTelemetry.value = []
  lastLoggedWholeSec = -1
  tripStartPerfMs = 0
  lastPacketPerfMs = 0
  savedBanner.value = null
  snapshotBaselines()
}

function handleTelemetryPacket(t: LiveTelemetry) {
  const now = performance.now()

  // Auto-start trip timer on first detected motion
  if (!tripActive.value) {
    const moved =
      t.strokeRate > 0 ||
      t.rawDistanceMeters > lastRawDist ||
      t.strokeCount > lastRawStrokes
    if (!moved) {
      snapshotBaselines()
      return
    }
    tripActive.value = true
    tripStartPerfMs = now
    lastPacketPerfMs = now
    tripInitialResistance.value = t.resistanceLevel ?? store.resistanceLevel
    savedBanner.value = null
  }

  const dtSec = lastPacketPerfMs > 0 ? Math.min(5, Math.max(0, (now - lastPacketPerfMs) / 1000)) : 1
  lastPacketPerfMs = now

  // Delta distance with counter-reset protection
  const distDelta =
    t.rawDistanceMeters >= lastRawDist ? t.rawDistanceMeters - lastRawDist : t.rawDistanceMeters
  lastRawDist = t.rawDistanceMeters
  tripDistanceMeters.value += Math.max(0, distDelta)

  // Delta strokes with counter-reset protection
  const strokeDelta =
    t.strokeCount >= lastRawStrokes ? t.strokeCount - lastRawStrokes : t.strokeCount
  lastRawStrokes = t.strokeCount
  tripStrokes.value += Math.max(0, strokeDelta)

  // Delta machine calories (if FTMS Bit 8 reported)
  if (t.totalEnergyKcal !== undefined) {
    if (lastRawKcal !== null) {
      const kcalDelta =
        t.totalEnergyKcal >= lastRawKcal ? t.totalEnergyKcal - lastRawKcal : t.totalEnergyKcal
      tripMachineKcal.value += Math.max(0, kcalDelta)
    }
    lastRawKcal = t.totalEnergyKcal
  }

  // Always maintain Concept2 watts-based calorie estimate fallback: kcal/hr = watts * 4 + 300
  if (t.watts > 0 || t.strokeRate > 0) {
    const kcalPerHr = t.watts * 4 + 300
    tripEstimatedKcal.value += (kcalPerHr / 3600) * dtSec
  }

  tripElapsedSec.value = (now - tripStartPerfMs) / 1000

  // Record 1Hz sample for optional Save to History
  const wholeSec = Math.floor(tripElapsedSec.value)
  if (wholeSec > lastLoggedWholeSec) {
    lastLoggedWholeSec = wholeSec
    tripTelemetry.value.push({
      elapsedSec: Math.round(tripElapsedSec.value * 10) / 10,
      distanceMeters: Math.round(tripDistanceMeters.value * 10) / 10,
      paceSec500m: t.instantPaceSec500m || tripAvgPaceSec.value,
      strokeRate: t.strokeRate,
      strokeCount: tripStrokes.value,
      watts: t.watts,
      resistanceLevel: t.resistanceLevel ?? store.resistanceLevel,
      ...(t.heartRate ? { heartRate: t.heartRate } : {}),
    })
  }
}

onMounted(() => {
  void wakeLock.requestWakeLock()
  snapshotBaselines()
  unsubscribeTelemetry = rower.onTelemetry(handleTelemetryPacket)
  clockTimer = setInterval(() => {
    if (tripActive.value && tripStartPerfMs > 0) {
      tripElapsedSec.value = (performance.now() - tripStartPerfMs) / 1000
    }
  }, 250)
})

onBeforeUnmount(() => {
  if (unsubscribeTelemetry) {
    unsubscribeTelemetry()
    unsubscribeTelemetry = null
  }
  if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = null
  }
  void wakeLock.releaseWakeLock()
})

// Computed live & derived metrics
const tripAvgPaceSec = computed(() => {
  if (tripDistanceMeters.value < 5 || tripElapsedSec.value < 1) {
    return rower.telemetry.value.avgPaceSec500m || 0
  }
  return (tripElapsedSec.value / tripDistanceMeters.value) * 500
})

const instantSpeedKmh = computed(() => {
  const pace = rower.telemetry.value.instantPaceSec500m
  if (!pace || pace <= 0 || pace >= 3600) return 0
  return 1800 / pace
})

const avgSpeedKmh = computed(() => {
  const pace = tripAvgPaceSec.value
  if (!pace || pace <= 0 || pace >= 3600) return 0
  return 1800 / pace
})

const metersPerStroke = computed(() => {
  if (tripStrokes.value >= 3 && tripDistanceMeters.value > 0) {
    return tripDistanceMeters.value / tripStrokes.value
  }
  // Fallback instantaneous m/stroke from speed & spm
  const pace = rower.telemetry.value.instantPaceSec500m
  const spm = rower.telemetry.value.strokeRate
  if (pace > 0 && spm > 0) {
    const speedMps = 500 / pace
    return speedMps / (spm / 60)
  }
  return 0
})

const hasMachineKcal = computed(() => rower.telemetry.value.totalEnergyKcal !== undefined)

const displayKcal = computed(() =>
  hasMachineKcal.value ? Math.round(tripMachineKcal.value) : Math.round(tripEstimatedKcal.value),
)

const displayKcalPerHr = computed(() => {
  if (rower.telemetry.value.energyPerHourKcal !== undefined) {
    return rower.telemetry.value.energyPerHourKcal
  }
  if (rower.telemetry.value.watts > 0) {
    return Math.round(rower.telemetry.value.watts * 4 + 300)
  }
  return 0
})

const currentResistanceDisplay = computed(
  () => rower.telemetry.value.resistanceLevel ?? store.resistanceLevel,
)

const canSaveToHistory = computed(
  () => tripActive.value && (tripElapsedSec.value >= 5 || tripDistanceMeters.value >= 10),
)

function adjustResistance(delta: number) {
  const next = Math.max(1, Math.min(32, store.resistanceLevel + delta))
  if (tripActive.value && tripElapsedSec.value > 8 && next !== tripInitialResistance.value) {
    tripResistanceChanged.value = true
  }
  store.setResistanceLevel(next, true)
}

async function handleConnectBluetooth() {
  const ok = await rower.connectBluetooth()
  if (ok && rower.canWriteResistance.value) {
    void rower.setResistance(store.resistanceLevel, { sendStart: true })
  }
}

async function handleSaveToHistory() {
  if (!canSaveToHistory.value || isSaving.value) return
  isSaving.value = true
  try {
    const points = tripTelemetry.value.map((p) => ({ ...p }))
    const avgWatts =
      points.length > 0
        ? Math.round(points.reduce((a, p) => a + p.watts, 0) / points.length)
        : rower.telemetry.value.avgWatts
    const activeSpm = points.filter((p) => p.strokeRate > 0)
    const avgStrokeRate =
      activeSpm.length > 0
        ? Math.round((activeSpm.reduce((a, p) => a + p.strokeRate, 0) / activeSpm.length) * 10) / 10
        : rower.telemetry.value.avgStrokeRate
    const hrPts = points.filter((p) => p.heartRate && p.heartRate > 0)
    const avgHeartRate =
      hrPts.length > 0
        ? Math.round(hrPts.reduce((a, p) => a + (p.heartRate ?? 0), 0) / hrPts.length)
        : undefined

    const finalDist = Math.round(tripDistanceMeters.value * 10) / 10
    const finalTime = Math.round(tripElapsedSec.value * 10) / 10

    await saveWorkoutSession({
      date: new Date().toISOString(),
      targetType: 'free',
      targetValue: 0,
      resistanceLevel: tripInitialResistance.value,
      resistanceChanged: tripResistanceChanged.value,
      completed: true,
      totalDistanceMeters: finalDist,
      totalTimeSec: finalTime,
      totalStrokes: tripStrokes.value,
      avgPaceSec500m: finalDist > 0 ? Math.round((finalTime / finalDist) * 500) : 0,
      avgWatts,
      avgStrokeRate,
      ...(avgHeartRate !== undefined ? { avgHeartRate } : {}),
      telemetry: points,
    })

    await store.refreshAllSessions()
    savedBanner.value = `Saved ${formatDistance(finalDist)} (${formatDuration(finalTime)}) to History!`
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-2.5 pb-6 landscape:space-y-2 landscape:pb-3">
    <!-- Top Compact Control Strip -->
    <div
      class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-900/80 px-3 py-2 text-xs"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="inline-flex items-center gap-1.5 font-semibold text-white">
          <Gauge class="h-4 w-4 text-cyan-400" />
          Live Erg Monitor
        </span>

        <span
          v-if="!rower.isConnected.value"
          class="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400"
        >
          Offline
        </span>
        <span
          v-else-if="tripActive"
          class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
        >
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          Rowing
        </span>
        <span
          v-else
          class="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-300"
        >
          Pull to start trip
        </span>

        <span
          v-if="wakeLock.isActive.value"
          class="hidden items-center gap-1 text-[11px] text-emerald-400 sm:inline-flex"
        >
          <Sun class="h-3.5 w-3.5" />
          Awake
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="!rower.isConnected.value">
          <button
            class="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-2.5 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400 active:scale-95"
            @click="handleConnectBluetooth"
          >
            <Bluetooth class="h-3.5 w-3.5" />
            Connect BLE
          </button>
          <button
            class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700 active:scale-95"
            @click="rower.startSimulator(store.resistanceLevel)"
          >
            <Cpu class="h-3.5 w-3.5 text-cyan-400" />
            Simulator
          </button>
        </template>

        <button
          class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700 active:scale-95"
          title="Reset trip counters"
          @click="resetTrip"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          Reset Trip
        </button>

        <button
          :disabled="!canSaveToHistory || isSaving"
          class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold transition active:scale-95"
          :class="
            canSaveToHistory
              ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/30'
              : 'border border-slate-800 bg-slate-900 text-slate-600 cursor-not-allowed'
          "
          @click="handleSaveToHistory"
        >
          <Save class="h-3.5 w-3.5" />
          {{ isSaving ? 'Saving...' : 'Save to History' }}
        </button>
      </div>
    </div>

    <!-- Saved Confirmation Banner -->
    <div
      v-if="savedBanner"
      class="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-200"
    >
      <span class="inline-flex items-center gap-1.5">
        <BookmarkCheck class="h-4 w-4 text-emerald-400" />
        {{ savedBanner }}
      </span>
      <button
        class="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-0.5 text-[11px] hover:bg-emerald-500/30"
        @click="savedBanner = null"
      >
        <Check class="h-3 w-3" />
        OK
      </button>
    </div>

    <!-- EMPHASIZED HERO ROW: Pace / 500m · Time Rowed · Calories (kcal) -->
    <section class="grid grid-cols-1 gap-2.5 sm:grid-cols-3 landscape:grid-cols-3">
      <!-- Hero 1: Pace / 500m -->
      <div
        class="flex flex-col justify-between rounded-2xl border border-cyan-500/40 bg-gradient-to-br from-cyan-950/40 to-slate-900/95 p-4 landscape:p-3 shadow-[0_0_24px_rgba(34,211,238,0.08)]"
      >
        <div class="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-cyan-400">
          <span>Pace / 500m</span>
          <Zap class="h-4 w-4 opacity-80" />
        </div>
        <div
          class="my-1 text-5xl font-black tracking-tight text-white tabular-nums landscape:text-4xl lg:landscape:text-5xl"
        >
          {{ formatPace(rower.telemetry.value.instantPaceSec500m) }}
        </div>
        <div class="flex items-center justify-between text-xs text-slate-400 tabular-nums">
          <span>Avg {{ formatPace(tripAvgPaceSec) }} / 500m</span>
          <span v-if="rower.telemetry.value.avgPaceSec500m > 0" class="text-slate-500">
            Machine {{ formatPace(rower.telemetry.value.avgPaceSec500m) }}
          </span>
        </div>
      </div>

      <!-- Hero 2: Time Rowed -->
      <div
        class="flex flex-col justify-between rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-emerald-950/35 to-slate-900/95 p-4 landscape:p-3"
      >
        <div class="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-emerald-400">
          <span>Time Rowed</span>
          <Timer class="h-4 w-4 opacity-80" />
        </div>
        <div
          class="my-1 text-5xl font-black tracking-tight text-white tabular-nums landscape:text-4xl lg:landscape:text-5xl"
        >
          {{ formatDuration(tripElapsedSec) }}
        </div>
        <div class="flex items-center justify-between text-xs text-slate-400 tabular-nums">
          <span>
            {{
              rower.telemetry.value.rawElapsedTimeSec > 0
                ? `Console ${formatDuration(rower.telemetry.value.rawElapsedTimeSec)}`
                : tripActive
                  ? 'Active trip timer'
                  : 'Waiting for stroke'
            }}
          </span>
          <span v-if="rower.telemetry.value.remainingTimeSec" class="text-slate-500">
            Rem {{ formatDuration(rower.telemetry.value.remainingTimeSec) }}
          </span>
        </div>
      </div>

      <!-- Hero 3: Calories (kcal) -->
      <div
        class="flex flex-col justify-between rounded-2xl border border-orange-500/35 bg-gradient-to-br from-orange-950/35 to-slate-900/95 p-4 landscape:p-3"
      >
        <div class="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-orange-400">
          <span>Calories</span>
          <Flame class="h-4 w-4 opacity-80" />
        </div>
        <div
          class="my-1 flex items-baseline gap-1.5 text-5xl font-black tracking-tight text-white tabular-nums landscape:text-4xl lg:landscape:text-5xl"
        >
          <span>{{ displayKcal }}</span>
          <span class="text-lg font-semibold text-orange-300/90">kcal</span>
        </div>
        <div class="flex items-center justify-between text-xs text-slate-400 tabular-nums">
          <span>{{ displayKcalPerHr > 0 ? `${displayKcalPerHr} kcal/hr` : '-- kcal/hr' }}</span>
          <span v-if="!hasMachineKcal" class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
            est. from W
          </span>
          <span v-else-if="rower.telemetry.value.energyPerMinuteKcal" class="text-slate-500">
            {{ rower.telemetry.value.energyPerMinuteKcal }} kcal/min
          </span>
        </div>
      </div>
    </section>

    <!-- ALL OTHER LIVE TELEMETRY (Simultaneous, No Cycling) -->
    <section class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 landscape:grid-cols-6">
      <!-- Distance -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Distance</div>
        <div class="mt-1 text-2xl font-extrabold text-white tabular-nums sm:text-3xl landscape:text-2xl">
          {{ formatDistance(tripDistanceMeters) }}
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          Total {{ formatDistance(rower.telemetry.value.rawDistanceMeters) }}
        </div>
      </div>

      <!-- Speed (km/h) -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Speed</div>
        <div class="mt-1 text-2xl font-extrabold text-sky-300 tabular-nums sm:text-3xl landscape:text-2xl">
          {{ instantSpeedKmh > 0 ? instantSpeedKmh.toFixed(1) : '0.0' }}
          <span class="text-xs font-medium text-slate-400">km/h</span>
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          Avg {{ avgSpeedKmh > 0 ? avgSpeedKmh.toFixed(1) : '0.0' }} km/h
        </div>
      </div>

      <!-- Power (Watts) -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Power</div>
        <div class="mt-1 text-2xl font-extrabold text-amber-300 tabular-nums sm:text-3xl landscape:text-2xl">
          {{ rower.telemetry.value.watts }}
          <span class="text-xs font-medium text-slate-400">W</span>
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          Avg {{ rower.telemetry.value.avgWatts }} W
        </div>
      </div>

      <!-- Stroke Rate -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stroke Rate</div>
        <div class="mt-1 text-2xl font-extrabold text-emerald-300 tabular-nums sm:text-3xl landscape:text-2xl">
          {{ rower.telemetry.value.strokeRate.toFixed(0) }}
          <span class="text-xs font-medium text-slate-400">spm</span>
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          Avg {{ rower.telemetry.value.avgStrokeRate.toFixed(0) }} spm
        </div>
      </div>

      <!-- Strokes & Meters/Stroke -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Strokes</div>
        <div class="mt-1 text-2xl font-extrabold text-white tabular-nums sm:text-3xl landscape:text-2xl">
          {{ tripStrokes }}
        </div>
        <div class="mt-0.5 text-[11px] text-slate-400 tabular-nums">
          {{ metersPerStroke > 0 ? `${metersPerStroke.toFixed(1)} m/stroke` : '-- m/stroke' }}
        </div>
      </div>

      <!-- Resistance Control Tile -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5 flex flex-col justify-between">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Resistance</div>
        <div class="mt-1 flex items-center justify-between gap-1 tabular-nums">
          <button
            class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 active:scale-95"
            title="Decrease resistance"
            @click="adjustResistance(-1)"
          >
            <Minus class="h-3.5 w-3.5" />
          </button>
          <span class="text-2xl font-extrabold text-cyan-300">
            {{ currentResistanceDisplay }}
          </span>
          <button
            class="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 active:scale-95"
            title="Increase resistance"
            @click="adjustResistance(1)"
          >
            <Plus class="h-3.5 w-3.5" />
          </button>
        </div>
        <div class="mt-0.5 text-center text-[10px] text-slate-500">
          Level 1–32
        </div>
      </div>
    </section>

    <!-- Optional Extra Sensors Row (Auto-shown only when machine reports HR or MET) -->
    <section
      v-if="rower.telemetry.value.heartRate || rower.telemetry.value.metabolicEquivalent"
      class="grid grid-cols-2 gap-2.5 sm:max-w-md"
    >
      <div
        v-if="rower.telemetry.value.heartRate"
        class="flex items-center justify-between rounded-xl border border-rose-500/25 bg-rose-500/5 px-3.5 py-2.5 tabular-nums"
      >
        <div class="flex items-center gap-2 text-xs font-semibold uppercase text-rose-300">
          <Heart class="h-4 w-4 fill-rose-400 text-rose-400" />
          Heart Rate
        </div>
        <div class="text-xl font-extrabold text-white">
          {{ rower.telemetry.value.heartRate }}
          <span class="text-xs font-normal text-slate-400">bpm</span>
        </div>
      </div>

      <div
        v-if="rower.telemetry.value.metabolicEquivalent"
        class="flex items-center justify-between rounded-xl border border-purple-500/25 bg-purple-500/5 px-3.5 py-2.5 tabular-nums"
      >
        <div class="text-xs font-semibold uppercase text-purple-300">MET</div>
        <div class="text-xl font-extrabold text-white">
          {{ rower.telemetry.value.metabolicEquivalent.toFixed(1) }}
        </div>
      </div>
    </section>

    <!-- Quick Simulator Effort Slider (only in Simulator Mode) -->
    <div
      v-if="rower.isSimulating.value"
      class="flex flex-wrap items-center gap-3 rounded-xl border border-cyan-900/50 bg-cyan-950/20 px-3 py-1.5 text-xs"
    >
      <span class="inline-flex items-center gap-1.5 font-semibold text-cyan-300">
        <Cpu class="h-3.5 w-3.5" />
        Sim Effort:
      </span>
      <input
        v-model.number="rower.simulatorIntensity.value"
        type="range"
        min="0.7"
        max="1.35"
        step="0.05"
        class="flex-1 min-w-32 accent-cyan-400"
      />
      <span class="w-10 text-right font-mono text-cyan-200">
        {{ Math.round(rower.simulatorIntensity.value * 100) }}%
      </span>
    </div>
  </div>
</template>
