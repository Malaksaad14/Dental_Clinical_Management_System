import { useEffect, useState } from 'react'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'

export interface Study { id: number; patient_id: number; region: string; modality: string | null
  original_filename: string; width: number; height: number; created_at: string }
interface Finding { id: number; label: string; tooth_fdi: number | null; confidence: number; bbox: number[]
  severity: string; recommendation: string | null; icd10: string | null; review_status: string
  review_note: string | null; treatment_plan_item_id: number | null }
interface Analysis { id: number; model_version: string; summary: string | null; findings: Finding[] }
interface ServiceOpt { id: number; name: string }

const COLORS: Record<string, string> = { high: '#dc2626', moderate: '#f59e0b', low: '#2563eb' }

export default function StudyViewer({ study }: { study: Study }) {
  const { user } = useAuth()
  const isClinician = user?.role !== 'patient'
  const [imgUrl, setImgUrl] = useState('')
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [services, setServices] = useState<ServiceOpt[]>([])
  const [serviceFor, setServiceFor] = useState<Record<number, number>>({})
  const [selected, setSelected] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let url = ''
    let cancelled = false
    setImgUrl(''); setAnalysis(null); setSelected(null); setError('')
    api.get(`/api/v1/imaging/studies/${study.id}/image`, { responseType: 'blob' })
      .then(({ data }) => { if (!cancelled) { url = URL.createObjectURL(data); setImgUrl(url) } })
      .catch((e) => setError(messageFromError(e)))
    api.get<Analysis | null>(`/api/v1/cdss/studies/${study.id}/analysis`)
      .then(({ data }) => { if (!cancelled) setAnalysis(data) })
      .catch((e) => setError(messageFromError(e)))
    if (isClinician) {
      api.get<ServiceOpt[]>('/api/v1/cdss/services').then(({ data }) => { if (!cancelled) setServices(data) }).catch(() => {})
    }
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [study.id, isClinician])

  async function runAnalysis() {
    setBusy(true); setError('')
    try { setAnalysis((await api.post<Analysis>(`/api/v1/cdss/studies/${study.id}/analyze`)).data) }
    catch (e) { setError(messageFromError(e)) }
    finally { setBusy(false) }
  }

  function patchFinding(updated: Finding) {
    setAnalysis((a) => a && { ...a, findings: a.findings.map((f) => (f.id === updated.id ? updated : f)) })
  }

  async function review(f: Finding, status: 'accepted' | 'rejected' | 'pending') {
    try { patchFinding((await api.patch<Finding>(`/api/v1/cdss/findings/${f.id}`, { review_status: status })).data) }
    catch (e) { setError(messageFromError(e)) }
  }

  async function toPlan(f: Finding) {
    const serviceId = serviceFor[f.id]
    if (!serviceId) { setError('Choose a service first.'); return }
    try { patchFinding((await api.post<Finding>(`/api/v1/cdss/findings/${f.id}/to-treatment-plan`, { service_id: serviceId })).data); setError('') }
    catch (e) { setError(messageFromError(e)) }
  }

  const visible = analysis?.findings.filter((f) => f.review_status !== 'rejected') ?? []

  return <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)', gap: 16 }}>
    <div>
      <div style={{ position: 'relative', background: '#000', borderRadius: 8, overflow: 'hidden' }}>
        {imgUrl ? <img src={imgUrl} alt="Radiograph" style={{ width: '100%', display: 'block' }} /> : <p style={{ color: '#fff', padding: 24 }}>Loading image...</p>}
        {imgUrl && visible.map((f) => {
          const [x1, y1, x2, y2] = f.bbox
          return <div key={f.id} title={f.label} onClick={() => setSelected(f.id)} style={{
            position: 'absolute', left: `${(x1 / study.width) * 100}%`, top: `${(y1 / study.height) * 100}%`,
            width: `${((x2 - x1) / study.width) * 100}%`, height: `${((y2 - y1) / study.height) * 100}%`,
            border: `${selected === f.id ? 3 : 2}px solid ${COLORS[f.severity] ?? '#f59e0b'}`, cursor: 'pointer',
            boxSizing: 'border-box', opacity: f.review_status === 'accepted' ? 1 : 0.8 }} />
        })}
      </div>
      <p style={{ fontSize: 12, opacity: 0.7 }}>{study.region} · {study.modality ?? 'N/A'} · {study.original_filename}</p>
    </div>

    <div>
      <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 8, padding: 10, fontSize: 13, marginBottom: 12 }}>
        <b>Decision support, not a diagnosis.</b> AI findings must be confirmed by a licensed dentist.
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {isClinician && <button type="button" onClick={runAnalysis} disabled={busy}>{busy ? 'Analyzing...' : analysis ? 'Re-run analysis' : 'Run CDSS analysis'}</button>}
      {analysis && <p style={{ fontSize: 12 }}>Model: {analysis.model_version}</p>}
      {!analysis && !isClinician && <p>No reviewed findings for this study yet.</p>}

      {analysis?.findings.map((f) => <div key={f.id} onClick={() => setSelected(f.id)} style={{
        border: `2px solid ${selected === f.id ? COLORS[f.severity] : '#e5e7eb'}`, borderRadius: 8, padding: 10, marginTop: 10,
        opacity: f.review_status === 'rejected' ? 0.5 : 1 }}>
        <b>{f.label.replace(/_/g, ' ')}</b> {f.tooth_fdi ? `· tooth ${f.tooth_fdi}` : ''}
        <div style={{ fontSize: 12 }}>
          Confidence {(f.confidence * 100).toFixed(0)}% · {f.severity} · ICD-10 {f.icd10 ?? '-'} · <b>{f.review_status}</b>
        </div>
        <p style={{ fontSize: 13, margin: '6px 0' }}>{f.recommendation}</p>
        {isClinician && <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => review(f, 'accepted')}>Accept</button>
            <button type="button" onClick={() => review(f, 'rejected')}>Reject</button>
            {f.review_status !== 'pending' && <button type="button" onClick={() => review(f, 'pending')}>Reset</button>}
          </div>
          {f.review_status === 'accepted' && !f.treatment_plan_item_id && <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
            <select value={serviceFor[f.id] ?? ''} onChange={(e) => setServiceFor({ ...serviceFor, [f.id]: Number(e.target.value) })}>
              <option value="">Service...</option>
              {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button type="button" onClick={() => toPlan(f)}>Add to plan</button>
          </div>}
          {f.treatment_plan_item_id && <small>Added to treatment plan</small>}
        </>}
      </div>)}
    </div>
  </div>
}