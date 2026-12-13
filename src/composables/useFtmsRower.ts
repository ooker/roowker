import { computed, ref } from 'vue'
import type {
  BlePacketLogEntry,
  FtmsRowerPacket,
  LiveTelemetry,
  ResistanceRange,
} from '../types/workout'
import {
  FTMS_CONTROL_POINT_UUID,
  FTMS_FEATURE_CHAR_UUID,
  FTMS_RESULT_LABELS,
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

export interface ControlPointLogEntry {
  timestamp: number
  direction: 'tx' | 'rx' | 'info'
  hex: string
  note: string
}

type ResistanceEncoding = 'uint8_raw' | 'uint8_tenths' | 'sint16_tenths'

const MAX_PACKET_LOG = 50
const MAX_CP_LOG = 30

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
  totalEnergyKcal: undefined,
  energyPerHourKcal: undefined,
  energyPerMinuteKcal: undefined,
  heartRate: undefined,
  metabolicEquivalent: undefined,
  rawElapsedTimeSec: 0,
  remainingTimeSec: undefined,
  lastPacketAt: 0,
})

// Singleton reactive state so all views share one active rower connection
const connectionState = ref<ConnectionState>('disconnected')
const deviceName = ref<string>('')
const lastError = ref<string | null>(null)
const telemetry = ref<LiveTelemetry>(initialTelemetry())
const resistanceRange = ref<ResistanceRange | null>(null)
const hasControlPoint = ref<boolean>(false)
const featureSupportsResistanceTarget = ref<boolean | null>(null)
const lastResistanceWriteAt = ref<number>(0)
const packetLog = ref<BlePacketLogEntry[]>([])
const controlPointLog = ref<ControlPointLogEntry[]>([])
const simulatorSplitPackets = ref(false)
const simulatorIntensity = ref(1.0) // 0.70 (easy) .. 1.35 (sprint)
const simulatorResistance = ref(14)

let bluetoothDevice: BluetoothDevice | null = null
let rowerDataChar: BluetoothRemoteGATTCharacteristic | null = null
let controlPointChar: BluetoothRemoteGATTCharacteristic | null = null
let controlGranted = false
let startSent = false
let preferredEncoding: ResistanceEncoding | null = null
let controlQueue: Promise<unknown> = Promise.resolve()
let pendingCpResponse: {
  opCode: number
  resolve: (resultCode: number | null) => void
  timer: ReturnType<typeof setTimeout>
} | null = null

let intentionalDisconnect = false
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let simulatorTimer: ReturnType<typeof setInterval> | null = null

// Simulator internal physics state
let simElapsedSec = 0
let simDistanceMeters = 0
let simStrokesFloat = 0
let simKcalFloat = 0

// Listeners invoked whenever a merged telemetry update arrives
type TelemetryListener = (t: LiveTelemetry, packet: FtmsRowerPacket) => void
const telemetryListeners = new Set<TelemetryListener>()

function pushCpLog(direction: 'tx' | 'rx' | 'info', hex: string, note: string) {
  controlPointLog.value = [
    { timestamp: Date.now(), direction, hex, note },
    ...controlPointLog.value.slice(0, MAX_CP_LOG - 1),
  ]
}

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
  if (packet.resistanceLevelRaw !== undefined && packet.resistanceLevelRaw > 0) {
    next.resistanceLevel = normalizeResistance(packet.resistanceLevelRaw, resistanceRange.value)
  }
  if (packet.totalEnergyKcal !== undefined) next.totalEnergyKcal = packet.totalEnergyKcal
  if (packet.energyPerHourKcal !== undefined) next.energyPerHourKcal = packet.energyPerHourKcal
  if (packet.energyPerMinuteKcal !== undefined) {
    next.energyPerMinuteKcal = packet.energyPerMinuteKcal
  }
  if (packet.heartRateBpm !== undefined && packet.heartRateBpm > 0) {
    next.heartRate = packet.heartRateBpm
  }
  if (packet.metabolicEquivalent !== undefined && packet.metabolicEquivalent > 0) {
    next.metabolicEquivalent = packet.metabolicEquivalent
  }
  if (packet.elapsedTimeSec !== undefined) next.rawElapsedTimeSec = packet.elapsedTimeSec
  if (packet.remainingTimeSec !== undefined) next.remainingTimeSec = packet.remainingTimeSec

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

