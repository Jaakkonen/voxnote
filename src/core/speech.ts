/**
 * Browser-native speech recognition (the Web Speech API's
 * `SpeechRecognition`, `webkitSpeechRecognition` in Safari): dictation
 * without an API key. Framework-free; the React side is
 * `hooks/useDictation.ts`.
 *
 * Where the audio goes is the browser's choice, not the page's. Safari
 * hands it to Apple's speech service (Siri / Dictation), which may process
 * it on Apple's servers; Chrome sends it to Google's unless on-device
 * recognition is requested and installed. Only `processLocally` (a newer
 * part of the spec, feature-detected here) lets a page ask for on-device
 * processing, and only a browser that exposes it can promise it. The UI
 * must therefore never call this "offline" unless `processLocally` is
 * supported and was set.
 */

/** The dictation languages offered: English only, independent of the keyboard. */
export const DICTATION_LANGUAGES = ['en-US', 'en-GB'] as const
export type DictationLanguage = (typeof DICTATION_LANGUAGES)[number]

export function isDictationLanguage(
  value: unknown,
): value is DictationLanguage {
  return (
    typeof value === 'string' &&
    (DICTATION_LANGUAGES as readonly string[]).includes(value)
  )
}

/** The subset of a recognition result list this module reads. */
export interface RecognitionAlternativeLike {
  transcript: string
}
export interface RecognitionResultLike {
  readonly isFinal: boolean
  readonly length: number
  [index: number]: RecognitionAlternativeLike
}
export interface RecognitionResultListLike {
  readonly length: number
  [index: number]: RecognitionResultLike
}
export interface RecognitionEventLike {
  readonly resultIndex: number
  readonly results: RecognitionResultListLike
}
export interface RecognitionErrorEventLike {
  readonly error: string
  readonly message?: string
}

/** The subset of `SpeechRecognition` this module drives. */
export interface RecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  processLocally?: boolean
  onresult: ((event: RecognitionEventLike) => void) | null
  onerror: ((event: RecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

export type RecognitionConstructor = new () => RecognitionLike

/** What the browser offers, read once from the window. */
export interface SpeechSupport {
  /** The constructor, or null when the browser has no speech recognition. */
  constructor: RecognitionConstructor | null
  /** 'SpeechRecognition' or 'webkitSpeechRecognition'. */
  name: string | null
  /** Whether instances expose `processLocally` (on-device request). */
  processLocally: boolean
  /** Whether the static `available()` language check exists. */
  availabilityCheck: boolean
}

export function detectSpeechSupport(win: object): SpeechSupport {
  const w = win as Record<string, unknown>
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    const ctor = w[name]
    if (typeof ctor === 'function') {
      const proto = (ctor as { prototype?: object }).prototype ?? {}
      return {
        constructor: ctor as RecognitionConstructor,
        name,
        processLocally: 'processLocally' in proto,
        availabilityCheck:
          typeof (ctor as { available?: unknown }).available === 'function',
      }
    }
  }
  return {
    constructor: null,
    name: null,
    processLocally: false,
    availabilityCheck: false,
  }
}

/**
 * Asks the browser whether `lang` can be recognized, and whether on device.
 * Returns null when the browser has no `available()` (Safari as of
 * 2026-12: the check is Chrome-only), which means "unknown", not "no".
 */
export async function checkAvailability(
  support: SpeechSupport,
  lang: DictationLanguage,
  processLocally: boolean,
): Promise<string | null> {
  const ctor = support.constructor as unknown as {
    available?: (options: {
      langs: string[]
      processLocally: boolean
    }) => Promise<string>
  } | null
  if (!ctor?.available) return null
  return ctor.available({ langs: [lang], processLocally })
}

/** Human-readable message for a recognition error code. */
export function describeSpeechError(code: string, message?: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Speech recognition is not allowed. In Safari, allow the microphone for this site, and check that Siri & Dictation is turned on in Settings (Settings → General → Keyboard → Enable Dictation).'
    case 'audio-capture':
      return 'No microphone was found or it is in use by another app.'
    case 'network':
      return 'Speech recognition needs a network connection in this browser and the request failed.'
    case 'language-not-supported':
      return 'This browser cannot recognize the chosen language.'
    case 'no-speech':
      return 'No speech was heard.'
    case 'aborted':
      return 'Dictation was stopped.'
    default:
      return `Speech recognition failed (${code})${message ? `: ${message}` : ''}.`
  }
}

export type DictationStatus = 'idle' | 'starting' | 'listening' | 'error'

export interface DictationSnapshot {
  status: DictationStatus
  /** Text the recognizer has committed in this session. */
  final: string
  /** Text still being recognized; may change or vanish. */
  interim: string
  error: string | null
}

export interface DictationOptions {
  lang: DictationLanguage
  /** Request on-device recognition; ignored when unsupported. */
  processLocally?: boolean
  onChange: (snapshot: DictationSnapshot) => void
  /** Called with each newly committed piece of text. */
  onFinal: (text: string) => void
}

/**
 * Restarts after the browser ends a continuous session on its own (Safari
 * ends one after a pause), at most this many times in a row without any
 * result in between: a recognizer that keeps ending at once must not spin.
 */
