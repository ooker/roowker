<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  Bluetooth,
  BluetoothConnected,
  Cpu,
  Gauge,
  Minus,
  Play,
  Plus,
  Trophy,
  Users,
  AlertCircle,
  Pencil,
  RotateCcw,
  Star,
  X,
} from 'lucide-vue-next'
import { useFtmsRower } from '../composables/useFtmsRower'
import { useFullscreenLandscape } from '../composables/useFullscreenLandscape'
import { useWorkoutStore } from '../stores/workoutStore'
import { formatDistance, formatDuration, formatPace, formatTargetLabel } from '../utils/formatters'

const rower = useFtmsRower()
const store = useWorkoutStore()
const fullscreen = useFullscreenLandscape()

const showCustom = ref(false)
const editingPresets = ref(false)
const customType = ref<'distance' | 'time'>('distance')
const customDistance = ref(2500)
const customMinutes = ref(10)

// Manual fallback pace draft inputs (avoid immediate clamping while typing on mobile)
const paceMinsInput = ref(String(Math.floor(store.manualTargetPaceSec / 60)))
const paceSecsInput = ref(String(store.manualTargetPaceSec % 60).padStart(2, '0'))

function syncDraftsFromStore() {
  paceMinsInput.value = String(Math.floor(store.manualTargetPaceSec / 60))
  paceSecsInput.value = String(store.manualTargetPaceSec % 60).padStart(2, '0')
}

function commitPaceFromDrafts(formatFields: boolean) {
  const parsedMins = Number.parseInt(paceMinsInput.value, 10)
  const parsedSecs = Number.parseInt(paceSecsInput.value, 10)

  if (!formatFields && (Number.isNaN(parsedMins) || Number.isNaN(parsedSecs))) {
    return
  }

  const mins = Number.isNaN(parsedMins) ? Math.floor(store.manualTargetPaceSec / 60) : parsedMins
  const secs = Number.isNaN(parsedSecs) ? store.manualTargetPaceSec % 60 : parsedSecs
  const clampedMins = Math.max(1, Math.min(9, mins))
  const clampedSecs = Math.max(0, Math.min(59, secs))
  store.manualTargetPaceSec = clampedMins * 60 + clampedSecs

  if (formatFields) {
    syncDraftsFromStore()
  }
}

function adjustManualPace(deltaSec: number) {
  store.manualTargetPaceSec = Math.max(60, Math.min(599, store.manualTargetPaceSec + deltaSec))
  syncDraftsFromStore()
}

function selectInputContents(event: FocusEvent) {
  const el = event.target as HTMLInputElement | null
  el?.select()
}

// Follow physical dial changes on the rower WITHOUT overwriting app-chosen level on connect or after app write
watch(
  () => rower.telemetry.value.resistanceLevel,
  (hwLevel, prevHwLevel) => {
    if (store.phase !== 'setup' || hwLevel === null) return
    if (prevHwLevel === null || prevHwLevel === undefined || hwLevel === prevHwLevel) return
    if (Date.now() - rower.lastResistanceWriteAt.value < 2500) return
    if (hwLevel !== store.resistanceLevel) {
      store.setResistanceLevel(hwLevel, false)
    }
  },
)

async function handleConnectBluetooth() {
  const ok = await rower.connectBluetooth()
  if (ok && rower.canWriteResistance.value) {
    // Push the user's selected resistance level right away
    void rower.setResistance(store.resistanceLevel, { sendStart: true })
  }
}

function saveCustomAsFavorite() {
  if (customType.value === 'distance') {
    store.addFavoritePreset('distance', Math.max(100, customDistance.value))
  } else {
    store.addFavoritePreset('time', Math.max(60, customMinutes.value * 60))
  }
  showCustom.value = false
}

function applyCustomOnce() {
  if (customType.value === 'distance') {
    store.setCustomTarget('distance', Math.max(100, customDistance.value))
  } else {
    store.setCustomTarget('time', Math.max(60, customMinutes.value * 60))
  }
  showCustom.value = false
}

function saveActiveCustomToFavorites() {
  if (store.targetType === 'distance' || store.targetType === 'time') {
    store.addFavoritePreset(store.targetType, store.targetValue)
  }
}

