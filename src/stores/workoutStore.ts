import { defineStore } from 'pinia'
import { computed, ref, toRaw } from 'vue'
import type {
  LiveTelemetry,
  SecondaryGhostMode,
  TargetType,
  TelemetryPoint,
  WorkoutPreset,
  WorkoutSession,
} from '../types/workout'
import { getAllSessions, getQualifyingSessions, saveWorkoutSession } from '../db/database'
import {
  type GhostCurve,
  buildAverageGhostCurve,
  buildManualTargetGhostCurve,
  buildSessionGhostCurve,
  computeTimeDeltaSec,
  findPrSession,
  interpolateDistanceAtTime,
} from '../utils/ghostEngine'
import { formatTargetLabel } from '../utils/formatters'
import { useFtmsRower } from '../composables/useFtmsRower'
import { useAudioCues } from '../composables/useAudioCues'

export type WorkoutPhase = 'setup' | 'armed' | 'rowing' | 'paused' | 'summary'

const FAVORITE_PRESETS_KEY = 'roowker.favoritePresets'

export const FREE_ROW_PRESET: WorkoutPreset = {
  id: 'free',
  label: 'Free Row',
  targetType: 'free',
  targetValue: 0,
}

export const DEFAULT_FAVORITE_PRESETS: WorkoutPreset[] = [
  { id: 'distance:500', label: '500m', targetType: 'distance', targetValue: 500 },
  { id: 'distance:1000', label: '1000m', targetType: 'distance', targetValue: 1000 },
  { id: 'distance:1500', label: '1500m', targetType: 'distance', targetValue: 1500 },
  { id: 'distance:2000', label: '2000m', targetType: 'distance', targetValue: 2000 },
  { id: 'distance:3000', label: '3000m', targetType: 'distance', targetValue: 3000 },
  { id: 'time:900', label: '15 min', targetType: 'time', targetValue: 900 },
]

function sortPresets(list: WorkoutPreset[]): WorkoutPreset[] {
  return [...list].sort((a, b) => {
    if (a.targetType !== b.targetType) {
      return a.targetType === 'distance' ? -1 : 1
    }
    return a.targetValue - b.targetValue
  })
}

function loadStoredFavorites(): WorkoutPreset[] {
  try {
    if (typeof localStorage === 'undefined') return [...DEFAULT_FAVORITE_PRESETS]
    const raw = localStorage.getItem(FAVORITE_PRESETS_KEY)
    if (!raw) return [...DEFAULT_FAVORITE_PRESETS]
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_FAVORITE_PRESETS]
    const valid = parsed.filter((item): item is WorkoutPreset => {
      if (!item || typeof item !== 'object') return false
      const p = item as Record<string, unknown>
      return (
        typeof p.id === 'string' &&
        typeof p.label === 'string' &&
        (p.targetType === 'distance' || p.targetType === 'time') &&
        typeof p.targetValue === 'number' &&
        p.targetValue > 0
      )
    })
    return sortPresets(valid)
  } catch {
    return [...DEFAULT_FAVORITE_PRESETS]
  }
}

