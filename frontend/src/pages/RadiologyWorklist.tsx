import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import VoiceDictationButton from '../components/VoiceDictationButton'
import type { Patient } from '../types'

// Standard workflow prompts, not diagnoses. The clinician must confirm the final indication.
const INDICATION_TEMPLATES = [
  'Assessment of dental pain',
  'Suspected dental caries',
  'Evaluation of impacted or unerupted tooth',
  'Periodontal bone assessment',
  'Endodontic assessment',
  'Pre-operative or implant planning',
  'Post-treatment follow-up',
  'Dental trauma assessment',
] as const

type Order = { id: number; patient_id: number; patient_name: string; appointment_id: number | null;
  exam: string; indication: string; requested_for: string | null; status: string;
  study_id: number | null; created_at: string; completed_at: string | null }

export default function RadiologyWorklist() {
  const { user } = useAuth()
  const radiologist = user?.role === 'clinical_staff' && user.staff_type === 'radiologist'
  const canOrder = user?.role === 'admin' || user?.staff_type === 'dentist'
  const root = user?.role === 'admin' ? '/admin' : '/staff'
  const [orders, setOrders] = useState<Order[]>([])
  const [patients, setPatients] = useState<Patient[]>([])
  const [patientId, setPatientId] = useState('')
  const [exam, setExam] = useState('panoramic')
  const [reason, setReason] = useState('')
  const [date, setDate] = useState('')
  const [files, setFiles] = useState<Record<number, File[]>>({})
  const [region, setRegion] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | 'create' | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function refresh() {
    const { data } = await api.get<Order[]>('/api/v1/radiology/orders')
    setOrders(data)
  }
  useEffect(() => {
    refresh().catch(e => setError(messageFromError(e)))
    if (canOrder) api.get<Patient[]>('/patients').then(r => setPatients(r.data)).catch(e => setError(messageFromError(e)))
  }, [canOrder])

  async function create(e: FormEvent) {
    e.preventDefault(); setError(''); setMessage(''); setBusy('create')
    try {
      await api.post('/api/v1/radiology/orders', { patient_id: Number(patientId), exam, indication: reason, requested_for: date || null })
      await refresh(); setReason(''); setDate(''); setMessage('Imaging request sent to radiology worklist.')
    } catch (e) { setError(messageFromError(e)) }
    finally { setBusy(null) }
  }

  async function upload(order: Order) {
    const selected = files[order.id] || []
    if (!selected.length) { setError('Please choose an image / DICOM file.'); return }
    if (selected.length === 2 || (selected.length > 1 && !selected.every(file => /\.(dcm|dicom)$/i.test(file.name)))) {
      setError('Choose one image, or 3+ DICOM slices from the same scan.'); return
    }
    setError(''); setMessage(''); setBusy(order.id)
    const form = new FormData()
    form.append('patient_id', String(order.patient_id))
    form.append('order_id', String(order.id))
    form.append('region', region[order.id] || order.exam)
    const series = selected.length > 1
    if (series) selected.forEach(file => form.append('files', file))
    else form.append('file', selected[0])
    try {
      await api.post(series ? '/api/v1/imaging/series' : '/api/v1/imaging/studies', form, {timeout:600000})
      await refresh(); setMessage(`Order #${order.id} completed. The study is saved in the patient's imaging history.`)
    } catch (e) { setError(messageFromError(e)) }
    finally { setBusy(null) }
  }

  async function cancel(id: number) {
    setBusy(id); setError(''); setMessage('')
    try { await api.patch(`/api/v1/radiology/orders/${id}`, {status: 'cancelled'}); await refresh(); setMessage('Request cancelled.') }
    catch (e) { setError(messageFromError(e)) } finally {setBusy(null)}
  }

  return <div className="panel">
    <div className="page-heading"><h1>{radiologist ? 'Radiology Worklist' : 'Radiology Requests'}</h1>
      <p>{radiologist ? 'Complete physician-requested exams and attach images to the correct patient record.' : 'Send imaging requests and review completed studies by date.'}</p>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {message && <p className="success" role="status">{message}</p>}
    {canOrder && <form className="form-grid" onSubmit={create} style={{marginBottom:24}}>
      <h2 className="section-heading span-all">Request a new examination</h2>
      <label>Patient<select required value={patientId} onChange={e => setPatientId(e.target.value)}><option value="">Select patient</option>{patients.map(p => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} (#{p.id})</option>)}</select></label>
      <label>Examination type<select value={exam} onChange={e => setExam(e.target.value)}><option value="panoramic">Panoramic</option><option value="periapical">Periapical</option><option value="bitewing">Bitewing</option><option value="cbct">CBCT</option><option value="ct">CT</option><option value="mri">MRI</option></select></label>
      <label>Requested date (optional)<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
      <div className="span-all" style={{display:'grid',gap:10}}>
        <label>Clinical indication — quick suggestions (optional)
          <select value={INDICATION_TEMPLATES.some(item => item === reason) ? reason : ''} onChange={e => setReason(e.target.value)}>
            <option value="">Custom — type or dictate</option>
            {INDICATION_TEMPLATES.map(item => <option value={item} key={item}>{item}</option>)}
          </select>
        </label>
        <label>Clinical indication — editable text
          <textarea required minLength={3} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} placeholder="Select a suggestion, type, or use voice. Review before sending."/>
        </label>
        <VoiceDictationButton label="clinical indication" disabled={busy !== null}
          onAppend={transcript => setReason(previous => `${previous.trim()}${previous.trim() ? ' ' : ''}${transcript}`.slice(0,2000))}/>
        <p className="hint" style={{margin:0}}>Suggestions are not diagnoses. Check the clinical indication before submitting the request.</p>
      </div>
      <button type="submit" className="primary span-all" disabled={!patientId || !reason.trim() || busy !== null}>{busy === 'create' ? 'Sending...' : 'Send request to radiology'}</button>
    </form>}
    <h2 className="section-heading">{radiologist ? 'Examination queue' : 'Your examination requests'}</h2>
    {!orders.length && <p className="hint">No imaging orders yet.</p>}
    <div style={{display:'grid',gap:12}}>
      {orders.map(o => <div key={o.id} className="panel" style={{padding:18,margin:0}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
          <strong>#{o.id} · {o.exam.toUpperCase()} — {o.patient_name} (Patient #{o.patient_id})</strong>
          <span className="subtle-line">{o.status.toUpperCase()}</span>
        </div>
        <p className="hint" style={{margin:'8px 0'}}>Requested: {new Date(o.created_at).toLocaleDateString()} {o.requested_for ? ` · Exam date: ${o.requested_for}` : ''} {o.appointment_id ? ` · Appointment #${o.appointment_id}` : ''}</p>
        <p style={{margin:'8px 0'}}><b>Indication:</b> {o.indication}</p>
        <div style={{display:'flex',gap:9,flexWrap:'wrap',alignItems:'center'}}>
          <Link className="small secondary" to={`${root}/imaging?patient_id=${o.patient_id}`}>Open patient's imaging history{ o.study_id ? ` · Study #${o.study_id}` : ''}</Link>
          {canOrder && <Link className="small secondary" to={`${root}/history?patient_id=${o.patient_id}`}>Medical record</Link>}
          {canOrder && o.status === 'pending' && <button type="button" className="small secondary" disabled={busy !== null} onClick={() => cancel(o.id)}>Cancel request</button>}
        </div>
        {radiologist && o.status === 'pending' && <div style={{display:'flex',alignItems:'end',gap:9,flexWrap:'wrap',marginTop:16}}>
          <label>Image / DICOM slices<input type="file" multiple accept=".dcm,.dicom,.jpg,.jpeg,.png" onChange={e => setFiles(prev => ({...prev,[o.id]:Array.from(e.target.files || [])}))}/></label>
          <label>Image type<select value={region[o.id] || o.exam} onChange={e => setRegion(prev => ({...prev,[o.id]:e.target.value}))}><option value="panoramic">Panoramic</option><option value="periapical">Periapical</option><option value="bitewing">Bitewing</option><option value="cbct">CBCT</option><option value="ct">CT</option><option value="mri">MRI</option></select></label>
          <button type="button" className="small primary" disabled={!files[o.id]?.length || busy !== null} onClick={() => upload(o)}>{busy === o.id ? 'Uploading...' : 'Upload result & complete'}</button>
        </div>}
      </div>)}
    </div>
  </div>
}
