import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { detectSpeechSupport, type DictationSnapshot } from '../core/speech'
import type { DictationControl } from '../hooks/useDictation'
import { CommentComposer } from './CommentComposer'

const placement = { left: 10, top: 20, bottom: 40 }

function fakeDictation(
  state: Partial<DictationSnapshot>,
  acknowledged = true,
): DictationControl & { final: (text: string) => void } {
  let onFinal: ((text: string) => void) | null = null
  return {
    support: detectSpeechSupport({ webkitSpeechRecognition: class {} }),
    available: true,
    state: { status: 'idle', final: '', interim: '', error: null, ...state },
    lang: 'en-US',
    setLang: vi.fn(),
    acknowledged,
    acknowledgeAndStart: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
    setOnFinal: vi.fn((fn) => {
      onFinal = fn
    }),
    final: (text) => onFinal?.(text),
  }
}

function composer(
  dictation: DictationControl,
  onSave: () => Promise<void> = async () => {},
) {
  return (
    <CommentComposer
      placement={placement}
      mode="comment"
      quote="a passage"
      recorder={null}
      transcribe={null}
      onSave={onSave}
      onCancel={() => {}}
      dictation={dictation}
      autoFocusText={false}
    />
  )
}

describe('CommentComposer dictation', () => {
  it('asks for a tap after the disclosure before the first dictation', () => {
    const d = fakeDictation({}, false)
    render(composer(d))
    expect(screen.getByText(/not offline/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Start dictation/ }))
    expect(d.acknowledgeAndStart).toHaveBeenCalled()
    expect(d.start).not.toHaveBeenCalled()
  })

  it('appends final phrases and saves the words still being recognized', async () => {
    const onSave = vi.fn(async () => {})
    const d = fakeDictation({ status: 'listening', interim: 'and the method' })
    render(composer(d, onSave))
    act(() => d.final('the sample is small'))
    const box = screen.getByRole('textbox', { name: 'Comment' })
    expect((box as HTMLTextAreaElement).value).toBe('The sample is small')
    expect(screen.getByText('and the method')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        body: 'The sample is small and the method',
      }),
    )
    expect(d.abort).toHaveBeenCalled()
  })

  it('keeps receiving dictation after a failed save', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('quota')
    })
    const d = fakeDictation({ status: 'listening', interim: 'first' })
    const view = render(composer(d, onSave))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('quota')
    expect(d.setOnFinal).not.toHaveBeenCalledWith(null)
    // Dictating again in the same composer still reaches the text.
    const again = {
      ...d,
      state: { ...d.state, status: 'idle' as const, interim: '' },
    }
    view.rerender(composer(again, onSave))
    act(() => d.final('second'))
    expect(
      (screen.getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement)
        .value,
    ).toBe('First second')
  })
})
