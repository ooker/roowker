import type { FtmsRowerPacket, ResistanceRange } from '../types/workout'

export const FTMS_SERVICE_UUID = 0x1826
export const FTMS_FEATURE_CHAR_UUID = 0x2acc
export const ROWER_DATA_CHAR_UUID = 0x2ad1
export const SUPPORTED_RESISTANCE_RANGE_UUID = 0x2ad6
export const FTMS_CONTROL_POINT_UUID = 0x2ad9

export const FTMS_RESULT_LABELS: Record<number, string> = {
  0x01: 'Success',
  0x02: 'OpCode Not Supported',
  0x03: 'Invalid Parameter',
  0x04: 'Operation Failed',
  0x05: 'Control Not Permitted',
}

export const ROWER_FLAG = {
  MORE_DATA: 0x0001,
  AVG_STROKE_RATE: 0x0002,
  TOTAL_DISTANCE: 0x0004,
  INSTANT_PACE: 0x0008,
  AVG_PACE: 0x0010,
  INSTANT_POWER: 0x0020,
  AVG_POWER: 0x0040,
  RESISTANCE_LEVEL: 0x0080,
  EXPENDED_ENERGY: 0x0100,
  HEART_RATE: 0x0200,
  METABOLIC_EQUIV: 0x0400,
  ELAPSED_TIME: 0x0800,
  REMAINING_TIME: 0x1000,
} as const

export function dataViewToHex(view: DataView): string {
  const bytes: string[] = []
  for (let i = 0; i < view.byteLength; i++) {
    bytes.push(view.getUint8(i).toString(16).padStart(2, '0').toUpperCase())
  }
  return bytes.join(' ')
}

/**
 * Parses an FTMS 0x2AD1 Rower Data characteristic payload.
 * Handles inverted Bit 0 (More Data = 0 means Stroke Rate & Stroke Count are present)
 * and safely guards against short/truncated OEM packets.
 */
