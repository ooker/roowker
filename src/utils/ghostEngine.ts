import type { Split500m, TargetType, TelemetryPoint, WorkoutSession } from '../types/workout'

export interface GhostCurvePoint {
  elapsedSec: number
  distanceMeters: number
}

export interface GhostCurve {
  label: string
  totalTimeSec: number
  totalDistanceMeters: number
  avgPaceSec500m: number
  points: GhostCurvePoint[]
  sourceSession?: WorkoutSession
}

/**
 * Linearly interpolates distanceMeters at any fractional elapsedSec from a sorted time-series curve.
 */
export function interpolateDistanceAtTime(points: GhostCurvePoint[], elapsedSec: number): number {
  if (points.length === 0 || elapsedSec <= 0) return 0
  const first = points[0]!
  if (elapsedSec <= first.elapsedSec) {
    if (first.elapsedSec <= 0) return first.distanceMeters
    return (elapsedSec / first.elapsedSec) * first.distanceMeters
  }

  const last = points[points.length - 1]!
  if (elapsedSec >= last.elapsedSec) {
    return last.distanceMeters
  }

  // Binary search for bracketing segment
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid]!.elapsedSec <= elapsedSec) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const a = points[lo]!
  const b = points[hi]!
  const span = b.elapsedSec - a.elapsedSec
  if (span <= 0) return b.distanceMeters
  const ratio = (elapsedSec - a.elapsedSec) / span
  return a.distanceMeters + (b.distanceMeters - a.distanceMeters) * ratio
}

/**
 * Linearly interpolates elapsedSec required to reach a given distanceMeters.
 */
export function interpolateTimeAtDistance(points: GhostCurvePoint[], distanceMeters: number): number {
  if (points.length === 0 || distanceMeters <= 0) return 0
  const first = points[0]!
  if (distanceMeters <= first.distanceMeters) {
    if (first.distanceMeters <= 0) return 0
    return (distanceMeters / first.distanceMeters) * first.elapsedSec
  }

  const last = points[points.length - 1]!
  if (distanceMeters >= last.distanceMeters) {
    return last.elapsedSec
  }

  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid]!.distanceMeters <= distanceMeters) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const a = points[lo]!
  const b = points[hi]!
  const span = b.distanceMeters - a.distanceMeters
  if (span <= 0) return a.elapsedSec
  const ratio = (distanceMeters - a.distanceMeters) / span
  return a.elapsedSec + (b.elapsedSec - a.elapsedSec) * ratio
}

/**
 * Normalizes a session's telemetry into a clean monotonically non-decreasing GhostCurvePoint array.
 */
export function sessionToCurvePoints(session: WorkoutSession): GhostCurvePoint[] {
  const pts: GhostCurvePoint[] = [{ elapsedSec: 0, distanceMeters: 0 }]
  let maxDist = 0
  let maxTime = 0

  for (const pt of session.telemetry) {
    const t = Math.max(maxTime, pt.elapsedSec)
    const d = Math.max(maxDist, pt.distanceMeters)
    maxTime = t
    maxDist = d
    if (t === pts[pts.length - 1]!.elapsedSec) {
      pts[pts.length - 1]!.distanceMeters = d
    } else {
      pts.push({ elapsedSec: t, distanceMeters: d })
    }
  }

  if (session.totalTimeSec > maxTime || session.totalDistanceMeters > maxDist) {
    pts.push({
      elapsedSec: Math.max(maxTime, session.totalTimeSec),
      distanceMeters: Math.max(maxDist, session.totalDistanceMeters),
    })
  }

  return pts
}

/**
 * Selects the Personal Best (PR) session from qualifying sessions:
 * - Distance mode: lowest totalTimeSec
 * - Time mode: highest totalDistanceMeters
 */
export function findPrSession(
  sessions: WorkoutSession[],
  targetType: TargetType,
): WorkoutSession | null {
  if (sessions.length === 0 || targetType === 'free') return null

  return sessions.reduce((best, curr) => {
    if (targetType === 'distance') {
      return curr.totalTimeSec < best.totalTimeSec ? curr : best
    }
    return curr.totalDistanceMeters > best.totalDistanceMeters ? curr : best
  })
}

export function buildSessionGhostCurve(session: WorkoutSession, label: string): GhostCurve {
  return {
    label,
    totalTimeSec: session.totalTimeSec,
    totalDistanceMeters: session.totalDistanceMeters,
    avgPaceSec500m: session.avgPaceSec500m,
    points: sessionToCurvePoints(session),
    sourceSession: session,
  }
}

/**
 * Builds an exact Historical Average ghost curve:
 * - Distance mode: distance-indexed averaging (averages elapsedSec at every 10m checkpoint),
 *   so the ghost finishes at the true mean finish time without tail distortion.
 * - Time mode: time-indexed averaging (averages distanceMeters at every 1s checkpoint).
 */
