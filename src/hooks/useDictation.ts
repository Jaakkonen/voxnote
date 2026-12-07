import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DICTATION_LANGUAGES,
  Dictation,
  detectSpeechSupport,
  isDictationLanguage,
  type DictationLanguage,
  type DictationSnapshot,
  type SpeechSupport,
} from '../core/speech'

export const DICTATION_LANGUAGE_KEY = 'voxnote.dictation.lang'
/** Set once the user has seen where dictated audio goes and started anyway. */
export const DICTATION_ACKNOWLEDGED_KEY = 'voxnote.dictation.acknowledged'

export interface DictationControl {
  support: SpeechSupport
  /** False when the browser has no speech recognition at all. */
  available: boolean
  state: DictationSnapshot
  lang: DictationLanguage
  setLang: (lang: DictationLanguage) => void
  /**
   * Whether the user started dictation once after reading where the audio
   * goes. Until then nothing starts on its own: Speak opens the composer
   * with the disclosure and the user taps to start.
   */
  acknowledged: boolean
  /** Records the acknowledgment and starts; call from a tap. */
  acknowledgeAndStart: () => void
  /** Call from a tap handler: Safari needs the user gesture. */
  start: () => void
  stop: () => void
  abort: () => void
  /** The composer registers where committed text goes. */
  setOnFinal: (fn: ((text: string) => void) | null) => void
}

const IDLE: DictationSnapshot = {
  status: 'idle',
  final: '',
  interim: '',
  error: null,
}

/**
 * Native browser dictation for a viewer's composer: one recognizer at a
 * time, in an explicitly chosen English variant (en-US or en-GB) that does
 * not depend on the keyboard language.
 */
export function useDictation(): DictationControl {
  const support = useMemo(
    () =>
      typeof window === 'undefined'
        ? detectSpeechSupport({})
        : detectSpeechSupport(window),
    [],
  )
  const [state, setState] = useState<DictationSnapshot>(IDLE)
  const [lang, setLangState] = useState<DictationLanguage>(loadLang)
  const [acknowledged, setAcknowledged] = useState(loadAcknowledged)
  const current = useRef<Dictation | null>(null)
  const onFinal = useRef<((text: string) => void) | null>(null)

  const start = useCallback(() => {
    current.current?.abort()
    const dictation = new Dictation(support, {
      lang,
      onChange: (snapshot) => {
        if (current.current === dictation) setState(snapshot)
      },
      onFinal: (text) => onFinal.current?.(text),
    })
    current.current = dictation
    dictation.start()
  }, [support, lang])

  const acknowledgeAndStart = useCallback(() => {
    setAcknowledged(true)
    try {
      localStorage.setItem(DICTATION_ACKNOWLEDGED_KEY, '1')
    } catch {
      // Not remembered: the disclosure shows again next session.
    }
    start()
  }, [start])

  const stop = useCallback(() => current.current?.stop(), [])
  const abort = useCallback(() => {
    current.current?.abort()
    current.current = null
    setState(IDLE)
  }, [])

  const setLang = useCallback((next: DictationLanguage) => {
    if (!isDictationLanguage(next)) {
      throw new Error(`Unsupported dictation language "${String(next)}"`)
    }
    setLangState(next)
    try {
      localStorage.setItem(DICTATION_LANGUAGE_KEY, next)
    } catch {
      // Not remembered across reloads; the choice still applies now.
    }
  }, [])

  const setOnFinal = useCallback((fn: ((text: string) => void) | null) => {
    onFinal.current = fn
  }, [])

  // Leaving the viewer must not leave the microphone on.
  useEffect(() => () => current.current?.abort(), [])

  return {
    support,
    available: support.constructor !== null,
    state,
    lang,
    setLang,
    acknowledged,
    acknowledgeAndStart,
    start,
    stop,
    abort,
    setOnFinal,
  }
}

function loadAcknowledged(): boolean {
  try {
    return localStorage.getItem(DICTATION_ACKNOWLEDGED_KEY) === '1'
  } catch {
    return false
  }
}

function loadLang(): DictationLanguage {
  try {
    const raw = localStorage.getItem(DICTATION_LANGUAGE_KEY)
    if (isDictationLanguage(raw)) return raw
  } catch {
    // Unreadable storage: the default below.
  }
  // Follow the browser only between the two English variants offered.
  const nav = typeof navigator === 'undefined' ? '' : navigator.language
  return nav === 'en-GB' ? 'en-GB' : DICTATION_LANGUAGES[0]
}
