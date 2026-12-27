import { useEffect, useRef, useState } from 'react'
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
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [examples, setExamples] = useState<Hl7ExamplesResponse | null>(null)
  const [sampleKey, setSampleKey] = useState('')
  const [message, setMessage] = useState('')
  const [expectedPatientId, setExpectedPatientId] = useState('')
  const [result, setResult] = useState<Hl7CommunicationResponse | null>(null)
  const [showRawJson, setShowRawJson] = useState(false)
  const [copiedAck, setCopiedAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetchHl7Examples()
      .then((data) => {
        setExamples(data)
      })
      .catch((err) => setError(messageFromError(err)))
  }, [])

  function handleSelectSample(key: string) {
    setSampleKey(key)
    const sample = examples?.examples[key as keyof Hl7ExamplesResponse['examples']]
    if (!sample) return
    setMessage(sample)
    setExpectedPatientId('')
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
    setSampleKey('')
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="page-heading" style={{ marginBottom: 0 }}>
        <h1>HL7 communication</h1>
        <p>Validate and route HL7 v2.5.1 patient and appointment messages.</p>
      </div>

      <section className="panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".hl7,.txt"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            void handleFileUpload(file)
          }}
        />

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <button
            type="button"
            className="small secondary"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" x2="12" y1="3" y2="15" />
            </svg>
            Upload .hl7 or .txt
          </button>

          <select
            value={sampleKey}
            disabled={!examples || busy}
            onChange={(e) => handleSelectSample(e.target.value)}
            style={{ flex: '1 1 240px' }}
            aria-label="Load a sample HL7 message"
          >
            <option value="">Load a sample</option>
            {examples?.examples.patient_oru_r01 && <option value="patient_oru_r01">Patient clinical record (ORU^R01)</option>}
            {examples?.examples.appointment_siu_s12 && <option value="appointment_siu_s12">Appointment exchange (SIU^S12)</option>}
            <option value="invalid_structure">Invalid HL7 version (2.3)</option>
            <option value="unsupported_type">Unsupported message type (ADT^A01)</option>
          </select>
        </div>
        {examples?.appointment_sample_unavailable && <p className="hint">{examples.appointment_sample_unavailable}</p>}

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          Incoming message
          <textarea
            rows={6}
            value={message}
            placeholder="Paste an HL7 v2.5.1 message or choose a sample above..."
            disabled={busy}
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 13 }}
            onChange={(e) => {
              setMessage(e.target.value)
              setResult(null)
              setError('')
            }}
          />
        </label>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12 }}>
          <label style={{ flex: '1 1 240px', maxWidth: 340 }}>
            Expected patient ID (optional)
            <input
              type="number"
              min={1}
              placeholder="Any patient"
              value={expectedPatientId}
              disabled={busy}
              onChange={(e) => setExpectedPatientId(e.target.value)}
            />
          </label>

          <div className="action-row" style={{ margin: 0 }}>
            <button
              type="button"
              className="small secondary"
              disabled={busy}
              onClick={() => {
                setMessage('')
                setSampleKey('')
                setResult(null)
                setError('')
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="small primary"
              disabled={busy || !message.trim()}
              onClick={handleSend}
            >
              {busy ? 'Routing...' : 'Validate and route'}
            </button>
          </div>
        </div>

        {error && <p role="alert" className="error" style={{ margin: 0 }}>{error}</p>}
      </section>

      {!result ? (
        <div style={{
          border: '1.5px dashed #cbd5e1',
          borderRadius: 12,
          padding: '16px 20px',
          textAlign: 'center',
          color: 'var(--muted)',
          fontSize: 13.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />
          </svg>
          Validation result and ACK appear here.
        </div>
      ) : badge && (
        <section className="panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <span style={{ background: badge.bg, color: badge.fg, padding: '4px 12px', borderRadius: 999, fontWeight: 700, fontSize: 13 }}>
              {badge.label}
            </span>
            <span style={{ fontSize: 14, color: 'var(--ink)' }}>{result.summary}</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <div style={{ background: '#f1f5f9', borderRadius: 10, padding: '10px 14px' }}>
              <div className="hint" style={{ fontSize: 12, margin: 0 }}>Message type</div>
              <div style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600, fontSize: 13.5, marginTop: 2 }}>{result.message_type}</div>
            </div>
            <div style={{ background: '#f1f5f9', borderRadius: 10, padding: '10px 14px' }}>
              <div className="hint" style={{ fontSize: 12, margin: 0 }}>Workflow</div>
              <div style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600, fontSize: 13.5, marginTop: 2 }}>{result.workflow}</div>
            </div>
            <div style={{ background: '#f1f5f9', borderRadius: 10, padding: '10px 14px' }}>
              <div className="hint" style={{ fontSize: 12, margin: 0 }}>Control ID</div>
              <div style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600, fontSize: 13.5, marginTop: 2 }}>{result.control_id}</div>
            </div>
          </div>

          {result.error && <p className="error" style={{ margin: 0 }}><strong>Detail:</strong> {result.error}</p>}

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ margin: 0, fontSize: 14, color: 'var(--ink)' }}>Acknowledgment (ACK)</h3>
              <button
                type="button"
                className="small secondary"
                onClick={() => {
                  void navigator.clipboard?.writeText(result.ack.replace(/\r/g, '\n'))
                  setCopiedAck(true)
                  setTimeout(() => setCopiedAck(false), 1800)
                }}
              >
                {copiedAck ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre style={{ background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12, margin: 0 }}>
              {result.ack.replace(/\r/g, '\n')}
            </pre>
          </div>

          {result.parsed_data && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14, color: 'var(--ink)' }}>Routed to EMR</h3>
                <button
                  type="button"
                  className="small secondary"
                  onClick={() => setShowRawJson((v) => !v)}
                >
                  {showRawJson ? 'View formatted' : 'View raw JSON'}
                </button>
              </div>
              {showRawJson ? (
                <pre style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12, margin: 0 }}>
                  {JSON.stringify(result.parsed_data, null, 2)}
                </pre>
              ) : (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 16px', display: 'grid', gridTemplateColumns: '160px 1fr', rowGap: 8, columnGap: 12, fontSize: 13.5 }}>
                  {Object.entries(result.parsed_data).map(([k, v]) => (
                    <div key={k} style={{ display: 'contents' }}>
                      <span className="hint" style={{ margin: 0, textTransform: 'capitalize' }}>{k.replace(/_/g, ' ')}</span>
                      <span style={{ color: 'var(--ink)', fontWeight: 500 }}>
                        {Array.isArray(v)
                          ? (v.length ? v.join(', ') : 'None')
                          : (v === null || v === undefined || v === '' ? 'Not recorded' : String(v))}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
