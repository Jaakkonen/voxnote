import { createContext } from 'react'
import type { AutoTranscribeState } from '../hooks/useTranscription'
import type { TranscribeFn } from './TranscribeDialog'

/** How a dictation control reaches transcription, provided once by the app. */
export interface Dictation {
  /** The same consent-gated request the comment composer uses. */
  transcribe: TranscribeFn
  /** The open document's standing consent to transcribe on Stop. */
  autoTranscribe: AutoTranscribeState | null
}

/** Null outside the app: dictation controls then render nothing. */
export const DictationContext = createContext<Dictation | null>(null)
