import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import StudyViewer, { type Study } from './StudyViewer'
interface PatientOpt { id: number; first_name: string; last_name: string; national_id: string | null }

export default function Imaging() {
  const { user } = useAuth()
  const isClinician = user?.role !== 'patient'
  const [patientId, setPatientId] = useState('')
  const [region, setRegion] = useState('panoramic')
  const [file, setFile] = useState<File | null>(null)
  const [studies, setStudies] = useState<Study[]>([])
  const [patients, setPatients] = useState<PatientOpt[]>([])

useEffect(() => {
  if (!isClinician) return
  api.get<PatientOpt[]>('/patients')
    .then(({ data }) => setPatients(data))
    .catch((e) => setError(messageFromError(e)))
}, [isClinician])
  const [active, setActive] = useState<Study | null>(null)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)

  const load = useCallback(async () => {
    if (isClinician && !patientId) { setStudies([]); return }
    try {
      const { data } = await api.get<Study[]>('/api/v1/imaging/studies', { params: isClinician ? { patient_id: patientId } : {} })
      setStudies(data); setError('')
    } catch (e) { setError(messageFromError(e)) }
  }, [isClinician, patientId])

  useEffect(() => { load() }, [load])

  async function upload(e: FormEvent) {
    e.preventDefault()
    if (!file || !patientId) { setError('Enter a patient ID and choose a file.'); return }
    const form = new FormData()
    form.append('patient_id', patientId)
    form.append('region', region)
    form.append('file', file)
    setUploading(true)
    try {
      const { data } = await api.post<Study>('/api/v1/imaging/studies', form)
      setFile(null); await load(); setActive(data)
    } catch (err) { setError(messageFromError(err)) }
    finally { setUploading(false) }
  }

  return <section>
    <h1>Dental imaging &amp; CDSS</h1>
    {isClinician && <form onSubmit={upload} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginBottom: 16 }}>
      <label>Patient<br />
  <select value={patientId} onChange={(e) => { setPatientId(e.target.value); setActive(null) }} required>
    <option value="">Select patient...</option>
    {patients.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} (#{p.id})</option>)}
  </select>
</label>
      <label>Type<br /><select value={region} onChange={(e) => setRegion(e.target.value)}>
        <option value="panoramic">Panoramic (OPG)</option><option value="periapical">Periapical</option>
        <option value="bitewing">Bitewing</option><option value="cbct">CBCT</option></select></label>
      <label>File<br /><input type="file" accept=".dcm,.dicom,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      <button type="submit" disabled={uploading}>{uploading ? 'Uploading...' : 'Upload'}</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}

    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
      {studies.map((s) => <button type="button" key={s.id} onClick={() => setActive(s)}
        style={{ fontWeight: active?.id === s.id ? 700 : 400 }}>
        #{s.id} {s.region} · {new Date(s.created_at).toLocaleDateString()}</button>)}
      {!studies.length && <p>No studies yet.</p>}
    </div>
    {active && <StudyViewer key={active.id} study={active} />}
  </section>
}