function handleStartReady() {
  if (fullscreen.autoLandscapeOnRow.value) {
    void fullscreen.enterFullscreenAndLandscape()
  }
  void store.armWorkout()
}
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 pb-10">
    <!-- Connection Card -->
    <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div
            class="flex h-10 w-10 items-center justify-center rounded-xl"
            :class="
              rower.isConnected.value
                ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-slate-800 text-slate-400'
            "
          >
            <BluetoothConnected v-if="rower.connectionState.value === 'connected'" class="h-5 w-5" />
            <Cpu v-else-if="rower.isSimulating.value" class="h-5 w-5 text-cyan-400" />
            <Bluetooth v-else class="h-5 w-5" />
          </div>
          <div>
            <div class="text-sm font-semibold text-white">
              {{ rower.deviceName.value || 'ZenRow 30 Rower' }}
            </div>
            <div class="text-xs text-slate-400">
              <span v-if="rower.connectionState.value === 'connected'" class="text-emerald-400">
                Connected via Web Bluetooth FTMS
              </span>
              <span v-else-if="rower.isSimulating.value" class="text-cyan-300">
                Simulator Mode active ({{ rower.telemetry.value.strokeRate.toFixed(0) }} spm ·
                {{ formatPace(rower.telemetry.value.instantPaceSec500m) }}/500m)
              </span>
              <span v-else-if="rower.connectionState.value === 'connecting'" class="text-amber-300">
                Connecting...
              </span>
              <span v-else>
                Not connected — pair in browser (not Android OS Bluetooth settings)
              </span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            v-if="!rower.isConnected.value"
            class="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 active:scale-95"
            @click="handleConnectBluetooth"
          >
            <Bluetooth class="h-4 w-4" />
            Connect BLE
          </button>

          <button
            v-if="!rower.isSimulating.value"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700 active:scale-95"
            @click="rower.startSimulator(store.resistanceLevel)"
          >
            <Cpu class="h-4 w-4 text-cyan-400" />
            Simulator
          </button>

          <button
            v-if="rower.isConnected.value"
            class="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
            @click="rower.disconnect()"
          >
            Disconnect
          </button>
        </div>
      </div>

      <div
        v-if="rower.lastError.value"
        class="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
      >
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
        <span>{{ rower.lastError.value }}</span>
      </div>
    </section>

    <!-- Workout Preset Selection -->
    <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Workout Target
        </h2>
        <div class="flex items-center gap-3">
          <button
            class="inline-flex items-center gap-1 text-xs font-medium transition"
            :class="editingPresets ? 'text-amber-300' : 'text-slate-400 hover:text-slate-200'"
            @click="editingPresets = !editingPresets"
          >
            <Pencil class="h-3 w-3" />
            {{ editingPresets ? 'Done' : 'Edit' }}
          </button>
          <button
            class="text-xs font-medium transition"
            :class="showCustom ? 'text-cyan-400' : 'text-slate-400 hover:text-slate-200'"
            @click="showCustom = !showCustom"
          >
            {{ showCustom ? 'Hide Custom' : '+ Custom' }}
          </button>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div v-for="preset in store.allPresets" :key="preset.id" class="relative">
          <button
            class="w-full rounded-xl border px-3 py-2.5 text-sm font-semibold transition active:scale-95"
            :class="
              store.selectedPresetId === preset.id
                ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.18)]'
                : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
            "
            @click="
              showCustom = false;
              store.selectPreset(preset)
            "
          >
            {{ preset.label }}
          </button>

          <!-- Remove Favorite Badge (visible in Edit mode, never on Free Row) -->
          <button
            v-if="editingPresets && preset.targetType !== 'free'"
            type="button"
            class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-rose-400/60 bg-rose-600 text-white shadow hover:bg-rose-500 active:scale-90"
            :title="`Remove ${preset.label}`"
            @click.stop="store.removeFavoritePreset(preset.id)"
          >
            <X class="h-3 w-3" />
          </button>
        </div>
      </div>

      <!-- Active One-Off Custom Target Indicator -->
      <div
        v-if="store.selectedPresetId === 'custom'"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-2 text-xs"
      >
        <span class="font-semibold text-cyan-200">
          Custom Target: {{ formatTargetLabel(store.targetType, store.targetValue) }}
        </span>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 px-2.5 py-1 font-semibold text-cyan-200 hover:bg-cyan-500/30"
          @click="saveActiveCustomToFavorites"
        >
          <Star class="h-3.5 w-3.5" />
          Save to Favorites
        </button>
      </div>

      <!-- Reset Defaults Link (shown in Edit mode) -->
      <div v-if="editingPresets" class="flex items-center justify-between pt-0.5 text-[11px] text-slate-400">
        <span>Tap × to remove presets (Free Row stays pinned).</span>
        <button
          type="button"
          class="inline-flex items-center gap-1 text-slate-300 underline-offset-2 hover:text-cyan-300 hover:underline"
          @click="store.resetDefaultPresets()"
        >
          <RotateCcw class="h-3 w-3" />
          Reset defaults
        </button>
      </div>

      <!-- Custom Distance / Time Panel -->
      <div
        v-if="showCustom"
        class="rounded-xl border border-slate-800 bg-slate-950/80 p-3 flex flex-wrap items-end gap-3"
      >
        <div class="flex rounded-lg bg-slate-900 p-1 text-xs">
          <button
            class="rounded-md px-2.5 py-1 font-medium"
            :class="customType === 'distance' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'"
            @click="customType = 'distance'"
          >
            Distance (m)
          </button>
          <button
            class="rounded-md px-2.5 py-1 font-medium"
            :class="customType === 'time' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400'"
            @click="customType = 'time'"
          >
            Time (min)
          </button>
        </div>

        <label v-if="customType === 'distance'" class="flex-1 min-w-28">
          <span class="block text-[11px] text-slate-400 mb-1">Meters</span>
          <input
            v-model.number="customDistance"
            type="number"
            min="100"
            max="42195"
            step="100"
            class="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white tabular-nums"
          />
        </label>
        <label v-else class="flex-1 min-w-28">
          <span class="block text-[11px] text-slate-400 mb-1">Minutes</span>
          <input
            v-model.number="customMinutes"
            type="number"
            min="1"
            max="180"
            step="1"
            class="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-white tabular-nums"
          />
        </label>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 active:scale-95"
            @click="saveCustomAsFavorite"
          >
            <Star class="h-3.5 w-3.5" />
            Save Favorite
          </button>
          <button
            type="button"
            class="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 active:scale-95"
            @click="applyCustomOnce"
          >
            Use Once
          </button>
        </div>
      </div>
    </section>

    <!-- Resistance Level (1-32) -->
    <section class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <Gauge class="h-4 w-4 text-cyan-400" />
          <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">
            ZenRow Resistance Level
          </h2>
        </div>
        <div class="flex items-center gap-2">
          <span
            v-if="rower.telemetry.value.resistanceLevel !== null"
            class="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
            :class="
              rower.telemetry.value.resistanceLevel === store.resistanceLevel
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-amber-500/15 text-amber-300'
            "
          >
            Rower: Lvl {{ rower.telemetry.value.resistanceLevel }}
          </span>
          <button
            v-if="
              rower.canWriteResistance.value &&
              rower.telemetry.value.resistanceLevel !== null &&
              rower.telemetry.value.resistanceLevel !== store.resistanceLevel
            "
            class="rounded-full border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
            @click="rower.setResistance(store.resistanceLevel, { sendStart: true })"
          >
            Send Lvl {{ store.resistanceLevel }}
          </button>
        </div>
      </div>

      <div class="flex items-center gap-3">
        <button
          class="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 active:scale-95"
          @click="store.setResistanceLevel(store.resistanceLevel - 1, true)"
        >
          <Minus class="h-4 w-4" />
        </button>

        <div class="flex-1 space-y-1">
          <input
            :value="store.resistanceLevel"
            type="range"
            min="1"
            max="32"
            step="1"
            class="w-full accent-cyan-400"
            @input="
              store.setResistanceLevel(Number(($event.target as HTMLInputElement).value), true)
            "
          />
          <div class="flex justify-between text-[10px] text-slate-500 tabular-nums">
            <span>1 (Light)</span>
            <span>16 (Mid)</span>
            <span>32 (Max)</span>
          </div>
        </div>

        <button
          class="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 active:scale-95"
          @click="store.setResistanceLevel(store.resistanceLevel + 1, true)"
        >
          <Plus class="h-4 w-4" />
        </button>

        <div
          class="flex h-11 w-14 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/10 text-xl font-bold text-cyan-300 tabular-nums"
        >
          {{ store.resistanceLevel }}
        </div>
      </div>
    </section>

    <!-- Ghost Preview Card -->
    <section
      v-if="store.targetType !== 'free'"
      class="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Loaded Ghosts (Level {{ store.resistanceLevel }})
        </h2>

        <!-- Dot 3 Mode Toggle -->
        <div
          v-if="store.qualifyingSessions.length > 0"
          class="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]"
        >
          <button
            class="rounded-md px-2.5 py-1 font-medium transition"
            :class="
              store.secondaryGhostMode === 'average'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="store.secondaryGhostMode = 'average'"
          >
            Dot 3: Average
          </button>
          <button
            class="rounded-md px-2.5 py-1 font-medium transition"
            :class="
              store.secondaryGhostMode === 'last'
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="store.secondaryGhostMode = 'last'"
          >
            Dot 3: Last Row
          </button>
        </div>
      </div>

      <!-- Existing History Preview -->
      <div v-if="store.qualifyingSessions.length > 0" class="grid grid-cols-2 gap-3">
        <div class="rounded-xl border border-yellow-500/25 bg-yellow-500/5 p-3">
          <div class="mb-1 flex items-center gap-1.5 text-xs font-semibold text-yellow-300">
            <Trophy class="h-3.5 w-3.5" />
            Personal Best (PR)
          </div>
          <div class="text-lg font-bold text-white tabular-nums">
            {{
              store.targetType === 'distance'
                ? formatDuration(store.prGhost?.totalTimeSec, true)
                : formatDistance(store.prGhost?.totalDistanceMeters)
            }}
          </div>
          <div class="text-xs text-slate-400 tabular-nums">
            {{ formatPace(store.prGhost?.avgPaceSec500m) }} / 500m
          </div>
        </div>

        <div class="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
          <div class="mb-1 flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <Users class="h-3.5 w-3.5" />
            {{ store.secondaryGhost?.label || 'Average' }}
          </div>
          <div class="text-lg font-bold text-white tabular-nums">
            {{
              store.targetType === 'distance'
                ? formatDuration(store.secondaryGhost?.totalTimeSec, true)
                : formatDistance(store.secondaryGhost?.totalDistanceMeters)
            }}
          </div>
          <div class="text-xs text-slate-400 tabular-nums">
            {{ formatPace(store.secondaryGhost?.avgPaceSec500m) }} / 500m
          </div>
        </div>
      </div>

      <!-- First-Run Fallback -->
      <div v-else class="rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-3.5 space-y-2.5">
        <p class="text-xs text-slate-300">
          No completed rows yet for this preset at <strong class="text-cyan-300">Level {{ store.resistanceLevel }}</strong>.
          Set a manual target 500m split to pace against (your PR dot unlocks after your first completed row):
        </p>
        <div class="flex flex-wrap items-center gap-2 text-sm tabular-nums">
          <span class="text-xs text-slate-400">Target Split:</span>
          <button
            type="button"
            class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 active:scale-95"
            @click="adjustManualPace(-5)"
          >
            -5s
          </button>
          <input
            v-model="paceMinsInput"
            type="text"
            inputmode="numeric"
            maxlength="1"
            aria-label="Target split minutes"
            class="w-12 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-center text-white"
            @focus="selectInputContents"
            @input="commitPaceFromDrafts(false)"
            @blur="commitPaceFromDrafts(true)"
          />
          <span class="text-slate-400">:</span>
          <input
            v-model="paceSecsInput"
            type="text"
            inputmode="numeric"
            maxlength="2"
            aria-label="Target split seconds"
            class="w-14 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-center text-white"
            @focus="selectInputContents"
            @input="commitPaceFromDrafts(false)"
            @blur="commitPaceFromDrafts(true)"
          />
          <button
            type="button"
            class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 active:scale-95"
            @click="adjustManualPace(5)"
          >
            +5s
          </button>
          <span class="text-xs text-slate-400">/ 500m</span>
        </div>
      </div>
    </section>

    <!-- Optional Auto-Landscape Preference -->
    <label
      v-if="fullscreen.isSupported"
      class="flex cursor-pointer items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/50 px-3.5 py-2.5 text-xs text-slate-300"
    >
      <span>Auto-switch to fullscreen landscape when starting a row</span>
      <input
        v-model="fullscreen.autoLandscapeOnRow.value"
        type="checkbox"
        class="h-4 w-4 rounded accent-cyan-400"
      />
    </label>

    <!-- Primary CTA -->
    <button
      class="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 py-4 text-base font-extrabold tracking-wide text-slate-950 shadow-[0_0_28px_rgba(34,211,238,0.3)] transition hover:brightness-110 active:scale-[0.99]"
      @click="handleStartReady"
    >
      <Play class="h-5 w-5 fill-slate-950" />
      {{ rower.isConnected.value ? 'Ready — Pull to Start' : 'Ready (Connect or Simulate)' }}
    </button>
  </div>
</template>