function handleControlPointIndication(event: Event) {
  const char = event.target as BluetoothRemoteGATTCharacteristic
  if (!char.value || char.value.byteLength < 3) return
  const view = char.value
  const hex = dataViewToHex(view)
  const responseCode = view.getUint8(0)
  const reqOpCode = view.getUint8(1)
  const resultCode = view.getUint8(2)

  if (responseCode === 0x80) {
    const label = FTMS_RESULT_LABELS[resultCode] ?? `Code 0x${resultCode.toString(16)}`
    pushCpLog('rx', hex, `Op 0x${reqOpCode.toString(16).padStart(2, '0').toUpperCase()} → ${label}`)
    if (pendingCpResponse && pendingCpResponse.opCode === reqOpCode) {
      clearTimeout(pendingCpResponse.timer)
      const { resolve } = pendingCpResponse
      pendingCpResponse = null
      resolve(resultCode)
    }
  } else {
    pushCpLog('rx', hex, 'Control Point Indication')
  }
}

async function writeControlPointRaw(
  payload: Uint8Array<ArrayBuffer>,
  note: string,
): Promise<number | null> {
  if (!controlPointChar) return null
  const hex = dataViewToHex(new DataView(payload.buffer, payload.byteOffset, payload.byteLength))
  pushCpLog('tx', hex, note)

  const opCode = payload[0] ?? 0
  const responsePromise = new Promise<number | null>((resolve) => {
    if (pendingCpResponse) {
      clearTimeout(pendingCpResponse.timer)
      pendingCpResponse.resolve(null)
    }
    const timer = setTimeout(() => {
      if (pendingCpResponse?.opCode === opCode) {
        pendingCpResponse = null
        resolve(null)
      }
    }, 450)
    pendingCpResponse = { opCode, resolve, timer }
  })

  if (typeof controlPointChar.writeValueWithResponse === 'function') {
    await controlPointChar.writeValueWithResponse(payload)
  } else {
    await controlPointChar.writeValue(payload)
  }

  return responsePromise
}

function enqueueControlTask<T>(task: () => Promise<T>): Promise<T> {
  const next = controlQueue.then(task, task)
  controlQueue = next.catch(() => undefined)
  return next
}

function buildResistancePayload(
  level: number,
  encoding: ResistanceEncoding,
): Uint8Array<ArrayBuffer> | null {
  if (encoding === 'uint8_raw') {
    return new Uint8Array([0x04, Math.max(0, Math.min(255, Math.round(level)))])
  }
  if (encoding === 'uint8_tenths') {
    const raw = Math.round(level * 10)
    if (raw > 255) return null
    return new Uint8Array([0x04, raw])
  }
  // sint16_tenths (little-endian)
  const raw = Math.round(level * 10)
  return new Uint8Array([0x04, raw & 0xff, (raw >> 8) & 0xff])
}

