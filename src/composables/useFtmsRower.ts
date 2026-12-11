import { computed, ref } from 'vue'
import type {
  BlePacketLogEntry,
  FtmsRowerPacket,
  LiveTelemetry,
  ResistanceRange,
} from '../types/workout'
import {
  FTMS_CONTROL_POINT_UUID,
  FTMS_SERVICE_UUID,
  ROWER_DATA_CHAR_UUID,
  SUPPORTED_RESISTANCE_RANGE_UUID,
  dataViewToHex,
  encodeRowerData,
  normalizeResistance,
  parseRowerData,
  parseSupportedResistanceRange,
} from '../utils/ftmsParser'

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'simulating'

const MAX_PACKET_LOG = 50

const initialTelemetry = (): LiveTelemetry => ({
  strokeRate: 0,
  strokeCount: 0,
  avgStrokeRate: 0,
  rawDistanceMeters: 0,
  instantPaceSec500m: 0,
  avgPaceSec500m: 0,
  watts: 0,
  avgWatts: 0,
  resistanceLevel: null,
  heartRate: undefined,
  rawElapsedTimeSec: 0,
  lastPacketAt: 0,
})

// Singleton reactive state so all views share one active rower connection
const connectionState = ref<ConnectionState>('disconnected')
const deviceName = ref<string>('')
const lastError = ref<string | null>(null)
const telemetry = ref<LiveTelemetry>(initialTelemetry())
const resistanceRange = ref<ResistanceRange | null>(null)
const packetLog = ref<BlePacketLogEntry[]>([])
const simulatorSplitPackets = ref(false)
const simulatorIntensity = ref(1.0) // 0.75 (easy) .. 1.3 (sprint)
const simulatorResistance = ref(14)

let bluetoothDevice: BluetoothDevice | null = null
let rowerDataChar: BluetoothRemoteGATTCharacteristic | null = null
let controlPointChar: BluetoothRemoteGATTCharacteristic | null = null
let intentionalDisconnect = false
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let simulatorTimer: ReturnType<typeof setInterval> | null = null

// Simulator internal physics state
let simElapsedSec = 0
let simDistanceMeters = 0
let simStrokesFloat = 0

// Listeners invoked whenever a merged telemetry update arrives
type TelemetryListener = (t: LiveTelemetry, packet: FtmsRowerPacket) => void
const telemetryListeners = new Set<TelemetryListener>()

function mergePacket(packet: FtmsRowerPacket, view: DataView, source: 'ble' | 'sim') {
  const prev = telemetry.value
  const next: LiveTelemetry = { ...prev, lastPacketAt: Date.now() }

  if (packet.strokeRate !== undefined) next.strokeRate = packet.strokeRate
  if (packet.strokeCount !== undefined) next.strokeCount = packet.strokeCount
  if (packet.avgStrokeRate !== undefined) next.avgStrokeRate = packet.avgStrokeRate
  if (packet.totalDistanceMeters !== undefined) next.rawDistanceMeters = packet.totalDistanceMeters
  if (packet.instantPaceSec500m !== undefined) next.instantPaceSec500m = packet.instantPaceSec500m
  if (packet.avgPaceSec500m !== undefined) next.avgPaceSec500m = packet.avgPaceSec500m
  if (packet.instantPowerWatts !== undefined) next.watts = Math.max(0, packet.instantPowerWatts)
  if (packet.avgPowerWatts !== undefined) next.avgWatts = Math.max(0, packet.avgPowerWatts)
  if (packet.resistanceLevelRaw !== undefined) {
    next.resistanceLevel = normalizeResistance(packet.resistanceLevelRaw, resistanceRange.value)
  }
  if (packet.heartRateBpm !== undefined && packet.heartRateBpm > 0) {
    next.heartRate = packet.heartRateBpm
  }
  if (packet.elapsedTimeSec !== undefined) next.rawElapsedTimeSec = packet.elapsedTimeSec

  telemetry.value = next

  const entry: BlePacketLogEntry = {
    timestamp: Date.now(),
    hex: dataViewToHex(view),
    flagsHex: `0x${packet.flags.toString(16).padStart(4, '0').toUpperCase()}`,
    parsed: packet,
    source,
  }
  packetLog.value = [entry, ...packetLog.value.slice(0, MAX_PACKET_LOG - 1)]

  telemetryListeners.forEach((cb) => cb(next, packet))
}

function handleCharacteristicValueChanged(event: Event) {
  const char = event.target as BluetoothRemoteGATTCharacteristic
  if (!char.value) return
  const parsed = parseRowerData(char.value)
  mergePacket(parsed, char.value, 'ble')
}

