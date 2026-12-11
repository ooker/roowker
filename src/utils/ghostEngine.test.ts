import { describe, expect, it } from 'vitest'
import type { WorkoutSession } from '../types/workout'
import {
  buildAverageGhostCurve,
  buildManualTargetGhostCurve,
  compute500mSplits,
  findPrSession,
  interpolateDistanceAtTime,
} from './ghostEngine'

function makeSession(
  id: number,
  targetType: 'distance' | 'time',
  targetValue: number,
  totalDistanceMeters: number,
  totalTimeSec: number,
): WorkoutSession {
  const steps = 20
  const telemetry = Array.from({ length: steps }, (_, i) => {
    const frac = (i + 1) / steps
    return {
      elapsedSec: Math.round(totalTimeSec * frac * 10) / 10,
      distanceMeters: Math.round(totalDistanceMeters * frac * 10) / 10,
      paceSec500m: (totalTimeSec / totalDistanceMeters) * 500,
      strokeRate: 26,
      strokeCount: Math.round((totalTimeSec / 60) * 26 * frac),
      watts: 200,
      resistanceLevel: 14,
    }
  })

  return {
    id,
    date: new Date(2026, 0, id).toISOString(),
    targetType,
    targetValue,
    resistanceLevel: 14,
    resistanceChanged: false,
    completed: true,
    totalDistanceMeters,
    totalTimeSec,
    totalStrokes: 100,
    avgPaceSec500m: (totalTimeSec / totalDistanceMeters) * 500,
    avgWatts: 200,
    avgStrokeRate: 26,
    telemetry,
  }
}

describe('ghostEngine', () => {
  it('selects fastest session as PR in distance mode and furthest in time mode', () => {
    const distSessions = [
      makeSession(1, 'distance', 2000, 2000, 500),
      makeSession(2, 'distance', 2000, 2000, 460),
      makeSession(3, 'distance', 2000, 2000, 480),
    ]
    expect(findPrSession(distSessions, 'distance')?.id).toBe(2)

    const timeSessions = [
      makeSession(1, 'time', 900, 3400, 900),
      makeSession(2, 'time', 900, 3850, 900),
      makeSession(3, 'time', 900, 3600, 900),
    ]
    expect(findPrSession(timeSessions, 'time')?.id).toBe(2)
  })

  it('computes distance-indexed Historical Average with exact mean finish time', () => {
    const s1 = makeSession(1, 'distance', 2000, 2000, 460)
    const s2 = makeSession(2, 'distance', 2000, 2000, 520)

    const avg = buildAverageGhostCurve([s1, s2], 'distance', 2000)!
    expect(avg.totalTimeSec).toBeCloseTo(490, 5)
    expect(avg.totalDistanceMeters).toBe(2000)
    // Halfway in time (245s) should be exactly 1000m for linear curves
    expect(interpolateDistanceAtTime(avg.points, 245)).toBeCloseTo(1000, 1)
    expect(interpolateDistanceAtTime(avg.points, 490)).toBeCloseTo(2000, 1)
  })

  it('computes time-indexed Historical Average for time trials', () => {
    const s1 = makeSession(1, 'time', 600, 2200, 600)
    const s2 = makeSession(2, 'time', 600, 2600, 600)

    const avg = buildAverageGhostCurve([s1, s2], 'time', 600)!
    expect(avg.totalDistanceMeters).toBeCloseTo(2400, 1)
    expect(interpolateDistanceAtTime(avg.points, 300)).toBeCloseTo(1200, 1)
  })

  it('builds manual target fallback curve accurately', () => {
    const curve = buildManualTargetGhostCurve(120, 'distance', 2000)!
    expect(curve.totalTimeSec).toBeCloseTo(480, 5)
    expect(interpolateDistanceAtTime(curve.points, 120)).toBeCloseTo(500, 5)
  })

  it('computes 500m splits from telemetry', () => {
    const s = makeSession(1, 'distance', 2000, 2000, 480)
    const splits = compute500mSplits(s.telemetry, s.totalDistanceMeters, s.totalTimeSec)
    expect(splits).toHaveLength(4)
    expect(splits[0]!.paceSec500m).toBeCloseTo(120, 1)
    expect(splits[3]!.endMeters).toBe(2000)
  })
})