export function parseRowerData(view: DataView): FtmsRowerPacket {
  if (view.byteLength < 2) {
    return { flags: 0, moreData: false }
  }

  const flags = view.getUint16(0, true)
  const moreData = (flags & ROWER_FLAG.MORE_DATA) !== 0
  const result: FtmsRowerPacket = { flags, moreData }

  let offset = 2
  const hasBytes = (count: number) => offset + count <= view.byteLength

  // Bit 0 = 0 => Stroke Rate (uint8, 0.5 spm) and Stroke Count (uint16) present
  if (!moreData && hasBytes(3)) {
    result.strokeRate = view.getUint8(offset) * 0.5
    offset += 1
    result.strokeCount = view.getUint16(offset, true)
    offset += 2
  }

  // Bit 1 => Average Stroke Rate (uint8, 0.5 spm)
  if ((flags & ROWER_FLAG.AVG_STROKE_RATE) !== 0 && hasBytes(1)) {
    result.avgStrokeRate = view.getUint8(offset) * 0.5
    offset += 1
  }

  // Bit 2 => Total Distance (uint24 LE, meters)
  if ((flags & ROWER_FLAG.TOTAL_DISTANCE) !== 0 && hasBytes(3)) {
    result.totalDistanceMeters =
      view.getUint8(offset) |
      (view.getUint8(offset + 1) << 8) |
      (view.getUint8(offset + 2) << 16)
    offset += 3
  }

  // Bit 3 => Instantaneous Pace (uint16 LE, seconds / 500m)
  if ((flags & ROWER_FLAG.INSTANT_PACE) !== 0 && hasBytes(2)) {
    result.instantPaceSec500m = view.getUint16(offset, true)
    offset += 2
  }

  // Bit 4 => Average Pace (uint16 LE, seconds / 500m)
  if ((flags & ROWER_FLAG.AVG_PACE) !== 0 && hasBytes(2)) {
    result.avgPaceSec500m = view.getUint16(offset, true)
    offset += 2
  }

  // Bit 5 => Instantaneous Power (sint16 LE, watts)
  if ((flags & ROWER_FLAG.INSTANT_POWER) !== 0 && hasBytes(2)) {
    result.instantPowerWatts = view.getInt16(offset, true)
    offset += 2
  }

  // Bit 6 => Average Power (sint16 LE, watts)
  if ((flags & ROWER_FLAG.AVG_POWER) !== 0 && hasBytes(2)) {
    result.avgPowerWatts = view.getInt16(offset, true)
    offset += 2
  }

  // Bit 7 => Resistance Level (sint16 LE)
  if ((flags & ROWER_FLAG.RESISTANCE_LEVEL) !== 0 && hasBytes(2)) {
    result.resistanceLevelRaw = view.getInt16(offset, true)
    offset += 2
  }

  // Bit 8 => Expended Energy (uint16 total, uint16 /hr, uint8 /min)
  if ((flags & ROWER_FLAG.EXPENDED_ENERGY) !== 0 && hasBytes(5)) {
    result.totalEnergyKcal = view.getUint16(offset, true)
    offset += 2
    result.energyPerHourKcal = view.getUint16(offset, true)
    offset += 2
    result.energyPerMinuteKcal = view.getUint8(offset)
    offset += 1
  }

  // Bit 9 => Heart Rate (uint8, bpm)
  if ((flags & ROWER_FLAG.HEART_RATE) !== 0 && hasBytes(1)) {
    result.heartRateBpm = view.getUint8(offset)
    offset += 1
  }

  // Bit 10 => Metabolic Equivalent (uint8, 0.1 MET)
  if ((flags & ROWER_FLAG.METABOLIC_EQUIV) !== 0 && hasBytes(1)) {
    result.metabolicEquivalent = view.getUint8(offset) * 0.1
    offset += 1
  }

  // Bit 11 => Elapsed Time (uint16 LE, seconds)
  if ((flags & ROWER_FLAG.ELAPSED_TIME) !== 0 && hasBytes(2)) {
    result.elapsedTimeSec = view.getUint16(offset, true)
    offset += 2
  }

  // Bit 12 => Remaining Time (uint16 LE, seconds)
  if ((flags & ROWER_FLAG.REMAINING_TIME) !== 0 && hasBytes(2)) {
    result.remainingTimeSec = view.getUint16(offset, true)
    offset += 2
  }

  return result
}

/**
 * Parses FTMS 0x2AD6 Supported Resistance Level Range (6 bytes: sint16 min, sint16 max, uint16 increment).
 * Infers whether the machine reports raw 1..32 integers or spec 0.1-resolution tenths (e.g. 10..320).
 */
export function parseSupportedResistanceRange(view: DataView): ResistanceRange | null {
  if (view.byteLength < 6) return null
  const minRaw = view.getInt16(0, true)
  const maxRaw = view.getInt16(2, true)
  const incRaw = view.getUint16(4, true)

  const usesTenths = maxRaw >= 100 && (incRaw === 10 || incRaw === 5 || maxRaw % 10 === 0)
  const scaleFactor = usesTenths ? 0.1 : 1

  return {
    min: Math.max(1, Math.round(minRaw * scaleFactor)),
    max: Math.max(1, Math.round(maxRaw * scaleFactor)),
    increment: Math.max(1, Math.round(incRaw * scaleFactor) || 1),
    scaleFactor,
  }
}

export function normalizeResistance(rawValue: number, range: ResistanceRange | null): number {
  const scale = range?.scaleFactor ?? (rawValue > 64 ? 0.1 : 1)
  const scaled = Math.round(rawValue * scale)
  const min = range?.min ?? 1
  const max = range?.max ?? 32
  return Math.min(max, Math.max(min, scaled))
}

/**
 * Encodes an FTMS 0x2AD1 Rower Data packet (used by Simulator Mode and unit tests).
 */