async function subscribeToGatt(device: BluetoothDevice) {
  if (!device.gatt) throw new Error('Bluetooth device has no GATT server.')

  const server = await device.gatt.connect()
  const service = await server.getPrimaryService(FTMS_SERVICE_UUID)

  // Optional: read 0x2AD6 Supported Resistance Level Range
  try {
    const rangeChar = await service.getCharacteristic(SUPPORTED_RESISTANCE_RANGE_UUID)
    const rangeView = await rangeChar.readValue()
    resistanceRange.value = parseSupportedResistanceRange(rangeView)
  } catch {
    resistanceRange.value = null
  }

  // Optional: get 0x2AD9 Fitness Machine Control Point
  try {
    controlPointChar = await service.getCharacteristic(FTMS_CONTROL_POINT_UUID)
  } catch {
    controlPointChar = null
  }

  // Subscribe to 0x2AD1 Rower Data notifications
  rowerDataChar = await service.getCharacteristic(ROWER_DATA_CHAR_UUID)
  rowerDataChar.addEventListener('characteristicvaluechanged', handleCharacteristicValueChanged)
  await rowerDataChar.startNotifications()

  connectionState.value = 'connected'
  lastError.value = null
}

function handleDisconnect() {
  if (intentionalDisconnect) {
    connectionState.value = 'disconnected'
    return
  }

  connectionState.value = 'reconnecting'
  lastError.value = 'Connection lost — attempting to reconnect...'

  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = setTimeout(async () => {
    if (!bluetoothDevice || intentionalDisconnect) return
    try {
      await subscribeToGatt(bluetoothDevice)
    } catch {
      connectionState.value = 'disconnected'
      lastError.value = 'Rower disconnected. Tap Connect to pair again.'
    }
  }, 1500)
}

async function connectBluetooth() {
  stopSimulator()
  lastError.value = null

  if (typeof navigator === 'undefined' || !navigator.bluetooth) {
    lastError.value =
      'Web Bluetooth is unavailable in this browser. Use Android Chrome over HTTPS or enable Simulator Mode.'
    return false
  }

  try {
    intentionalDisconnect = false
    connectionState.value = 'connecting'

    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FTMS_SERVICE_UUID] }],
      optionalServices: [FTMS_SERVICE_UUID],
    })

    bluetoothDevice = device
    deviceName.value = device.name || 'FTMS Rower'
    device.addEventListener('gattserverdisconnected', handleDisconnect)

    await subscribeToGatt(device)
    return true
  } catch (err) {
    connectionState.value = 'disconnected'
    const message = err instanceof Error ? err.message : String(err)
    if (!message.toLowerCase().includes('cancel')) {
      lastError.value = message
    }
    return false
  }
}

async function disconnect() {
  intentionalDisconnect = true
  stopSimulator()
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (rowerDataChar) {
    try {
      rowerDataChar.removeEventListener(
        'characteristicvaluechanged',
        handleCharacteristicValueChanged,
      )
      await rowerDataChar.stopNotifications()
    } catch {
      // Ignore cleanup errors
    }
    rowerDataChar = null
  }
  if (bluetoothDevice) {
    bluetoothDevice.removeEventListener('gattserverdisconnected', handleDisconnect)
    if (bluetoothDevice.gatt?.connected) {
      bluetoothDevice.gatt.disconnect()
    }
    bluetoothDevice = null
  }
  controlPointChar = null
  deviceName.value = ''
  connectionState.value = 'disconnected'
  telemetry.value = initialTelemetry()
}

async function setResistance(level: number): Promise<boolean> {
  const clamped = Math.max(1, Math.min(32, Math.round(level)))

  if (connectionState.value === 'simulating') {
    simulatorResistance.value = clamped
    return true
  }

  if (!controlPointChar) return false

  try {
    // Request control first (OpCode 0x00)
    await controlPointChar.writeValue(new Uint8Array([0x00]))
    const scale = resistanceRange.value?.scaleFactor ?? 1
    const rawTarget = Math.round(clamped / scale)

    // Standard FTMS OpCode 0x04 takes uint8 (0.1 resolution or raw OEM 1..32); fallback to sint16 if > 255
    const payload =
      rawTarget <= 255
        ? new Uint8Array([0x04, rawTarget])
        : new Uint8Array([0x04, rawTarget & 0xff, (rawTarget >> 8) & 0xff])

    await controlPointChar.writeValue(payload)
    return true
  } catch (err) {
    lastError.value =
      err instanceof Error ? `Resistance write failed: ${err.message}` : 'Resistance write failed'
    return false
  }
}