async function subscribeToGatt(device: BluetoothDevice) {
  if (!device.gatt) throw new Error('Bluetooth device has no GATT server.')

  controlGranted = false
  startSent = false
  preferredEncoding = null
  hasControlPoint.value = false
  featureSupportsResistanceTarget.value = null

  const server = await device.gatt.connect()
  const service = await server.getPrimaryService(FTMS_SERVICE_UUID)

  // Optional: read 0x2ACC Fitness Machine Feature (8 bytes: uint32 machineFeatures + uint32 targetFeatures)
  try {
    const featChar = await service.getCharacteristic(FTMS_FEATURE_CHAR_UUID)
    const featView = await featChar.readValue()
    if (featView.byteLength >= 8) {
      const targetFeatures = featView.getUint32(4, true)
      // Bit 2 (0x0004) in Target Setting Features = Resistance Target Setting Supported
      const supportsRes = (targetFeatures & 0x0004) !== 0
      featureSupportsResistanceTarget.value = supportsRes
      pushCpLog(
        'info',
        dataViewToHex(featView),
        `0x2ACC Features · Resistance Target: ${supportsRes ? 'Supported' : 'Not advertised'}`,
      )
    }
  } catch {
    featureSupportsResistanceTarget.value = null
  }

  // Optional: read 0x2AD6 Supported Resistance Level Range
  try {
    const rangeChar = await service.getCharacteristic(SUPPORTED_RESISTANCE_RANGE_UUID)
    const rangeView = await rangeChar.readValue()
    resistanceRange.value = parseSupportedResistanceRange(rangeView)
    pushCpLog(
      'info',
      dataViewToHex(rangeView),
      `0x2AD6 Range: ${resistanceRange.value?.min ?? '?'}–${resistanceRange.value?.max ?? '?'} (scale ${resistanceRange.value?.scaleFactor ?? 1}x)`,
    )
  } catch {
    resistanceRange.value = null
  }

  // Optional: get 0x2AD9 Fitness Machine Control Point and subscribe to indications FIRST (FTMS requirement)
  try {
    controlPointChar = await service.getCharacteristic(FTMS_CONTROL_POINT_UUID)
    controlPointChar.addEventListener('characteristicvaluechanged', handleControlPointIndication)
    try {
      await controlPointChar.startNotifications()
      pushCpLog('info', '0x2AD9', 'Control Point indications enabled')
    } catch {
      pushCpLog('info', '0x2AD9', 'Control Point available (indications not required/supported)')
    }
    hasControlPoint.value = true
  } catch {
    controlPointChar = null
    hasControlPoint.value = false
    pushCpLog('info', '0x2AD9', 'Control Point characteristic not present on device')
  }

  // Subscribe to 0x2AD1 Rower Data notifications
  rowerDataChar = await service.getCharacteristic(ROWER_DATA_CHAR_UUID)
  rowerDataChar.addEventListener('characteristicvaluechanged', handleCharacteristicValueChanged)
  await rowerDataChar.startNotifications()

  connectionState.value = 'connected'
  lastError.value = null
}

function handleDisconnect() {
  controlGranted = false
  startSent = false
  hasControlPoint.value = false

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
  if (controlPointChar) {
    try {
      controlPointChar.removeEventListener(
        'characteristicvaluechanged',
        handleControlPointIndication,
      )
      await controlPointChar.stopNotifications()
    } catch {
      // Ignore cleanup errors
    }
    controlPointChar = null
  }
  if (bluetoothDevice) {
    bluetoothDevice.removeEventListener('gattserverdisconnected', handleDisconnect)
    if (bluetoothDevice.gatt?.connected) {
      bluetoothDevice.gatt.disconnect()
    }
    bluetoothDevice = null
  }
  controlGranted = false
  startSent = false
  hasControlPoint.value = false
  deviceName.value = ''
  connectionState.value = 'disconnected'
  telemetry.value = initialTelemetry()
}

