<script setup lang="ts">
import { computed } from 'vue'
import type { TargetType } from '../types/workout'
import { formatDeltaMeters, formatDeltaSeconds } from '../utils/formatters'

const props = defineProps<{
  targetType: TargetType
  targetValue: number
  elapsedSec: number
  userDistance: number
  prDistance: number | null
  secondaryDistance: number | null
  secondaryLabel: string
  deltaMetersPr: number | null
  deltaSecPr: number | null
  deltaMetersSecondary: number | null
  deltaSecSecondary: number | null
}>()

// Dynamic half-window for the zoomed relative lane (minimum ±40m, expands smoothly if pack spreads)
const zoomedHalfSpanMeters = computed(() => {
  let maxGap = 35
  if (props.prDistance !== null) {
    maxGap = Math.max(maxGap, Math.abs(props.prDistance - props.userDistance) * 1.25)
  }
  if (props.secondaryDistance !== null) {
    maxGap = Math.max(maxGap, Math.abs(props.secondaryDistance - props.userDistance) * 1.25)
  }
  return Math.min(250, Math.ceil(maxGap / 10) * 10)
})

function zoomedPercent(dotDistance: number): number {
  const delta = dotDistance - props.userDistance
  const pct = 50 + (delta / zoomedHalfSpanMeters.value) * 42
  return Math.max(5, Math.min(95, pct))
}

const prZoomPct = computed(() =>
  props.prDistance !== null ? zoomedPercent(props.prDistance) : null,
)
const secZoomPct = computed(() =>
  props.secondaryDistance !== null ? zoomedPercent(props.secondaryDistance) : null,
)

// Full-course overview progress bar scale
const overviewMax = computed(() => {
  if (props.targetType === 'distance' && props.targetValue > 0) {
    return props.targetValue
  }
  if (props.targetType === 'time' && props.targetValue > 0) {
    // Scale overview dynamically by max distance across dots (with 5% headroom)
    return Math.max(
      250,
      props.userDistance * 1.05,
      (props.prDistance ?? 0) * 1.05,
      (props.secondaryDistance ?? 0) * 1.05,
    )
  }
  return Math.max(500, props.userDistance * 1.15)
})

function overviewPct(dist: number): number {
  return Math.max(0, Math.min(100, (dist / overviewMax.value) * 100))
}

const timeProgressPct = computed(() => {
  if (props.targetType !== 'time' || props.targetValue <= 0) return 0
  return Math.max(0, Math.min(100, (props.elapsedSec / props.targetValue) * 100))
})

const userOverviewPct = computed(() => overviewPct(props.userDistance))
const prOverviewPct = computed(() =>
  props.prDistance !== null ? overviewPct(props.prDistance) : null,
)
const secOverviewPct = computed(() =>
  props.secondaryDistance !== null ? overviewPct(props.secondaryDistance) : null,
)

const tickLabels = computed(() => {
  const span = zoomedHalfSpanMeters.value
  return [
    { label: `-${span}m`, left: 8 },
    { label: `-${Math.round(span / 2)}m`, left: 29 },
    { label: 'YOU', left: 50 },
    { label: `+${Math.round(span / 2)}m`, left: 71 },
    { label: `+${span}m`, left: 92 },
  ]
})
</script>

