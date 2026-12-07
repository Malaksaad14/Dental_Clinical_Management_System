import { useState } from 'react'
import { api, messageFromError } from '../api/client'

type Summary = { patient_id: number; first_name: string; last_name: string; date_of_birth: string | null; conditions: string | null }

export default function PatientExchange({ patientId }: { patientId: number }) {
  const [message, setMessage] = useState('')
  const [summary, setSummary] = useState<Summary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function exchange(action: 'export' | 'receive') {
    setBusy(true)
    setError('')
    setSummary(null)
    if (action === 'export') setMessage('')
    try {
      const path = '/hl7/patients/' + patientId + '/' + action
      if (action === 'export') setMessage((await api.get<{ message: string }>(path)).data.message.replace(/\r/g, '\n'))
      else setSummary((await api.post<Summary>(path, { message })).data)
    } catch (e) { setError(messageFromError(e)) }
    finally { setBusy(false) }
  }
  async function openFile(file?: File) {
    if (!file) return
    setSummary(null)
    setMessage('')
    setError('')
    if (file.size > 500000) {
      setError('Choose a message file smaller than 500 KB.')
      return
    }
    setBusy(true)
    try {
      setMessage((await file.text()).replace(/\r\n?/g, '\n'))
    } catch { setError('Unable to read this file.') }
    finally { setBusy(false) }
  }

  function download() {
    const segments = message.replace(/\r\n|\r|\n/g, '\r').replace(/\r+$/, '')
    const url = URL.createObjectURL(new Blob([segments + '\r'], {type: 'text/plain;charset=utf-8'}))
    const link = document.createElement('a')
    link.href = url
    link.download = 'patient-' + patientId + '.hl7'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="panel">
    <h2>HL7 patient exchange · Patient #{patientId}</h2>
    <button className="secondary" disabled={busy} onClick={() => exchange('export')}>Generate patient message</button>
    <label>Open a message file
      <input type="file" accept=".hl7,.txt" disabled={busy} onChange={e => {
        const file = e.currentTarget.files?.[0]
        e.currentTarget.value = ''
        void openFile(file)
      }}/>
    </label>
    <label>HL7 v2.5.1 message
      <textarea rows={7} value={message} disabled={busy} onChange={e => {setMessage(e.target.value); setSummary(null); setError('')}} />
    </label>
    <button className="primary" disabled={busy || !message.trim()} onClick={() => exchange('receive')}>Receive for review</button>
    <button className="secondary" disabled={busy || !message.trim()} onClick={download}>Download .hl7</button>
    {busy && <p role="status">Processing message…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {summary && <div role="status"><h3>Received patient summary</h3>
      <p>{summary.first_name} {summary.last_name} · Patient #{summary.patient_id}</p>
      <p>Date of birth: {summary.date_of_birth || 'Not recorded'}</p>
      <p>Recorded conditions: {summary.conditions || 'Not recorded'}</p></div>}
  </section>
}
