import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

type ScreenOrientationWithLock = ScreenOrientation & {
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'portrait' | 'any') => Promise<void>
}

const AUTO_LANDSCAPE_KEY = 'roowker.autoLandscapeOnRow'

function readStoredAutoLandscape(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(AUTO_LANDSCAPE_KEY) === 'true'
  } catch {
    return false
  }
}

const isFullscreen = ref(false)
const autoLandscapeOnRow = ref<boolean>(readStoredAutoLandscape())

watch(autoLandscapeOnRow, (val) => {
  try {
    localStorage.setItem(AUTO_LANDSCAPE_KEY, String(val))
  } catch {
    // Ignore storage errors in private mode
  }
})

function syncFullscreenState() {
  if (typeof document === 'undefined') return
  isFullscreen.value = Boolean(document.fullscreenElement)
}

export function useFullscreenLandscape() {
  const isSupported =
    typeof document !== 'undefined' && Boolean(document.documentElement?.requestFullscreen)

  async function lockLandscape() {
    try {
      const orientation = screen?.orientation as ScreenOrientationWithLock | undefined
      if (orientation && typeof orientation.lock === 'function') {
        await orientation.lock('landscape')
      }
    } catch {
      // Orientation lock is only permitted in fullscreen/PWA on mobile browsers; ignore on desktop
    }
  }

  function unlockOrientation() {
    try {
      screen?.orientation?.unlock?.()
    } catch {
      // Ignore on unsupported browsers
    }
  }

  async function enterFullscreenAndLandscape() {
    try {
      if (typeof document !== 'undefined' && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      }
    } catch {
      // Ignore if fullscreen was blocked or unsupported
    }
    syncFullscreenState()
    await lockLandscape()
  }

  async function exitFullscreen() {
    unlockOrientation()
    try {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        await document.exitFullscreen()
      }
    } catch {
      // Ignore
    }
    syncFullscreenState()
  }

  async function toggleFullscreen() {
    if (isFullscreen.value) {
      await exitFullscreen()
    } else {
      await enterFullscreenAndLandscape()
    }
  }

  onMounted(() => {
    syncFullscreenState()
    document.addEventListener('fullscreenchange', syncFullscreenState)
  })

  onBeforeUnmount(() => {
    document.removeEventListener('fullscreenchange', syncFullscreenState)
  })

  return {
    isSupported,
    isFullscreen,
    autoLandscapeOnRow,
    lockLandscape,
    unlockOrientation,
    enterFullscreenAndLandscape,
    exitFullscreen,
    toggleFullscreen,
  }
}
