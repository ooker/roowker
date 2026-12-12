<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ChevronDown,
  ChevronUp,
  Download,
  Trash2,
  Trophy,
  Upload,
  Filter,
} from 'lucide-vue-next'
import type { WorkoutSession } from '../types/workout'
import {
  deleteSession,
  exportSessionsBackup,
  importSessionsBackup,
  updateSessionFlags,
} from '../db/database'
import { useWorkoutStore } from '../stores/workoutStore'
import { compute500mSplits } from '../utils/ghostEngine'
import {
  formatDistance,
  formatDuration,
  formatPace,
  formatShortDate,
  formatTargetLabel,
} from '../utils/formatters'

const store = useWorkoutStore()

const filterPreset = ref<string>('all')
const filterResistance = ref<string>('all')
const expandedId = ref<number | null>(null)
const statusMessage = ref<string | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

onMounted(() => {
  void store.refreshAllSessions()
})

const availablePresets = computed(() => {
  const map = new Map<string, string>()
  for (const s of store.allSessions) {
    const key = `${s.targetType}:${s.targetValue}`
    map.set(key, formatTargetLabel(s.targetType, s.targetValue))
  }
  return Array.from(map.entries()).map(([key, label]) => ({ key, label }))
})

const availableResistances = computed(() => {
  const set = new Set<number>()
  for (const s of store.allSessions) set.add(s.resistanceLevel)
  return Array.from(set).sort((a, b) => a - b)
})

const filteredSessions = computed(() =>
  store.allSessions.filter((s) => {
    if (filterPreset.value !== 'all' && `${s.targetType}:${s.targetValue}` !== filterPreset.value) {
      return false
    }
    if (filterResistance.value !== 'all' && String(s.resistanceLevel) !== filterResistance.value) {
      return false
    }
    return true
  }),
)

// PR Leaderboard grouped by (targetType + targetValue + resistanceLevel)
const prRecords = computed(() => {
  const bestMap = new Map<string, WorkoutSession>()
  for (const s of store.allSessions) {
    if (!s.completed || s.resistanceChanged || s.targetType === 'free') continue
    const key = `${s.targetType}:${s.targetValue}:L${s.resistanceLevel}`
    const prev = bestMap.get(key)
    if (!prev) {
      bestMap.set(key, s)
      continue
    }
    const isBetter =
      s.targetType === 'distance'
        ? s.totalTimeSec < prev.totalTimeSec
        : s.totalDistanceMeters > prev.totalDistanceMeters
    if (isBetter) bestMap.set(key, s)
  }

  return Array.from(bestMap.values()).sort((a, b) => {
    if (a.targetType !== b.targetType) return a.targetType.localeCompare(b.targetType)
    if (a.targetValue !== b.targetValue) return a.targetValue - b.targetValue
    return a.resistanceLevel - b.resistanceLevel
  })
})

const totalLifetimeMeters = computed(() =>
  Math.round(store.allSessions.reduce((acc, s) => acc + s.totalDistanceMeters, 0)),
)

