import { useRef, useState } from 'react'
import { api, messageFromError } from '../api/client'
import { sendHl7Message, type Hl7CommunicationResponse } from '../services/hl7Communication'

type Summary = {
  patient_id: number
  first_name: string
  last_name: string
  date_of_birth: string | null
  conditions: string | null
}

export default function PatientExchange({ patientId }: { patientId: number }) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [tab, setTab] = useState<'send' | 'receive'>('send')
  const [message, setMessage] = useState('')
  const [summary, setSummary] = useState<Summary | null>(null)
  const [commResult, setCommResult] = useState<Hl7CommunicationResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function exchange(action: 'export' | 'receive') {
    setBusy(true)
    setError('')
    setSummary(null)
    setCommResult(null)
    if (action === 'export') setMessage('')
    try {
      const path = '/hl7/patients/' + patientId + '/' + action
      if (action === 'export') {
        setMessage((await api.get<{ message: string }>(path)).data.message.replace(/\r/g, '\n'))
      } else {
        setSummary((await api.post<Summary>(path, { message })).data)
      }
    } catch (e) {
      setError(messageFromError(e))
    } finally {
      setBusy(false)
    }
  }

  async function sendViaCommService() {
    setBusy(true)
    setError('')
    setSummary(null)
    setCommResult(null)
    try {
      const res = await sendHl7Message(message, patientId)
      setCommResult(res)
      if (res.ack_code === 'AA' && res.parsed_data) {
        setSummary(res.parsed_data as unknown as Summary)
      }
    } catch (e) {
      setError(messageFromError(e))
    } finally {
      setBusy(false)
    }
  }

  async function openFile(file?: File) {
    if (!file) return
    setSummary(null)
    setCommResult(null)
    setMessage('')
    setError('')
    if (file.size > 500000) {
      setError('Choose a message file smaller than 500 KB.')
      return
    }
    setBusy(true)
    try {
      setMessage((await file.text()).replace(/\r\n?/g, '\n'))
    } catch {
      setError('Unable to read this file.')
    } finally {
      setBusy(false)
    }
  }

  function download() {
    const segments = message.replace(/\r\n|\r|\n/g, '\r').replace(/\r+$/, '')
    const url = URL.createObjectURL(new Blob([segments + '\r'], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'patient-' + patientId + '.hl7'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 20, borderBottom: '1px solid var(--line)' }}>
        <button
          type="button"
          onClick={() => { setTab('send'); setError('') }}
          style={{
            background: 'none',
            border: 'none',
            borderBottom: tab === 'send' ? '2px solid var(--teal)' : '2px solid transparent',
            padding: '8px 4px',
            fontWeight: 700,
            fontSize: 13.5,
            color: tab === 'send' ? 'var(--teal)' : 'var(--muted)',
          }}
        >
          Send
        </button>
        <button
          type="button"
          onClick={() => { setTab('receive'); setError('') }}
          style={{
            background: 'none',
            border: 'none',
            borderBottom: tab === 'receive' ? '2px solid var(--teal)' : '2px solid transparent',
            padding: '8px 4px',
            fontWeight: 700,
            fontSize: 13.5,
            color: tab === 'receive' ? 'var(--teal)' : 'var(--muted)',
          }}
        >
          Receive
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>HL7 v2.5.1 message</span>
        {tab === 'send' ? (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => exchange('export')}
          >
            Generate from patient record
          </button>
        ) : (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".hl7,.txt"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                void openFile(file)
              }}
            />
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              Upload .hl7 or .txt
            </button>
          </>
        )}
      </div>

      <textarea
        rows={6}
        value={message}
        disabled={busy}
        placeholder={tab === 'send' ? 'Click "Generate from patient record" to build the ORU^R01 message...' : 'Paste an incoming HL7 v2.5.1 message or upload a .hl7 file...'}
        style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 13 }}
        onChange={(e) => {
          setMessage(e.target.value)
          setSummary(null)
          setCommResult(null)
          setError('')
        }}
      />

      <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10 }}>
        <button type="button" className="secondary" disabled={busy || !message.trim()} onClick={download}>
          Download .hl7
        </button>
        {tab === 'receive' && (
          <button type="button" className="secondary" disabled={busy || !message.trim()} onClick={() => exchange('receive')}>
            Receive for review
          </button>
        )}
        <button type="button" className="primary" disabled={busy || !message.trim()} onClick={sendViaCommService}>
          Send via Communication Service
        </button>
      </div>

      {busy && <p role="status" className="hint" style={{ margin: 0 }}>Processing message…</p>}
      {error && <p role="alert" className="error" style={{ margin: 0 }}>{error}</p>}

      {commResult && (
        <div
          role="status"
          className={commResult.ack_code === 'AA' ? 'success' : 'error'}
          style={{ padding: 12, borderRadius: 10, margin: 0 }}
        >
          <strong>ACK ({commResult.ack_code}) · {commResult.summary}</strong>
          <pre style={{ marginTop: 8, whiteSpace: 'pre-wrap', fontSize: 12 }}>{commResult.ack.replace(/\r/g, '\n')}</pre>
        </div>
      )}

      {summary && (
        <div role="status" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: 14 }}>
          <h3 style={{ margin: '0 0 6px', fontSize: 14, color: 'var(--ink)' }}>Received patient summary</h3>
          <p style={{ margin: '0 0 4px', fontSize: 13.5 }}><strong>{summary.first_name} {summary.last_name}</strong> · Patient #{summary.patient_id}</p>
          <p style={{ margin: '0 0 4px', fontSize: 13, color: 'var(--muted)' }}>Date of birth: {summary.date_of_birth || 'Not recorded'}</p>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>Recorded conditions: {summary.conditions || 'Not recorded'}</p>
        </div>
      )}
    </div>
  )
}
