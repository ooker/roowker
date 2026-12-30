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

// Overall completion percentage for the slim integrated bottom hairline
const courseProgressPct = computed(() => {
  if (props.targetType === 'distance' && props.targetValue > 0) {
    return Math.max(0, Math.min(100, (props.userDistance / props.targetValue) * 100))
  }
  if (props.targetType === 'time' && props.targetValue > 0) {
    return Math.max(0, Math.min(100, (props.elapsedSec / props.targetValue) * 100))
  }
  return 0
})

const hasAnyGhost = computed(
  () => props.deltaMetersPr !== null || props.deltaMetersSecondary !== null,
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
  <div
    class="rounded-2xl border border-slate-800/90 bg-slate-900/80 p-2.5 sm:p-3.5 space-y-2 landscape:space-y-1.5"
  >
    <!-- Prominent PR & Secondary Ghost Delta Readouts -->
    <div
      v-if="hasAnyGhost"
      class="grid gap-2 tabular-nums"
      :class="
        deltaMetersPr !== null && deltaMetersSecondary !== null ? 'grid-cols-2' : 'grid-cols-1'
      "
    >
      <!-- vs Average / Last / Target -->
      <div
        v-if="deltaMetersSecondary !== null"
        class="flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 sm:px-4 sm:py-2"
        :class="
          deltaMetersSecondary >= 0
            ? 'border-cyan-500/40 bg-cyan-500/12 text-cyan-200'
            : 'border-amber-500/40 bg-amber-500/12 text-amber-200'
        "
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="h-3 w-3 shrink-0 rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.65)]" />
          <span class="truncate text-xs font-bold uppercase tracking-wider text-amber-200/90 sm:text-sm">
            {{ secondaryLabel }}
          </span>
        </div>
        <div class="flex items-baseline gap-1.5 sm:gap-2 shrink-0">
          <span class="text-2xl font-black leading-none tracking-tight sm:text-3xl">
            {{ formatDeltaMeters(deltaMetersSecondary) }}
          </span>
          <span
            v-if="deltaSecSecondary !== null"
            class="text-xs font-bold opacity-80 sm:text-sm"
          >
            {{ formatDeltaSeconds(deltaSecSecondary) }}
          </span>
        </div>
      </div>


      <!-- vs PR -->
      <div
        v-if="deltaMetersPr !== null"
        class="flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 sm:px-4 sm:py-2"
        :class="
          deltaMetersPr >= 0
            ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300'
            : 'border-rose-500/40 bg-rose-500/12 text-rose-300'
        "
      >
        <div class="flex items-center gap-2">
          <span class="h-3 w-3 shrink-0 rounded-full bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.75)]" />
          <span class="text-xs font-bold uppercase tracking-wider text-yellow-200/90 sm:text-sm">
            PR
          </span>
        </div>
        <div class="flex items-baseline gap-1.5 sm:gap-2">
          <span class="text-2xl font-black leading-none tracking-tight sm:text-3xl">
            {{ formatDeltaMeters(deltaMetersPr) }}
          </span>
          <span
            v-if="deltaSecPr !== null"
            class="text-xs font-bold opacity-80 sm:text-sm"
          >
            {{ formatDeltaSeconds(deltaSecPr) }}
          </span>
        </div>
      </div>

      
    </div>

    <!-- Zoomed Relative Gap Lane + Integrated Slim Progress Line -->
    <div
      class="relative h-24 landscape:h-18 md:landscape:h-24 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/90"
    >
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
        class="pointer-events-none absolute bottom-2 -translate-x-1/2 text-[10px] font-medium tabular-nums"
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
        class="absolute top-[28%] -translate-x-1/2 -translate-y-1/2 flex flex-col items-center transition-[left] duration-75"
        :style="{ left: `${secZoomPct}%` }"
      >
        <span class="mb-0.5 rounded bg-slate-900/90 px-1 text-[9px] font-semibold text-amber-300">
          {{ secondaryLabel }}
        </span>
        <div class="h-4 w-4 rounded-full border-2 border-amber-200/80 bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.55)]" />
      </div>

      <!-- Dot 2: Personal Best / PR -->
      <div
        v-if="prZoomPct !== null"
        class="absolute top-[66%] -translate-x-1/2 -translate-y-1/2 flex flex-col items-center transition-[left] duration-75"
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

      <!-- Slim Integrated Bottom Course Progress Hairline (no dots, no labels) -->
      <div
        v-if="targetType !== 'free'"
        class="pointer-events-none absolute right-0 bottom-0 left-0 h-1.5 bg-slate-800/80"
      >
        <div
          class="h-full bg-gradient-to-r from-cyan-500 via-cyan-400 to-emerald-400 transition-[width] duration-100"
          :style="{ width: `${courseProgressPct}%` }"
        />
      </div>
    </div>
  </div>
</template>
