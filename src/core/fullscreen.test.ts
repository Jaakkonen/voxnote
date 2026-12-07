import { describe, expect, it, vi } from 'vitest'
import {
  canFullscreen,
  enterFullscreen,
  exitFullscreen,
  isFullscreen,
} from './fullscreen'

function fakeDocument(prefixed: boolean) {
  const element: Record<string, unknown> = {}
  const doc: Record<string, unknown> = { documentElement: element }
  if (prefixed) {
    doc.webkitFullscreenEnabled = true
    element.webkitRequestFullscreen = vi.fn(() => {
      doc.webkitFullscreenElement = element
    })
    doc.webkitExitFullscreen = vi.fn(() => {
      doc.webkitFullscreenElement = null
    })
  } else {
    doc.fullscreenEnabled = true
    element.requestFullscreen = vi.fn(async () => {
      doc.fullscreenElement = element
    })
    doc.exitFullscreen = vi.fn(async () => {
      doc.fullscreenElement = null
    })
  }
  return doc as unknown as Document
}

describe('fullscreen', () => {
  it.each([false, true])('enters and exits (prefixed: %s)', async (p) => {
    const doc = fakeDocument(p)
    expect(canFullscreen(doc)).toBe(true)
    await enterFullscreen(doc)
    expect(isFullscreen(doc)).toBe(true)
    await exitFullscreen(doc)
    expect(isFullscreen(doc)).toBe(false)
  })

  it('reports no support and fails loudly when asked anyway', async () => {
    const doc = { documentElement: {} } as unknown as Document
    expect(canFullscreen(doc)).toBe(false)
    await expect(enterFullscreen(doc)).rejects.toThrow(/not available/)
  })
})
