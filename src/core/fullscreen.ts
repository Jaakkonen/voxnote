/**
 * The Fullscreen API with the WebKit prefixes iPadOS Safari used before
 * 16.4. iPhone Safari has no element fullscreen at all (video only), and
 * iPadOS may leave fullscreen when the on-screen keyboard opens, so
 * callers pair it with an in-page immersive layout that needs no API.
 */
interface FullscreenDocument {
  fullscreenElement?: Element | null
  webkitFullscreenElement?: Element | null
  fullscreenEnabled?: boolean
  webkitFullscreenEnabled?: boolean
  exitFullscreen?: () => Promise<void>
  webkitExitFullscreen?: () => void
}

interface FullscreenElement {
  requestFullscreen?: () => Promise<void>
  webkitRequestFullscreen?: () => void
}

export function canFullscreen(doc: Document = document): boolean {
  const d = doc as unknown as FullscreenDocument
  const el = doc.documentElement as unknown as FullscreenElement
  return (
    Boolean(d.fullscreenEnabled || d.webkitFullscreenEnabled) &&
    (typeof el.requestFullscreen === 'function' ||
      typeof el.webkitRequestFullscreen === 'function')
  )
}

export function isFullscreen(doc: Document = document): boolean {
  const d = doc as unknown as FullscreenDocument
  return Boolean(d.fullscreenElement ?? d.webkitFullscreenElement)
}

/** Requests fullscreen for the whole page; must run inside a tap. */
export async function enterFullscreen(doc: Document = document): Promise<void> {
  const el = doc.documentElement as unknown as FullscreenElement
  if (typeof el.requestFullscreen === 'function') {
    await el.requestFullscreen()
  } else if (typeof el.webkitRequestFullscreen === 'function') {
    el.webkitRequestFullscreen()
  } else {
    throw new Error('Fullscreen is not available in this browser')
  }
}

export async function exitFullscreen(doc: Document = document): Promise<void> {
  if (!isFullscreen(doc)) return
  const d = doc as unknown as FullscreenDocument
  if (typeof d.exitFullscreen === 'function') await d.exitFullscreen()
  else d.webkitExitFullscreen?.()
}

/** Subscribes to fullscreen changes, prefixed or not. */
export function onFullscreenChange(
  listener: () => void,
  doc: Document = document,
): () => void {
  doc.addEventListener('fullscreenchange', listener)
  doc.addEventListener('webkitfullscreenchange', listener)
  return () => {
    doc.removeEventListener('fullscreenchange', listener)
    doc.removeEventListener('webkitfullscreenchange', listener)
  }
}

/** Whether the page runs as an installed web app (Add to Home Screen). */
export function isStandalone(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean }
  return (
    nav.standalone === true ||
    (typeof win.matchMedia === 'function' &&
      win.matchMedia('(display-mode: standalone)').matches)
  )
}
