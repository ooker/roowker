<script setup lang="ts">
import { computed } from 'vue'
import { Bug, Trash2, X, Radio, SlidersHorizontal } from 'lucide-vue-next'
import { useFtmsRower } from '../composables/useFtmsRower'

defineProps<{
  open: boolean
}>()

defineEmits<{
  close: []
}>()

const {
  connectionState,
  deviceName,
  resistanceRange,
  packetLog,
  isSimulating,
  simulatorSplitPackets,
  simulatorIntensity,
  clearPacketLog,
} = useFtmsRower()

const latestPacket = computed(() => packetLog.value[0] ?? null)

const activeFlagLabels = computed(() => {
  const pkt = latestPacket.value?.parsed
  if (!pkt) return []
  const flags = pkt.flags
  const labels: string[] = []
  labels.push((flags & 0x0001) === 0 ? 'Bit0=0 Stroke' : 'Bit0=1 MoreData')
  if (flags & 0x0002) labels.push('AvgSPM')
  if (flags & 0x0004) labels.push('Dist')
  if (flags & 0x0008) labels.push('Pace')
  if (flags & 0x0010) labels.push('AvgPace')
  if (flags & 0x0020) labels.push('Watts')
  if (flags & 0x0040) labels.push('AvgWatts')
  if (flags & 0x0080) labels.push('Resist')
  if (flags & 0x0100) labels.push('Energy')
  if (flags & 0x0200) labels.push('HR')
  if (flags & 0x0400) labels.push('MET')
  if (flags & 0x0800) labels.push('Elapsed')
  if (flags & 0x1000) labels.push('Remain')
  return labels
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      @click.self="$emit('close')"
    >
      <div
        class="flex h-full w-full max-w-lg flex-col border-l border-slate-800 bg-slate-950 shadow-2xl"
      >
        <div class="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div class="flex items-center gap-2">
            <Bug class="h-5 w-5 text-cyan-400" />
            <div>
              <h2 class="text-sm font-semibold text-white">BLE FTMS Packet Inspector</h2>
              <p class="text-xs text-slate-400">
                {{ deviceName || 'No device' }} · <span class="uppercase">{{ connectionState }}</span>
              </p>
            </div>
          </div>
          <div class="flex items-center gap-1">
            <button
              class="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              title="Clear log"
              @click="clearPacketLog"
            >
              <Trash2 class="h-4 w-4" />
            </button>
            <button
              class="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              @click="$emit('close')"
            >
              <X class="h-5 w-5" />
            </button>
          </div>
        </div>

        <div class="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <!-- 0x2AD6 Resistance Range -->
          <div class="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div class="mb-1 flex items-center gap-1.5 font-semibold text-slate-300">
              <Radio class="h-3.5 w-3.5 text-cyan-400" />
              0x2AD6 Supported Resistance Range
            </div>
            <div v-if="resistanceRange" class="grid grid-cols-4 gap-2 text-slate-300 tabular-nums">
              <div>
                <span class="text-slate-500">Min:</span> {{ resistanceRange.min }}
              </div>
              <div>
                <span class="text-slate-500">Max:</span> {{ resistanceRange.max }}
              </div>
              <div>
                <span class="text-slate-500">Inc:</span> {{ resistanceRange.increment }}
              </div>
              <div>
                <span class="text-slate-500">Scale:</span> {{ resistanceRange.scaleFactor }}x
              </div>
            </div>
            <p v-else class="text-slate-500">
              Not reported by device (defaulting to 1–32 integer range).
            </p>
          </div>

          <!-- Simulator Controls -->
          <div
            v-if="isSimulating"
            class="rounded-xl border border-cyan-900/60 bg-cyan-950/20 p-3 space-y-2.5"
          >
            <div class="flex items-center gap-1.5 font-semibold text-cyan-300">
              <SlidersHorizontal class="h-3.5 w-3.5" />
              Simulator Tuning
            </div>
            <label class="block">
              <div class="mb-1 flex justify-between text-slate-300">
                <span>Effort / Intensity</span>
                <span class="font-mono text-cyan-300">{{ Math.round(simulatorIntensity * 100) }}%</span>
              </div>
              <input
                v-model.number="simulatorIntensity"
                type="range"
                min="0.7"
                max="1.35"
                step="0.05"
                class="w-full accent-cyan-400"
              />
            </label>
            <label class="flex cursor-pointer items-center justify-between text-slate-300">
              <span>Simulate OEM split packets (More Data = 1)</span>
              <input
                v-model="simulatorSplitPackets"
                type="checkbox"
                class="h-4 w-4 rounded accent-cyan-400"
              />
            </label>
          </div>

          <!-- Latest Decoded Summary -->
          <div v-if="latestPacket" class="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2">
            <div class="flex items-center justify-between">
              <span class="font-semibold text-slate-200">Latest 0x2AD1 Flags: {{ latestPacket.flagsHex }}</span>
              <span class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-cyan-300">
                {{ latestPacket.source }}
              </span>
            </div>
            <div class="flex flex-wrap gap-1">
              <span
                v-for="flag in activeFlagLabels"
                :key="flag"
                class="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300"
              >
                {{ flag }}
              </span>
            </div>
            <pre class="overflow-x-auto rounded-lg bg-slate-950 p-2 font-mono text-[11px] text-emerald-300">{{ JSON.stringify(latestPacket.parsed, null, 2) }}</pre>
          </div>

          <!-- Raw Packet Feed -->
          <div>
            <h3 class="mb-2 font-semibold text-slate-400">Raw Notifications (last {{ packetLog.length }})</h3>
            <div v-if="packetLog.length === 0" class="rounded-xl border border-dashed border-slate-800 p-6 text-center text-slate-500">
              Connect your ZenRow 30 or enable Simulator Mode to inspect live 0x2AD1 packets.
            </div>
            <div v-else class="space-y-1.5">
              <div
                v-for="(entry, idx) in packetLog"
                :key="`${entry.timestamp}-${idx}`"
                class="rounded-lg border border-slate-800/80 bg-slate-900/50 p-2 font-mono text-[11px]"
              >
                <div class="mb-1 flex items-center justify-between text-slate-400">
                  <span>{{ new Date(entry.timestamp).toLocaleTimeString() }} · {{ entry.flagsHex }}</span>
                  <span v-if="entry.parsed.totalDistanceMeters !== undefined" class="text-cyan-300">
                    {{ entry.parsed.totalDistanceMeters }}m
                  </span>
                </div>
                <div class="break-all text-slate-200">{{ entry.hex }}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
