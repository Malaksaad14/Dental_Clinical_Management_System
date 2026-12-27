import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { api, messageFromError } from '../api/client'
import type { Patient, User } from '../types'
import PatientExchange from './PatientExchange'

export function canExchange(user: User | null) {
  return user?.role === 'admin' || (user?.role === 'clinical_staff' && !!user.staff_type && user.staff_type !== 'receptionist')
}

export default function ExchangeWorkspace() {
  const { user } = useAuth()
  return canExchange(user) ? <PatientPicker /> : <Navigate to="/" replace />
}

function PatientPicker() {
  const [params, setParams] = useSearchParams()
  const [patients, setPatients] = useState<Patient[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const selected = patients.find((patient) => String(patient.id) === params.get('patient'))

  useEffect(() => {
    let active = true
    api.get<Patient[]>('/patients')
      .then(({ data }) => { if (active) setPatients(data) })
      .catch((e) => { if (active) setError(messageFromError(e)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="page-heading" style={{ marginBottom: 0 }}>
        <h1>HL7 patient exchange</h1>
        <p>Exchange patient demographics and recorded conditions with a clinical system.</p>
      </div>

      <div className="panel" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && <p role="alert" className="error" style={{ margin: 0 }}>{error}</p>}

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <label htmlFor="exchange-patient" style={{ margin: 0, whiteSpace: 'nowrap' }}>Patient</label>
            <select
              id="exchange-patient"
              value={selected?.id ?? ''}
              disabled={loading || !patients.length}
              style={{ width: 'auto', minWidth: 210, maxWidth: 260 }}
              onChange={(e) => setParams(e.target.value ? { patient: e.target.value } : {})}
            >
              <option value="">{loading ? 'Loading patients...' : 'Select a patient'}</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>{p.first_name} {p.last_name} (#{p.id})</option>
              ))}
            </select>
          </div>

          {selected && (
            <span className="hint" style={{ margin: 0, fontSize: 13 }}>
              {[selected.phone ? `Phone ${selected.phone}` : null, selected.gender || null].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>

        {!loading && !error && !patients.length && <p className="hint" style={{ margin: 0 }}>No patients available.</p>}
        {selected && <PatientExchange key={selected.id} patientId={selected.id} />}
      </div>
    </div>
  )
}
