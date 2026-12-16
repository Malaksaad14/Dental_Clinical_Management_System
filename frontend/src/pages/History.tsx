import { useEffect, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import VoiceDictationButton from '../components/VoiceDictationButton'
import type { HistoryData, Patient } from '../types'
// @ts-ignore
import DentalChart from '../components/DentalChart'
// @ts-ignore
import TreatmentPlanList from '../components/TreatmentPlanList'
// @ts-ignore
import PrescriptionsList from '../components/PrescriptionsList'

const emptyHistory = { conditions: '', allergies: '', current_medications: '', dental_history: '' }

export default function History({ initialTab }: { initialTab?: 'chart' | 'plans' | 'prescriptions' | 'medical' }) {
  const { user } = useAuth()
  const location = useLocation()
  const linkedPatient = new URLSearchParams(location.search).get('patient_id')
  const patientMode = user?.role === 'patient'
  const clinical = user?.role === 'admin' || (user?.role === 'clinical_staff' && user.staff_type === 'dentist')
  const enableVoice = false

  const [patients, setPatients] = useState<Patient[]>([])
  const [patientId, setPatientId] = useState(linkedPatient || '')
  const [currentPatient, setCurrentPatient] = useState<Patient | null>(null)
  const [activeTab, setActiveTab] = useState<'chart' | 'plans' | 'prescriptions' | 'medical'>(initialTab || 'chart')

  // Sync active tab when navigating between patient sidebar links
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab)
  }, [initialTab, location.pathname])

  // Clinical records state
  const [teethData, setTeethData] = useState<Record<number, any[]>>({})
  const [plans, setPlans] = useState<any[]>([])
  const [prescriptions, setPrescriptions] = useState<any[]>([])
  const [data, setData] = useState<HistoryData | null>(null)
  const [fields, setFields] = useState(emptyHistory)
  const [prefilledPlan, setPrefilledPlan] = useState<any>(null)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Toast notification
  const [toast, setToast] = useState<string | null>(null)
  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 3500)
  }

  // Initial patient list / patient profile
  useEffect(() => {
    if (patientMode) {
      api.get<Patient>('/patients/me')
        .then((r) => {
          setPatientId(String(r.data.id))
          setCurrentPatient(r.data)
        })
        .catch((err) => setError(messageFromError(err)))
    } else {
      api.get<Patient[]>('/patients')
        .then((r) => {
          setPatients(r.data)
          // Never silently open a different patient's record when a requested ID is unavailable.
          const wanted = linkedPatient ? r.data.find(p => String(p.id) === linkedPatient) : r.data[0]
          if (wanted) {
            setPatientId(String(wanted.id))
            setCurrentPatient(wanted)
          } else {
            setPatientId('')
            setCurrentPatient(null)
            if (linkedPatient) setError('This patient is not in your accessible patient list.')
          }
        })
        .catch((err) => setError(messageFromError(err)))
    }
  }, [patientMode, linkedPatient])

  // Update current patient object when patientId changes in dropdown
  const handleSelectPatient = (idStr: string) => {
    setPatientId(idStr)
    const p = patients.find((x) => String(x.id) === idStr) || null
    setCurrentPatient(p)
  }

  // Load all patient clinical data
  const loadClinicalData = async (targetId: string) => {
    if (!targetId) return
    setLoading(true)
    setError('')
    try {
      const [chartRes, plansRes, rxRes, historyRes] = await Promise.allSettled([
        api.get<{ teeth: Record<number, any[]> }>(`/api/v1/dental/patients/${targetId}/chart`),
        api.get<any[]>(`/api/v1/treatment-plans/patients/${targetId}`),
        api.get<any[]>(`/api/v1/prescriptions/patients/${targetId}`),
        api.get<HistoryData>(patientMode ? '/history/me' : `/history/patients/${targetId}`)
      ])

      if (chartRes.status === 'fulfilled') {
        setTeethData(chartRes.value.data.teeth || {})
      }
      if (plansRes.status === 'fulfilled') {
        setPlans(plansRes.value.data || [])
      }
      if (rxRes.status === 'fulfilled') {
        setPrescriptions(rxRes.value.data || [])
      }
      if (historyRes.status === 'fulfilled') {
        const hData = historyRes.value.data
        setData(hData)
        // Keep input textareas blank so they do not stay pre-filled with old data
      }
    } catch (err) {
      setError(messageFromError(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (patientId) {
      loadClinicalData(patientId)
    }
  }, [patientId, patientMode])

  // --- Handlers ---
  const handleSaveToothRecord = async (record: { tooth_number: number; condition: string; surface?: string; notes?: string }) => {
    if (!patientId) return
    // Optimistic update so the tooth changes color immediately
    const optimistic = {
      id: Date.now(),
      patient_id: Number(patientId),
      tooth_number: record.tooth_number,
      condition: record.condition,
      surface: record.surface || 'Whole Tooth',
      notes: record.notes || '',
      recorded_at: new Date().toISOString()
    }
    setTeethData((prev) => ({
      ...prev,
      [record.tooth_number]: [optimistic, ...(prev[record.tooth_number] || [])]
    }))

    try {
      await api.post('/api/v1/dental/tooth-records', {
        patient_id: Number(patientId),
        recorded_by: user?.id,
        ...record
      })
      showToast(`Tooth #${record.tooth_number} saved (${record.condition})`)
      // Refresh chart from PostgreSQL
      const res = await api.get<{ teeth: Record<number, any[]> }>(`/api/v1/dental/patients/${patientId}/chart`)
      setTeethData(res.data.teeth || {})
    } catch (err) {
      showToast('Error saving tooth condition: ' + messageFromError(err))
      const res = await api.get<{ teeth: Record<number, any[]> }>(`/api/v1/dental/patients/${patientId}/chart`)
      setTeethData(res.data.teeth || {})
    }
  }

  const handleDeleteToothRecord = async (recordId: number) => {
    try {
      await api.delete(`/api/v1/dental/tooth-records/${recordId}`)
      showToast('Tooth record deleted.')
      if (patientId) {
        const res = await api.get<{ teeth: Record<number, any[]> }>(`/api/v1/dental/patients/${patientId}/chart`)
        setTeethData(res.data.teeth || {})
      }
    } catch (err) {
      showToast('Error deleting record: ' + messageFromError(err))
    }
  }

  const handleCreatePlan = async (planData: any) => {
    if (!patientId) return
    try {
      await api.post('/api/v1/treatment-plans', {
        patient_id: Number(patientId),
        dentist_id: user?.id || 1,
        ...planData
      })
      showToast('Treatment plan created successfully')
      const res = await api.get<any[]>(`/api/v1/treatment-plans/patients/${patientId}`)
      setPlans(res.data || [])
    } catch (err) {
      showToast('Error creating plan: ' + messageFromError(err))
    }
  }

  const handleUpdatePlanItem = async (itemId: number, status: string) => {
    try {
      await api.patch(`/api/v1/treatment-plans/items/${itemId}`, { status })
      showToast(`Procedure updated to ${status}`)
      if (patientId) {
        const res = await api.get<any[]>(`/api/v1/treatment-plans/patients/${patientId}`)
        setPlans(res.data || [])
      }
    } catch (err) {
      showToast('Error updating item: ' + messageFromError(err))
    }
  }

  const handleDeletePlan = async (planId: number) => {
    if (!window.confirm('Are you sure you want to delete this treatment plan?')) return
    try {
      await api.delete(`/api/v1/treatment-plans/${planId}`)
      showToast('Treatment plan deleted.')
      if (patientId) {
        const res = await api.get<any[]>(`/api/v1/treatment-plans/patients/${patientId}`)
        setPlans(res.data || [])
      }
    } catch (err) {
      showToast('Error deleting plan: ' + messageFromError(err))
    }
  }

  const handleUpdatePlan = async (planId: number, updateData: any) => {
    try {
      await api.patch(`/api/v1/treatment-plans/${planId}`, updateData)
      showToast('Treatment plan updated.')
      if (patientId) {
        const res = await api.get<any[]>(`/api/v1/treatment-plans/patients/${patientId}`)
        setPlans(res.data || [])
      }
    } catch (err) {
      showToast('Error updating plan: ' + messageFromError(err))
    }
  }

  const handleCreatePrescription = async (rxData: any) => {
    if (!patientId) return
    try {
      await api.post('/api/v1/prescriptions', {
        patient_id: Number(patientId),
        dentist_id: user?.id || 1,
        ...rxData
      })
      showToast('Prescription issued successfully')
      const res = await api.get<any[]>(`/api/v1/prescriptions/patients/${patientId}`)
      setPrescriptions(res.data || [])
    } catch (err) {
      showToast('Error issuing prescription: ' + messageFromError(err))
    }
  }

  const handleDeletePrescription = async (prescriptionId: number) => {
    if (!window.confirm('Are you sure you want to delete this prescription?')) return
    try {
      await api.delete(`/api/v1/prescriptions/${prescriptionId}`)
      showToast('Prescription deleted.')
      if (patientId) {
        const res = await api.get<any[]>(`/api/v1/prescriptions/patients/${patientId}`)
        setPrescriptions(res.data || [])
      }
    } catch (err) {
      showToast('Error deleting prescription: ' + messageFromError(err))
    }
  }

  const handleUpdatePrescription = async (prescriptionId: number, updateData: any) => {
    try {
      await api.patch(`/api/v1/prescriptions/${prescriptionId}`, updateData)
      showToast('Prescription updated.')
      if (patientId) {
        const res = await api.get<any[]>(`/api/v1/prescriptions/patients/${patientId}`)
        setPrescriptions(res.data || [])
      }
    } catch (err) {
      showToast('Error updating prescription: ' + messageFromError(err))
    }
  }

  const handleSaveMedical = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError('')
    setSuccess('')
    try {
      const payload = {
        conditions: fields.conditions.trim() || data?.medical?.conditions || null,
        allergies: fields.allergies.trim() || data?.medical?.allergies || null,
        current_medications: fields.current_medications.trim() || data?.medical?.current_medications || null,
        dental_history: fields.dental_history.trim() || data?.medical?.dental_history || null,
      }
      await api.put(`/history/patients/${patientId}/medical`, payload)
      setSuccess('Medical background saved.')
      setTimeout(() => setSuccess(''), 3500)
      const r = await api.get<HistoryData>(`/history/patients/${patientId}`)
      setData(r.data)
      setFields(emptyHistory) // Clear input textareas after saving
    } catch (err) {
      setError(messageFromError(err))
    }
  }

  const handleAddToPlan = (finding: { tooth_number: number; condition: string; notes?: string }) => {
    let serviceId = 3 // default: Composite Resin Filling (450 EGP)
    if (finding.condition === 'caries') serviceId = 3
    else if (finding.condition === 'filling') serviceId = 3
    else if (finding.condition === 'crown') serviceId = 6
    else if (finding.condition === 'missing') serviceId = 7
    else if (finding.condition === 'pulpitis') serviceId = 5

    setPrefilledPlan({
      title: `Treatment Plan for Tooth #${finding.tooth_number} (${finding.condition || 'Procedure'})`,
      notes: finding.notes || `Recommended procedure for ${finding.condition || 'condition'} on tooth #${finding.tooth_number}`,
      items: [
        {
          service_id: serviceId,
          tooth_number: String(finding.tooth_number),
          notes: finding.notes || `Procedure for tooth #${finding.tooth_number}`
        }
      ]
    })
    setActiveTab('plans')
    showToast(`Tooth #${finding.tooth_number} pre-filled in New Treatment Plan`)
  }

  return (
    <div className="panel" style={{ padding: '24px 28px' }}>
      {/* Toast Alert */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 text-slate-900 text-sm font-semibold">
          <span>{toast}</span>
        </div>
      )}

      {/* Page Heading & Patient Selector */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: '#173645', letterSpacing: '-0.035em' }}>
          Electronic Dental Records
        </h1>

        {!patientMode && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#456172', whiteSpace: 'nowrap' }}>
              Selected Patient:
            </span>
            <select
              value={patientId}
              onChange={(e) => handleSelectPatient(e.target.value)}
              style={{ minWidth: '220px', minHeight: '38px', padding: '6px 12px', background: '#fff', fontWeight: 600, borderRadius: '8px', border: '1px solid #cdd8e4', fontSize: '13px' }}
            >
              <option value="">-- Choose patient --</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.first_name} {p.last_name} (#{p.id})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {currentPatient && (
        <div className="subtle-line" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', margin: '0 0 16px 0', padding: '10px 16px' }}>
          <div>
            <strong>Patient:</strong> {currentPatient.first_name} {currentPatient.last_name} (ID #{currentPatient.id})
            {currentPatient.phone && <span> · Phone: {currentPatient.phone}</span>}
            {currentPatient.gender && <span> · Gender: {currentPatient.gender}</span>}
          </div>
          <span style={{ fontSize: '11px', color: '#138b7e', fontWeight: 700 }}>
            ● Active Clinical File
          </span>
        </div>
      )}

      {loading && <p className="muted" style={{ padding: '8px 0' }}>Loading patient clinical records...</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {success && <p className="success" role="status">{success}</p>}

      {/* Navigation Tabs */}
      <div style={{ display: 'flex', borderBottom: '2px solid #e5edf0', gap: '10px', marginTop: '14px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setActiveTab('chart')}
          style={{
            padding: '10px 18px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'chart' ? 800 : 600,
            color: activeTab === 'chart' ? '#0c8e87' : '#6b8290',
            borderBottom: activeTab === 'chart' ? '3px solid #0c8e87' : '3px solid transparent',
            marginBottom: '-2px',
            background: 'transparent',
            borderTop: 0,
            borderLeft: 0,
            borderRight: 0,
            cursor: 'pointer'
          }}
        >
          🦷 Dental Anatomy Chart
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('plans')}
          style={{
            padding: '10px 18px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'plans' ? 800 : 600,
            color: activeTab === 'plans' ? '#0c8e87' : '#6b8290',
            borderBottom: activeTab === 'plans' ? '3px solid #0c8e87' : '3px solid transparent',
            marginBottom: '-2px',
            background: 'transparent',
            borderTop: 0,
            borderLeft: 0,
            borderRight: 0,
            cursor: 'pointer'
          }}
        >
          📋 Treatment Plans ({plans.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('prescriptions')}
          style={{
            padding: '10px 18px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'prescriptions' ? 800 : 600,
            color: activeTab === 'prescriptions' ? '#0c8e87' : '#6b8290',
            borderBottom: activeTab === 'prescriptions' ? '3px solid #0c8e87' : '3px solid transparent',
            marginBottom: '-2px',
            background: 'transparent',
            borderTop: 0,
            borderLeft: 0,
            borderRight: 0,
            cursor: 'pointer'
          }}
        >
          💊 Prescriptions ({prescriptions.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('medical')}
          style={{
            padding: '10px 18px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'medical' ? 800 : 600,
            color: activeTab === 'medical' ? '#0c8e87' : '#6b8290',
            borderBottom: activeTab === 'medical' ? '3px solid #0c8e87' : '3px solid transparent',
            marginBottom: '-2px',
            background: 'transparent',
            borderTop: 0,
            borderLeft: 0,
            borderRight: 0,
            cursor: 'pointer'
          }}
        >
          📄 Medical Background
        </button>
      </div>

      {/* Tab 1: Dental Anatomy Chart */}
      {activeTab === 'chart' && (
        <div style={{ marginTop: '20px' }}>
          <DentalChart
            teethData={teethData}
            onSaveRecord={handleSaveToothRecord}
            onDeleteRecord={handleDeleteToothRecord}
            onAddToPlan={handleAddToPlan}
            readOnly={patientMode}
            enableVoice={enableVoice}
          />
        </div>
      )}

      {/* Tab 2: Treatment Plans */}
      {activeTab === 'plans' && (
        <div style={{ marginTop: '20px' }}>
          <TreatmentPlanList
            plans={plans}
            onCreatePlan={handleCreatePlan}
            onUpdateItemStatus={handleUpdatePlanItem}
            onDeletePlan={handleDeletePlan}
            onUpdatePlan={handleUpdatePlan}
            readOnly={patientMode}
            enableVoice={enableVoice}
            prefilledPlan={prefilledPlan}
            onClearPrefilledPlan={() => setPrefilledPlan(null)}
          />
        </div>
      )}

      {/* Tab 3: Prescriptions */}
      {activeTab === 'prescriptions' && (
        <div style={{ marginTop: '20px' }}>
          <PrescriptionsList
            prescriptions={prescriptions}
            onCreatePrescription={handleCreatePrescription}
            onDeletePrescription={handleDeletePrescription}
            onUpdatePrescription={handleUpdatePrescription}
            readOnly={patientMode}
            patientAllergies={data?.medical?.allergies || ''}
            enableVoice={enableVoice}
          />
        </div>
      )}

      {/* Tab 4: Medical History Background */}
      {activeTab === 'medical' && (
        <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 20 }}>
          {data && (
            <section className="panel" style={{ padding: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                <div>
                  <h2 className="section-heading" style={{ margin: 0 }}>Clinical Medical Summary</h2>
                  <p className="hint" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    Recorded systemic conditions, allergies, active medications, and dental background.
                  </p>
                </div>
                {data.medical?.updated_at && (
                  <span className="hint" style={{ fontSize: 12 }}>
                    Last updated: {new Date(data.medical.updated_at).toLocaleDateString()}
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
                {([
                  { key: 'conditions', label: 'Medical Conditions', bg: '#f0fdfa', border: '#99f6e4', accent: '#0f766e' },
                  { key: 'allergies', label: 'Known Allergies', bg: '#fef2f2', border: '#fecaca', accent: '#b91c1c' },
                  { key: 'current_medications', label: 'Current Medications', bg: '#eff6ff', border: '#bfdbfe', accent: '#1d4ed8' },
                  { key: 'dental_history', label: 'Dental History', bg: '#f8fafc', border: '#e2e8f0', accent: 'var(--ink)' },
                ] as const).map(({ key, label, bg, border, accent }) => {
                  const val = data.medical?.[key]?.trim()
                  return (
                    <div
                      key={key}
                      style={{
                        background: val ? bg : '#f8fafc',
                        border: `1px solid ${val ? border : '#e2e8f0'}`,
                        borderRadius: 12,
                        padding: '14px 16px',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: val ? accent : 'var(--muted)' }}>
                        {label}
                      </div>
                      <p style={{ margin: '8px 0 0', fontSize: 14, color: val ? 'var(--ink)' : 'var(--muted)', fontStyle: val ? 'normal' : 'italic', lineHeight: 1.5 }}>
                        {val || 'Not recorded yet'}
                      </p>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {clinical && !patientMode && (
            <section className="panel" style={{ padding: 20, background: '#f8fafc' }}>
              <div style={{ marginBottom: 14 }}>
                <h2 className="section-heading" style={{ margin: 0 }}>Update Medical Background</h2>
                <p className="hint" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Enter updated patient conditions, allergies, medications, or prior dental procedures.
                </p>
              </div>
              <form onSubmit={handleSaveMedical} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
                  {([
                    { key: 'conditions', label: 'Medical Conditions', placeholder: 'e.g. Controlled hypertension, Type 2 diabetes...' },
                    { key: 'allergies', label: 'Known Allergies', placeholder: 'e.g. Penicillin, Lidocaine, Latex...' },
                    { key: 'current_medications', label: 'Current Medications', placeholder: 'e.g. Metformin 500mg, Aspirin...' },
                    { key: 'dental_history', label: 'Dental History', placeholder: 'e.g. Previous root canal on #19, extraction...' },
                  ] as const).map(({ key, label, placeholder }) => (
                    <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
                        <span>{label}</span>
                        {enableVoice && <VoiceDictationButton label={label} onAppend={(text) => setFields((prev) => ({ ...prev, [key]: [prev[key], text].filter(Boolean).join(' ') }))} />}
                      </span>
                      <textarea
                        rows={3}
                        placeholder={placeholder}
                        value={fields[key]}
                        onChange={(e) => setFields((prev) => ({ ...prev, [key]: e.target.value }))}
                        style={{ background: '#ffffff' }}
                      />
                    </label>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="primary" type="submit">
                    Save medical history
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
