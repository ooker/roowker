<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2, RotateCcw, Trophy, ArrowLeft, AlertTriangle } from 'lucide-vue-next'
import { useWorkoutStore } from '../stores/workoutStore'
import { compute500mSplits } from '../utils/ghostEngine'
import {
  formatDeltaSeconds,
  formatDistance,
  formatDuration,
  formatPace,
  formatTargetLabel,
} from '../utils/formatters'

const store = useWorkoutStore()

const session = computed(() => store.lastCompletedSession)

const currentSplits = computed(() => {
  if (!session.value) return []
  return compute500mSplits(
    session.value.telemetry,
    session.value.totalDistanceMeters,
    session.value.totalTimeSec,
  )
})

const prevPrSplits = computed(() => {
  if (!store.previousPrSession) return []
  return compute500mSplits(
    store.previousPrSession.telemetry,
    store.previousPrSession.totalDistanceMeters,
    store.previousPrSession.totalTimeSec,
  )
})

const prDiffLabel = computed(() => {
  if (!session.value || !store.previousPrSession) return null
  if (session.value.targetType === 'distance') {
    const diff = store.previousPrSession.totalTimeSec - session.value.totalTimeSec
    return diff > 0 ? `${formatDeltaSeconds(diff)} faster than old PR` : `${formatDeltaSeconds(-diff)} slower than PR`
  }
  if (session.value.targetType === 'time') {
    const diff = Math.round(session.value.totalDistanceMeters - store.previousPrSession.totalDistanceMeters)
    return diff >= 0 ? `+${diff}m ahead of old PR` : `${diff}m behind PR`
  }
  return null
})
</script>

<template>
  <div v-if="session" class="mx-auto max-w-2xl space-y-5 pb-10">
    <!-- Hero Banner -->
    <section
      class="rounded-2xl border p-5 text-center space-y-2"
      :class="
        store.isNewPr
          ? 'border-yellow-400/50 bg-gradient-to-b from-yellow-500/20 to-slate-900/90'
          : 'border-slate-800 bg-slate-900/80'
      "
    >
      <div
        v-if="store.isNewPr"
        class="mx-auto inline-flex items-center gap-2 rounded-full bg-yellow-400 px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider text-slate-950 shadow-[0_0_24px_rgba(250,204,21,0.5)]"
      >
        <Trophy class="h-4 w-4" />
        New Personal Best!
      </div>
      <div
        v-else-if="session.completed"
        class="mx-auto inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300"
      >
        <CheckCircle2 class="h-4 w-4" />
        Workout Complete
      </div>
      <div
        v-else
        class="mx-auto inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300"
      >
        <AlertTriangle class="h-4 w-4" />
        Partial Session Saved (Not counted toward PR)
      </div>

      <h2 class="text-2xl font-black text-white">
        {{ formatTargetLabel(session.targetType, session.targetValue) }} · Level {{ session.resistanceLevel }}
      </h2>

      <p v-if="prDiffLabel" class="text-sm font-semibold text-cyan-300">
        {{ prDiffLabel }}
      </p>
      <p v-if="session.resistanceChanged" class="text-xs text-amber-300">
        Resistance changed mid-session, so this row is excluded from Level {{ session.resistanceLevel }} PR rankings.
      </p>
    </section>

    <!-- Core Metrics -->
    <section class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div class="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
        <div class="text-[11px] uppercase text-slate-400">Time</div>
        <div class="mt-1 text-2xl font-extrabold text-white tabular-nums">
          {{ formatDuration(session.totalTimeSec, true) }}
        </div>
      </div>
      <div class="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
        <div class="text-[11px] uppercase text-slate-400">Distance</div>
        <div class="mt-1 text-2xl font-extrabold text-white tabular-nums">
          {{ formatDistance(session.totalDistanceMeters) }}
        </div>
      </div>
      <div class="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
        <div class="text-[11px] uppercase text-slate-400">Avg Pace</div>
        <div class="mt-1 text-2xl font-extrabold text-cyan-300 tabular-nums">
          {{ formatPace(session.avgPaceSec500m) }}
        </div>
      </div>
      <div class="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
        <div class="text-[11px] uppercase text-slate-400">Avg Power / SPM</div>
        <div class="mt-1 text-xl font-extrabold text-amber-300 tabular-nums">
          {{ session.avgWatts }}W
          <span class="text-sm font-semibold text-emerald-300">· {{ session.avgStrokeRate }}</span>
        </div>
      </div>
    </section>

    <!-- 500m Split Breakdown vs Previous PR -->
    <section
      v-if="currentSplits.length > 0"
      class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3"
    >
      <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-400">
        500m Split Breakdown
      </h3>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-xs tabular-nums">
          <thead>
            <tr class="border-b border-slate-800 text-slate-400">
              <th class="pb-2 font-medium">Split</th>
              <th class="pb-2 font-medium">Pace / 500m</th>
              <th v-if="prevPrSplits.length > 0" class="pb-2 font-medium">vs Old PR</th>
              <th class="pb-2 font-medium">Watts</th>
              <th class="pb-2 font-medium">SPM</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/60">
            <tr v-for="(split, idx) in currentSplits" :key="split.splitIndex">
              <td class="py-2 font-medium text-slate-300">
                {{ split.startMeters }}–{{ split.endMeters }}m
              </td>
              <td class="py-2 font-bold text-white">{{ formatPace(split.paceSec500m) }}</td>
              <td v-if="prevPrSplits.length > 0" class="py-2">
                <span
                  v-if="prevPrSplits[idx]"
                  class="font-semibold"
                  :class="
                    split.paceSec500m <= prevPrSplits[idx]!.paceSec500m
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  "
                >
                  {{
                    formatDeltaSeconds(prevPrSplits[idx]!.paceSec500m - split.paceSec500m)
                  }}
                </span>
                <span v-else class="text-slate-500">—</span>
              </td>
              <td class="py-2 text-amber-300">{{ split.avgWatts }}W</td>
              <td class="py-2 text-emerald-300">{{ split.avgStrokeRate }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Actions -->
    <div class="flex gap-3">
      <button
        class="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-slate-800 py-3.5 text-sm font-bold text-slate-200 hover:bg-slate-700"
        @click="store.cancelToSetup()"
      >
        <ArrowLeft class="h-4 w-4" />
        Back to Setup
      </button>
      <button
        class="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-cyan-400 py-3.5 text-sm font-extrabold text-slate-950 hover:bg-cyan-300"
        @click="store.armWorkout()"
      >
        <RotateCcw class="h-4 w-4" />
        Row Again
      </button>
    </div>
  </div>
</template>
