import { describe, expect, it } from 'vitest'
import {
  dataViewToHex,
  encodeRowerData,
  normalizeResistance,
  parseRowerData,
  parseSupportedResistanceRange,
} from './ftmsParser'

describe('ftmsParser', () => {
  it('decodes full 0x2AD1 packet with Bit 0 = 0 (stroke rate & count present)', () => {
    const view = encodeRowerData({
      moreData: false,
      strokeRate: 26.5,
      strokeCount: 142,
      avgStrokeRate: 25.0,
      totalDistanceMeters: 1524,
      instantPaceSec500m: 118,
      avgPaceSec500m: 121,
      instantPowerWatts: 215,
      avgPowerWatts: 198,
      resistanceLevelRaw: 16,
      totalEnergyKcal: 110,
      energyPerHourKcal: 680,
      energyPerMinuteKcal: 11,
      heartRateBpm: 154,
      metabolicEquivalent: 8.5,
      elapsedTimeSec: 365,
      remainingTimeSec: 120,
    })

    const parsed = parseRowerData(view)
    expect(parsed.moreData).toBe(false)
    expect(parsed.strokeRate).toBe(26.5)
    expect(parsed.strokeCount).toBe(142)
    expect(parsed.avgStrokeRate).toBe(25)
    expect(parsed.totalDistanceMeters).toBe(1524)
    expect(parsed.instantPaceSec500m).toBe(118)
    expect(parsed.avgPaceSec500m).toBe(121)
    expect(parsed.instantPowerWatts).toBe(215)
    expect(parsed.avgPowerWatts).toBe(198)
    expect(parsed.resistanceLevelRaw).toBe(16)
    expect(parsed.totalEnergyKcal).toBe(110)
    expect(parsed.energyPerHourKcal).toBe(680)
    expect(parsed.energyPerMinuteKcal).toBe(11)
    expect(parsed.heartRateBpm).toBe(154)
    expect(parsed.metabolicEquivalent).toBeCloseTo(8.5, 5)
    expect(parsed.elapsedTimeSec).toBe(365)
    expect(parsed.remainingTimeSec).toBe(120)
  })

  it('decodes split continuation packet with Bit 0 = 1 (More Data)', () => {
    const view = encodeRowerData({
      moreData: true,
      instantPowerWatts: 240,
      resistanceLevelRaw: 20,
      elapsedTimeSec: 95,
    })

    const parsed = parseRowerData(view)
    expect(parsed.moreData).toBe(true)
    expect(parsed.strokeRate).toBeUndefined()
    expect(parsed.strokeCount).toBeUndefined()
    expect(parsed.totalDistanceMeters).toBeUndefined()
    expect(parsed.instantPowerWatts).toBe(240)
    expect(parsed.resistanceLevelRaw).toBe(20)
    expect(parsed.elapsedTimeSec).toBe(95)
  })

  it('decodes large uint24 distances above 65535m accurately', () => {
    const view = encodeRowerData({
      moreData: false,
      strokeRate: 24,
      strokeCount: 3000,
      totalDistanceMeters: 75432,
    })
    const parsed = parseRowerData(view)
    expect(parsed.totalDistanceMeters).toBe(75432)
  })

  it('parses 0x2AD6 resistance range for both integer (1..32) and tenths (10..320)', () => {
    const intBuf = new DataView(new ArrayBuffer(6))
    intBuf.setInt16(0, 1, true)
    intBuf.setInt16(2, 32, true)
    intBuf.setUint16(4, 1, true)
    const intRange = parseSupportedResistanceRange(intBuf)
    expect(intRange).toEqual({ min: 1, max: 32, increment: 1, scaleFactor: 1 })
    expect(normalizeResistance(14, intRange)).toBe(14)

    const tenthsBuf = new DataView(new ArrayBuffer(6))
    tenthsBuf.setInt16(0, 10, true)
    tenthsBuf.setInt16(2, 320, true)
    tenthsBuf.setUint16(4, 10, true)
    const tenthsRange = parseSupportedResistanceRange(tenthsBuf)
    expect(tenthsRange).toEqual({ min: 1, max: 32, increment: 1, scaleFactor: 0.1 })
    expect(normalizeResistance(140, tenthsRange)).toBe(14)
  })

  it('handles truncated buffers safely without throwing', () => {
    const empty = new DataView(new ArrayBuffer(1))
    expect(parseRowerData(empty)).toEqual({ flags: 0, moreData: false })

    const truncated = new DataView(new ArrayBuffer(4))
    truncated.setUint16(0, 0x0004, true) // claims strokeRate+count+distance, but only 2 payload bytes exist
    const parsed = parseRowerData(truncated)
    expect(parsed.totalDistanceMeters).toBeUndefined()
  })

  it('formats DataView as uppercase hex bytes', () => {
    const buf = new Uint8Array([0x04, 0x00, 0x34, 0x0a])
    expect(dataViewToHex(new DataView(buf.buffer))).toBe('04 00 34 0A')
  })
})
