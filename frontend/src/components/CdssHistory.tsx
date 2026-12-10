import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, messageFromError } from '../api/client'

interface Finding {
  id: number
  label: string
  tooth_fdi: number | null
  confidence: number
  icd10: string | null
  review_status: 'pending' | 'accepted' | 'rejected'
}

interface PatientAnalysis {
  id: number
  study_id: number
  model_version: string
  summary: string | null
  created_at: string
  findings: Finding[]
  study_filename: string
  study_region: string
  is_demo: boolean
}

export default function CdssHistory({ patientId = '', refreshKey = 0, mode = 'clinician' }: {
  patientId?: string; refreshKey?: number; mode?: 'clinician' | 'patient'
}) {
  const patientMode = mode === 'patient'
  const [items, setItems] = useState<PatientAnalysis[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const visibleItems = useMemo(() => (showAll ? items : items.slice(0, 3)), [items, showAll])

  const load = useCallback(async () => {
    if (!patientMode && !patientId) { setItems([]); return }
    setLoading(true)
    setError('')
    try {
      const url = patientMode ? '/api/v1/cdss/me/analyses' : `/api/v1/cdss/patients/${patientId}/analyses`
      const { data } = await api.get<PatientAnalysis[]>(url)
      setItems(data)
      setUpdatedAt(new Date())
    } catch (e) {
      setError(messageFromError(e))
    } finally {
      setLoading(false)
    }
  }, [patientId, patientMode])

  useEffect(() => { void load() }, [load, refreshKey])

  return (
    <section className="panel" style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 className="section-heading" style={{ margin: 0 }}>
          {patientMode ? 'My reviewed imaging results' : 'CDSS analysis history (patient record)'}
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {updatedAt && !loading && <span className="hint">Last updated {updatedAt.toLocaleTimeString()}</span>}
          <button type="button" className="small secondary" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {loading && items.length === 0 && <p className="hint" role="status">Loading analysis history…</p>}
      {error && (
        <p className="error" role="alert">
          {error} <button type="button" className="small secondary" onClick={() => void load()}>Retry</button>
        </p>
      )}
      {!loading && !error && items.length === 0 && (
        <p className="hint">
          {patientMode ? 'No reviewed imaging results are available yet.' : 'No CDSS analyses saved for this patient yet.'}
        </p>
      )}

      {visibleItems.map((a) => (
        <article key={a.id} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, marginTop: 10 }}>
          <div>
            <strong>Scan #{a.study_id}</strong> ({a.study_region.toUpperCase()}, {a.study_filename}) ·{' '}
            {new Date(a.created_at).toLocaleString()} · <code>{a.model_version}</code>
          </div>
          {a.is_demo && (
            <p style={{ background: '#fff3cd', padding: 6, borderRadius: 6 }}>
              DEMO / SYNTHETIC output. Not derived from this patient's scan. Not clinical evidence.
            </p>
          )}
          {a.summary && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{a.summary}</pre>}
          {a.findings.length === 0 ? (
            <p className="hint">No candidate findings.</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {a.findings.map((f) => (
                <li key={f.id}>
                  {f.label.replace(/_/g, ' ')}
                  {f.tooth_fdi ? ` (tooth ${f.tooth_fdi})` : ''} · score {(f.confidence * 100).toFixed(0)}%
                  {f.icd10 ? ` · ICD-10 draft ${f.icd10}` : ''} · <em>{f.review_status}</em>
                </li>
              ))}
            </ul>
          )}
        </article>
      ))}

      {items.length > 3 && (
        <div style={{ marginTop: 12 }}>
          <button type="button" className="small secondary" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show latest 3 only' : `Show all (${items.length})`}
          </button>
        </div>
      )}
    </section>
  )
}