import Dexie, { type Table } from 'dexie'
import type { TargetType, TelemetryPoint, WorkoutSession } from '../types/workout'

export class RoowkerDatabase extends Dexie {
  sessions!: Table<WorkoutSession, number>

  constructor() {
    super('RoowkerDB')
    this.version(1).stores({
      sessions: '++id, date, [targetType+targetValue+resistanceLevel], resistanceLevel, completed',
    })
  }
}

export const db = new RoowkerDatabase()

export async function saveWorkoutSession(session: Omit<WorkoutSession, 'id'>): Promise<number> {
  // Strip any Vue reactive Proxies so IndexedDB structured clone always succeeds
  const plainSession = JSON.parse(JSON.stringify(session)) as WorkoutSession
  return db.sessions.add(plainSession)
}

export async function getAllSessions(): Promise<WorkoutSession[]> {
  return db.sessions.orderBy('date').reverse().toArray()
}

export async function deleteSession(id: number): Promise<void> {
  await db.sessions.delete(id)
}

export async function updateSessionFlags(
  id: number,
  patch: Partial<Pick<WorkoutSession, 'resistanceChanged' | 'resistanceLevel'>>,
): Promise<void> {
  await db.sessions.update(id, patch)
}

/**
 * Returns completed sessions matching exact workout preset and resistance level
 * (excluding rows where resistance changed mid-workout so PR/Avg remain comparable).
 */
export async function getQualifyingSessions(
  targetType: TargetType,
  targetValue: number,
  resistanceLevel: number,
): Promise<WorkoutSession[]> {
  if (targetType === 'free') return []
  const matches = await db.sessions
    .where('[targetType+targetValue+resistanceLevel]')
    .equals([targetType, targetValue, resistanceLevel])
    .toArray()

  return matches
    .filter((s) => s.completed && !s.resistanceChanged && s.telemetry.length >= 2)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
}

export interface RoowkerBackupPayload {
  app: 'Roowker'
  schemaVersion: 1
  exportedAt: string
  sessions: WorkoutSession[]
}

export async function exportSessionsBackup(): Promise<RoowkerBackupPayload> {
  const sessions = await db.sessions.orderBy('date').toArray()
  return {
    app: 'Roowker',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    sessions,
  }
}

function isValidTelemetryPoint(p: unknown): p is TelemetryPoint {
  if (!p || typeof p !== 'object') return false
  const obj = p as Record<string, unknown>
  return (
    typeof obj.elapsedSec === 'number' &&
    typeof obj.distanceMeters === 'number' &&
    typeof obj.paceSec500m === 'number' &&
    typeof obj.strokeRate === 'number' &&
    typeof obj.watts === 'number'
  )
}

function sanitizeImportedSession(raw: unknown): Omit<WorkoutSession, 'id'> | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.date !== 'string' ||
    (obj.targetType !== 'distance' && obj.targetType !== 'time' && obj.targetType !== 'free') ||
    typeof obj.targetValue !== 'number' ||
    typeof obj.resistanceLevel !== 'number' ||
    typeof obj.totalDistanceMeters !== 'number' ||
    typeof obj.totalTimeSec !== 'number' ||
    !Array.isArray(obj.telemetry)
  ) {
    return null
  }

  const telemetry: TelemetryPoint[] = obj.telemetry
    .filter(isValidTelemetryPoint)
    .map((pt) => ({
      elapsedSec: pt.elapsedSec,
      distanceMeters: pt.distanceMeters,
      paceSec500m: pt.paceSec500m,
      strokeRate: pt.strokeRate,
      strokeCount: typeof pt.strokeCount === 'number' ? pt.strokeCount : 0,
      watts: pt.watts,
      resistanceLevel:
        typeof pt.resistanceLevel === 'number' ? pt.resistanceLevel : obj.resistanceLevel as number,
      ...(typeof pt.heartRate === 'number' ? { heartRate: pt.heartRate } : {}),
    }))

  return {
    date: obj.date,
    targetType: obj.targetType,
    targetValue: obj.targetValue,
    resistanceLevel: obj.resistanceLevel,
    resistanceChanged: Boolean(obj.resistanceChanged),
    completed: obj.completed !== false,
    totalDistanceMeters: obj.totalDistanceMeters,
    totalTimeSec: obj.totalTimeSec,
    totalStrokes: typeof obj.totalStrokes === 'number' ? obj.totalStrokes : 0,
    avgPaceSec500m: typeof obj.avgPaceSec500m === 'number' ? obj.avgPaceSec500m : 0,
    avgWatts: typeof obj.avgWatts === 'number' ? obj.avgWatts : 0,
    avgStrokeRate: typeof obj.avgStrokeRate === 'number' ? obj.avgStrokeRate : 0,
    ...(typeof obj.avgHeartRate === 'number' ? { avgHeartRate: obj.avgHeartRate } : {}),
    telemetry,
  }
}

export async function importSessionsBackup(
  jsonText: string,
): Promise<{ imported: number; skippedDuplicates: number; invalid: number }> {
  const parsed: unknown = JSON.parse(jsonText)
  const rawList: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { sessions?: unknown }).sessions)
      ? (parsed as { sessions: unknown[] }).sessions
      : []

  if (rawList.length === 0) {
    throw new Error('No sessions found in backup file.')
  }

  const existing = await db.sessions.toArray()
  const existingKeys = new Set(
    existing.map((s) => `${s.date}|${s.targetType}|${s.targetValue}|${Math.round(s.totalDistanceMeters)}`),
  )

  let imported = 0
  let skippedDuplicates = 0
  let invalid = 0
  const toAdd: Omit<WorkoutSession, 'id'>[] = []

  for (const item of rawList) {
    const clean = sanitizeImportedSession(item)
    if (!clean) {
      invalid += 1
      continue
    }
    const key = `${clean.date}|${clean.targetType}|${clean.targetValue}|${Math.round(clean.totalDistanceMeters)}`
    if (existingKeys.has(key)) {
      skippedDuplicates += 1
      continue
    }
    existingKeys.add(key)
    toAdd.push(clean)
    imported += 1
  }

  if (toAdd.length > 0) {
    await db.sessions.bulkAdd(toAdd as WorkoutSession[])
  }

  return { imported, skippedDuplicates, invalid }
}