export function encodeRowerData(packet: Omit<FtmsRowerPacket, 'flags'>): DataView {
  let flags = 0
  const parts: number[] = []

  const pushUint8 = (v: number) => parts.push(v & 0xff)
  const pushUint16 = (v: number) => {
    const clamped = Math.max(0, Math.min(0xffff, Math.round(v)))
    parts.push(clamped & 0xff, (clamped >> 8) & 0xff)
  }
  const pushInt16 = (v: number) => {
    const clamped = Math.max(-32768, Math.min(32767, Math.round(v)))
    const u = clamped < 0 ? 0x10000 + clamped : clamped
    parts.push(u & 0xff, (u >> 8) & 0xff)
  }
  const pushUint24 = (v: number) => {
    const clamped = Math.max(0, Math.min(0xffffff, Math.round(v)))
    parts.push(clamped & 0xff, (clamped >> 8) & 0xff, (clamped >> 16) & 0xff)
  }

  if (packet.moreData) {
    flags |= ROWER_FLAG.MORE_DATA
  } else {
    pushUint8(Math.round((packet.strokeRate ?? 0) * 2))
    pushUint16(packet.strokeCount ?? 0)
  }

  if (packet.avgStrokeRate !== undefined) {
    flags |= ROWER_FLAG.AVG_STROKE_RATE
    pushUint8(Math.round(packet.avgStrokeRate * 2))
  }
  if (packet.totalDistanceMeters !== undefined) {
    flags |= ROWER_FLAG.TOTAL_DISTANCE
    pushUint24(packet.totalDistanceMeters)
  }
  if (packet.instantPaceSec500m !== undefined) {
    flags |= ROWER_FLAG.INSTANT_PACE
    pushUint16(packet.instantPaceSec500m)
  }
  if (packet.avgPaceSec500m !== undefined) {
    flags |= ROWER_FLAG.AVG_PACE
    pushUint16(packet.avgPaceSec500m)
  }
  if (packet.instantPowerWatts !== undefined) {
    flags |= ROWER_FLAG.INSTANT_POWER
    pushInt16(packet.instantPowerWatts)
  }
  if (packet.avgPowerWatts !== undefined) {
    flags |= ROWER_FLAG.AVG_POWER
    pushInt16(packet.avgPowerWatts)
  }
  if (packet.resistanceLevelRaw !== undefined) {
    flags |= ROWER_FLAG.RESISTANCE_LEVEL
    pushInt16(packet.resistanceLevelRaw)
  }
  if (
    packet.totalEnergyKcal !== undefined ||
    packet.energyPerHourKcal !== undefined ||
    packet.energyPerMinuteKcal !== undefined
  ) {
    flags |= ROWER_FLAG.EXPENDED_ENERGY
    pushUint16(packet.totalEnergyKcal ?? 0)
    pushUint16(packet.energyPerHourKcal ?? 0)
    pushUint8(packet.energyPerMinuteKcal ?? 0)
  }
  if (packet.heartRateBpm !== undefined) {
    flags |= ROWER_FLAG.HEART_RATE
    pushUint8(packet.heartRateBpm)
  }
  if (packet.metabolicEquivalent !== undefined) {
    flags |= ROWER_FLAG.METABOLIC_EQUIV
    pushUint8(Math.round(packet.metabolicEquivalent * 10))
  }
  if (packet.elapsedTimeSec !== undefined) {
    flags |= ROWER_FLAG.ELAPSED_TIME
    pushUint16(packet.elapsedTimeSec)
  }
  if (packet.remainingTimeSec !== undefined) {
    flags |= ROWER_FLAG.REMAINING_TIME
    pushUint16(packet.remainingTimeSec)
  }

  const buffer = new ArrayBuffer(2 + parts.length)
  const view = new DataView(buffer)
  view.setUint16(0, flags, true)
  for (let i = 0; i < parts.length; i++) {
    view.setUint8(2 + i, parts[i]!)
  }
  return view
}