<template>
  <div class="rounded-2xl border border-slate-800/90 bg-slate-900/80 p-3 landscape:p-2.5 sm:p-4 space-y-2.5 landscape:space-y-1.5 sm:space-y-3">
    <!-- Top Legend + Live Gaps -->
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex items-center gap-3">
        <span class="inline-flex items-center gap-1.5 font-semibold text-cyan-300">
          <span class="h-3 w-3 rounded-full bg-cyan-400 shadow-[0_0_10px_#22d3ee]" />
          You
        </span>
        <span v-if="prDistance !== null" class="inline-flex items-center gap-1.5 font-medium text-yellow-300">
          <span class="h-2.5 w-2.5 rounded-full bg-yellow-400" />
          PR
        </span>
        <span
          v-if="secondaryDistance !== null"
          class="inline-flex items-center gap-1.5 font-medium text-amber-300/90"
        >
          <span class="h-2.5 w-2.5 rounded-full bg-amber-500/90" />
          {{ secondaryLabel }}
        </span>
      </div>

      <!-- Gap Badges -->
      <div class="flex items-center gap-2 tabular-nums">
        <div
          v-if="deltaMetersPr !== null"
          class="rounded-lg border px-2 py-0.5 text-xs font-bold"
          :class="
            deltaMetersPr >= 0
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
          "
        >
          vs PR: {{ formatDeltaMeters(deltaMetersPr) }}
          <span v-if="deltaSecPr !== null" class="ml-1 font-normal opacity-80">
            ({{ formatDeltaSeconds(deltaSecPr) }})
          </span>
        </div>

        <div
          v-if="deltaMetersSecondary !== null"
          class="rounded-lg border px-2 py-0.5 text-xs font-semibold"
          :class="
            deltaMetersSecondary >= 0
              ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-200'
          "
        >
          vs {{ secondaryLabel }}: {{ formatDeltaMeters(deltaMetersSecondary) }}
          <span v-if="deltaSecSecondary !== null" class="ml-1 font-normal opacity-75">
            ({{ formatDeltaSeconds(deltaSecSecondary) }})
          </span>
        </div>
      </div>
    </div>

    <!-- Part 1: Zoomed Relative Gap Lane -->
    <div class="relative h-24 landscape:h-16 md:landscape:h-24 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/90">
      <!-- Subtle water/lane grid lines -->
      <div class="pointer-events-none absolute inset-0">
        <div
          v-for="tick in tickLabels"
          :key="tick.label"
          class="absolute top-0 bottom-0 border-l"
          :class="tick.left === 50 ? 'border-cyan-500/35 border-dashed' : 'border-slate-800/70'"
          :style="{ left: `${tick.left}%` }"
        />
        <div class="absolute left-0 right-0 top-1/2 h-px bg-slate-800/80" />
      </div>

      <!-- Tick Labels -->
      <div
        v-for="tick in tickLabels"
        :key="`lbl-${tick.label}`"
        class="pointer-events-none absolute bottom-1.5 -translate-x-1/2 text-[10px] font-medium tabular-nums"
        :class="tick.left === 50 ? 'text-cyan-400/90' : 'text-slate-500'"
        :style="{ left: `${tick.left}%` }"
      >
        {{ tick.label }}
      </div>

      <!-- Direction hint -->
      <span class="pointer-events-none absolute top-1.5 left-2.5 text-[10px] uppercase tracking-wider text-slate-600">
        Behind
      </span>
      <span class="pointer-events-none absolute top-1.5 right-2.5 text-[10px] uppercase tracking-wider text-slate-600">
        Ahead →
      </span>

      <!-- Dot 3: Secondary Ghost (Average / Last / Target) -->
      <div
        v-if="secZoomPct !== null"
        class="absolute top-[30%] -translate-x-1/2 -translate-y-1/2 flex flex-col items-center transition-[left] duration-75"
        :style="{ left: `${secZoomPct}%` }"
      >
        <span class="mb-1 rounded bg-slate-900/90 px-1 text-[9px] font-semibold text-amber-300">
          {{ secondaryLabel }}
        </span>
        <div class="h-4 w-4 rounded-full border-2 border-amber-200/80 bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.55)]" />
      </div>

      <!-- Dot 2: Personal Best / PR -->
      <div
        v-if="prZoomPct !== null"
        class="absolute top-[68%] -translate-x-1/2 -translate-y-1/2 flex flex-col items-center transition-[left] duration-75"
        :style="{ left: `${prZoomPct}%` }"
      >
        <div class="h-4.5 w-4.5 rounded-full border-2 border-yellow-100 bg-yellow-400 shadow-[0_0_12px_rgba(250,204,21,0.7)]" />
        <span class="mt-0.5 rounded bg-slate-900/90 px-1 text-[9px] font-bold text-yellow-300">
          PR
        </span>
      </div>

      <!-- Dot 1: You Now (Centered anchor) -->
      <div
        class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
      >
        <div class="absolute h-10 w-10 animate-ping rounded-full bg-cyan-400/20" />
        <div class="h-6 w-6 rounded-full border-2 border-white bg-cyan-400 shadow-[0_0_18px_rgba(34,211,238,0.95)]" />
      </div>
    </div>

    <!-- Part 2: Full-Course Overview Progress Bar -->
    <div class="space-y-1">
      <div class="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
        <span>
          {{
            targetType === 'distance'
              ? `Course Progress (${Math.round(userOverviewPct)}%)`
              : targetType === 'time'
                ? `Time Elapsed (${Math.round(timeProgressPct)}%)`
                : 'Free Row Distance'
          }}
        </span>
        <span>
          {{
            targetType === 'distance'
              ? `${Math.round(userDistance)}m / ${targetValue}m`
              : `${Math.round(userDistance)}m`
          }}
        </span>
      </div>

      <div class="relative h-3 w-full overflow-hidden rounded-full bg-slate-800">
        <!-- Time fill (in time-trial mode) or distance fill -->
        <div
          class="h-full rounded-full bg-gradient-to-r from-cyan-600/70 to-cyan-400/80 transition-[width] duration-100"
          :style="{ width: `${targetType === 'time' ? timeProgressPct : userOverviewPct}%` }"
        />

        <!-- Secondary ghost marker on overview -->
        <div
          v-if="secOverviewPct !== null"
          class="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400 ring-1 ring-slate-950"
          :style="{ left: `${secOverviewPct}%` }"
        />

        <!-- PR marker on overview -->
        <div
          v-if="prOverviewPct !== null"
          class="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-yellow-300 ring-1 ring-slate-950"
          :style="{ left: `${prOverviewPct}%` }"
        />

        <!-- You marker on overview -->
        <div
          class="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-cyan-300 shadow-[0_0_8px_#22d3ee]"
          :style="{ left: `${userOverviewPct}%` }"
        />
      </div>
    </div>
  </div>
</template>
