import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, messageFromError } from '../api/client'
import { fetchAppointmentSamples, exportAppointmentMessage, type AppointmentSamples, type SiuTrigger } from '../services/hl7Appointments'
import { sendHl7Message, type Hl7CommunicationResponse } from '../services/hl7Communication'
import type { Appointment, Patient } from '../types'

const MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
const ACK_STYLE: Record<string, { label: string; bg: string; fg: string }> = {
  AA: { label: 'AA · Accepted', bg: '#dcfce7', fg: '#166534' },
  AE: { label: 'AE · Application error', bg: '#fef3c7', fg: '#92400e' },
  AR: { label: 'AR · Rejected', bg: '#fee2e2', fg: '#991b1b' },
}
const SAMPLE_LABELS: Record<string, string> = {
  siu_s12_book: 'Book appointment (SIU^S12)',
  siu_s13_reschedule_template: 'Reschedule template (SIU^S13)',
  siu_s15_cancel_template: 'Cancel template (SIU^S15)',
  invalid_unknown_patient: 'Invalid: unknown patient',
  invalid_missing_sch: 'Invalid: missing SCH segment',
  invalid_past_time: 'Invalid: time in the past',
}
const STATUS_STYLE: Record<string, { bg: string; fg: string }> = {
  scheduled: { bg: '#dbeafe', fg: '#1e40af' },
  completed: { bg: '#dcfce7', fg: '#166534' },
  cancelled: { bg: '#fee2e2', fg: '#991b1b' },
  canceled: { bg: '#fee2e2', fg: '#991b1b' },
  no_show: { bg: '#fef3c7', fg: '#92400e' },
}
const STATUS_FALLBACK = { bg: '#f1f5f9', fg: '#475569' }
const EXPORT_OPTIONS: { trigger: SiuTrigger; label: string; needsFuture: boolean }[] = [
  { trigger: 'S12', label: 'Book (S12)', needsFuture: false },
  { trigger: 'S13', label: 'Reschedule (S13)', needsFuture: true },
  { trigger: 'S14', label: 'Modify (S14)', needsFuture: true },
  { trigger: 'S15', label: 'Cancel (S15)', needsFuture: true },
]
const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' })
const statusLabel = (s: string) => {
  const t = s.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

interface PatientSummary { first_name: string; last_name: string; date_of_birth: string | null; conditions: string | null }

function NotRecorded() {
  return <em style={{ color: 'var(--muted)' }}>Not recorded</em>
}

export default function AppointmentExchange() {
  const [params, setParams] = useSearchParams()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [patients, setPatients] = useState<Patient[]>([])
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [summary, setSummary] = useState<PatientSummary | null>(null)
  const [summaryNote, setSummaryNote] = useState('')
  const [samples, setSamples] = useState<AppointmentSamples | null>(null)
  const [message, setMessage] = useState('')
  const [exported, setExported] = useState<{ id: number; type: string; text: string } | null>(null)
  const [result, setResult] = useState<Hl7CommunicationResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const patientId = Number(params.get('patient')) || null

  const loadSamples = useCallback(() => {
    fetchAppointmentSamples().then(setSamples).catch((e) => setError(messageFromError(e)))
  }, [])

  useEffect(() => {
    api.get<Patient[]>('/patients').then((r) => setPatients(r.data)).catch((e) => setError(messageFromError(e)))
    loadSamples()
  }, [loadSamples])

  const loadPatient = useCallback(async (id: number) => {
    setSummary(null); setSummaryNote('')
    try {
      const list = await api.get<Appointment[]>(`/appointments/patient/${id}`)
      setAppointments(list.data)
    } catch (e) { setError(messageFromError(e)) }
    try {
      // Member 3's patient exchange: export the ORU^R01 then read it back as a summary.
      const out = await api.get<{ message: string }>(`/hl7/patients/${id}/export`)
      const parsed = await api.post<PatientSummary>(`/hl7/patients/${id}/receive`, { message: out.data.message })
      setSummary(parsed.data)
    } catch {
      setSummaryNote('Clinical summary is not available for your role.')
    }
  }, [])

  useEffect(() => {
    if (patientId) void loadPatient(patientId)
  }, [patientId, loadPatient])

  function choosePatient(value: string) {
    setExported(null); setAppointments([]); setSummary(null)
    setParams(value ? { patient: value } : {})
  }

  async function send() {
    setBusy(true); setError(''); setResult(null)
    try {
      setResult(await sendHl7Message(message))
      if (patientId) await loadPatient(patientId)
      loadSamples() // free slot may have changed
    } catch (e) { setError(messageFromError(e)) } finally { setBusy(false) }
  }

  async function doExport(id: number, trigger: SiuTrigger) {
    setError('')
    try {
      const out = await exportAppointmentMessage(id, trigger)
      setExported({ id, type: out.message_type, text: out.message })
    } catch (e) { setError(messageFromError(e)) }
  }

  function download(text: string, name: string) {
    const url = URL.createObjectURL(new Blob([text.replace(/\r/g, '\n')], { type: 'text/plain' }))
    const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url)
  }

  const badge = result ? ACK_STYLE[result.ack_code] : null
  const readable = (t: string) => t.replace(/\r/g, '\n')
  const now = Date.now()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="page-heading" style={{ marginBottom: 0 }}>
        <h1>HL7 appointment exchange</h1>
        <p>Book, reschedule, modify and cancel appointments with HL7 v2.5.1 SIU messages, acknowledged by the Communication Service.</p>
      </div>
      {error && <p role="alert" className="error" style={{ margin: 0 }}>{error}</p>}

      <section className="panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <label htmlFor="apx-patient" style={{ margin: 0 }}>Patient</label>
          <select id="apx-patient" value={patientId ?? ''} style={{ width: 'auto', minWidth: 220 }}
            onChange={(e) => choosePatient(e.target.value)}>
            <option value="">Select a patient</option>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} (#{p.id})</option>)}
          </select>
          {samples?.patient_id && !patientId && (
            <button type="button" className="small secondary" style={{ minHeight: 36 }} onClick={() => choosePatient(String(samples.patient_id))}>
              Use demo patient #{samples.patient_id}
            </button>
          )}
        </div>

        {patientId && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 14 }}>
            {/* Patient summary */}
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)', marginBottom: 12 }}>Patient summary</div>
              {summary ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                    <span style={{
                      width: 40, height: 40, borderRadius: '50%', background: '#dcfce7', color: '#166534',
                      display: 'inline-grid', placeItems: 'center', fontWeight: 700, fontSize: 16, flexShrink: 0,
                    }}>
                      {(summary.first_name?.[0] || 'P').toUpperCase()}
                    </span>
                    <div>
                      <div style={{ fontWeight: 700, color: 'var(--ink)' }}>{summary.first_name} {summary.last_name}</div>
                      <div className="hint" style={{ margin: 0, fontSize: 12.5 }}>Patient #{patientId}</div>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', rowGap: 8, columnGap: 12, fontSize: 13.5 }}>
                    <span className="hint" style={{ margin: 0 }}>Date of birth</span>
                    <span style={{ color: 'var(--ink)' }}>{summary.date_of_birth || <NotRecorded />}</span>
                    <span className="hint" style={{ margin: 0 }}>Conditions</span>
                    <span style={{ color: 'var(--ink)' }}>{summary.conditions || <NotRecorded />}</span>
                  </div>
                </>
              ) : <p className="hint" style={{ margin: 0 }}>{summaryNote || 'Loading...'}</p>}
            </div>

            {/* Appointments */}
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)', marginBottom: 4 }}>Appointments</div>
              {!appointments.length ? <p className="hint" style={{ margin: '8px 0 0' }}>No appointments yet.</p> : (
                <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {appointments.map((a, i) => {
                    const st = STATUS_STYLE[a.status] ?? STATUS_FALLBACK
                    const isPast = new Date(a.start_time).getTime() < now
                    return (
                      <li key={a.id} style={{ padding: '12px 0', borderTop: i ? '1px solid #e2e8f0' : 'none' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>{fmt(a.start_time)}</span>
                          <span style={{ background: st.bg, color: st.fg, padding: '2px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600 }}>
                            {statusLabel(a.status)}
                          </span>
                        </div>
                        <div className="hint" style={{ margin: '2px 0 8px', fontSize: 13 }}>
                          #{a.id} · {a.service_name} · {a.dentist_name}
                        </div>
                        <select
                          aria-label={`Export HL7 message for appointment ${a.id}`}
                          value=""
                          style={{ width: 'auto', minWidth: 190 }}
                          onChange={(e) => { if (e.target.value) void doExport(a.id, e.target.value as SiuTrigger) }}
                        >
                          <option value="">Export HL7 as...</option>
                          {EXPORT_OPTIONS.map((o) => (
                            <option key={o.trigger} value={o.trigger} disabled={o.needsFuture && isPast}>{o.label}</option>
                          ))}
                        </select>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {exported && (
          <div>
            <strong>Exported {exported.type} for appointment #{exported.id}</strong>
            <pre style={{ fontFamily: MONO, fontSize: 12.5, background: '#f8fafc', padding: 12, borderRadius: 8, overflowX: 'auto' }}>{readable(exported.text)}</pre>
            <div className="action-row" style={{ margin: 0 }}>
              <button type="button" className="small secondary" onClick={() => download(exported.text, `appointment-${exported.id}-${exported.type.replace('^', '-')}.hl7`)}>Download .hl7</button>
              <button type="button" className="small secondary" onClick={() => { setMessage(readable(exported.text)); setResult(null) }}>Load into editor</button>
            </div>
          </div>
        )}
      </section>

      <section className="panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <input ref={fileRef} type="file" accept=".hl7,.txt" style={{ display: 'none' }}
          onChange={async (e) => {
            const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''
            if (!f) return
            if (f.size > 500000) { setError('Choose a message file smaller than 500 KB.'); return }
            setMessage((await f.text()).replace(/\r\n?/g, '\n')); setResult(null); setError('')
          }} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <button type="button" className="small secondary" disabled={busy} onClick={() => fileRef.current?.click()}>Upload .hl7 or .txt</button>
          <select aria-label="Load a sample appointment message" disabled={!samples?.examples || busy} style={{ flex: '1 1 260px' }} value=""
            onChange={(e) => { if (e.target.value) { setMessage(samples!.examples[e.target.value]); setResult(null); setError('') } }}>
            <option value="">Load a sample</option>
            {Object.keys(samples?.examples ?? {}).map((k) => <option key={k} value={k}>{SAMPLE_LABELS[k] ?? k}</option>)}
          </select>
        </div>
        {samples?.note && <p className="hint" style={{ margin: 0 }}>{samples.note}</p>}
        {samples && !samples.ready && samples.reason && <p className="hint" style={{ margin: 0 }}>{samples.reason}</p>}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          Appointment message
          <textarea rows={7} value={message} disabled={busy} style={{ fontFamily: MONO, fontSize: 13 }}
            placeholder="Paste an SIU^S12 / S13 / S14 / S15 message, upload a file, or pick a sample..."
            onChange={(e) => { setMessage(e.target.value); setResult(null); setError('') }} />
        </label>
        <div className="action-row" style={{ margin: 0 }}>
          <button type="button" className="small secondary" disabled={busy} onClick={() => { setMessage(''); setResult(null); setError('') }}>Clear</button>
          <button type="button" className="small primary" disabled={busy || !message.trim()} onClick={() => void send()}>
            {busy ? 'Sending...' : 'Send via Communication Service'}
          </button>
        </div>
      </section>

      {result && badge && (
        <section className="panel" style={{ padding: 20, background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div><span style={{ background: badge.bg, color: badge.fg, padding: '3px 12px', borderRadius: 999, fontWeight: 600, fontSize: 13 }}>{badge.label}</span>
            <span style={{ marginLeft: 10 }}>{result.message_type} · {result.control_id}</span></div>
          <p style={{ margin: 0 }}>{result.error ?? result.summary}</p>
          <strong>HL7 ACK</strong>
          <pre style={{ fontFamily: MONO, fontSize: 12.5, margin: 0, overflowX: 'auto' }}>{readable(result.ack)}</pre>
          {result.parsed_data && <>
            <strong>EMR appointment</strong>
            <pre style={{ fontFamily: MONO, fontSize: 12.5, margin: 0, overflowX: 'auto' }}>{JSON.stringify(result.parsed_data, null, 2)}</pre>
          </>}
        </section>
      )}
    </div>
  )
}