async function setResistance(level: number, options?: { sendStart?: boolean }): Promise<boolean> {
  const clamped = Math.max(1, Math.min(32, Math.round(level)))
  lastResistanceWriteAt.value = Date.now()

  if (connectionState.value === 'simulating') {
    simulatorResistance.value = clamped
    return true
  }

  if (!controlPointChar) return false

  return enqueueControlTask(async () => {
    if (!controlPointChar) return false
    try {
      // 1. Request Control (OpCode 0x00)
      if (!controlGranted) {
        const res = await writeControlPointRaw(new Uint8Array([0x00]), 'Request Control (0x00)')
        if (res === null || res === 0x01) {
          controlGranted = true
        }
      }

      // 2. Start or Resume (OpCode 0x07) — many magnetic rowers ignore 0x04 until started
      if (!startSent || options?.sendStart) {
        await writeControlPointRaw(new Uint8Array([0x07]), 'Start / Resume (0x07)')
        startSent = true
      }

      // 3. Build candidate encodings for Set Target Resistance Level (OpCode 0x04)
      const defaultOrder: ResistanceEncoding[] =
        resistanceRange.value?.scaleFactor === 0.1
          ? ['uint8_tenths', 'sint16_tenths', 'uint8_raw']
          : ['uint8_raw', 'uint8_tenths', 'sint16_tenths']

      const candidates: ResistanceEncoding[] = preferredEncoding
        ? [preferredEncoding, ...defaultOrder.filter((e) => e !== preferredEncoding)]
        : defaultOrder

      for (const encoding of candidates) {
        const payload = buildResistancePayload(clamped, encoding)
        if (!payload) continue

        let res = await writeControlPointRaw(
          payload,
          `Set Resistance Lvl ${clamped} (${encoding})`,
        )

        // If device says Control Not Permitted (0x05), re-request control once and retry
        if (res === 0x05) {
          controlGranted = false
          await writeControlPointRaw(new Uint8Array([0x00]), 'Re-request Control (0x00)')
          controlGranted = true
          res = await writeControlPointRaw(
            payload,
            `Retry Resistance Lvl ${clamped} (${encoding})`,
          )
        }

        // Success (0x01) or device doesn't send indications (null)
        if (res === 0x01 || res === null) {
          preferredEncoding = encoding
          lastError.value = null
          return true
        }

        // Invalid Parameter (0x03) -> try next encoding candidate
        if (res === 0x03) {
          continue
        }

        // OpCode Not Supported (0x02) or Operation Failed (0x04) -> stop retrying
        const label = FTMS_RESULT_LABELS[res] ?? `code 0x${res.toString(16)}`
        lastError.value = `Rower rejected resistance change (${label}).`
        return false
      }

      lastError.value = 'Rower rejected all FTMS resistance encodings.'
      return false
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushCpLog('info', 'ERR', msg)
      lastError.value = `Resistance write failed: ${msg}`
      return false
    }
  })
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
  simKcalFloat = 0
  telemetry.value = initialTelemetry()
  resistanceRange.value = { min: 1, max: 32, increment: 1, scaleFactor: 1 }
  hasControlPoint.value = true
  featureSupportsResistanceTarget.value = true
  deviceName.value = 'ZenRow 30 (Simulator)'
  connectionState.value = 'simulating'
  lastError.value = null

  const tickMs = 1000
  simulatorTimer = setInterval(() => {
    simElapsedSec += 1

    const intensity = simulatorIntensity.value
    const wave = Math.sin(simElapsedSec * 0.14) * 1.4 + (Math.random() - 0.5) * 0.8
    const strokeRate = Math.max(18, Math.min(36, Math.round((25 * intensity + wave) * 2) / 2))
    simStrokesFloat += strokeRate / 60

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
    const pacePerMeter = 1 / speedMps
    const instantPowerWatts = Math.round(2.8 / (pacePerMeter * pacePerMeter * pacePerMeter))
    const avgPowerWatts = Math.round(instantPowerWatts * 0.97)
    const energyPerHourKcal = Math.round(instantPowerWatts * 4 + 300)
    const energyPerMinuteKcal = Math.max(1, Math.round(energyPerHourKcal / 60))
    simKcalFloat += energyPerHourKcal / 3600
    const totalEnergyKcal = Math.round(simKcalFloat)
    const heartRateBpm = Math.min(182, Math.round(112 + simElapsedSec * 0.18 + intensity * 24))
    const metabolicEquivalent = Math.round((energyPerHourKcal / 75) * 10) / 10

    if (simulatorSplitPackets.value) {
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
        totalEnergyKcal,
        energyPerHourKcal,
        energyPerMinuteKcal,
        heartRateBpm,
        metabolicEquivalent,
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
        totalEnergyKcal,
        energyPerHourKcal,
        energyPerMinuteKcal,
        heartRateBpm,
        metabolicEquivalent,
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
    hasControlPoint.value = false
    deviceName.value = ''
    telemetry.value = initialTelemetry()
  }
}

function clearPacketLog() {
  packetLog.value = []
  controlPointLog.value = []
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
    () => connectionState.value === 'simulating' || hasControlPoint.value,
  )

  return {
    connectionState,
    deviceName,
    lastError,
    telemetry,
    resistanceRange,
    hasControlPoint,
    featureSupportsResistanceTarget,
    lastResistanceWriteAt,
    packetLog,
    controlPointLog,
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