export function buildAverageGhostCurve(
  sessions: WorkoutSession[],
  targetType: TargetType,
  targetValue: number,
): GhostCurve | null {
  if (sessions.length === 0 || targetType === 'free' || targetValue <= 0) return null

  const normalizedCurves = sessions.map((s) => sessionToCurvePoints(s))

  if (targetType === 'distance') {
    const step = targetValue <= 1000 ? 10 : 20
    const points: GhostCurvePoint[] = [{ elapsedSec: 0, distanceMeters: 0 }]

    for (let d = step; d < targetValue; d += step) {
      let sumTime = 0
      for (const curve of normalizedCurves) {
        sumTime += interpolateTimeAtDistance(curve, d)
      }
      points.push({
        elapsedSec: sumTime / normalizedCurves.length,
        distanceMeters: d,
      })
    }

    const meanFinishTime =
      sessions.reduce((acc, s) => acc + s.totalTimeSec, 0) / sessions.length
    points.push({ elapsedSec: meanFinishTime, distanceMeters: targetValue })

    return {
      label: `Avg (${sessions.length})`,
      totalTimeSec: meanFinishTime,
      totalDistanceMeters: targetValue,
      avgPaceSec500m: (meanFinishTime / targetValue) * 500,
      points,
    }
  }

  // Time mode: sample every 1s from 0..targetValue
  const points: GhostCurvePoint[] = [{ elapsedSec: 0, distanceMeters: 0 }]
  const stepSec = targetValue <= 1800 ? 1 : 2
  for (let t = stepSec; t < targetValue; t += stepSec) {
    let sumDist = 0
    for (const curve of normalizedCurves) {
      sumDist += interpolateDistanceAtTime(curve, t)
    }
    points.push({
      elapsedSec: t,
      distanceMeters: sumDist / normalizedCurves.length,
    })
  }

  const meanDistance =
    sessions.reduce((acc, s) => acc + s.totalDistanceMeters, 0) / sessions.length
  points.push({ elapsedSec: targetValue, distanceMeters: meanDistance })

  return {
    label: `Avg (${sessions.length})`,
    totalTimeSec: targetValue,
    totalDistanceMeters: meanDistance,
    avgPaceSec500m: meanDistance > 0 ? (targetValue / meanDistance) * 500 : 0,
    points,
  }
}

/**
 * Fallback linear ghost curve when no prior sessions exist for a preset + resistance.
 */
export function buildManualTargetGhostCurve(
  targetPaceSec500m: number,
  targetType: TargetType,
  targetValue: number,
): GhostCurve | null {
  if (targetPaceSec500m <= 0 || targetType === 'free' || targetValue <= 0) return null
  const speedMps = 500 / targetPaceSec500m

  if (targetType === 'distance') {
    const totalTimeSec = targetValue / speedMps
    return {
      label: 'Target Pace',
      totalTimeSec,
      totalDistanceMeters: targetValue,
      avgPaceSec500m: targetPaceSec500m,
      points: [
        { elapsedSec: 0, distanceMeters: 0 },
        { elapsedSec: totalTimeSec, distanceMeters: targetValue },
      ],
    }
  }

  const totalDistanceMeters = speedMps * targetValue
  return {
    label: 'Target Pace',
    totalTimeSec: targetValue,
    totalDistanceMeters,
    avgPaceSec500m: targetPaceSec500m,
    points: [
      { elapsedSec: 0, distanceMeters: 0 },
      { elapsedSec: targetValue, distanceMeters: totalDistanceMeters },
    ],
  }
}

/**
 * Estimates time delta (positive = user ahead of ghost, negative = behind) using user's distance
 * against when the ghost reached that same distance (or pace fallback).
 */
export function computeTimeDeltaSec(
  userDistance: number,
  userElapsedSec: number,
  ghostCurve: GhostCurve,
  currentPaceSec500m: number,
): number {
  const ghostDistAtNow = interpolateDistanceAtTime(ghostCurve.points, userElapsedSec)
  const deltaMeters = userDistance - ghostDistAtNow

  if (userDistance > 0 && userDistance <= ghostCurve.totalDistanceMeters) {
    const ghostTimeForUserDist = interpolateTimeAtDistance(ghostCurve.points, userDistance)
    return ghostTimeForUserDist - userElapsedSec
  }

  const refPace = currentPaceSec500m > 0 ? currentPaceSec500m : ghostCurve.avgPaceSec500m || 120
  const speedMps = 500 / refPace
  return deltaMeters / speedMps
}

/**
 * Computes 500m split breakdown for post-row summary and history comparisons.
 */
export function compute500mSplits(telemetry: TelemetryPoint[], totalDistanceMeters: number, totalTimeSec: number): Split500m[] {
  if (telemetry.length < 2 || totalDistanceMeters < 50) return []

  const curve: GhostCurvePoint[] = [{ elapsedSec: 0, distanceMeters: 0 }]
  for (const pt of telemetry) {
    curve.push({ elapsedSec: pt.elapsedSec, distanceMeters: pt.distanceMeters })
  }
  if (totalDistanceMeters > curve[curve.length - 1]!.distanceMeters) {
    curve.push({ elapsedSec: totalTimeSec, distanceMeters: totalDistanceMeters })
  }

  const splits: Split500m[] = []
  let startM = 0
  let index = 1

  while (startM < totalDistanceMeters - 1) {
    const endM = Math.min(totalDistanceMeters, startM + 500)
    const segLen = endM - startM
    if (segLen < 20 && splits.length > 0) break

    const startT = interpolateTimeAtDistance(curve, startM)
    const endT = interpolateTimeAtDistance(curve, endM)
    const durationSec = Math.max(0.1, endT - startT)
    const paceSec500m = (durationSec / segLen) * 500

    const segPoints = telemetry.filter(
      (p) => p.distanceMeters >= startM && p.distanceMeters <= endM,
    )
    const avgWatts =
      segPoints.length > 0
        ? Math.round(segPoints.reduce((a, p) => a + p.watts, 0) / segPoints.length)
        : 0
    const avgStrokeRate =
      segPoints.length > 0
        ? Math.round((segPoints.reduce((a, p) => a + p.strokeRate, 0) / segPoints.length) * 10) / 10
        : 0

    splits.push({
      splitIndex: index,
      startMeters: Math.round(startM),
      endMeters: Math.round(endM),
      durationSec,
      paceSec500m,
      avgWatts,
      avgStrokeRate,
    })

    startM = endM
    index += 1
  }

  return splits
}
