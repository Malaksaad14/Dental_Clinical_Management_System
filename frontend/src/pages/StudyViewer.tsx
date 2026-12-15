import { useEffect, useMemo, useState } from 'react'
import './imagingWorkspace.css'
import './cdssResultsPriority.css'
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
export default function StudyViewer({ study, onSnapshotSaved, onAnalysisSaved }: { study: Study; onSnapshotSaved?: () => void; onAnalysisSaved?: () => void }) {
  const { user } = useAuth()
  const isClinician = user?.role === 'admin' || user?.staff_type === 'dentist'
  const enableVoice = isClinician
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
    try {
      setAnalysis((await api.post<Analysis>(`/api/v1/cdss/studies/${study.id}/analyze`)).data)
      onAnalysisSaved?.()
    }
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

  const qualityOnly = analysis?.model_version?.toLowerCase().startsWith('quality-only') ?? false
  const qualitySummary = analysis?.summary ?? ''
  const contrastMatch = qualitySummary.match(/visual contrast heuristic\s+(\d+(?:\.\d+)?)\s*\/\s*100/i)
  const dimensionsMatch = qualitySummary.match(/preview\s+(\d+)\s*[x×]\s*(\d+)\s*px/i)
  const grayscaleMatch = qualitySummary.match(/grayscale standard deviation\s+([\d.]+)\s*\/\s*255/i)
  const contrastScore = contrastMatch ? Number(contrastMatch[1]) : null
  const hasQualityMetrics = Boolean(contrastMatch && dimensionsMatch && grayscaleMatch)
  // Older analyses did not include quality metrics; re-run the scan to save both results.
  const detectionSummary = qualitySummary.split(/\nIMAGE QUALITY METRICS \(TECHNICAL ONLY\):/i)[0].trim()

  return <div className="dc-viewer-shell">
    <div className="dc-study-heading">
      <div>
        <div className="dc-study-kicker">STUDY WORKSPACE <span> / </span> STUDY #{study.id}</div>
        <h2>{study.region.replace(/_/g, ' ').toUpperCase()} <span className="dc-study-subtitle">{study.is_series ? '3D image series' : 'Clinical image viewer'}</span></h2>
        <p>Review image data, mark observations, and inspect saved CDSS results.</p>
      </div>
      <span className="dc-study-mode">{study.is_series ? 'MULTI-SLICE' : '2D VIEW'}</span>
    </div>

    {study.is_series && <div className="dc-view-mode-tabs" role="group" aria-label="Study view mode">
      <button type="button" className={tab === 'cdss' ? 'is-active' : ''} onClick={() => setTab('cdss')}>2D viewer & CDSS</button>
      <button type="button" className={tab === 'volume' ? 'is-active' : ''} onClick={() => setTab('volume')}>MPR & 3D volume</button>
    </div>}

    {tab === 'volume' && study.is_series
      ? <div className="dc-volume-panel"><VolumeViewer studyId={study.id} /></div>
      : <div className="dc-viewer-grid">
        <div className="dc-image-panel">
          <div className="dc-section-heading">
            <div><div className="dc-section-eyebrow">IMAGE WORKSTATION</div><h3>Medical image viewer</h3></div>
            <span className="dc-section-tag">DICOM / 2D</span>
          </div>
          <ImageViewer studyId={study.id} height={465} canAnnotate={isClinician} enableVoice={enableVoice} overlays={overlays}
            selectedOverlay={selected} onSelectOverlay={(id) => setSelected(Number(id))} onSnapshotSaved={onSnapshotSaved} />
          <div className="dc-file-details">
            <span><b>Region</b> {study.region.toUpperCase()}</span>
            <span><b>Modality</b> {study.modality ?? 'N/A'}</span>
            <span className="dc-file-name" title={study.original_filename}><b>File</b> {study.original_filename}</span>
          </div>
        </div>

        <aside className="dc-analysis-panel">
          <div className="dc-section-heading">
            <div><div className="dc-section-eyebrow">DECISION SUPPORT</div><h3>CDSS analysis</h3></div>
            <span className="dc-section-tag">{analysis ? 'RESULT READY' : 'READY'}</span>
          </div>
          <div className="dc-clinical-notice">
            <b>Clinical review required</b>
            <span>Analysis is decision support only. Image-quality scores are not diagnoses or model accuracy.</span>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {isClinician && (
            <button type="button" className="dc-run-analysis" onClick={runAnalysis} disabled={busy}>
              {busy ? 'Analyzing image...' : analysis ? 'Re-run CDSS analysis' : 'Run CDSS analysis'}
            </button>
          )}
          {busy && <p className="dc-result-caption" role="status">Processing the image. Please keep this study open.</p>}
          {!analysis && !busy && <div className="dc-analysis-empty">
            <div className="dc-empty-mark">◇</div>
            <b>No analysis displayed yet</b>
            <p>{isClinician ? 'Run an analysis to view the technical summary.' : 'No reviewed results are available for this study.'}</p>
          </div>}
          {analysis && <div className="dc-analysis-results dc-analysis-status-compact" role="status">
            <div className="dc-result-status"><span className="dc-result-dot" /> Analysis completed</div>
            <div className="dc-model-id"><span>Analysis method</span><code>{analysis.model_version}</code></div>
            {!qualityOnly && <div className="dc-priority-summary">
              <div>
                <strong>Candidate findings</strong>
                <span>For clinician review · not a confirmed diagnosis</span>
              </div>
              <div className="dc-priority-count" aria-label={`${analysis.findings.length} candidate findings`}>
                {analysis.findings.length}
              </div>
            </div>}
            {qualityOnly && <div className="dc-priority-quality-only">
              This analysis contains technical image-quality information only. No dental conditions were assessed.
            </div>}
          </div>}
          {analysis && !qualityOnly && <div className="dc-finding-heading">
            <div>
              <h4>Findings to review</h4>
              <p>Open a finding to highlight its location on the scan.</p>
            </div>
            <span>{analysis.findings.length} candidate{analysis.findings.length === 1 ? '' : 's'}</span>
          </div>}
          {analysis && !qualityOnly && analysis.findings.length === 0 && <div className="dc-no-findings">
            No candidates were reported at the current detection settings. This does not rule out dental disease.
          </div>}
          {analysis?.findings.map((f) => {
            const statusBg = f.review_status === 'accepted' ? '#dcfce7' : f.review_status === 'rejected' ? '#fee2e2' : '#e0f2fe'
            const statusFg = f.review_status === 'accepted' ? '#166534' : f.review_status === 'rejected' ? '#991b1b' : '#0369a1'
            return (
              <div key={f.id} className="dc-priority-finding" onClick={() => setSelected(f.id)} style={{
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
          {analysis && <details className="dc-quality-mini" open={qualityOnly}>
            <summary>
              <span className="dc-quality-mini-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 17V9M9 17V5M14 17v-7M19 17v-5" />
                  <path d="M3 20h18" />
                </svg>
              </span>
              <span className="dc-quality-mini-label">
                <strong>Image quality</strong>
                <small>Technical metrics · optional details</small>
              </span>
              {hasQualityMetrics && contrastScore !== null
                ? <span className="dc-quality-mini-score">Contrast {contrastScore.toFixed(0)}/100</span>
                : <span className="dc-quality-mini-score is-muted">Not available</span>}
              <span className="dc-quality-mini-chevron" aria-hidden="true">⌄</span>
            </summary>
            <div className="dc-quality-mini-body">
              {hasQualityMetrics ? <>
                <div className="dc-quality-mini-row"><span>Contrast indicator</span><strong>{contrastScore?.toFixed(0)}/100</strong></div>
                <div className="dc-quality-mini-row"><span>Image resolution</span><strong>{dimensionsMatch?.[1]} × {dimensionsMatch?.[2]} px</strong></div>
                <div className="dc-quality-mini-row"><span>Grayscale variation</span><strong>{grayscaleMatch?.[1]} / 255</strong></div>
                <p>These are technical image measurements. They do not assess clinical adequacy, model accuracy, or disease probability.</p>
              </> : <p>No quality metrics are stored for this analysis. Re-run CDSS analysis to add them.</p>}
              {detectionSummary && !qualityOnly && <details className="dc-detection-details">
                <summary>Show analysis notes</summary>
                <p>{detectionSummary}</p>
              </details>}
            </div>
          </details>}
        </aside>
      </div>}
  </div>
}
