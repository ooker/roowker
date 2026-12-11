import { ref } from 'vue'

export type AudioCueType = 'start' | 'split500' | 'passSecondary' | 'passPr' | 'finalPush' | 'finish'

const audioEnabled = ref(true)
let audioCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return null
    audioCtx = new Ctx()
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume()
  }
  return audioCtx
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak = 0.14,
  type: OscillatorType = 'triangle',
) {
  const now = ctx.currentTime + startOffsetSec
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()

  osc.type = type
  osc.frequency.setValueAtTime(freq, now)

  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)

  osc.connect(gain)
  gain.connect(ctx.destination)

  osc.start(now)
  osc.stop(now + durationSec + 0.02)
}

export function useAudioCues() {
  function unlockAudio() {
    getAudioContext()
  }

  function playCue(cue: AudioCueType) {
    if (!audioEnabled.value) return
    const ctx = getAudioContext()
    if (!ctx) return

    switch (cue) {
      case 'start':
        playTone(ctx, 523.25, 0, 0.12, 0.12)
        playTone(ctx, 783.99, 0.11, 0.18, 0.14)
        break
      case 'split500':
        playTone(ctx, 587.33, 0, 0.12, 0.12, 'sine')
        break
      case 'passSecondary':
        playTone(ctx, 659.25, 0, 0.11, 0.13)
        playTone(ctx, 880.0, 0.1, 0.16, 0.14)
        break
      case 'passPr':
        playTone(ctx, 587.33, 0, 0.1, 0.14)
        playTone(ctx, 783.99, 0.09, 0.1, 0.15)
        playTone(ctx, 1046.5, 0.18, 0.24, 0.16)
        break
      case 'finalPush':
        playTone(ctx, 783.99, 0, 0.09, 0.15)
        playTone(ctx, 783.99, 0.13, 0.09, 0.15)
        playTone(ctx, 1046.5, 0.26, 0.18, 0.16)
        break
      case 'finish':
        playTone(ctx, 523.25, 0, 0.12, 0.15)
        playTone(ctx, 659.25, 0.11, 0.12, 0.15)
        playTone(ctx, 783.99, 0.22, 0.14, 0.15)
        playTone(ctx, 1046.5, 0.35, 0.35, 0.17)
        break
    }
  }

  function toggleAudio() {
    audioEnabled.value = !audioEnabled.value
    if (audioEnabled.value) {
      unlockAudio()
      playCue('split500')
    }
  }

  return {
    audioEnabled,
    unlockAudio,
    playCue,
    toggleAudio,
  }
}