function buildPaceSparklinePath(session: WorkoutSession): string {
  const valid = session.telemetry.filter((p) => p.paceSec500m > 40 && p.paceSec500m < 400)
  if (valid.length < 2) return ''

  const minP = Math.min(...valid.map((p) => p.paceSec500m))
  const maxP = Math.max(...valid.map((p) => p.paceSec500m))
  const span = Math.max(10, maxP - minP)
  const w = 320
  const h = 64

  return valid
    .map((pt, i) => {
      const x = (i / (valid.length - 1)) * w
      // Faster pace (lower seconds) sits higher on the chart
      const y = ((pt.paceSec500m - minP) / span) * (h - 12) + 6
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

async function handleDelete(id?: number) {
  if (id === undefined) return
  await deleteSession(id)
  await store.refreshAllSessions()
  await store.refreshGhosts()
  if (expandedId.value === id) expandedId.value = null
}

async function handleIncludeInPrs(session: WorkoutSession) {
  if (session.id === undefined) return
  await updateSessionFlags(session.id, { resistanceChanged: false })
  await store.refreshAllSessions()
  await store.refreshGhosts()
  statusMessage.value = `Included Level ${session.resistanceLevel} session in PR & Average stats.`
}

async function handleExport() {
  const payload = await exportSessionsBackup()
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const dateStr = new Date().toISOString().slice(0, 10)
  a.href = url
  a.download = `roowker-backup-${dateStr}.json`
  a.click()
  URL.revokeObjectURL(url)
  statusMessage.value = `Exported ${payload.sessions.length} sessions.`
}

function triggerImport() {
  fileInputRef.value?.click()
}

async function handleImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  try {
    const text = await file.text()
    const res = await importSessionsBackup(text)
    await store.refreshAllSessions()
    await store.refreshGhosts()
    statusMessage.value = `Imported ${res.imported} session(s) (${res.skippedDuplicates} duplicates skipped).`
  } catch (err) {
    statusMessage.value = err instanceof Error ? `Import error: ${err.message}` : 'Import failed.'
  } finally {
    input.value = ''
  }
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-5 pb-10">
    <!-- Top Stats + JSON Backup Controls -->
    <section class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
      <div class="flex items-center gap-5 tabular-nums">
        <div>
          <div class="text-[11px] uppercase tracking-wider text-slate-400">Total Sessions</div>
          <div class="text-2xl font-extrabold text-white">{{ store.allSessions.length }}</div>
        </div>
        <div class="h-8 w-px bg-slate-800" />
        <div>
          <div class="text-[11px] uppercase tracking-wider text-slate-400">Lifetime Distance</div>
          <div class="text-2xl font-extrabold text-cyan-300">
            {{ totalLifetimeMeters.toLocaleString() }}m
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          class="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          @click="handleExport"
        >
          <Download class="h-3.5 w-3.5 text-cyan-400" />
          Export JSON
        </button>
        <button
          class="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          @click="triggerImport"
        >
          <Upload class="h-3.5 w-3.5 text-emerald-400" />
          Import JSON
        </button>
        <input
          ref="fileInputRef"
          type="file"
          accept="application/json,.json"
          class="hidden"
          @change="handleImportFile"
        />
      </div>
    </section>

    <div
      v-if="statusMessage"
      class="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-200"
    >
      {{ statusMessage }}
    </div>

    <!-- Personal Records Leaderboard -->
    <section v-if="prRecords.length > 0" class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
      <div class="flex items-center gap-2">
        <Trophy class="h-4 w-4 text-yellow-400" />
        <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-300">
          Personal Bests by Preset &amp; Resistance
        </h2>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div
          v-for="pr in prRecords"
          :key="pr.id"
          class="flex items-center justify-between rounded-xl border border-yellow-500/20 bg-yellow-500/5 px-3.5 py-2.5 tabular-nums"
        >
          <div>
            <div class="text-sm font-bold text-white">
              {{ formatTargetLabel(pr.targetType, pr.targetValue) }}
              <span class="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-cyan-300">
                Lvl {{ pr.resistanceLevel }}
              </span>
            </div>
            <div class="text-[11px] text-slate-400">{{ formatShortDate(pr.date) }}</div>
          </div>
          <div class="text-right">
            <div class="text-base font-extrabold text-yellow-300">
              {{
                pr.targetType === 'distance'
                  ? formatDuration(pr.totalTimeSec, true)
                  : formatDistance(pr.totalDistanceMeters)
              }}
            </div>
            <div class="text-[11px] text-slate-400">{{ formatPace(pr.avgPaceSec500m) }}/500m</div>
          </div>
        </div>
      </div>
    </section>

    <!-- Session History Filters -->
    <section class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <Filter class="h-3.5 w-3.5" />
          Workout Log ({{ filteredSessions.length }})
        </div>

        <div class="flex flex-wrap gap-2 text-xs">
          <select
            v-model="filterPreset"
            class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
          >
            <option value="all">All Presets</option>
            <option v-for="p in availablePresets" :key="p.key" :value="p.key">
              {{ p.label }}
            </option>
          </select>

          <select
            v-model="filterResistance"
            class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
          >
            <option value="all">All Levels</option>
            <option v-for="lvl in availableResistances" :key="lvl" :value="String(lvl)">
              Level {{ lvl }}
            </option>
          </select>
        </div>
      </div>

      <div
        v-if="filteredSessions.length === 0"
        class="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-500"
      >
        No workouts logged yet. Complete a row (or test one in Simulator Mode) to see your history and ghost curves here.
      </div>

      <!-- Session Cards -->
      <div v-else class="space-y-2.5">
        <article
          v-for="session in filteredSessions"
          :key="session.id"
          class="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/75"
        >
          <button
            class="flex w-full items-center justify-between gap-3 p-3.5 text-left transition hover:bg-slate-800/40"
            @click="expandedId = expandedId === session.id ? null : (session.id ?? null)"
          >
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-bold text-white">
                  {{ formatTargetLabel(session.targetType, session.targetValue) }}
                </span>
                <span class="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium text-cyan-300">
                  Lvl {{ session.resistanceLevel }}
                </span>
                <span
                  v-if="!session.completed"
                  class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                >
                  Partial
                </span>
                <span
                  v-if="session.resistanceChanged"
                  class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
                >
                  Lvl varied
                </span>
              </div>
              <div class="text-xs text-slate-400">{{ formatShortDate(session.date) }}</div>
            </div>

            <div class="flex items-center gap-4 tabular-nums">
              <div class="text-right">
                <div class="text-sm font-bold text-white">
                  {{ formatDistance(session.totalDistanceMeters) }} · {{ formatDuration(session.totalTimeSec) }}
                </div>
                <div class="text-xs text-cyan-300">
                  {{ formatPace(session.avgPaceSec500m) }}/500m · {{ session.avgWatts }}W · {{ session.avgStrokeRate }} spm
                </div>
              </div>
              <ChevronUp v-if="expandedId === session.id" class="h-4 w-4 text-slate-400" />
              <ChevronDown v-else class="h-4 w-4 text-slate-400" />
            </div>
          </button>

          <!-- Expanded Details: Pace Sparkline + 500m Splits -->
          <div
            v-if="expandedId === session.id"
            class="border-t border-slate-800 bg-slate-950/60 p-4 space-y-4"
          >
            <!-- Pace Curve Chart -->
            <div v-if="buildPaceSparklinePath(session)" class="space-y-1">
              <div class="flex justify-between text-[11px] text-slate-400">
                <span>Pace Curve (higher = faster)</span>
                <span>{{ session.telemetry.length }} samples</span>
              </div>
              <svg viewBox="0 0 320 64" class="h-16 w-full rounded-lg bg-slate-900/90 p-1">
                <path
                  :d="buildPaceSparklinePath(session)"
                  fill="none"
                  stroke="#22d3ee"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </div>

            <!-- 500m Split Table -->
            <div
              v-if="compute500mSplits(session.telemetry, session.totalDistanceMeters, session.totalTimeSec).length > 0"
              class="overflow-x-auto"
            >
              <table class="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr class="border-b border-slate-800 text-slate-500">
                    <th class="pb-1.5">Split</th>
                    <th class="pb-1.5">Pace / 500m</th>
                    <th class="pb-1.5">Watts</th>
                    <th class="pb-1.5">SPM</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-800/50">
                  <tr
                    v-for="sp in compute500mSplits(
                      session.telemetry,
                      session.totalDistanceMeters,
                      session.totalTimeSec,
                    )"
                    :key="sp.splitIndex"
                  >
                    <td class="py-1.5 text-slate-300">{{ sp.startMeters }}–{{ sp.endMeters }}m</td>
                    <td class="py-1.5 font-semibold text-white">{{ formatPace(sp.paceSec500m) }}</td>
                    <td class="py-1.5 text-amber-300">{{ sp.avgWatts }}W</td>
                    <td class="py-1.5 text-emerald-300">{{ sp.avgStrokeRate }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="flex flex-wrap justify-end gap-2">
              <button
                v-if="session.completed && session.resistanceChanged"
                class="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                @click="handleIncludeInPrs(session)"
              >
                <Trophy class="h-3.5 w-3.5" />
                Include in PRs &amp; Avg
              </button>
              <button
                class="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                @click="handleDelete(session.id)"
              >
                <Trash2 class="h-3.5 w-3.5" />
                Delete Session
              </button>
            </div>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>
