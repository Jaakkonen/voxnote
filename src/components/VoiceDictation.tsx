import { useContext, useEffect, useRef, useState } from 'react'
import { formatDuration } from '../core/recording'
import type { AutoTranscribeState } from '../hooks/useTranscription'
import {
  useVoiceRecorder,
  type Recording,
  type VoiceRecorder,
} from '../hooks/useVoiceRecorder'
import { DictationContext } from './dictation'
import type { TranscribeFn } from './TranscribeDialog'
import './VoiceDictation.css'

interface VoiceDictationProps {
  /** The anchored passage, offered to the provider as a vocabulary hint. */
  quote: string | null
  /** Accessible name of the Dictate button, e.g. "Dictate a follow-up". */
  label: string
  /** Receives the raw transcript of each dictation. */
  onText: (text: string) => void
  disabled?: boolean
  /** True while recording or transcribing, so the caller can hold its send. */
  onBusyChange?: (busy: boolean) => void
}

/**
 * Speak instead of type: records, then hands the raw transcript to
 * `onText`. Transcription goes through the app's consent step, or under the
 * document's standing consent when it is on, exactly as for a comment. The
 * recording stays in memory and is dropped once its text arrives; nothing
 * of it is stored. Renders nothing where transcription is unavailable.
 */
export function VoiceDictation(props: VoiceDictationProps) {
  const dictation = useContext(DictationContext)
  if (!dictation) return null
  return (
    <RecordingDictation
      {...props}
      transcribe={dictation.transcribe}
      autoTranscribe={dictation.autoTranscribe}
    />
  )
}

function RecordingDictation(
  props: Omit<VoiceDictationControlsProps, 'recorder'>,
) {
  const recorder = useVoiceRecorder()
  return <VoiceDictationControls {...props} recorder={recorder} />
}

export interface VoiceDictationControlsProps extends VoiceDictationProps {
  recorder: VoiceRecorder
  transcribe: TranscribeFn
  autoTranscribe: AutoTranscribeState | null
}

/** The controls, with the recorder and transcription passed in (for tests). */
export function VoiceDictationControls({
  quote,
  label,
  onText,
  disabled = false,
  onBusyChange,
  recorder,
  transcribe,
  autoTranscribe,
}: VoiceDictationControlsProps) {
  const [transcribing, setTranscribing] = useState(false)
  const [automatic, setAutomatic] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  const { state } = recorder

  const busy =
    transcribing ||
    state.status === 'recording' ||
    state.status === 'requesting'
  const reportBusy = useRef(onBusyChange)
  useEffect(() => {
    reportBusy.current = onBusyChange
  })
  useEffect(() => {
    reportBusy.current?.(busy)
  }, [busy])

  // Closing the surrounding dialog or thread cancels a request in flight.
  useEffect(
    () => () => {
      controller.current?.abort()
    },
    [],
  )

  async function run(recording: Recording, sendNow: boolean) {
    const mine = new AbortController()
    controller.current = mine
    setTranscribing(true)
    setAutomatic(sendNow)
    setError(null)
    try {
      const transcript = await transcribe(
        {
          audio: recording.blob,
          mimeType: recording.mimeType,
          durationMs: recording.durationMs,
          quote,
        },
        { automatic: sendNow, signal: mine.signal },
      )
      // Cancelled: keep the recording to send again or discard.
      if (!transcript || mine.signal.aborted) return
      if (transcript.raw.trim() === '') {
        setError('The transcript came back empty; try recording again')
        return
      }
      onText(transcript.raw)
      recorder.discard()
    } catch (err: unknown) {
      if (mine.signal.aborted) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (controller.current === mine) controller.current = null
      setTranscribing(false)
      setAutomatic(false)
    }
  }

  // Stop goes straight on to transcription: the consent step, or the
  // standing consent when it is on for this document.
  async function stop() {
    const finished = await recorder.stop()
    if (finished) await run(finished, autoTranscribe?.active === true)
  }

  function discard() {
    setError(null)
    recorder.discard()
  }

  let controls
  switch (state.status) {
    case 'idle':
      controls = (
        <button
          type="button"
          aria-label={label}
          title={label}
          disabled={disabled}
          onClick={() => {
            setError(null)
            void recorder.start()
          }}
        >
          🎤 Dictate
        </button>
      )
      break
    case 'requesting':
      controls = <span>Waiting for microphone access…</span>
      break
    case 'recording':
      controls = (
        <>
          <span className="voice-dictation-live">
            ● Recording {formatDuration(recorder.elapsedMs)}
          </span>
          <button type="button" onClick={() => void stop()}>
            ■ Stop
          </button>
        </>
      )
      break
    case 'recorded':
      controls = transcribing ? (
        <>
          <span>Transcribing…</span>
          {automatic && (
            <button type="button" onClick={() => controller.current?.abort()}>
              Cancel transcription
            </button>
          )}
        </>
      ) : (
        <>
          <span>
            Recording {formatDuration(state.recording.durationMs)}, not
            transcribed
          </span>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void run(state.recording, false)}
          >
            Transcribe…
          </button>
          <button type="button" onClick={discard}>
            Discard
          </button>
        </>
      )
      break
    case 'error':
      controls = (
        <>
          <span role="alert" className="voice-dictation-error">
            {state.message}
          </span>
          <button type="button" onClick={recorder.discard}>
            Dismiss
          </button>
        </>
      )
      break
  }

  return (
    <div className="voice-dictation" aria-live="polite">
      {controls}
      {error && (
        <span role="alert" className="voice-dictation-error">
          {error}
        </span>
      )}
    </div>
  )
}
