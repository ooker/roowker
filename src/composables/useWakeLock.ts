import { onBeforeUnmount, ref } from 'vue'

export function useWakeLock() {
  const isSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const isActive = ref(false)
  const shouldKeepAwake = ref(false)
  let sentinel: WakeLockSentinel | null = null

  async function acquire() {
    if (!isSupported || document.visibilityState !== 'visible') return
    try {
      sentinel = await navigator.wakeLock.request('screen')
      isActive.value = true
      sentinel.addEventListener('release', () => {
        isActive.value = false
      })
    } catch {
      isActive.value = false
    }
  }

  async function requestWakeLock() {
    shouldKeepAwake.value = true
    await acquire()
  }

  async function releaseWakeLock() {
    shouldKeepAwake.value = false
    if (sentinel) {
      try {
        await sentinel.release()
      } catch {
        // Ignore already released sentinel
      }
      sentinel = null
    }
    isActive.value = false
  }

  function handleVisibilityChange() {
    if (shouldKeepAwake.value && document.visibilityState === 'visible') {
      void acquire()
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  onBeforeUnmount(() => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
    void releaseWakeLock()
  })

  return {
    isSupported,
    isActive,
    requestWakeLock,
    releaseWakeLock,
  }
}
