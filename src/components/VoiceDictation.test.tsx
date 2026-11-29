import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Transcript } from '../core/annotations'
import type { AutoTranscribeState } from '../hooks/useTranscription'
import { fakeRecording, useFakeVoiceRecorder } from '../test/fakeVoiceRecorder'
import type { TranscribeFn, TranscribeOptions } from './TranscribeDialog'
import {
  VoiceDictation,
  VoiceDictationControls,
  type VoiceDictationControlsProps,
} from './VoiceDictation'

const recording = fakeRecording

const transcript: Transcript = {
  raw: 'Why is the minimum the right estimator?',
  provider: 'fake/stt-1',
  language: 'en',
  transcribedAt: '2026-11-29T17:00:05.000Z',
}

/** A recorder whose start and stop move through the real states. */
function Harness(
  props: Omit<VoiceDictationControlsProps, 'recorder' | 'label'>,
) {
  const recorder = useFakeVoiceRecorder()
  return (
    <VoiceDictationControls
      {...props}
      label="Dictate a follow-up question"
      recorder={recorder}
    />
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const autoOn: AutoTranscribeState = {
  active: true,
  consent: null,
  revoke: () => {},
}

async function recordAndStop() {
  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Dictate a follow-up question' }),
    )
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '■ Stop' }))
  })
}

describe('VoiceDictation', () => {
  it('hands the raw transcript over after Stop and the consent step', async () => {
    const onText = vi.fn()
    const transcribe = vi.fn<TranscribeFn>(async () => transcript)
    render(
      <Harness
        quote="the passage"
        onText={onText}
        transcribe={transcribe}
        autoTranscribe={null}
      />,
    )
    await recordAndStop()
    expect(transcribe).toHaveBeenCalledTimes(1)
    const [input, options] = transcribe.mock.calls[0]
    expect(input).toEqual({
      audio: recording.blob,
      mimeType: recording.mimeType,
      durationMs: recording.durationMs,
      quote: 'the passage',
    })
    expect(options?.automatic).toBe(false)
    expect(onText).toHaveBeenCalledWith(transcript.raw)
    // The recording is dropped once its text is in: ready for the next one.
    expect(
      screen.getByRole('button', { name: 'Dictate a follow-up question' }),
    ).toBeTruthy()
  })

  it('sends at once under the standing consent, and Cancel keeps the recording', async () => {
    const onText = vi.fn()
    let signal: AbortSignal | undefined
    const transcribe = vi.fn<TranscribeFn>(
      (_input, options?: TranscribeOptions) =>
        new Promise((resolve) => {
          signal = options?.signal
          signal?.addEventListener('abort', () => resolve(null))
        }),
    )
    render(
      <Harness
        quote={null}
        onText={onText}
        transcribe={transcribe}
        autoTranscribe={autoOn}
      />,
    )
    await recordAndStop()
    expect(transcribe.mock.calls[0][1]?.automatic).toBe(true)
    expect(screen.getByText('Transcribing…')).toBeTruthy()
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Cancel transcription' }),
      )
    })
    expect(signal?.aborted).toBe(true)
    expect(onText).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Transcribe…' })).toBeTruthy()
  })

  it('keeps the recording after the consent is cancelled, to send again or discard', async () => {
    const onText = vi.fn()
    const transcribe = vi
      .fn<TranscribeFn>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(transcript)
    render(
      <Harness
        quote={null}
        onText={onText}
        transcribe={transcribe}
        autoTranscribe={null}
      />,
    )
    await recordAndStop()
    expect(onText).not.toHaveBeenCalled()
    expect(
      screen.getByText('Recording 0:02, not transcribed', { exact: false }),
    ).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Transcribe…' }))
    })
    expect(transcribe).toHaveBeenCalledTimes(2)
    expect(transcribe.mock.calls[1][1]?.automatic).toBe(false)
    expect(onText).toHaveBeenCalledWith(transcript.raw)
  })

  it('discards a recording that was not transcribed', async () => {
    const transcribe = vi.fn<TranscribeFn>(async () => null)
    render(
      <Harness
        quote={null}
        onText={vi.fn()}
        transcribe={transcribe}
        autoTranscribe={null}
      />,
    )
    await recordAndStop()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(
      screen.getByRole('button', { name: 'Dictate a follow-up question' }),
    ).toBeTruthy()
  })

  it('shows a failed transcription and keeps the recording', async () => {
    const onText = vi.fn()
    const transcribe = vi.fn<TranscribeFn>(async () => {
      throw new Error('Add your Fake key in AI keys first')
    })
    render(
      <Harness
        quote={null}
        onText={onText}
        transcribe={transcribe}
        autoTranscribe={null}
      />,
    )
    await recordAndStop()
    expect(screen.getByRole('alert').textContent).toBe(
      'Add your Fake key in AI keys first',
    )
    expect(onText).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Transcribe…' })).toBeTruthy()
  })

  it('says so when the transcript is empty instead of adding nothing', async () => {
    const onText = vi.fn()
    const transcribe = vi.fn<TranscribeFn>(async () => ({
      ...transcript,
      raw: '  ',
    }))
    render(
      <Harness
        quote={null}
        onText={onText}
        transcribe={transcribe}
        autoTranscribe={null}
      />,
    )
    await recordAndStop()
    expect(onText).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe(
      'The transcript came back empty; try recording again',
    )
  })

  it('reports busy while recording and transcribing', async () => {
    const onBusyChange = vi.fn()
    const pending = deferred<Transcript | null>()
    const transcribe = vi.fn<TranscribeFn>(() => pending.promise)
    render(
      <Harness
        quote={null}
        onText={vi.fn()}
        onBusyChange={onBusyChange}
        transcribe={transcribe}
        autoTranscribe={null}
      />,
    )
    expect(onBusyChange).toHaveBeenLastCalledWith(false)
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Dictate a follow-up question' }),
      )
    })
    expect(onBusyChange).toHaveBeenLastCalledWith(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '■ Stop' }))
    })
    expect(onBusyChange).toHaveBeenLastCalledWith(true)
    await act(async () => pending.resolve(transcript))
    expect(onBusyChange).toHaveBeenLastCalledWith(false)
  })

  it('cancels a request in flight when it goes away', async () => {
    let signal: AbortSignal | undefined
    const transcribe = vi.fn<TranscribeFn>(
      (_input, options?: TranscribeOptions) => {
        signal = options?.signal
        return new Promise(() => {})
      },
    )
    const { unmount } = render(
      <Harness
        quote={null}
        onText={vi.fn()}
        transcribe={transcribe}
        autoTranscribe={autoOn}
      />,
    )
    await recordAndStop()
    expect(signal?.aborted).toBe(false)
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('renders nothing where transcription is not provided', () => {
    const { container } = render(
      <VoiceDictation quote={null} label="Dictate" onText={vi.fn()} />,
    )
    expect(container.innerHTML).toBe('')
  })
})
