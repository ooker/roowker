<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import {
  Cpu,
  Flag,
  Heart,
  Pause,
  Play,
  Square,
  Sun,
  Volume2,
  VolumeX,
  AlertTriangle,
} from 'lucide-vue-next'
import GhostTrack from './GhostTrack.vue'
import { useFtmsRower } from '../composables/useFtmsRower'
import { useAudioCues } from '../composables/useAudioCues'
import { useWakeLock } from '../composables/useWakeLock'
import { useWorkoutStore } from '../stores/workoutStore'
import {
  formatDistance,
  formatDuration,
  formatPace,
  formatTargetLabel,
} from '../utils/formatters'

const rower = useFtmsRower()
const store = useWorkoutStore()
const audio = useAudioCues()
const wakeLock = useWakeLock()

onMounted(() => {
  void wakeLock.requestWakeLock()
})

onUnmounted(() => {
  void wakeLock.releaseWakeLock()
})

const remainingDisplay = computed(() => {
  if (store.targetType === 'distance') {
    const rem = Math.max(0, store.targetValue - store.displayDistanceMeters)
    return `${Math.round(rem)}m left`
  }
  if (store.targetType === 'time') {
    const rem = Math.max(0, store.targetValue - store.elapsedSec)
    return `${formatDuration(rem)} left`
  }
  return 'Free Row'
})

function handleEndEarly() {
  if (store.elapsedSec < 5) {
    store.cancelToSetup()
    return
  }
  void store.completeWorkout(store.targetType === 'free', true)
}
</script>

