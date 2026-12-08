import { useEffect, useState } from 'react'
import { messageFromError } from '../api/client'
import {
  fetchHl7Examples,
  sendHl7Message,
  type Hl7CommunicationResponse,
  type Hl7ExamplesResponse,
} from '../services/hl7Communication'

const ACK_LABELS: Record<string, { label: string; bg: string; fg: string }> = {
  AA: { label: 'AA · Accepted', bg: '#dcfce7', fg: '#166534' },
  AE: { label: 'AE · Application Error', bg: '#fef3c7', fg: '#92400e' },
  AR: { label: 'AR · Rejected', bg: '#fee2e2', fg: '#991b1b' },
}

export default function Hl7CommunicationHub() {
  const [examples, setExamples] = useState<Hl7ExamplesResponse | null>(null)
  const [message, setMessage] = useState('')
  const [expectedPatientId, setExpectedPatientId] = useState('')
  const [result, setResult] = useState<Hl7CommunicationResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchHl7Examples()
      .then((data) => {
        setExamples(data)
        setMessage(data.examples.patient_oru_r01)
      })
      .catch((err) => setError(messageFromError(err)))
  }, [])

  function loadExample(key: keyof Hl7ExamplesResponse['examples']) {
    if (!examples) return
    setMessage(examples.examples[key])
    setResult(null)
    setError('')
  }

  async function handleFileUpload(file?: File) {
    if (!file) return
    if (file.size > 500000) {
      setError('Choose a message file smaller than 500 KB.')
      return
    }
    setError('')
    setResult(null)
    try {
      setMessage((await file.text()).replace(/\r\n?/g, '\n'))
    } catch {
      setError('Unable to read the selected HL7 file.')
    }
  }

  async function handleSend() {
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const patientFilter = expectedPatientId.trim() ? Number(expectedPatientId) : undefined
      const response = await sendHl7Message(message, patientFilter)
      setResult(response)
    } catch (err) {
      setError(messageFromError(err))
    } finally {
      setBusy(false)
    }
  }

  const badge = result ? ACK_LABELS[result.ack_code] : null

  return (
    <div className="panel">
      <div className="page-heading">
        <h1>HL7 Communication Service</h1>
        <p>
          Shared client-server router for HL7 v2.5.1 Patient (<code>ORU^R01</code>) and Appointment (<code>SIU^S12–S15</code>) messages.
        </p>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
        <button type="button" className="small secondary" disabled={!examples || busy} onClick={() => loadExample('patient_oru_r01')}>
          Load Patient Example (ORU^R01)
        </button>
        <button type="button" className="small secondary" disabled={!examples || busy} onClick={() => loadExample('appointment_siu_s12')}>
          Load Appointment Example (SIU^S12)
        </button>
        <button type="button" className="small secondary" disabled={!examples || busy} onClick={() => loadExample('invalid_structure')}>
          Load Invalid Version (2.3)
        </button>
        <button type="button" className="small secondary" disabled={!examples || busy} onClick={() => loadExample('unsupported_type')}>
          Load Unsupported Type (ADT^A01)
        </button>
      </div>

      <div className="form-grid" style={{ marginBottom: 12 }}>
        <label>
          Upload .hl7 / .txt file
          <input
            type="file"
            accept=".hl7,.txt"
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              void handleFileUpload(file)
            }}
          />
        </label>
        <label>
          Expected Patient ID (optional validation)
          <input
            type="number"
            min={1}
            placeholder="Leave empty for any patient"
            value={expectedPatientId}
            disabled={busy}
            onChange={(e) => setExpectedPatientId(e.target.value)}
          />
        </label>
      </div>

      <label style={{ display: 'block', marginBottom: 12 }}>
        Incoming HL7 v2.5.1 Message
        <textarea
          rows={7}
          value={message}
          disabled={busy}
          onChange={(e) => {
            setMessage(e.target.value)
            setResult(null)
            setError('')
          }}
        />
      </label>

      <div className="action-row" style={{ marginBottom: 16 }}>
        <button type="button" className="primary" disabled={busy || !message.trim()} onClick={handleSend}>
          {busy ? 'Routing message...' : 'Validate & Route Message'}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => {
            setMessage('')
            setResult(null)
            setError('')
          }}
        >
          Clear
        </button>
      </div>

      {error && <p role="alert" className="error">{error}</p>}

      {result && badge && (
        <section className="panel" style={{ marginTop: 12, background: '#f8fafc' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <span style={{ background: badge.bg, color: badge.fg, padding: '4px 12px', borderRadius: 999, fontWeight: 700, fontSize: 13 }}>
              {badge.label}
            </span>
            <span><strong>Type:</strong> <code>{result.message_type}</code></span>
            <span><strong>Workflow:</strong> <code>{result.workflow}</code></span>
            <span><strong>Control ID:</strong> <code>{result.control_id}</code></span>
          </div>

          <p><strong>Summary:</strong> {result.summary}</p>
          {result.error && <p className="error"><strong>Detail:</strong> {result.error}</p>}

          <h3 style={{ marginTop: 14 }}>HL7 Acknowledgment (ACK)</h3>
          <pre style={{ background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12 }}>
            {result.ack.replace(/\r/g, '\n')}
          </pre>

          {result.parsed_data && (
            <>
              <h3 style={{ marginTop: 14 }}>Routed EMR Payload</h3>
              <pre style={{ background: '#ffffff', border: '1px solid #cbd5e1', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12 }}>
                {JSON.stringify(result.parsed_data, null, 2)}
              </pre>
            </>
          )}
        </section>
      )}
    </div>
  )
}
