<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Activity, Bug, Gauge, History, Maximize2, Minimize2, Waves } from 'lucide-vue-next'
import SetupView from './components/SetupView.vue'
import ActiveRowView from './components/ActiveRowView.vue'
import SummaryView from './components/SummaryView.vue'
import MonitorView from './components/MonitorView.vue'
import HistoryView from './components/HistoryView.vue'
import BleDebugDrawer from './components/BleDebugDrawer.vue'
import { useFtmsRower } from './composables/useFtmsRower'
import { useFullscreenLandscape } from './composables/useFullscreenLandscape'
import { useWorkoutStore } from './stores/workoutStore'

const activeTab = ref<'row' | 'monitor' | 'history'>('row')
const debugOpen = ref(false)

const rower = useFtmsRower()
const store = useWorkoutStore()
const fullscreen = useFullscreenLandscape()

const isActiveWorkout = computed(
  () => store.phase === 'armed' || store.phase === 'rowing' || store.phase === 'paused',
)

onMounted(() => {
  void store.refreshGhosts()
  void store.refreshAllSessions()
})
</script>

<template>
  <div class="min-h-[100dvh] bg-[#090d16] text-slate-100">
    <!-- Top App Header (hidden during active rowing to maximize landscape screen height) -->
    <header
      v-if="!isActiveWorkout"
      class="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090d16]/90 backdrop-blur-md"
    >
      <div class="mx-auto flex max-w-6xl items-center justify-between gap-1.5 px-3 py-2 sm:gap-2 sm:px-4 sm:py-2.5">
        <!-- Brand -->
        <div class="flex items-center gap-2 shrink-0">
          <div class="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Waves class="h-5 w-5" />
          </div>
          <div class="hidden sm:block">
            <h1 class="text-sm font-black tracking-wide text-white leading-none">ROOWKER</h1>
            <p class="text-[10px] font-medium text-slate-400">3-Dot Ghost Pacer</p>
          </div>
        </div>

        <!-- Tabs -->
        <nav class="flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-xs">
          <button
            class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold transition sm:gap-1.5 sm:px-3"
            :class="
              activeTab === 'row'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="activeTab = 'row'"
          >
            <Activity class="h-3.5 w-3.5" />
            Row
          </button>
          <button
            class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold transition sm:gap-1.5 sm:px-3"
            :class="
              activeTab === 'monitor'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="activeTab = 'monitor'"
          >
            <Gauge class="h-3.5 w-3.5" />
            Monitor
          </button>
          <button
            class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold transition sm:gap-1.5 sm:px-3"
            :class="
              activeTab === 'history'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            "
            @click="activeTab = 'history'"
          >
            <History class="h-3.5 w-3.5" />
            History
          </button>
        </nav>

        <!-- BLE Status + Fullscreen + Debug Inspector -->
        <div class="flex items-center gap-2">
          <span
            class="hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex"
            :class="
              rower.connectionState.value === 'connected'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : rower.isSimulating.value
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                  : 'border-slate-800 bg-slate-900 text-slate-400'
            "
          >
            <span
              class="h-2 w-2 rounded-full"
              :class="
                rower.connectionState.value === 'connected'
                  ? 'bg-emerald-400'
                  : rower.isSimulating.value
                    ? 'bg-cyan-400 animate-pulse'
                    : 'bg-slate-600'
              "
            />
            {{
              rower.connectionState.value === 'connected'
                ? 'BLE Live'
                : rower.isSimulating.value
                  ? 'Simulator'
                  : 'Offline'
            }}
          </span>

          <button
            v-if="fullscreen.isSupported"
            class="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition active:scale-95"
            :class="
              fullscreen.isFullscreen.value
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-cyan-300'
            "
            :title="
              fullscreen.isFullscreen.value
                ? 'Exit fullscreen & unlock orientation'
                : 'Switch to fullscreen landscape mode'
            "
            @click="fullscreen.toggleFullscreen()"
          >
            <Minimize2 v-if="fullscreen.isFullscreen.value" class="h-3.5 w-3.5 text-cyan-400" />
            <Maximize2 v-else class="h-3.5 w-3.5" />
            <span>{{ fullscreen.isFullscreen.value ? 'Exit Full' : 'Landscape' }}</span>
          </button>

          <button
            class="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-400 transition hover:border-slate-700 hover:text-cyan-300"
            title="BLE FTMS Packet Inspector"
            @click="debugOpen = true"
          >
            <Bug class="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>

    <!-- Main View Content -->
    <main :class="isActiveWorkout ? 'px-3 landscape:px-4' : 'px-4 pt-4'">
      <template v-if="isActiveWorkout">
        <ActiveRowView @open-debug="debugOpen = true" />
      </template>
      <template v-else-if="activeTab === 'monitor'">
        <MonitorView />
      </template>
      <template v-else-if="activeTab === 'history'">
        <HistoryView />
      </template>
      <template v-else-if="store.phase === 'summary'">
        <SummaryView />
      </template>
      <template v-else>
        <SetupView />
      </template>
    </main>

    <BleDebugDrawer :open="debugOpen" @close="debugOpen = false" />
  </div>
</template>