<template>
  <div class="mx-auto flex max-w-5xl flex-col gap-3 pb-6">
    <!-- Top Compact Status Bar -->
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/70 px-3 py-2 text-xs">
      <div class="flex items-center gap-2">
        <span class="rounded-md bg-cyan-500/15 px-2 py-0.5 font-bold text-cyan-300">
          {{ formatTargetLabel(store.targetType, store.targetValue) }}
        </span>
        <span class="rounded-md bg-slate-800 px-2 py-0.5 font-semibold text-slate-300 tabular-nums">
          Lvl {{ rower.telemetry.value.resistanceLevel ?? store.resistanceLevel }}
        </span>
        <span class="text-slate-400 tabular-nums">{{ remainingDisplay }}</span>
        <span
          v-if="store.resistanceChanged"
          class="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300"
          title="Resistance changed mid-row — won't replace PR for this level"
        >
          <AlertTriangle class="h-3 w-3" />
          Lvl changed
        </span>
      </div>

      <div class="flex items-center gap-2">
        <span
          v-if="wakeLock.isActive.value"
          class="inline-flex items-center gap-1 text-[11px] text-emerald-400"
          title="Screen Wake Lock active"
        >
          <Sun class="h-3.5 w-3.5" />
          Awake
        </span>

        <button
          class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
          :title="audio.audioEnabled.value ? 'Mute audio cues' : 'Enable audio cues'"
          @click="audio.toggleAudio()"
        >
          <Volume2 v-if="audio.audioEnabled.value" class="h-3.5 w-3.5 text-cyan-400" />
          <VolumeX v-else class="h-3.5 w-3.5 text-slate-500" />
          <span class="hidden sm:inline">{{ audio.audioEnabled.value ? 'Cues On' : 'Muted' }}</span>
        </button>
      </div>
    </div>

    <!-- Armed / Pull-to-Start Banner -->
    <div
      v-if="store.phase === 'armed'"
      class="rounded-2xl border border-cyan-500/40 bg-gradient-to-br from-cyan-950/60 to-slate-900 p-5 text-center space-y-4"
    >
      <div class="mx-auto inline-flex items-center gap-2 rounded-full bg-cyan-500/15 px-3 py-1 text-xs font-semibold text-cyan-300">
        <span class="h-2 w-2 animate-pulse rounded-full bg-cyan-400" />
        ARMED — PULL HANDLE TO START
      </div>
      <p class="mx-auto max-w-md text-sm text-slate-300">
        Strap in and take your first stroke — the clock and ghosts launch automatically as soon as motion is detected.
      </p>
      <div class="flex flex-wrap items-center justify-center gap-3">
        <button
          v-if="!rower.isConnected.value"
          class="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-4 py-2.5 text-sm font-semibold text-cyan-200 hover:bg-cyan-500/25"
          @click="rower.startSimulator(store.resistanceLevel)"
        >
          <Cpu class="h-4 w-4" />
          Start Simulator
        </button>
        <button
          class="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-cyan-300"
          @click="store.beginRowingNow()"
        >
          <Play class="h-4 w-4 fill-slate-950" />
          Start Now
        </button>
        <button
          class="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-700"
          @click="store.cancelToSetup()"
        >
          Back
        </button>
      </div>
    </div>

    <!-- 3-Dot Visual Race Track (Always prominent in both Portrait & Landscape) -->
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
    <div class="grid grid-cols-2 gap-2.5 landscape:grid-cols-5 sm:grid-cols-5">
      <!-- Primary: Current Pace /500m -->
      <div class="col-span-2 landscape:col-span-1 sm:col-span-1 rounded-2xl border border-cyan-500/35 bg-slate-900/90 p-3 sm:p-4">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">Pace / 500m</div>
        <div class="mt-1 text-4xl font-black tracking-tight text-white tabular-nums sm:text-3xl">
          {{ formatPace(rower.telemetry.value.instantPaceSec500m) }}
        </div>
        <div class="mt-0.5 text-xs text-slate-400 tabular-nums">
          Avg {{ formatPace(store.sessionAvgPace) }}
        </div>
      </div>

      <!-- Distance -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 sm:p-4">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Distance</div>
        <div class="mt-1 text-3xl font-extrabold text-white tabular-nums">
          {{ formatDistance(store.displayDistanceMeters) }}
        </div>
        <div class="mt-0.5 text-xs text-slate-500 tabular-nums">
          {{ store.sessionStrokes }} strokes
        </div>
      </div>

      <!-- Time -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 sm:p-4">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Time</div>
        <div class="mt-1 text-3xl font-extrabold text-white tabular-nums">
          {{ formatDuration(store.elapsedSec) }}
        </div>
        <div class="mt-0.5 text-xs text-slate-500 tabular-nums">
          {{ remainingDisplay }}
        </div>
      </div>

      <!-- Stroke Rate -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 sm:p-4">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stroke Rate</div>
        <div class="mt-1 text-3xl font-extrabold text-emerald-300 tabular-nums">
          {{ rower.telemetry.value.strokeRate.toFixed(0) }}
          <span class="text-sm font-medium text-slate-400">spm</span>
        </div>
        <div class="mt-0.5 text-xs text-slate-500 tabular-nums">
          Avg {{ rower.telemetry.value.avgStrokeRate.toFixed(0) }} spm
        </div>
      </div>

      <!-- Watts (+ HR if present) -->
      <div class="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 sm:p-4">
        <div class="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <span>Power</span>
          <span
            v-if="rower.telemetry.value.heartRate"
            class="inline-flex items-center gap-0.5 text-rose-400"
          >
            <Heart class="h-3 w-3 fill-rose-400" />
            {{ rower.telemetry.value.heartRate }}
          </span>
        </div>
        <div class="mt-1 text-3xl font-extrabold text-amber-300 tabular-nums">
          {{ rower.telemetry.value.watts }}
          <span class="text-sm font-medium text-slate-400">W</span>
        </div>
        <div class="mt-0.5 text-xs text-slate-500 tabular-nums">
          Avg {{ rower.telemetry.value.avgWatts }} W
        </div>
      </div>
    </div>

    <!-- Quick Simulator Effort Slider (only shown in Simulator Mode for easy live testing) -->
    <div
      v-if="rower.isSimulating.value && (store.phase === 'rowing' || store.phase === 'paused')"
      class="flex flex-wrap items-center gap-3 rounded-xl border border-cyan-900/50 bg-cyan-950/20 px-3.5 py-2 text-xs"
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

    <!-- Workout Controls -->
    <div
      v-if="store.phase === 'rowing' || store.phase === 'paused'"
      class="flex items-center justify-center gap-3 pt-1"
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
