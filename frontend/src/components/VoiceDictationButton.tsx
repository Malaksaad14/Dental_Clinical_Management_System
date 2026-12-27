import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff } from 'lucide-react'
import './voiceDictation.css'

// SpeechRecognition is a browser API, not part of every TypeScript DOM definition.
type SpeechResultEvent = {
  resultIndex: number
  results: ArrayLike<{ isFinal: boolean; [index: number]: { transcript: string } }>
}
type SpeechErrorEvent = { error: string }
type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechResultEvent) => void) | null
  onerror: ((event: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type RecognitionConstructor = new () => Recognition

type Props = {
  label: string
  onAppend: (text: string) => void
  disabled?: boolean
}

function recognitionConstructor(): RecognitionConstructor | undefined {
  if (typeof window === 'undefined') return undefined
  const speechWindow = window as Window & {
    SpeechRecognition?: RecognitionConstructor
    webkitSpeechRecognition?: RecognitionConstructor
  }
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition
}

export default function VoiceDictationButton({ label, onAppend, disabled = false }: Props) {
  const [language, setLanguage] = useState('en-US')
  const [listening, setListening] = useState(false)
  const [status, setStatus] = useState('')
  const recognitionRef = useRef<Recognition | null>(null)
  const appendRef = useRef(onAppend)
  appendRef.current = onAppend

  // Stop recognition when a medical form closes or the user switches screens.
  useEffect(() => () => {
    const recognition = recognitionRef.current
    if (recognition) {
      recognition.onend = null
      recognition.onresult = null
      recognition.onerror = null
      recognition.abort()
      recognitionRef.current = null
    }
  }, [])

  const toggle = () => {
    if (listening) {
      setStatus('Stopping…')
      recognitionRef.current?.stop()
      return
    }
    const Constructor = recognitionConstructor()
    if (!Constructor) {
      setStatus('Voice input is not supported here. Try Edge or Chrome, or type normally.')
      return
    }
    const recognition = new Constructor()
    recognitionRef.current = recognition
    recognition.lang = language
    recognition.continuous = false
    recognition.interimResults = true
    let gotTranscript = false
    let speechError = false
    recognition.onresult = (event) => {
      const finalWords: string[] = []
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result.isFinal) finalWords.push(result[0].transcript)
      }
      const transcript = finalWords.join(' ').trim()
      if (transcript) {
        gotTranscript = true
        appendRef.current(transcript)
        setStatus('Added to the field. Review and correct the text before saving.')
      }
    }
    recognition.onerror = (event) => {
      speechError = true
      const errorMessages: Record<string, string> = {
        'not-allowed': 'Microphone permission denied. Enable it in your browser settings.',
        'audio-capture': 'No working microphone was detected.',
        'no-speech': 'No speech detected. Try again.',
        network: 'Speech service unavailable. Check your connection or type instead.',
        'language-not-supported': 'This speech language is not supported by your browser.',
      }
      setStatus(errorMessages[event.error] ?? `Voice input failed (${event.error}). You can type normally.`)
    }
    recognition.onend = () => {
      if (!gotTranscript && !speechError) setStatus('Stopped. No text added. You can try again or type normally.')
      setListening(false)
      recognitionRef.current = null
    }
    try {
      recognition.start()
      setListening(true)
      setStatus('Listening… Speak clearly, then review the text before saving.')
    } catch {
      recognitionRef.current = null
      setListening(false)
      setStatus('Unable to start voice input. Check microphone permissions.')
    }
  }

  return (
    <span className="dc-voice-control">
      <button
        type="button"
        className={`dc-voice-button${listening ? ' is-listening' : ''}`}
        aria-label={`${listening ? 'Stop' : 'Start'} voice dictation for ${label}`}
        aria-pressed={listening}
        title={`${listening ? 'Stop' : 'Start'} dictation: ${label}`}
        onClick={toggle}
        disabled={disabled}
      >
        {listening ? <MicOff aria-hidden="true" size={16} /> : <Mic aria-hidden="true" size={16} />}
        <span>{listening ? 'Stop' : 'Voice'}</span>
      </button>
      <select
        className="dc-voice-language"
        aria-label={`Dictation language for ${label}`}
        title="Dictation language"
        value={language}
        onChange={(event) => setLanguage(event.target.value)}
        disabled={disabled || listening}
      >
        <option value="en-US">EN</option>
        <option value="ar-EG">AR</option>
      </select>
      {status && <span className="dc-voice-status" role="status">{status}</span>}
    </span>
  )
}
