<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowLeftRight,
  Bug,
  Cpu,
  Flag,
  Heart,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  Play,
  Plus,
  Square,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-vue-next'
import GhostTrack from './GhostTrack.vue'
import { useFtmsRower } from '../composables/useFtmsRower'
import { useAudioCues } from '../composables/useAudioCues'
import { useWakeLock } from '../composables/useWakeLock'
import { useFullscreenLandscape } from '../composables/useFullscreenLandscape'
import { useWorkoutStore } from '../stores/workoutStore'
import {
  formatDistance,
  formatDuration,
  formatPace,
  formatTargetLabel,
} from '../utils/formatters'

defineEmits<{
  openDebug: []
}>()

const DIST_MODE_KEY = 'roowker.showDistanceRemaining'
const TIME_MODE_KEY = 'roowker.showTimeRemaining'

function readStoredBool(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

const rower = useFtmsRower()
const store = useWorkoutStore()
const audio = useAudioCues()
const wakeLock = useWakeLock()
const fullscreen = useFullscreenLandscape()

const showDistanceRemaining = ref<boolean>(readStoredBool(DIST_MODE_KEY))
const showTimeRemaining = ref<boolean>(readStoredBool(TIME_MODE_KEY))

watch(showDistanceRemaining, (val) => {
  try {
    localStorage.setItem(DIST_MODE_KEY, String(val))
  } catch {
    // Ignore storage errors
  }
})

watch(showTimeRemaining, (val) => {
  try {
    localStorage.setItem(TIME_MODE_KEY, String(val))
  } catch {
    // Ignore storage errors
  }
})

onMounted(() => {
  void wakeLock.requestWakeLock()
})

onUnmounted(() => {
  void wakeLock.releaseWakeLock()
})

const currentResistanceDisplay = computed(
  () => rower.telemetry.value.resistanceLevel ?? store.resistanceLevel,
)

const canToggleTargets = computed(() => store.targetType !== 'free' && store.targetValue > 0)

// Best available pace (sec / 500m) for estimating remaining time or projected distance
const referencePaceSec = computed(() => {
  const inst = rower.telemetry.value.instantPaceSec500m
  if (inst > 30 && inst < 600) return inst
  const avg = store.sessionAvgPace
  if (avg > 30 && avg < 600) return avg
  const prPace = store.prGhost?.avgPaceSec500m ?? 0
  if (prPace > 30 && prPace < 600) return prPace
  const secPace = store.secondaryGhost?.avgPaceSec500m ?? 0
  if (secPace > 30 && secPace < 600) return secPace
  return 0
})

const distanceRemainingMeters = computed(() =>
  Math.max(0, store.targetValue - store.displayDistanceMeters),
)

const timeRemainingSec = computed(() => Math.max(0, store.targetValue - store.elapsedSec))

const estimatedTimeLeftSec = computed(() => {
  if (store.targetType !== 'distance' || referencePaceSec.value <= 0) return null
  return (distanceRemainingMeters.value / 500) * referencePaceSec.value
})

const estimatedFinishSec = computed(() =>
  estimatedTimeLeftSec.value !== null ? store.elapsedSec + estimatedTimeLeftSec.value : null,
)

const projectedTotalDistance = computed(() => {
  if (store.targetType !== 'time' || referencePaceSec.value <= 0) return null
  return store.displayDistanceMeters + (timeRemainingSec.value / referencePaceSec.value) * 500
})

// Distance card presentation (toggles between Covered vs Left / Projected Total)
const distanceCardLabel = computed(() => {
  if (!canToggleTargets.value || !showDistanceRemaining.value) return 'Distance'
  return store.targetType === 'distance' ? 'Dist Left' : 'Est. Total'
})

const distanceCardValue = computed(() => {
  if (!canToggleTargets.value || !showDistanceRemaining.value) {
    return formatDistance(store.displayDistanceMeters)
  }
  if (store.targetType === 'distance') {
    return formatDistance(distanceRemainingMeters.value)
  }
  return projectedTotalDistance.value !== null
    ? `~${formatDistance(projectedTotalDistance.value)}`
    : '--'
})

const distanceCardSub = computed(() => {
  if (!canToggleTargets.value || !showDistanceRemaining.value) {
    return `${store.sessionStrokes} strokes`
  }
  return `${Math.round(store.displayDistanceMeters)}m done · ${store.sessionStrokes} str`
})

// Time card presentation (toggles between Elapsed vs Time Left / Est. Time Left)
const timeCardLabel = computed(() => {
  if (!canToggleTargets.value || !showTimeRemaining.value) return 'Time'
  return store.targetType === 'time' ? 'Time Left' : 'Est. Left'
})

const timeCardValue = computed(() => {
  if (!canToggleTargets.value || !showTimeRemaining.value) {
    return formatDuration(store.elapsedSec)
  }
  if (store.targetType === 'time') {
    return formatDuration(timeRemainingSec.value)
  }
  return estimatedTimeLeftSec.value !== null
    ? `~${formatDuration(estimatedTimeLeftSec.value)}`
    : '--:--'
})

const timeCardSub = computed(() => {
  if (store.targetType === 'free') return 'Free Row'
  if (!showTimeRemaining.value) {
    return store.targetType === 'time' ? `of ${formatDuration(store.targetValue)}` : 'Elapsed'
  }
  if (store.targetType === 'time') {
    return `${formatDuration(store.elapsedSec)} elapsed`
  }
  return estimatedFinishSec.value !== null
    ? `Finish ~${formatDuration(estimatedFinishSec.value)}`
    : 'Based on pace'
})

function toggleDistanceMode() {
  if (!canToggleTargets.value) return
  showDistanceRemaining.value = !showDistanceRemaining.value
}

function toggleTimeMode() {
  if (!canToggleTargets.value) return
  showTimeRemaining.value = !showTimeRemaining.value
}

function adjustResistance(delta: number) {
  const next = Math.max(1, Math.min(32, store.resistanceLevel + delta))
  store.setResistanceLevel(next, true)
}

function handleEndEarly() {
  if (store.elapsedSec < 5) {
    store.cancelToSetup()
    return
  }
  void store.completeWorkout(store.targetType === 'free', true)
}
</script>

<template>
  <div
    class="mx-auto flex min-h-[100dvh] max-w-6xl flex-col justify-between gap-2.5 landscape:gap-2 py-2.5 landscape:py-1.5"
  >
    <!-- Top Compact Status + Controls Bar -->
    <div
      class="flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-800/80 bg-slate-900/80 px-2.5 py-1.5 text-xs"
    >
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="rounded-md bg-cyan-500/15 px-2 py-0.5 font-bold text-cyan-300">
          {{ formatTargetLabel(store.targetType, store.targetValue) }}
        </span>

        <!-- Live Resistance Level with App +/- Control -->
        <div
          class="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-950/80 px-1 py-0.5 tabular-nums"
        >
          <button
            v-if="rower.canWriteResistance.value"
            class="rounded p-0.5 text-slate-300 hover:bg-slate-800 active:scale-95"
            title="Decrease resistance"
            @click="adjustResistance(-1)"
          >
            <Minus class="h-3 w-3" />
          </button>
          <span class="px-1 font-semibold text-slate-200">
            Lvl {{ currentResistanceDisplay }}
            <span
              v-if="
                rower.telemetry.value.resistanceLevel !== null &&
                rower.telemetry.value.resistanceLevel !== store.resistanceLevel
              "
              class="text-[10px] text-amber-300"
            >
              (→{{ store.resistanceLevel }})
            </span>
          </span>
          <button
            v-if="rower.canWriteResistance.value"
            class="rounded p-0.5 text-slate-300 hover:bg-slate-800 active:scale-95"
            title="Increase resistance"
            @click="adjustResistance(1)"
          >
            <Plus class="h-3 w-3" />
          </button>
        </div>

        <span
          v-if="store.resistanceChanged"
          class="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300"
          title="Resistance changed mid-row — won't replace PR for this level"
        >
          <AlertTriangle class="h-3 w-3" />
          Lvl changed
        </span>
      </div>

      <div class="flex items-center gap-1.5">
        <span
          v-if="wakeLock.isActive.value"
          class="hidden items-center gap-1 text-[11px] text-emerald-400 sm:inline-flex"
          title="Screen Wake Lock active"
        >
          <Sun class="h-3.5 w-3.5" />
          Awake
        </span>

        <!-- Inline Landscape Workout Controls -->
        <template v-if="store.phase === 'rowing' || store.phase === 'paused'">
          <button
            v-if="store.phase === 'rowing'"
            class="hidden landscape:inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold text-slate-100 hover:bg-slate-700 active:scale-95"
            @click="store.pauseWorkout()"
          >
            <Pause class="h-3.5 w-3.5" />
            Pause
          </button>
          <button
            v-else
            class="hidden landscape:inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-2.5 py-1 font-bold text-slate-950 hover:bg-emerald-300 active:scale-95"
            @click="store.resumeWorkout()"
          >
            <Play class="h-3.5 w-3.5 fill-slate-950" />
            Resume
          </button>
          <button
            class="hidden landscape:inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 font-semibold text-rose-200 hover:bg-rose-500/25 active:scale-95"
            @click="handleEndEarly"
          >
            <Flag v-if="store.targetType === 'free'" class="h-3.5 w-3.5" />
            <Square v-else class="h-3.5 w-3.5" />
            {{ store.targetType === 'free' ? 'Finish' : 'End' }}
          </button>
        </template>

        <button
          class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1 text-slate-200 hover:bg-slate-700"
          :title="audio.audioEnabled.value ? 'Mute audio cues' : 'Enable audio cues'"
          @click="audio.toggleAudio()"
        >
          <Volume2 v-if="audio.audioEnabled.value" class="h-3.5 w-3.5 text-cyan-400" />
          <VolumeX v-else class="h-3.5 w-3.5 text-slate-500" />
        </button>

        <button
          v-if="fullscreen.isSupported"
          class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1 text-slate-200 hover:bg-slate-700"
          :title="fullscreen.isFullscreen.value ? 'Exit fullscreen' : 'Enter fullscreen landscape'"
          @click="fullscreen.toggleFullscreen()"
        >
          <Minimize2 v-if="fullscreen.isFullscreen.value" class="h-3.5 w-3.5 text-cyan-400" />
          <Maximize2 v-else class="h-3.5 w-3.5 text-slate-300" />
        </button>

        <button
          class="inline-flex items-center rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1 text-slate-400 hover:text-cyan-300"
          title="BLE FTMS Packet Inspector"
          @click="$emit('openDebug')"
        >
          <Bug class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Armed / Pull-to-Start Banner (Compact in landscape so track stays visible) -->
    <div
      v-if="store.phase === 'armed'"
      class="flex flex-col items-center justify-between gap-2.5 rounded-2xl border border-cyan-500/40 bg-gradient-to-br from-cyan-950/60 to-slate-900 px-4 py-2.5 text-center landscape:flex-row landscape:text-left"
    >
      <div class="space-y-0.5">
        <div
          class="inline-flex items-center gap-2 rounded-full bg-cyan-500/15 px-3 py-0.5 text-xs font-semibold text-cyan-300"
        >
          <span class="h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
          ARMED — PULL HANDLE TO START
        </div>
        <p class="text-xs text-slate-300">
          Take your first stroke to launch automatically (Target: Lvl {{ store.resistanceLevel }}).
        </p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button
          v-if="!rower.isConnected.value"
          class="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
          @click="rower.startSimulator(store.resistanceLevel)"
        >
          <Cpu class="h-4 w-4" />
          Simulator
        </button>
        <button
          class="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300"
          @click="store.beginRowingNow()"
        >
          <Play class="h-3.5 w-3.5 fill-slate-950" />
          Start Now
        </button>
        <button
          class="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
          @click="store.cancelToSetup()"
        >
          Back
        </button>
      </div>
    </div>

    <!-- 3-Dot Visual Race Track -->
    <GhostTrack
      :target-type="store.targetType"
      :target-value="store.targetValue"
      :elapsed-sec="store.elapsedSec"
      :user-distance="store.displayDistanceMeters"
      :pr-distance="store.prDistanceNow"
      :secondary-distance="store.secondaryDistanceNow"
      :secondary-label="store.secondaryGhost?.label || 'Avg'"
      :delta-meters-pr="store.deltaMetersVsPr"
      :delta-sec-pr="store.deltaSecVsPr"
      :delta-meters-secondary="store.deltaMetersVsSecondary"
      :delta-sec-secondary="store.deltaSecVsSecondary"
    />

    <!-- High-Contrast Glanceable Metrics Grid (Portrait: 2 cols, Landscape/Desktop: 5 cols) -->
    <div class="grid flex-1 grid-cols-2 gap-2 landscape:grid-cols-5 sm:grid-cols-5">
      <!-- Primary: Current Pace /500m -->
      <div
        class="col-span-2 flex flex-col justify-center rounded-2xl border border-cyan-500/35 bg-slate-900/90 p-3 landscape:col-span-1 landscape:p-2.5 sm:col-span-1 sm:p-4"
      >
        <div class="text-[10px] font-semibold uppercase tracking-wider text-cyan-400 sm:text-[11px]">
          Pace / 500m
        </div>
        <div class="mt-0.5 text-4xl font-black tracking-tight text-white tabular-nums landscape:text-3xl md:landscape:text-4xl">
          {{ formatPace(rower.telemetry.value.instantPaceSec500m) }}
        </div>
        <div class="mt-0.5 text-[11px] text-slate-400 tabular-nums">
          Avg {{ formatPace(store.sessionAvgPace) }}
        </div>
      </div>

      <!-- Tappable Distance Card (Covered <-> Remaining / Est. Total) -->
      <button
        type="button"
        class="flex flex-col justify-center rounded-2xl border p-3 text-left transition landscape:p-2.5 sm:p-4"
        :class="[
          canToggleTargets
            ? 'cursor-pointer active:scale-[0.98] hover:border-slate-600'
            : 'cursor-default',
          canToggleTargets && showDistanceRemaining
            ? 'border-cyan-500/45 bg-cyan-950/25'
            : 'border-slate-800 bg-slate-900/80',
        ]"
        :title="canToggleTargets ? 'Tap to toggle covered vs remaining distance' : undefined"
        @click="toggleDistanceMode"
      >
        <div class="flex w-full items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider sm:text-[11px]">
          <span :class="canToggleTargets && showDistanceRemaining ? 'text-cyan-300' : 'text-slate-400'">
            {{ distanceCardLabel }}
          </span>
          <ArrowLeftRight
            v-if="canToggleTargets"
            class="h-3 w-3 shrink-0"
            :class="showDistanceRemaining ? 'text-cyan-400' : 'text-slate-600'"
          />
        </div>
        <div
          class="mt-0.5 text-3xl font-extrabold tabular-nums landscape:text-2xl md:landscape:text-3xl"
          :class="canToggleTargets && showDistanceRemaining ? 'text-cyan-200' : 'text-white'"
        >
          {{ distanceCardValue }}
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          {{ distanceCardSub }}
        </div>
      </button>

      <!-- Tappable Time Card (Elapsed <-> Time Left / Est. Time Left) -->
      <button
        type="button"
        class="flex flex-col justify-center rounded-2xl border p-3 text-left transition landscape:p-2.5 sm:p-4"
        :class="[
          canToggleTargets
            ? 'cursor-pointer active:scale-[0.98] hover:border-slate-600'
            : 'cursor-default',
          canToggleTargets && showTimeRemaining
            ? 'border-cyan-500/45 bg-cyan-950/25'
            : 'border-slate-800 bg-slate-900/80',
        ]"
        :title="canToggleTargets ? 'Tap to toggle elapsed vs remaining time' : undefined"
        @click="toggleTimeMode"
      >
        <div class="flex w-full items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider sm:text-[11px]">
          <span :class="canToggleTargets && showTimeRemaining ? 'text-cyan-300' : 'text-slate-400'">
            {{ timeCardLabel }}
          </span>
          <ArrowLeftRight
            v-if="canToggleTargets"
            class="h-3 w-3 shrink-0"
            :class="showTimeRemaining ? 'text-cyan-400' : 'text-slate-600'"
          />
        </div>
        <div
          class="mt-0.5 text-3xl font-extrabold tabular-nums landscape:text-2xl md:landscape:text-3xl"
          :class="canToggleTargets && showTimeRemaining ? 'text-cyan-200' : 'text-white'"
        >
          {{ timeCardValue }}
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          {{ timeCardSub }}
        </div>
      </button>

      <!-- Stroke Rate -->
      <div class="flex flex-col justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5 sm:p-4">
        <div class="text-[10px] font-semibold uppercase tracking-wider text-slate-400 sm:text-[11px]">
          Stroke Rate
        </div>
        <div class="mt-0.5 text-3xl font-extrabold text-emerald-300 tabular-nums landscape:text-2xl md:landscape:text-3xl">
          {{ rower.telemetry.value.strokeRate.toFixed(0) }}
          <span class="text-xs font-medium text-slate-400 sm:text-sm">spm</span>
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          Avg {{ rower.telemetry.value.avgStrokeRate.toFixed(0) }} spm
        </div>
      </div>

      <!-- Watts (+ HR if present) -->
      <div class="flex flex-col justify-center rounded-2xl border border-slate-800 bg-slate-900/80 p-3 landscape:p-2.5 sm:p-4">
        <div class="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 sm:text-[11px]">
          <span>Power</span>
          <span
            v-if="rower.telemetry.value.heartRate"
            class="inline-flex items-center gap-0.5 text-rose-400"
          >
            <Heart class="h-3 w-3 fill-rose-400" />
            {{ rower.telemetry.value.heartRate }}
          </span>
        </div>
        <div class="mt-0.5 text-3xl font-extrabold text-amber-300 tabular-nums landscape:text-2xl md:landscape:text-3xl">
          {{ rower.telemetry.value.watts }}
          <span class="text-xs font-medium text-slate-400 sm:text-sm">W</span>
        </div>
        <div class="mt-0.5 text-[11px] text-slate-500 tabular-nums">
          Avg {{ rower.telemetry.value.avgWatts }} W
        </div>
      </div>
    </div>

    <!-- Quick Simulator Effort Slider (only shown in Simulator Mode) -->
    <div
      v-if="rower.isSimulating.value && (store.phase === 'rowing' || store.phase === 'paused')"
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

    <!-- Portrait Bottom Workout Controls (hidden in landscape since they live in the top bar) -->
    <div
      v-if="store.phase === 'rowing' || store.phase === 'paused'"
      class="flex items-center justify-center gap-3 pt-1 landscape:hidden"
    >
      <button
        v-if="store.phase === 'rowing'"
        class="inline-flex flex-1 max-w-44 items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-800/90 py-3.5 text-sm font-bold text-slate-100 hover:bg-slate-700 active:scale-95"
        @click="store.pauseWorkout()"
      >
        <Pause class="h-4 w-4" />
        Pause
      </button>

      <button
        v-else
        class="inline-flex flex-1 max-w-44 items-center justify-center gap-2 rounded-2xl bg-emerald-400 py-3.5 text-sm font-bold text-slate-950 hover:bg-emerald-300 active:scale-95"
        @click="store.resumeWorkout()"
      >
        <Play class="h-4 w-4 fill-slate-950" />
        Resume
      </button>

      <button
        class="inline-flex flex-1 max-w-44 items-center justify-center gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/15 py-3.5 text-sm font-bold text-rose-200 hover:bg-rose-500/25 active:scale-95"
        @click="handleEndEarly"
      >
        <Flag v-if="store.targetType === 'free'" class="h-4 w-4" />
        <Square v-else class="h-4 w-4" />
        {{ store.targetType === 'free' ? 'Finish & Save' : 'End Early' }}
      </button>
    </div>
  </div>
</template>
