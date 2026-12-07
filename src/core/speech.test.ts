import { describe, expect, it, vi } from 'vitest'
import {
  appendDictated,
  detectSpeechSupport,
  Dictation,
  type DictationSnapshot,
  type RecognitionLike,
} from './speech'

class FakeRecognition implements RecognitionLike {
  static instances: FakeRecognition[] = []
  lang = ''
  continuous = false
  interimResults = false
  maxAlternatives = 0
  onresult: RecognitionLike['onresult'] = null
  onerror: RecognitionLike['onerror'] = null
  onend: RecognitionLike['onend'] = null
  onstart: RecognitionLike['onstart'] = null
  started = false
  constructor() {
    FakeRecognition.instances.push(this)
  }
  start() {
    this.started = true
    this.onstart?.()
  }
  stop() {
    this.onend?.()
  }
  abort() {}
  /** Emits results; each item is [text, isFinal]. */
  emit(resultIndex: number, items: [string, boolean][]) {
    const results = items.map(([transcript, isFinal]) => {
      const r = { isFinal, length: 1, 0: { transcript } }
      return r
    })
    this.onresult?.({
      resultIndex,
      results: Object.assign(results, { length: results.length }),
    })
  }
}

function setup() {
  FakeRecognition.instances = []
  const support = detectSpeechSupport({
    webkitSpeechRecognition: FakeRecognition,
  })
  const finals: string[] = []
  const snapshots: DictationSnapshot[] = []
  const dictation = new Dictation(support, {
    lang: 'en-GB',
    onChange: (s) => snapshots.push(s),
    onFinal: (t) => finals.push(t),
  })
  return { dictation, finals, snapshots, support }
}

describe('detectSpeechSupport', () => {
  it('finds the prefixed constructor and reports no on-device option', () => {
    const { support } = setup()
    expect(support.name).toBe('webkitSpeechRecognition')
    expect(support.processLocally).toBe(false)
    expect(support.availabilityCheck).toBe(false)
  })

  it('prefers the standard name and sees processLocally', () => {
    class Std {
      processLocally = false
      static available() {
        return Promise.resolve('available')
      }
    }
    Object.defineProperty(Std.prototype, 'processLocally', { value: false })
    const support = detectSpeechSupport({
      SpeechRecognition: Std,
      webkitSpeechRecognition: FakeRecognition,
    })
    expect(support.name).toBe('SpeechRecognition')
    expect(support.processLocally).toBe(true)
    expect(support.availabilityCheck).toBe(true)
  })

  it('reports nothing when absent', () => {
    expect(detectSpeechSupport({}).constructor).toBeNull()
  })
})

describe('Dictation', () => {
  it('starts in the chosen language with interim results', () => {
    const { dictation } = setup()
    dictation.start()
    const r = FakeRecognition.instances[0]
    expect(r.lang).toBe('en-GB')
    expect(r.continuous).toBe(true)
    expect(r.interimResults).toBe(true)
    expect(dictation.state.status).toBe('listening')
  })

  it('streams interim text and commits each final result once', () => {
    const { dictation, finals } = setup()
    dictation.start()
    const r = FakeRecognition.instances[0]
    r.emit(0, [['this sentence', false]])
    expect(dictation.state.interim).toBe('this sentence')
    r.emit(0, [['this sentence is unclear', true]])
    // Safari may resend a final result: it must not be appended twice.
    r.emit(0, [
      ['this sentence is unclear', true],
      ['cite', false],
    ])
    expect(finals).toEqual(['this sentence is unclear'])
    expect(dictation.state.interim).toBe('cite')
  })

  it('keeps unfinalized words when the session ends', () => {
    const { dictation, finals } = setup()
    dictation.start()
    const r = FakeRecognition.instances[0]
    r.emit(0, [['add a reference', false]])
    dictation.stop()
    expect(finals).toEqual(['add a reference'])
    expect(dictation.state.status).toBe('idle')
  })

  it('restarts when the browser ends a session on its own, but not forever', () => {
    const { dictation } = setup()
    dictation.start()
    for (let i = 0; i < 3; i++) FakeRecognition.instances.at(-1)!.onend?.()
    expect(FakeRecognition.instances).toHaveLength(4)
    expect(dictation.state.status).toBe('listening')
    FakeRecognition.instances.at(-1)!.onend?.()
    expect(FakeRecognition.instances).toHaveLength(4)
    expect(dictation.state.status).toBe('idle')
  })

  it('surfaces a permission error with a hint', () => {
    const { dictation } = setup()
    dictation.start()
    FakeRecognition.instances[0].onerror?.({ error: 'not-allowed' })
    expect(dictation.state.status).toBe('error')
    expect(dictation.state.error).toMatch(/microphone/)
  })

  it('treats a refused restart as a pause, not a permission error', () => {
    const { dictation } = setup()
    dictation.start()
    FakeRecognition.instances[0].onend?.()
    FakeRecognition.instances[1].onerror?.({ error: 'not-allowed' })
    expect(dictation.state.status).toBe('idle')
    expect(dictation.state.error).toMatch(/paused/)
  })

  it('keeps words heard before a network error', () => {
    const { dictation, finals } = setup()
    dictation.start()
    const r = FakeRecognition.instances[0]
    r.emit(0, [['the sample size', false]])
    r.onerror?.({ error: 'network' })
    expect(finals).toEqual(['the sample size'])
    expect(dictation.state.status).toBe('error')
  })

  it('ignores events from a recognizer that was restarted', () => {
    const { dictation, finals } = setup()
    dictation.start()
    const old = FakeRecognition.instances[0]
    old.onend?.()
    old.emit(0, [['late words', true]])
    expect(finals).toEqual([])
  })

  it('ignores a silent pause while still listening', () => {
    const { dictation } = setup()
    dictation.start()
    FakeRecognition.instances[0].onerror?.({ error: 'no-speech' })
    expect(dictation.state.status).toBe('listening')
  })

  it('fails loudly without a recognizer', () => {
    const onChange = vi.fn()
    const d = new Dictation(detectSpeechSupport({}), {
      lang: 'en-US',
      onChange,
      onFinal: () => {},
    })
    d.start()
    expect(d.state.status).toBe('error')
  })
})

describe('appendDictated', () => {
  it('capitalizes the first piece and joins with a space', () => {
    expect(appendDictated('', 'this is unclear')).toBe('This is unclear')
    expect(appendDictated('Typo here', 'and here')).toBe('Typo here and here')
    expect(appendDictated('Done.', 'next point')).toBe('Done. Next point')
    expect(appendDictated('x ', '  ')).toBe('x ')
  })
})