const MAX_SILENT_RESTARTS = 3

/**
 * One dictation session: start, stream interim and final text, stop. Final
 * pieces are handed to `onFinal` once each, so the caller can append them
 * to a draft the user may be editing at the same time.
 */
export class Dictation {
  private recognition: RecognitionLike | null = null
  private wanted = false
  private silentRestarts = 0
  /** Whether the current recognizer is a restart, not the tapped start. */
  private restarted = false
  private committed: string[] = []
  /** Results already handed to onFinal, per recognizer session. */
  private finalized = new Set<number>()
  private snapshot: DictationSnapshot = {
    status: 'idle',
    final: '',
    interim: '',
    error: null,
  }

  private readonly support: SpeechSupport
  private readonly options: DictationOptions

  constructor(support: SpeechSupport, options: DictationOptions) {
    this.support = support
    this.options = options
  }

  get state(): DictationSnapshot {
    return this.snapshot
  }

  /** Must run inside a user gesture (a tap) for Safari to allow it. */
  start(): void {
    const Ctor = this.support.constructor
    if (!Ctor) {
      this.fail('This browser has no built-in speech recognition.')
      return
    }
    if (this.wanted) return
    this.wanted = true
    this.silentRestarts = 0
    this.restarted = false
    this.committed = []
    this.update({ status: 'starting', final: '', interim: '', error: null })
    this.open(Ctor)
  }

  /** Stops listening; text recognized so far is still delivered. */
  stop(): void {
    this.wanted = false
    if (this.recognition) this.recognition.stop()
    else this.update({ status: 'idle', interim: '' })
  }

  /** Stops at once and drops anything not yet final. */
  abort(): void {
    this.wanted = false
    const r = this.recognition
    this.recognition = null
    if (r) {
      r.onresult = null
      r.onerror = null
      r.onend = null
      r.onstart = null
      r.abort()
    }
    this.update({ status: 'idle', interim: '' })
  }

  private open(Ctor: RecognitionConstructor) {
    const r = new Ctor()
    r.lang = this.options.lang
    r.continuous = true
    r.interimResults = true
    r.maxAlternatives = 1
    if (this.options.processLocally && this.support.processLocally) {
      r.processLocally = true
    }
    this.finalized = new Set()
    r.onstart = () => this.update({ status: 'listening', error: null })
    r.onresult = (event) => this.onResult(event)
    r.onerror = (event) => {
      // A pause with nothing said is not worth an error while the user
      // still wants to dictate: the session restarts on end.
      if (event.error === 'no-speech' && this.wanted) return
      if (event.error === 'aborted' && !this.wanted) return
      // A restart the browser refuses outside a tap (Safari may) is a
      // pause, not a missing permission: the first start was allowed.
      if (
        (event.error === 'not-allowed' ||
          event.error === 'service-not-allowed') &&
        this.restarted
      ) {
        this.wanted = false
        this.recognition = null
        this.update({
          status: 'idle',
          interim: '',
          error: 'Dictation paused after silence. Tap Dictate to continue.',
        })
        return
      }
      this.wanted = false
      this.fail(describeSpeechError(event.error, event.message))
    }
    r.onend = () => {
      if (this.recognition !== r) return
      // Interim text the recognizer never finalized is kept, not lost.
      const leftover = this.snapshot.interim.trim()
      if (leftover) this.commit(leftover)
      if (this.wanted && this.silentRestarts < MAX_SILENT_RESTARTS) {
        this.silentRestarts += 1
        this.restarted = true
        this.update({ interim: '' })
        try {
          this.open(Ctor)
          return
        } catch (err) {
          this.wanted = false
          this.fail(err instanceof Error ? err.message : String(err))
          return
        }
      }
      this.recognition = null
      this.wanted = false
      if (this.snapshot.status !== 'error') {
        this.update({ status: 'idle', interim: '' })
      }
    }
    this.recognition = r
    try {
      r.start()
    } catch (err) {
      this.recognition = null
      this.wanted = false
      this.fail(err instanceof Error ? err.message : String(err))
    }
  }

  private onResult(event: RecognitionEventLike) {
    this.silentRestarts = 0
    let interim = ''
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i]
      const text = result[0]?.transcript ?? ''
      if (result.isFinal) {
        if (!this.finalized.has(i)) {
          this.finalized.add(i)
          if (text.trim()) this.commit(text.trim())
        }
      } else {
        interim += text
      }
    }
    this.update({ interim: interim.trim() })
  }

  private commit(text: string) {
    this.committed.push(text)
    this.update({ final: this.committed.join(' '), interim: '' })
    this.options.onFinal(text)
  }

  private fail(message: string) {
    this.recognition = null
    this.update({ status: 'error', interim: '', error: message })
  }

  private update(patch: Partial<DictationSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    this.options.onChange(this.snapshot)
  }
}

/** Appends a dictated piece to a draft with one space between them. */
export function appendDictated(body: string, piece: string): string {
  const text = piece.trim()
  if (!text) return body
  if (body.trim() === '') return capitalize(text)
  const sep = /\s$/.test(body) ? '' : ' '
  const startsSentence = /[.!?]\s*$/.test(body)
  return body + sep + (startsSentence ? capitalize(text) : text)
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