function startSimulator(initialResistance = 14) {
  if (connectionState.value === 'connected') {
    void disconnect()
  }
  stopSimulator()

  simulatorResistance.value = initialResistance
  simElapsedSec = 0
  simDistanceMeters = 0
  simStrokesFloat = 0
  telemetry.value = initialTelemetry()
  resistanceRange.value = { min: 1, max: 32, increment: 1, scaleFactor: 1 }
  deviceName.value = 'ZenRow 30 (Simulator)'
  connectionState.value = 'simulating'
  lastError.value = null

  // Emit realistic 1Hz FTMS 0x2AD1 packets (or 2Hz split packets when split mode enabled)
  const tickMs = 1000
  simulatorTimer = setInterval(() => {
    simElapsedSec += 1

    const intensity = simulatorIntensity.value
    const wave = Math.sin(simElapsedSec * 0.14) * 1.4 + (Math.random() - 0.5) * 0.8
    const strokeRate = Math.max(18, Math.min(36, Math.round((25 * intensity + wave) * 2) / 2))
    simStrokesFloat += strokeRate / 60

    // Realistic rowing speed ~3.6 - 4.7 m/s scaled by intensity and slight resistance factor
    const resistanceFactor = 0.94 + (simulatorResistance.value / 32) * 0.12
    const speedMps = Math.max(
      2.4,
      (3.95 * intensity + Math.sin(simElapsedSec * 0.1) * 0.15 + (Math.random() - 0.5) * 0.1) *
        resistanceFactor,
    )
    simDistanceMeters += speedMps

    const instantPaceSec500m = Math.round(500 / speedMps)
    const avgPaceSec500m =
      simDistanceMeters > 1 ? Math.round((simElapsedSec / simDistanceMeters) * 500) : instantPaceSec500m
    // Classic Concept2-style watts approximation: W = 2.80 / (pace_per_meter^3)
    const pacePerMeter = 1 / speedMps
    const instantPowerWatts = Math.round(2.8 / (pacePerMeter * pacePerMeter * pacePerMeter))
    const avgPowerWatts = Math.round(instantPowerWatts * 0.97)
    const heartRateBpm = Math.min(182, Math.round(112 + simElapsedSec * 0.18 + intensity * 24))

    if (simulatorSplitPackets.value) {
      // Simulate OEM split notifications across two sequential packets
      const viewA = encodeRowerData({
        moreData: false,
        strokeRate,
        strokeCount: Math.floor(simStrokesFloat),
        totalDistanceMeters: Math.floor(simDistanceMeters),
        instantPaceSec500m,
        avgPaceSec500m,
      })
      mergePacket(parseRowerData(viewA), viewA, 'sim')

      const viewB = encodeRowerData({
        moreData: true,
        instantPowerWatts,
        avgPowerWatts,
        resistanceLevelRaw: simulatorResistance.value,
        heartRateBpm,
        elapsedTimeSec: simElapsedSec,
      })
      mergePacket(parseRowerData(viewB), viewB, 'sim')
    } else {
      const view = encodeRowerData({
        moreData: false,
        strokeRate,
        strokeCount: Math.floor(simStrokesFloat),
        avgStrokeRate: Math.round(strokeRate * 2) / 2,
        totalDistanceMeters: Math.floor(simDistanceMeters),
        instantPaceSec500m,
        avgPaceSec500m,
        instantPowerWatts,
        avgPowerWatts,
        resistanceLevelRaw: simulatorResistance.value,
        heartRateBpm,
        elapsedTimeSec: simElapsedSec,
      })
      mergePacket(parseRowerData(view), view, 'sim')
    }
  }, tickMs)
}

function stopSimulator() {
  if (simulatorTimer) {
    clearInterval(simulatorTimer)
    simulatorTimer = null
  }
  if (connectionState.value === 'simulating') {
    connectionState.value = 'disconnected'
    deviceName.value = ''
    telemetry.value = initialTelemetry()
  }
}

function clearPacketLog() {
  packetLog.value = []
}

function onTelemetry(listener: TelemetryListener) {
  telemetryListeners.add(listener)
  return () => {
    telemetryListeners.delete(listener)
  }
}

export function useFtmsRower() {
  const isConnected = computed(
    () => connectionState.value === 'connected' || connectionState.value === 'simulating',
  )
  const isSimulating = computed(() => connectionState.value === 'simulating')
  const isBluetoothSupported = computed(
    () => typeof navigator !== 'undefined' && 'bluetooth' in navigator,
  )
  const canWriteResistance = computed(
    () => connectionState.value === 'simulating' || controlPointChar !== null,
  )

  return {
    connectionState,
    deviceName,
    lastError,
    telemetry,
    resistanceRange,
    packetLog,
    simulatorSplitPackets,
    simulatorIntensity,
    simulatorResistance,
    isConnected,
    isSimulating,
    isBluetoothSupported,
    canWriteResistance,
    connectBluetooth,
    disconnect,
    setResistance,
    startSimulator,
    stopSimulator,
    clearPacketLog,
    onTelemetry,
  }
}
