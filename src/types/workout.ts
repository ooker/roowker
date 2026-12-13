export type TargetType = 'distance' | 'time' | 'free'

export type SecondaryGhostMode = 'average' | 'last'

export interface TelemetryPoint {
  elapsedSec: number
  distanceMeters: number
  paceSec500m: number
  strokeRate: number
  strokeCount: number
  watts: number
  resistanceLevel: number
  heartRate?: number
}

export interface WorkoutSession {
  id?: number
  date: string
  targetType: TargetType
  targetValue: number // meters for distance, seconds for time, 0 for free
  resistanceLevel: number // 1–32
  resistanceChanged: boolean
  completed: boolean
  totalDistanceMeters: number
  totalTimeSec: number
  totalStrokes: number
  avgPaceSec500m: number
  avgWatts: number
  avgStrokeRate: number
  avgHeartRate?: number
  telemetry: TelemetryPoint[]
}

export interface WorkoutPreset {
  id: string
  label: string
  targetType: TargetType
  targetValue: number
}

export interface ResistanceRange {
  min: number
  max: number
  increment: number
  scaleFactor: number // e.g., 1 or 0.1 depending on OEM firmware
}

export interface FtmsRowerPacket {
  flags: number
  moreData: boolean
  strokeRate?: number
  strokeCount?: number
  avgStrokeRate?: number
  totalDistanceMeters?: number
  instantPaceSec500m?: number
  avgPaceSec500m?: number
  instantPowerWatts?: number
  avgPowerWatts?: number
  resistanceLevelRaw?: number
  totalEnergyKcal?: number
  energyPerHourKcal?: number
  energyPerMinuteKcal?: number
  heartRateBpm?: number
  metabolicEquivalent?: number
  elapsedTimeSec?: number
  remainingTimeSec?: number
}

export interface LiveTelemetry {
  strokeRate: number
  strokeCount: number
  avgStrokeRate: number
  rawDistanceMeters: number
  instantPaceSec500m: number
  avgPaceSec500m: number
  watts: number
  avgWatts: number
  resistanceLevel: number | null
  totalEnergyKcal?: number
  energyPerHourKcal?: number
  energyPerMinuteKcal?: number
  heartRate?: number
  metabolicEquivalent?: number
  rawElapsedTimeSec: number
  remainingTimeSec?: number
  lastPacketAt: number
}

export interface BlePacketLogEntry {
  timestamp: number
  hex: string
  flagsHex: string
  parsed: FtmsRowerPacket
  source: 'ble' | 'sim'
}

export interface Split500m {
  splitIndex: number // 1, 2, 3...
  startMeters: number
  endMeters: number
  durationSec: number
  paceSec500m: number
  avgWatts: number
  avgStrokeRate: number
}
