import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import Icon from '../components/Icon'
import CdssHistory from '../components/CdssHistory'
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
  return <figure className="panel" style={{ margin: 0, padding: 10, width: 230, display: 'flex', flexDirection: 'column', gap: 8 }}>
    {url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Annotated snapshot" style={{ width: '100%', height: 140, objectFit: 'cover', borderRadius: 8, background: '#0f172a' }} /></a> : <div style={{ height: 140, background: '#e2e8f0', borderRadius: 8 }} />}
    <figcaption className="hint" style={{ fontSize: 12, margin: 0 }}>
      <strong>Study #{snap.study_id}</strong> · {new Date(snap.created_at).toLocaleString()}
      {snap.note ? <div style={{ marginTop: 4 }}>{snap.note}</div> : null}
    </figcaption>
  </figure>
}

export default function Imaging() {
  const { user } = useAuth()
  const isClinician = user?.role !== 'patient'
  const canAnnotate = user?.role === 'admin' || user?.staff_type === 'dentist'
  const [params] = useSearchParams()
  const requestedPatient = params.get('patient_id') || ''
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [patientId, setPatientId] = useState(requestedPatient)
  const [region, setRegion] = useState('panoramic')
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [studies, setStudies] = useState<Study[]>([])
  const [patients, setPatients] = useState<{ id: number; first_name: string; last_name: string }[]>([])
  const [active, setActive] = useState<Study | null>(null)
  const [compare, setCompare] = useState(false)
  const [snaps, setSnaps] = useState<Snapshot[]>([])
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [historyKey, setHistoryKey] = useState(0)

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
    if (!canAnnotate || !patientId) { setSnaps([]); return }
    try {
      const { data } = await api.get<Snapshot[]>(`/api/v1/imaging/patients/${patientId}/snapshots`)
      setSnaps(data)
    } catch { /* the gallery is optional */ }
  }, [canAnnotate, patientId])

  useEffect(() => { if (isClinician && requestedPatient) setPatientId(requestedPatient) }, [requestedPatient, isClinician])
  useEffect(() => { load() }, [load])
  useEffect(() => { loadSnapshots() }, [loadSnapshots])

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    const dropped = Array.from(e.dataTransfer.files ?? []).filter((f) => /\.(dcm|dicom|png|jpe?g)$/i.test(f.name))
    if (dropped.length) {
      setFiles(dropped)
      setError('')
    }
  }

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-heading" style={{ marginBottom: 0 }}>
        <h1>Dental imaging and CDSS</h1>
        <p>Upload and review patient imaging studies.</p>
      </div>

      {canAnnotate && (
        <section className="panel" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)', margin: '0 0 14px' }}>New study</h2>
          <form onSubmit={upload} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              <label>
                Patient
                <select value={patientId} onChange={(e) => { setPatientId(e.target.value); setActive(null); setCompare(false) }} required>
                  <option value="">Select patient</option>
                  {patients.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} (#{p.id})</option>)}
                </select>
              </label>
              <label>
                Type
                <select value={region} onChange={(e) => setRegion(e.target.value)}>
                  <option value="panoramic">Panoramic (OPG)</option>
                  <option value="periapical">Periapical</option>
                  <option value="bitewing">Bitewing</option>
                  <option value="cbct">CBCT</option>
                  <option value="ct">CT</option>
                  <option value="mri">MRI</option>
                </select>
              </label>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".dcm,.dicom,.png,.jpg,.jpeg"
              style={{ display: 'none' }}
              onChange={(e) => {
                setFiles(Array.from(e.target.files ?? []))
                setError('')
              }}
            />

            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click() } }}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              style={{
                border: `1.5px dashed ${dragging ? 'var(--teal-dark)' : 'var(--teal)'}`,
                background: dragging ? 'rgba(11, 149, 140, 0.07)' : 'rgba(11, 149, 140, 0.02)',
                borderRadius: 12,
                padding: '28px 16px',
                textAlign: 'center',
                cursor: 'pointer',
                transition: 'background 0.15s ease, border-color 0.15s ease',
              }}
            >
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--teal)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ margin: '0 auto 8px', display: 'block' }} aria-hidden="true">
                <path d="M12 13v8" />
                <path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2" />
                <path d="m9 16 3-3 3 3" />
              </svg>
              <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>
                {files.length === 0
                  ? 'Drag files here or browse'
                  : files.length === 1
                    ? files[0].name
                    : `${files.length} DICOM slices selected`}
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                {files.length === 0 ? 'Images or DICOM slices' : 'Click or drop again to replace selection'}
              </div>
            </div>

            {error && <p className="error" role="alert" style={{ margin: 0 }}>{error}</p>}

            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--muted)' }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" /><path d="M12 16v-4" /><path d="M12 8h.01" />
                </svg>
                Select all CT/CBCT slices at once for 3D.
              </span>
              <button type="submit" className="primary" disabled={uploading} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" x2="12" y1="3" y2="15" />
                </svg>
                {uploading ? 'Uploading...' : files.length > 2 ? `Upload series (${files.length})` : 'Upload'}
              </button>
            </div>
          </form>
        </section>
      )}

      {!isClinician && error && <p className="error" role="alert">{error}</p>}

      <section className="panel" style={{ padding: 20 }}>
        {studies.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '26px 12px', color: 'var(--muted)' }}>
            <Icon name="scan" size={28} style={{ margin: '0 auto 10px', display: 'block', opacity: 0.7 }} />
            <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>No studies yet</div>
            <div style={{ fontSize: 13, marginTop: 4 }}>
              {isClinician
                ? (patientId ? 'Upload the first study to get started.' : 'Select a patient and upload a study to get started.')
                : 'Your clinician has not uploaded any imaging studies yet.'}
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
              {studies.map((s) => (
                <button
                  type="button"
                  key={s.id}
                  className={active?.id === s.id && !compare ? 'small primary' : 'small secondary'}
                  onClick={() => { setActive(s); setCompare(false); setHistoryKey((k) => k + 1) }}
                >
                  #{s.id} {s.region.toUpperCase()}{s.is_series ? ' (3D Series)' : ''} · {new Date(s.created_at).toLocaleString()}
                </button>
              ))}
              {studies.length >= 2 && (
                <button
                  type="button"
                  className={compare ? 'small primary' : 'small secondary'}
                  onClick={() => setCompare(!compare)}
                >
                  Compare studies
                </button>
              )}
            </div>

            {compare && studies.length >= 2
              ? <CompareView studies={studies} canAnnotate={canAnnotate} onSnapshotSaved={loadSnapshots} />
              : active
                ?  <StudyViewer key={active.id} study={active} onSnapshotSaved={loadSnapshots} onAnalysisSaved={() => setHistoryKey((k) => k + 1)} />
                : <p className="hint" style={{ margin: 0 }}>Select a study above to open the viewer and CDSS analysis.</p>}
          </>
        )}
      </section>

      {canAnnotate && snaps.length > 0 && (
        <section className="panel" style={{ padding: 20 }}>
          <h2 className="section-heading" style={{ marginTop: 0 }}>Saved annotated images (patient record)</h2>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {snaps.map((s) => <SnapshotThumb key={s.id} snap={s} />)}
          </div>
        </section>
      )}

            {canAnnotate && patientId && <CdssHistory patientId={patientId} refreshKey={historyKey} />}
      {!isClinician && <CdssHistory mode="patient" refreshKey={historyKey} />}
    </div>
  )
}