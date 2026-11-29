import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  createComment,
  type Note,
  type TextAnchor,
  type Transcript,
} from '../core/annotations'
import type { VoiceRecorder } from '../hooks/useVoiceRecorder'
import { AnnotationList } from './AnnotationList'
import type { TranscribeFn } from './TranscribeDialog'

// The editor's recorder, swapped per test; no microphone is touched.
const fake = vi.hoisted(() => ({ recorder: null as VoiceRecorder | null }))
vi.mock('../hooks/useVoiceRecorder', () => ({
  useVoiceRecorder: () => {
    if (!fake.recorder) throw new Error('No fake recorder set')
    return fake.recorder
  },
}))

const anchor: TextAnchor = {
  type: 'text',
  page: 3,
  quote: 'quoted words',
  rects: [{ x: 0, y: 0, width: 10, height: 10 }],
}

const take = {
  blob: new Blob(['audio'], { type: 'audio/webm' }),
  mimeType: 'audio/webm',
  durationMs: 3_000,
  recordedAt: '2026-11-29T17:00:00.000Z',
  url: 'blob:take',
}

const newTake: Transcript = {
  raw: 'Cite the original bound here',
  provider: 'openai/gpt-4o-transcribe',
  transcribedAt: '2026-11-29T17:00:05.000Z',
}

function recorderWith(state: VoiceRecorder['state']): VoiceRecorder {
  return {
    state,
    elapsedMs: 0,
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => take),
    discard: vi.fn(),
    restore: vi.fn(),
  }
}

const noop = {
  onSelect: () => {},
  onDelete: () => {},
  onUpdateVisibility: async () => {},
  onUpdateColor: async () => {},
  onLoadAudio: async () => null,
  onTranscribe: async () => {},
}

function voiceComment() {
  return createComment({
    documentId: 'd',
    anchor,
    body: 'needs a ref',
    voice: {
      mimeType: 'audio/webm',
      durationMs: 5_000,
      recordedAt: '2026-11-29T16:00:00.000Z',
      transcript: {
        raw: 'needs a ref',
        provider: 'openai/gpt-4o-transcribe',
        transcribedAt: '2026-11-29T16:00:04.000Z',
      },
    },
  })
}

describe('AnnotationList: dictating an edit', () => {
  it('replaces the text with a new take and saves it', async () => {
    fake.recorder = recorderWith({ status: 'recorded', recording: take })
    const c = voiceComment()
    const transcribe = vi.fn<TranscribeFn>(async () => newTake)
    const onUpdateBody = vi.fn<(n: Note, body: string) => Promise<void>>(
      async () => {},
    )
    render(
      <AnnotationList
        annotations={[c]}
        selectedId={null}
        {...noop}
        onUpdateBody={onUpdateBody}
        transcribe={transcribe}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Transcribe…' }))
    })
    // The passage goes along as the vocabulary hint, as in the composer.
    expect(transcribe).toHaveBeenCalledWith(
      expect.objectContaining({ quote: 'quoted words' }),
      expect.objectContaining({ automatic: false }),
    )
    expect(screen.getByLabelText('Edit comment')).toHaveProperty(
      'value',
      'Cite the original bound here',
    )
    expect(screen.getByRole('status').textContent).toMatch(
      /The saved recording stays attached/,
    )
    // The stored raw transcript is still shown, untouched.
    expect(
      screen.getByText('Raw transcript (openai/gpt-4o-transcribe)'),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() =>
      expect(onUpdateBody).toHaveBeenCalledWith(
        c,
        'Cite the original bound here',
      ),
    )
  })

  it('holds Save and Cancel while a take is being recorded', () => {
    fake.recorder = recorderWith({ status: 'recording', startedAt: 0 })
    render(
      <AnnotationList
        annotations={[voiceComment()]}
        selectedId={null}
        {...noop}
        onUpdateBody={async () => {}}
        transcribe={vi.fn<TranscribeFn>()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty(
      'disabled',
      true,
    )
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty(
      'disabled',
      true,
    )
    fireEvent.keyDown(screen.getByLabelText('Edit comment'), { key: 'Escape' })
    expect(screen.getByLabelText('Edit comment')).toBeTruthy()
  })

  it('offers no dictation without a transcription flow', () => {
    fake.recorder = recorderWith({ status: 'idle' })
    render(
      <AnnotationList
        annotations={[voiceComment()]}
        selectedId={null}
        {...noop}
        onUpdateBody={async () => {}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(
      screen.queryByRole('button', { name: 'Dictate the comment' }),
    ).toBeNull()
  })
})