function persistFavorites(list: WorkoutPreset[]) {
  try {
    localStorage.setItem(FAVORITE_PRESETS_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors
  }
}

export const useWorkoutStore = defineStore('workout', () => {
  const rower = useFtmsRower()
  const audio = useAudioCues()

  // Customizable favorite presets (Free Row always pinned at the end)
  const favoritePresets = ref<WorkoutPreset[]>(loadStoredFavorites())
  const allPresets = computed<WorkoutPreset[]>(() => [
    ...sortPresets(favoritePresets.value),
    FREE_ROW_PRESET,
  ])

  const initialPreset =
    favoritePresets.value.find((p) => p.targetType === 'distance' && p.targetValue === 2000) ??
    favoritePresets.value[0] ??
    FREE_ROW_PRESET

  // Setup configuration
  const phase = ref<WorkoutPhase>('setup')
  const selectedPresetId = ref<string>(initialPreset.id)
  const targetType = ref<TargetType>(initialPreset.targetType)
  const targetValue = ref<number>(initialPreset.targetValue)
  const resistanceLevel = ref<number>(14)
  const secondaryGhostMode = ref<SecondaryGhostMode>('average')
  const manualTargetPaceSec = ref<number>(130) // 2:10 /500m fallback when no history exists

  // Loaded ghost context for the current setup
  const qualifyingSessions = ref<WorkoutSession[]>([])
  const allSessions = ref<WorkoutSession[]>([])

  // Active workout state
  const elapsedSec = ref<number>(0)
  const confirmedDistanceMeters = ref<number>(0)
  const displayDistanceMeters = ref<number>(0)
  const sessionStrokes = ref<number>(0)
  const resistanceChanged = ref<boolean>(false)
  const recordedTelemetry = ref<TelemetryPoint[]>([])

  // Post-row summary state
  const lastCompletedSession = ref<WorkoutSession | null>(null)
  const previousPrSession = ref<WorkoutSession | null>(null)
  const previousAverageCurve = ref<GhostCurve | null>(null)
  const isNewPr = ref<boolean>(false)
  const lastSessionSaved = ref<boolean>(false)

  // Internal timing & delta trackers
  let rafId: number | null = null
  let unsubscribeTelemetry: (() => void) | null = null
  let accumulatedElapsedMs = 0
  let segmentStartPerfMs = 0
  let lastRawDistance = 0
  let lastRawStrokes = 0
  let armedRawDistance = 0
  let armedRawStrokes = 0
  let lastLoggedWholeSec = -1
  let lastPacketPerfMs = 0
  let initialSessionResistance = 14
  let baselineReportedResistance: number | null = null
  let resistanceMismatchStartSec: number | null = null

  // Audio cue state flags
  let lastSplit500Index = 0
  let finalPushPlayed = false
  let wasAheadOfSecondary: boolean | null = null
  let wasAheadOfPr: boolean | null = null

  const prSession = computed(() => findPrSession(qualifyingSessions.value, targetType.value))

  const prGhost = computed<GhostCurve | null>(() => {
    if (!prSession.value) return null
    return buildSessionGhostCurve(prSession.value, 'PR')
  })

  const averageGhost = computed<GhostCurve | null>(() =>
    buildAverageGhostCurve(qualifyingSessions.value, targetType.value, targetValue.value),
  )

  const lastSessionGhost = computed<GhostCurve | null>(() => {
    const latest = qualifyingSessions.value[0]
    if (!latest) return null
    return buildSessionGhostCurve(latest, 'Last')
  })

  const secondaryGhost = computed<GhostCurve | null>(() => {
    if (targetType.value === 'free') return null
    if (qualifyingSessions.value.length === 0) {
      return buildManualTargetGhostCurve(
        manualTargetPaceSec.value,
        targetType.value,
        targetValue.value,
      )
    }
    if (secondaryGhostMode.value === 'last' && lastSessionGhost.value) {
      return lastSessionGhost.value
    }
    return averageGhost.value
  })

  // Live ghost positions & deltas
  const prDistanceNow = computed(() =>
    prGhost.value ? interpolateDistanceAtTime(prGhost.value.points, elapsedSec.value) : null,
  )

  const secondaryDistanceNow = computed(() =>
    secondaryGhost.value
      ? interpolateDistanceAtTime(secondaryGhost.value.points, elapsedSec.value)
      : null,
  )

  const deltaMetersVsPr = computed(() =>
    prDistanceNow.value !== null ? displayDistanceMeters.value - prDistanceNow.value : null,
  )

  const deltaMetersVsSecondary = computed(() =>
    secondaryDistanceNow.value !== null
      ? displayDistanceMeters.value - secondaryDistanceNow.value
      : null,
  )

  const deltaSecVsPr = computed(() => {
    if (!prGhost.value || elapsedSec.value < 1) return null
    return computeTimeDeltaSec(
      displayDistanceMeters.value,
      elapsedSec.value,
      prGhost.value,
      rower.telemetry.value.instantPaceSec500m,
    )
  })

  const deltaSecVsSecondary = computed(() => {
    if (!secondaryGhost.value || elapsedSec.value < 1) return null
    return computeTimeDeltaSec(
      displayDistanceMeters.value,
      elapsedSec.value,
      secondaryGhost.value,
      rower.telemetry.value.instantPaceSec500m,
    )
  })

  const sessionAvgPace = computed(() => {
    if (displayDistanceMeters.value < 5 || elapsedSec.value < 1) return 0
    return (elapsedSec.value / displayDistanceMeters.value) * 500
  })

  async function refreshGhosts() {
    qualifyingSessions.value = await getQualifyingSessions(
      targetType.value,
      targetValue.value,
      resistanceLevel.value,
    )
  }

  async function refreshAllSessions() {
    allSessions.value = await getAllSessions()
  }

  function selectPreset(preset: WorkoutPreset) {
    selectedPresetId.value = preset.id
    targetType.value = preset.targetType
    targetValue.value = preset.targetValue
    void refreshGhosts()
  }

  function setCustomTarget(type: TargetType, value: number) {
    const cleanValue = Math.max(0, Math.round(value))
    // If this custom target matches an existing favorite, highlight that favorite
    const existing = favoritePresets.value.find(
      (p) => p.targetType === type && p.targetValue === cleanValue,
    )
    selectedPresetId.value = existing ? existing.id : 'custom'
    targetType.value = type
    targetValue.value = cleanValue
    void refreshGhosts()
  }

  function addFavoritePreset(type: 'distance' | 'time', value: number): WorkoutPreset {
    const cleanValue = Math.max(type === 'distance' ? 100 : 60, Math.round(value))
    const id = `${type}:${cleanValue}`
    const existing = favoritePresets.value.find((p) => p.id === id)
    if (existing) {
      selectPreset(existing)
      return existing
    }
    const created: WorkoutPreset = {
      id,
      label: formatTargetLabel(type, cleanValue),
      targetType: type,
      targetValue: cleanValue,
    }
    favoritePresets.value = sortPresets([...favoritePresets.value, created])
    persistFavorites(favoritePresets.value)
    selectPreset(created)
    return created
  }

  function removeFavoritePreset(id: string) {
    if (id === FREE_ROW_PRESET.id) return
    favoritePresets.value = favoritePresets.value.filter((p) => p.id !== id)
    persistFavorites(favoritePresets.value)
    if (selectedPresetId.value === id) {
      const fallback = allPresets.value[0] ?? FREE_ROW_PRESET
      selectPreset(fallback)
    }
  }

  function resetDefaultPresets() {
    favoritePresets.value = [...DEFAULT_FAVORITE_PRESETS]
    persistFavorites(favoritePresets.value)
    const fallback =
      favoritePresets.value.find((p) => p.id === selectedPresetId.value) ??
      favoritePresets.value.find((p) => p.targetValue === 2000) ??
      favoritePresets.value[0] ??
      FREE_ROW_PRESET
    selectPreset(fallback)
  }

  function setResistanceLevel(level: number, syncHardware = false) {
    const clamped = Math.max(1, Math.min(32, Math.round(level)))
    resistanceLevel.value = clamped
    if (phase.value === 'rowing' && elapsedSec.value > 8 && clamped !== initialSessionResistance) {
      resistanceChanged.value = true
    }
    if (syncHardware && rower.canWriteResistance.value) {
      void rower.setResistance(clamped)
    }
    void refreshGhosts()
  }

  function stopLoops() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    if (unsubscribeTelemetry) {
      unsubscribeTelemetry()
      unsubscribeTelemetry = null
    }
  }

  function resetActiveState() {
    elapsedSec.value = 0
    confirmedDistanceMeters.value = 0
    displayDistanceMeters.value = 0
    sessionStrokes.value = 0
    resistanceChanged.value = false
    recordedTelemetry.value = []
    accumulatedElapsedMs = 0
    segmentStartPerfMs = 0
    lastLoggedWholeSec = -1
    lastPacketPerfMs = 0
    baselineReportedResistance = null
    resistanceMismatchStartSec = null
    lastSplit500Index = 0
    finalPushPlayed = false
    wasAheadOfSecondary = null
    wasAheadOfPr = null
  }

  function checkAudioCues(dist: number, timeSec: number) {
    // 500m split cue
    const currentSplit = Math.floor(dist / 500)
    if (currentSplit > lastSplit500Index && currentSplit > 0) {
      lastSplit500Index = currentSplit
      // Avoid double chime on exact finish
      if (!(targetType.value === 'distance' && dist >= targetValue.value)) {
        audio.playCue('split500')
      }
    }

    // Final push cue (final 250m or final 60s)
    if (!finalPushPlayed) {
      if (targetType.value === 'distance' && targetValue.value >= 500 && targetValue.value - dist <= 250) {
        finalPushPlayed = true
        audio.playCue('finalPush')
      } else if (targetType.value === 'time' && targetValue.value >= 180 && targetValue.value - timeSec <= 60) {
        finalPushPlayed = true
        audio.playCue('finalPush')
      }
    }

    // Ghost overtake cues (after 10s with 2m hysteresis)
    if (timeSec >= 10) {
      if (prDistanceNow.value !== null) {
        const diffPr = dist - prDistanceNow.value
        if (wasAheadOfPr === null) {
          wasAheadOfPr = diffPr >= 0
        } else if (!wasAheadOfPr && diffPr >= 2) {
          wasAheadOfPr = true
          audio.playCue('passPr')
        } else if (wasAheadOfPr && diffPr <= -2) {
          wasAheadOfPr = false
        }
      }

      if (secondaryDistanceNow.value !== null) {
        const diffSec = dist - secondaryDistanceNow.value
        if (wasAheadOfSecondary === null) {
          wasAheadOfSecondary = diffSec >= 0
        } else if (!wasAheadOfSecondary && diffSec >= 2) {
          wasAheadOfSecondary = true
          audio.playCue('passSecondary')
        } else if (wasAheadOfSecondary && diffSec <= -2) {
          wasAheadOfSecondary = false
        }
      }
    }
  }

  function buildFinalSession(completed: boolean): Omit<WorkoutSession, 'id'> {
    const finalDist =
      completed && targetType.value === 'distance'
        ? targetValue.value
        : Math.round(displayDistanceMeters.value * 10) / 10
    const finalTime =
      completed && targetType.value === 'time'
        ? targetValue.value
        : Math.round(elapsedSec.value * 10) / 10

    const points = recordedTelemetry.value.map((pt) => ({ ...toRaw(pt) }))
    const lastPt = points[points.length - 1]
    if (!lastPt || finalTime > lastPt.elapsedSec + 0.1 || finalDist > lastPt.distanceMeters + 0.1) {
      points.push({
        elapsedSec: finalTime,
        distanceMeters: finalDist,
        paceSec500m: rower.telemetry.value.instantPaceSec500m || sessionAvgPace.value,
        strokeRate: rower.telemetry.value.strokeRate,
        strokeCount: sessionStrokes.value,
        watts: rower.telemetry.value.watts,
        resistanceLevel: rower.telemetry.value.resistanceLevel ?? resistanceLevel.value,
        ...(rower.telemetry.value.heartRate ? { heartRate: rower.telemetry.value.heartRate } : {}),
      })
    }

    const avgWatts =
      points.length > 0
        ? Math.round(points.reduce((acc, p) => acc + p.watts, 0) / points.length)
        : 0
    const activeStrokePts = points.filter((p) => p.strokeRate > 0)
    const avgStrokeRate =
      activeStrokePts.length > 0
        ? Math.round(
            (activeStrokePts.reduce((acc, p) => acc + p.strokeRate, 0) / activeStrokePts.length) * 10,
          ) / 10
        : 0
    const hrPts = points.filter((p) => p.heartRate && p.heartRate > 0)
    const avgHeartRate =
      hrPts.length > 0
        ? Math.round(hrPts.reduce((acc, p) => acc + (p.heartRate ?? 0), 0) / hrPts.length)
        : undefined
    const avgPaceSec500m = finalDist > 0 ? Math.round((finalTime / finalDist) * 500) : 0

    return {
      date: new Date().toISOString(),
      targetType: targetType.value,
      targetValue: targetValue.value,
      resistanceLevel: initialSessionResistance,
      resistanceChanged: resistanceChanged.value,
      completed,
      totalDistanceMeters: finalDist,
      totalTimeSec: finalTime,
      totalStrokes: sessionStrokes.value,
      avgPaceSec500m,
      avgWatts,
      avgStrokeRate,
      ...(avgHeartRate !== undefined ? { avgHeartRate } : {}),
      telemetry: points,
    }
  }

  async function completeWorkout(completed: boolean, saveToDb = true) {
    if (phase.value !== 'rowing' && phase.value !== 'paused') return
    stopLoops()

    // Snapshot prior ghosts for summary comparison BEFORE saving
    previousPrSession.value = prSession.value
    previousAverageCurve.value = averageGhost.value

    const sessionData = buildFinalSession(completed)

    // Determine NEW PR status
    let beatPr = false
    if (completed && !sessionData.resistanceChanged && targetType.value !== 'free') {
      if (!previousPrSession.value) {
        beatPr = true
      } else if (targetType.value === 'distance') {
        beatPr = sessionData.totalTimeSec < previousPrSession.value.totalTimeSec
      } else if (targetType.value === 'time') {
        beatPr = sessionData.totalDistanceMeters > previousPrSession.value.totalDistanceMeters
      }
    }
    isNewPr.value = beatPr

    let savedId: number | undefined
    if (saveToDb && sessionData.totalTimeSec >= 3) {
      savedId = await saveWorkoutSession(sessionData)
      lastSessionSaved.value = true
      await refreshAllSessions()
      await refreshGhosts()
    } else {
      lastSessionSaved.value = false
    }

    lastCompletedSession.value = { ...sessionData, id: savedId }
    phase.value = 'summary'
    audio.playCue('finish')
  }

  function handleIncomingTelemetry(t: LiveTelemetry) {
    if (phase.value === 'armed') {
      const moved =
        t.strokeRate > 0 ||
        t.rawDistanceMeters > armedRawDistance ||
        t.strokeCount > armedRawStrokes
      if (moved) {
        beginRowingNow()
      }
      return
    }

    if (phase.value !== 'rowing') return

    // Delta distance with counter-reset protection
    const distDelta =
      t.rawDistanceMeters >= lastRawDistance
        ? t.rawDistanceMeters - lastRawDistance
        : t.rawDistanceMeters
    lastRawDistance = t.rawDistanceMeters
    confirmedDistanceMeters.value += Math.max(0, distDelta)
    if (confirmedDistanceMeters.value > displayDistanceMeters.value) {
      displayDistanceMeters.value = confirmedDistanceMeters.value
    }

    // Delta strokes with counter-reset protection
    const strokeDelta =
      t.strokeCount >= lastRawStrokes ? t.strokeCount - lastRawStrokes : t.strokeCount
    lastRawStrokes = t.strokeCount
    sessionStrokes.value += Math.max(0, strokeDelta)

    // Detect genuine mid-row resistance changes relative to stabilized hardware baseline (5s sustained debounce)
    if (
      t.resistanceLevel !== null &&
      elapsedSec.value >= 6 &&
      Date.now() - rower.lastResistanceWriteAt.value > 3000
    ) {
      if (baselineReportedResistance === null) {
        baselineReportedResistance = t.resistanceLevel
        resistanceMismatchStartSec = null
      } else if (Math.abs(t.resistanceLevel - baselineReportedResistance) >= 1) {
        if (resistanceMismatchStartSec === null) {
          resistanceMismatchStartSec = elapsedSec.value
        } else if (elapsedSec.value - resistanceMismatchStartSec >= 5) {
          resistanceChanged.value = true
        }
      } else {
        resistanceMismatchStartSec = null
      }
    }

    lastPacketPerfMs = performance.now()

    // Record 1Hz telemetry sample
    const wholeSec = Math.floor(elapsedSec.value)
    if (wholeSec > lastLoggedWholeSec) {
      lastLoggedWholeSec = wholeSec
      recordedTelemetry.value.push({
        elapsedSec: Math.round(elapsedSec.value * 10) / 10,
        distanceMeters: Math.round(confirmedDistanceMeters.value * 10) / 10,
        paceSec500m: t.instantPaceSec500m || sessionAvgPace.value,
        strokeRate: t.strokeRate,
        strokeCount: sessionStrokes.value,
        watts: t.watts,
        resistanceLevel: t.resistanceLevel ?? resistanceLevel.value,
        ...(t.heartRate ? { heartRate: t.heartRate } : {}),
      })
    }

    // Check distance target completion
    if (targetType.value === 'distance' && confirmedDistanceMeters.value >= targetValue.value) {
      void completeWorkout(true, true)
    }
  }

  function startAnimationLoop() {
    const tick = (now: number) => {
      if (phase.value !== 'rowing') return

      const currentElapsed = (accumulatedElapsedMs + (now - segmentStartPerfMs)) / 1000
      elapsedSec.value = currentElapsed

      // Smooth 60fps dead-reckoning between 1Hz BLE packets (capped to +5m ahead of confirmed)
      const pace = rower.telemetry.value.instantPaceSec500m
      if (pace > 30 && pace < 600 && rower.telemetry.value.strokeRate > 0 && lastPacketPerfMs > 0) {
        const dtSincePacket = Math.max(0, Math.min(1.5, (now - lastPacketPerfMs) / 1000))
        const speedMps = 500 / pace
        const projected = confirmedDistanceMeters.value + speedMps * dtSincePacket
        const capped = Math.min(confirmedDistanceMeters.value + 5, projected)
        // Gently ease displayDistance toward projected without moving backwards
        if (capped > displayDistanceMeters.value) {
          displayDistanceMeters.value += (capped - displayDistanceMeters.value) * 0.25
        }
      } else {
        displayDistanceMeters.value = confirmedDistanceMeters.value
      }

      checkAudioCues(displayDistanceMeters.value, currentElapsed)

      if (targetType.value === 'time' && currentElapsed >= targetValue.value) {
        void completeWorkout(true, true)
        return
      }
      if (targetType.value === 'distance' && confirmedDistanceMeters.value >= targetValue.value) {
        void completeWorkout(true, true)
        return
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
  }

  async function armWorkout() {
    audio.unlockAudio()
    await refreshGhosts()
    resetActiveState()
    stopLoops()

    // Push user's chosen resistance level to the rower via FTMS 0x2AD9
    if (rower.canWriteResistance.value) {
      void rower.setResistance(resistanceLevel.value, { sendStart: true })
    }

    initialSessionResistance = resistanceLevel.value
    armedRawDistance = rower.telemetry.value.rawDistanceMeters
    armedRawStrokes = rower.telemetry.value.strokeCount
    phase.value = 'armed'

    unsubscribeTelemetry = rower.onTelemetry(handleIncomingTelemetry)
  }

  function beginRowingNow() {
    if (phase.value !== 'armed' && phase.value !== 'setup') return
    audio.unlockAudio()
    if (!unsubscribeTelemetry) {
      unsubscribeTelemetry = rower.onTelemetry(handleIncomingTelemetry)
    }

    // Keep user's chosen resistance and re-send to machine if it reset to Level 1 on start
    initialSessionResistance = resistanceLevel.value
    if (
      rower.canWriteResistance.value &&
      rower.telemetry.value.resistanceLevel !== initialSessionResistance
    ) {
      void rower.setResistance(initialSessionResistance, { sendStart: true })
    }

    lastRawDistance = rower.telemetry.value.rawDistanceMeters
    lastRawStrokes = rower.telemetry.value.strokeCount
    lastPacketPerfMs = performance.now()
    accumulatedElapsedMs = 0
    segmentStartPerfMs = performance.now()

    recordedTelemetry.value = [
      {
        elapsedSec: 0,
        distanceMeters: 0,
        paceSec500m: rower.telemetry.value.instantPaceSec500m || 0,
        strokeRate: rower.telemetry.value.strokeRate,
        strokeCount: 0,
        watts: rower.telemetry.value.watts,
        resistanceLevel: initialSessionResistance,
        ...(rower.telemetry.value.heartRate ? { heartRate: rower.telemetry.value.heartRate } : {}),
      },
    ]
    lastLoggedWholeSec = 0

    phase.value = 'rowing'
    audio.playCue('start')
    startAnimationLoop()
  }

  function pauseWorkout() {
    if (phase.value !== 'rowing') return
    accumulatedElapsedMs += performance.now() - segmentStartPerfMs
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    phase.value = 'paused'
  }

  function resumeWorkout() {
    if (phase.value !== 'paused') return
    // Re-snapshot raw counters so rowing during pause doesn't jump distance
    lastRawDistance = rower.telemetry.value.rawDistanceMeters
    lastRawStrokes = rower.telemetry.value.strokeCount
    lastPacketPerfMs = performance.now()
    segmentStartPerfMs = performance.now()
    phase.value = 'rowing'
    startAnimationLoop()
  }

  function cancelToSetup() {
    stopLoops()
    resetActiveState()
    phase.value = 'setup'
  }

  return {
    phase,
    favoritePresets,
    allPresets,
    selectedPresetId,
    targetType,
    targetValue,
    resistanceLevel,
    secondaryGhostMode,
    manualTargetPaceSec,
    qualifyingSessions,
    allSessions,
    elapsedSec,
    confirmedDistanceMeters,
    displayDistanceMeters,
    sessionStrokes,
    resistanceChanged,
    recordedTelemetry,
    lastCompletedSession,
    previousPrSession,
    previousAverageCurve,
    isNewPr,
    lastSessionSaved,
    prSession,
    prGhost,
    averageGhost,
    lastSessionGhost,
    secondaryGhost,
    prDistanceNow,
    secondaryDistanceNow,
    deltaMetersVsPr,
    deltaMetersVsSecondary,
    deltaSecVsPr,
    deltaSecVsSecondary,
    sessionAvgPace,
    refreshGhosts,
    refreshAllSessions,
    selectPreset,
    setCustomTarget,
    addFavoritePreset,
    removeFavoritePreset,
    resetDefaultPresets,
    setResistanceLevel,
    armWorkout,
    beginRowingNow,
    pauseWorkout,
    resumeWorkout,
    completeWorkout,
    cancelToSetup,
  }
})
