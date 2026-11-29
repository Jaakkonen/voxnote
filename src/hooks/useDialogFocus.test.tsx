import { fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useDialogFocus } from './useDialogFocus'

function Dialog({ name, onEscape }: { name: string; onEscape: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref, onEscape)
  return (
    <div ref={ref} role="dialog" aria-label={name}>
      <button type="button">{name} button</button>
    </div>
  )
}

describe('useDialogFocus', () => {
  it('lets only the topmost of stacked dialogs answer Escape', () => {
    const closeAsk = vi.fn()
    const closeConsent = vi.fn()
    const { rerender } = render(
      <>
        <Dialog name="Ask" onEscape={closeAsk} />
        <Dialog name="Consent" onEscape={closeConsent} />
      </>,
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(closeConsent).toHaveBeenCalledTimes(1)
    expect(closeAsk).not.toHaveBeenCalled()

    // The consent dialog closed: the Ask dialog answers again.
    rerender(<Dialog name="Ask" onEscape={closeAsk} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(closeAsk).toHaveBeenCalledTimes(1)
    expect(closeConsent).toHaveBeenCalledTimes(1)
  })

  it('moves focus into the newest dialog', () => {
    const { getByText } = render(
      <>
        <Dialog name="Ask" onEscape={() => {}} />
        <Dialog name="Consent" onEscape={() => {}} />
      </>,
    )
    expect(document.activeElement).toBe(getByText('Consent button'))
  })
})
