import { useEffect, useMemo, useState } from 'react'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import ImageViewer, { type Overlay } from './viewer/ImageViewer'
import VolumeViewer from './viewer/VolumeViewer'
import type { Study } from './viewer/studyTypes'

export type { Study } from './viewer/studyTypes'

interface Finding { id: number; label: string; tooth_fdi: number | null; confidence: number; bbox: number[]
  severity: string; recommendation: string | null; icd10: string | null; review_status: string
  review_note: string | null; treatment_plan_item_id: number | null }
interface Analysis { id: number; model_version: string; summary: string | null; findings: Finding[] }
interface ServiceOpt { id: number; name: string }

const COLORS: Record<string, string> = { high: '#dc2626', moderate: '#f59e0b', low: '#2563eb' }

export default function StudyViewer({ study, onSnapshotSaved }: { study: Study; onSnapshotSaved?: () => void }) {
  const { user } = useAuth()
  const isClinician = user?.role !== 'patient'
  const [tab, setTab] = useState<'cdss' | 'volume'>('cdss')
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [services, setServices] = useState<ServiceOpt[]>([])
  const [serviceFor, setServiceFor] = useState<Record<number, number>>({})
  const [selected, setSelected] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setAnalysis(null); setSelected(null); setError(''); setTab('cdss')
    api.get<Analysis | null>(`/api/v1/cdss/studies/${study.id}/analysis`)
      .then(({ data }) => { if (!cancelled) setAnalysis(data) })
      .catch((e) => setError(messageFromError(e)))
    if (isClinician) {
      api.get<ServiceOpt[]>('/api/v1/cdss/services').then(({ data }) => { if (!cancelled) setServices(data) }).catch(() => {})
    }
    return () => { cancelled = true }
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

  const overlays: Overlay[] = useMemo(
    () => (analysis?.findings ?? [])
      .filter((f) => f.review_status !== 'rejected')
      .map((f) => ({
        id: f.id, bbox: f.bbox, color: COLORS[f.severity] ?? '#f59e0b',
        label: `${f.label.replace(/_/g, ' ')} ${(f.confidence * 100).toFixed(0)}%`,
      })),
    [analysis],
  )

  return <div>
    {study.is_series && <div className="action-row" style={{ marginBottom: 12 }}>
      <button type="button" className={tab === 'cdss' ? 'small primary' : 'small secondary'} onClick={() => setTab('cdss')}>2D viewer and CDSS</button>
      <button type="button" className={tab === 'volume' ? 'small primary' : 'small secondary'} onClick={() => setTab('volume')}>MPR and 3D volume</button>
    </div>}

    {tab === 'volume' && study.is_series
      ? <VolumeViewer studyId={study.id} />
      : <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(300px,1fr)', gap: 18, alignItems: 'start' }}>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12 }}>
          <ImageViewer studyId={study.id} canAnnotate={isClinician} overlays={overlays}
            selectedOverlay={selected} onSelectOverlay={(id) => setSelected(Number(id))} onSnapshotSaved={onSnapshotSaved} />
          <p className="hint" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
            <strong>Region:</strong> {study.region.toUpperCase()} · <strong>Modality:</strong> {study.modality ?? 'N/A'} · <strong>File:</strong> {study.original_filename}
          </p>
        </div>

        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14 }}>
          <div style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#78350f', borderRadius: 8, padding: 10, fontSize: 13, marginBottom: 12 }}>
            <b>Decision support, not a diagnosis.</b> AI findings must be confirmed by a licensed dentist.
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {isClinician && (
            <button type="button" className="primary" style={{ width: '100%' }} onClick={runAnalysis} disabled={busy}>
              {busy ? 'Analyzing scan...' : analysis ? 'Re-run CDSS analysis' : 'Run CDSS analysis'}
            </button>
          )}
          {analysis && <p className="hint" style={{ fontSize: 12, marginTop: 8 }}>Model: <code>{analysis.model_version}</code></p>}
          {!analysis && !isClinician && <p className="hint">No reviewed findings for this study yet.</p>}

          {analysis?.findings.map((f) => {
            const statusBg = f.review_status === 'accepted' ? '#dcfce7' : f.review_status === 'rejected' ? '#fee2e2' : '#e0f2fe'
            const statusFg = f.review_status === 'accepted' ? '#166534' : f.review_status === 'rejected' ? '#991b1b' : '#0369a1'
            return (
              <div key={f.id} onClick={() => setSelected(f.id)} style={{
                background: '#ffffff',
                border: `2px solid ${selected === f.id ? COLORS[f.severity] : '#e2e8f0'}`,
                borderRadius: 10,
                padding: 12,
                marginTop: 10,
                cursor: 'pointer',
                opacity: f.review_status === 'rejected' ? 0.55 : 1,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ textTransform: 'capitalize' }}>
                    {f.label.replace(/_/g, ' ')} {f.tooth_fdi ? `· #${f.tooth_fdi}` : ''}
                  </strong>
                  <span style={{ background: statusBg, color: statusFg, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }}>
                    {f.review_status}
                  </span>
                </div>
                <div className="hint" style={{ fontSize: 12, marginTop: 4 }}>
                  Confidence {(f.confidence * 100).toFixed(0)}% · {f.severity} · ICD-10 {f.icd10 ?? '-'}
                </div>
                <p style={{ fontSize: 13, margin: '8px 0' }}>{f.recommendation}</p>
                {isClinician && <>
                  <div className="action-row" style={{ gap: 6 }}>
                    <button type="button" className="small primary" onClick={(e) => { e.stopPropagation(); void review(f, 'accepted') }}>Accept</button>
                    <button type="button" className="small secondary" onClick={(e) => { e.stopPropagation(); void review(f, 'rejected') }}>Reject</button>
                    {f.review_status !== 'pending' && <button type="button" className="small secondary" onClick={(e) => { e.stopPropagation(); void review(f, 'pending') }}>Reset</button>}
                  </div>
                  {f.review_status === 'accepted' && !f.treatment_plan_item_id && <div style={{ marginTop: 10, display: 'flex', gap: 6 }}>
                    <select value={serviceFor[f.id] ?? ''} onClick={(e) => e.stopPropagation()} onChange={(e) => setServiceFor({ ...serviceFor, [f.id]: Number(e.target.value) })}>
                      <option value="">Select service...</option>
                      {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                    <button type="button" className="small primary" onClick={(e) => { e.stopPropagation(); void toPlan(f) }}>Add to plan</button>
                  </div>}
                  {f.treatment_plan_item_id && <p style={{ fontSize: 12, color: '#166534', fontWeight: 600, marginTop: 8, marginBottom: 0 }}>✓ Added to treatment plan</p>}
                </>}
              </div>
            )
          })}
        </div>
      </div>}
  </div>
}