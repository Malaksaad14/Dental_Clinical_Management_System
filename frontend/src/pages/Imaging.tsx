import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import StudyViewer, { type Study } from './StudyViewer'
import CompareView from './viewer/CompareView'

interface PatientOpt { id: number; first_name: string; last_name: string; national_id: string | null }
interface Snapshot { id: number; study_id: number; note: string | null; created_at: string }

function SnapshotThumb({ snap }: { snap: Snapshot }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let objectUrl = ''
    let cancelled = false
    api.get(`/api/v1/imaging/snapshots/${snap.id}/image`, { responseType: 'blob' })
      .then(({ data }) => { if (!cancelled) { objectUrl = URL.createObjectURL(data); setUrl(objectUrl) } })
      .catch(() => {})
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [snap.id])
  return <figure style={{ margin: 0, width: 220 }}>
    {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Annotated snapshot" style={{ width: '100%', borderRadius: 6, background: '#000' }} /></a> : <div style={{ height: 120, background: '#e5e7eb', borderRadius: 6 }} />}
    <figcaption style={{ fontSize: 12 }}>Study #{snap.study_id} · {new Date(snap.created_at).toLocaleString()}{snap.note ? ` · ${snap.note}` : ''}</figcaption>
  </figure>
}

export default function Imaging() {
  const { user } = useAuth()
  const isClinician = user?.role !== 'patient'
  const [patientId, setPatientId] = useState('')
  const [region, setRegion] = useState('panoramic')
  const [files, setFiles] = useState<File[]>([])
  const [studies, setStudies] = useState<Study[]>([])
  const [patients, setPatients] = useState<{ id: number; first_name: string; last_name: string }[]>([])
  const [active, setActive] = useState<Study | null>(null)
  const [compare, setCompare] = useState(false)
  const [snaps, setSnaps] = useState<Snapshot[]>([])
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    if (!isClinician) return
    api.get<PatientOpt[]>('/patients')
      .then(({ data }) => setPatients(data))
      .catch((e) => setError(messageFromError(e)))
  }, [isClinician])

  const load = useCallback(async () => {
    if (isClinician && !patientId) { setStudies([]); return }
    try {
      const { data } = await api.get<Study[]>('/api/v1/imaging/studies', { params: isClinician ? { patient_id: patientId } : {} })
      setStudies(data); setError('')
    } catch (e) { setError(messageFromError(e)) }
  }, [isClinician, patientId])

  const loadSnapshots = useCallback(async () => {
    if (!isClinician || !patientId) { setSnaps([]); return }
    try {
      const { data } = await api.get<Snapshot[]>(`/api/v1/imaging/patients/${patientId}/snapshots`)
      setSnaps(data)
    } catch { /* the gallery is optional */ }
  }, [isClinician, patientId])

  useEffect(() => { load() }, [load])
  useEffect(() => { loadSnapshots() }, [loadSnapshots])

  async function upload(e: FormEvent) {
    e.preventDefault()
    if (!files.length || !patientId) { setError('Select a patient and choose a file.'); return }
    const allDicom = files.every((f) => /\.(dcm|dicom)$/i.test(f.name))
    if (files.length > 1 && !allDicom) { setError('To upload several files at once, all of them must be DICOM slices of one scan.'); return }
    if (files.length === 2) { setError('A series needs at least 3 slices. Select one file, or 3 or more slices.'); return }
    const form = new FormData()
    form.append('patient_id', patientId)
    form.append('region', region)
    setUploading(true)
    try {
      let created: Study
      if (files.length === 1) {
        form.append('file', files[0])
        created = (await api.post<Study>('/api/v1/imaging/studies', form, { timeout: 120000 })).data
      } else {
        files.forEach((f) => form.append('files', f))
        created = (await api.post<Study>('/api/v1/imaging/series', form, { timeout: 600000 })).data
      }
      setFiles([]); setCompare(false); await load(); setActive(created)
    } catch (err) { setError(messageFromError(err)) }
    finally { setUploading(false) }
  }

  return <section>
    <h1>Dental imaging &amp; CDSS</h1>
    {isClinician && <form onSubmit={upload} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end', marginBottom: 16 }}>
      <label>Patient<br />
        <select value={patientId} onChange={(e) => { setPatientId(e.target.value); setActive(null); setCompare(false) }} required>
          <option value="">Select patient...</option>
          {patients.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} (#{p.id})</option>)}
        </select>
      </label>
      <label>Type<br /><select value={region} onChange={(e) => setRegion(e.target.value)}>
        <option value="panoramic">Panoramic (OPG)</option><option value="periapical">Periapical</option>
        <option value="bitewing">Bitewing</option><option value="cbct">CBCT</option>
        <option value="ct">CT</option><option value="mri">MRI</option></select></label>
      <label>File(s)<br /><input type="file" multiple accept=".dcm,.dicom,.png,.jpg,.jpeg"
        onChange={(e) => setFiles(Array.from(e.target.files ?? []))} /></label>
      <button type="submit" disabled={uploading}>{uploading ? 'Uploading...' : files.length > 2 ? `Upload series (${files.length} slices)` : 'Upload'}</button>
    </form>}
    {isClinician && <p style={{ fontSize: 12, opacity: 0.7, marginTop: -8 }}>
      Select one image for a normal study, or select all DICOM slices of a CT/CBCT scan at once to build a 3D series (MPR and volume rendering).
    </p>}
    {error && <p className="error" role="alert">{error}</p>}

    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
      {studies.map((s) => <button type="button" key={s.id} onClick={() => { setActive(s); setCompare(false) }}
        style={{ fontWeight: active?.id === s.id && !compare ? 700 : 400 }}>
        #{s.id} {s.region}{s.is_series ? ' (series)' : ''} · {new Date(s.created_at).toLocaleDateString()}</button>)}
      {studies.length >= 2 && <button type="button" onClick={() => setCompare(!compare)} style={{ fontWeight: compare ? 700 : 400 }}>Compare studies</button>}
      {!studies.length && <p>No studies yet.</p>}
    </div>

    {compare && studies.length >= 2
      ? <CompareView studies={studies} canAnnotate={isClinician} onSnapshotSaved={loadSnapshots} />
      : active && <StudyViewer key={active.id} study={active} onSnapshotSaved={loadSnapshots} />}

    {isClinician && snaps.length > 0 && <div style={{ marginTop: 24 }}>
      <h2>Saved annotated images (patient record)</h2>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {snaps.map((s) => <SnapshotThumb key={s.id} snap={s} />)}
      </div>
    </div>}
  </section>
}