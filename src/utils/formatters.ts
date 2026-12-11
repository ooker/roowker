export function formatPace(secPer500m: number | null | undefined): string {
  if (!secPer500m || !Number.isFinite(secPer500m) || secPer500m <= 0 || secPer500m >= 3600) {
    return '--:--'
  }
  const rounded = Math.round(secPer500m)
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function formatDuration(totalSec: number | null | undefined, showTenths = false): string {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(totalSec) || totalSec < 0) {
    return '0:00'
  }
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secsFloat = totalSec % 60
  const secs = Math.floor(secsFloat)
  const tenths = Math.floor((secsFloat - secs) * 10)

  const secStr = secs.toString().padStart(2, '0')
  const base =
    hours > 0 ? `${hours}:${mins.toString().padStart(2, '0')}:${secStr}` : `${mins}:${secStr}`

  return showTenths ? `${base}.${tenths}` : base
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return '0m'
  }
  return `${Math.round(meters)}m`
}

export function formatDeltaMeters(deltaMeters: number): string {
  const rounded = Math.round(deltaMeters)
  if (rounded > 0) return `+${rounded}m`
  if (rounded < 0) return `${rounded}m`
  return '0m'
}

export function formatDeltaSeconds(deltaSec: number): string {
  const abs = Math.abs(deltaSec)
  const sign = deltaSec > 0.05 ? '+' : deltaSec < -0.05 ? '-' : ''
  if (abs < 60) {
    return `${sign}${abs.toFixed(1)}s`
  }
  const mins = Math.floor(abs / 60)
  const secs = Math.floor(abs % 60)
  return `${sign}${mins}:${secs.toString().padStart(2, '0')}`
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatTargetLabel(targetType: 'distance' | 'time' | 'free', targetValue: number): string {
  if (targetType === 'free') return 'Free Row'
  if (targetType === 'distance') return `${targetValue}m`
  const mins = Math.floor(targetValue / 60)
  const secs = targetValue % 60
  return secs === 0 ? `${mins} min` : `${mins}m ${secs}s`
}
