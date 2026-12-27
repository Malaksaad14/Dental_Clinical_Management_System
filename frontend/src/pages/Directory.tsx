import { memo, useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, messageFromError } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import type { Patient, Staff, User } from '../types'

import { canExchange } from './ExchangeWorkspace'

export function PatientsDirectory() {
  const { user } = useAuth()
  const [rows, setRows] = useState<Patient[]>([])
  const [search, setSearch] = useState('')
  const [openMenuId, setOpenMenuId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const load = () => api.get<Patient[]>('/patients').then(r => setRows(r.data)).catch(e => setError(messageFromError(e)))
  useEffect(() => { void load() }, [])
  const base = user?.role === 'admin' ? '/admin' : '/staff'
  const canRegister = user?.role === 'admin' || user?.staff_type === 'assistant' || user?.staff_type === 'receptionist'
  const canOpenRecords = user?.role === 'admin' || user?.staff_type === 'dentist'

  async function toggle(patient: Patient) {
    setOpenMenuId(null)
    if (!window.confirm(`Deactivate account for ${patient.email}?`)) return
    try { await api.patch(`/admin/users/${patient.user_id}/status`, { is_active: false }); setError('Account deactivated. Reload for account status details.') }
    catch (e) { setError(messageFromError(e)) }
  }

  const filtered = rows.filter((p) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return `${p.first_name} ${p.last_name}`.toLowerCase().includes(q)
      || (p.phone || '').toLowerCase().includes(q)
      || String(p.id).includes(q)
      || p.email.toLowerCase().includes(q)
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div className="page-heading" style={{ marginBottom: 0 }}>
          <h1>Patients</h1>
        </div>
        {canRegister && <Link className="small primary link-button" to={`${base}/patients/new`} style={{ textDecoration: 'none', padding: '9px 14px' }}>
          + Create patient
        </Link>}
      </div>

      <div className="panel" style={{ padding: 20 }}>
        {error && <p className="error" role="alert">{error}</p>}

        <input
          type="search"
          placeholder="Search by name, phone or ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginBottom: 14 }}
        />

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Patient</th>
                <th>Phone</th>
                <th style={{ textAlign: 'center', width: '1%', whiteSpace: 'nowrap' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const initial = (p.first_name?.[0] || p.email?.[0] || 'P').toUpperCase()
                const hasMenu = canExchange(user) || user?.role === 'admin'
                return (
                  <tr key={p.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{
                          width: 36,
                          height: 36,
                          borderRadius: '50%',
                          background: '#dcfce7',
                          color: '#166534',
                          display: 'inline-grid',
                          placeItems: 'center',
                          fontWeight: 700,
                          fontSize: 14,
                          flexShrink: 0,
                        }}>
                          {initial}
                        </span>
                        <div>
                          {canOpenRecords ? (
                            <Link to={`${base}/history?patient_id=${p.id}`} style={{ fontWeight: 600, textDecoration: 'none' }}>
                              {p.first_name} {p.last_name}
                            </Link>
                          ) : <strong>{p.first_name} {p.last_name}</strong>}
                          <div className="hint" style={{ fontSize: 12, margin: 0 }}>
                            {p.email} · ID {p.id}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>{p.phone || '—'}</td>
                    <td style={{ textAlign: 'center', position: 'relative', width: '1%', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        {canRegister ? (
                          <Link className="small primary" to={`${base}/appointments?patient_id=${p.id}`} style={{ textDecoration: 'none' }}>
                            Book
                          </Link>
                        ) : canOpenRecords ? (
                          <Link className="small primary" to={`${base}/history?patient_id=${p.id}`} style={{ textDecoration: 'none' }}>
                            Clinical record
                          </Link>
                        ) : null}
                        {hasMenu && (
                          <button
                            type="button"
                            className="small secondary"
                            aria-label={`More actions for ${p.first_name}`}
                            onClick={() => setOpenMenuId(openMenuId === p.id ? null : p.id)}
                          >
                            ···
                          </button>
                        )}
                      </div>
                      {openMenuId === p.id && (
                        <div style={{
                          position: 'absolute',
                          right: 8,
                          top: '100%',
                          zIndex: 20,
                          background: '#fff',
                          border: '1px solid #e2e8f0',
                          borderRadius: 10,
                          boxShadow: '0 8px 20px rgba(15,23,42,0.12)',
                          padding: 6,
                          minWidth: 160,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                          textAlign: 'left',
                        }}>
                          {canExchange(user) && (
                            <Link
                              to={`${base}/hl7-exchange?patient=${p.id}`}
                              onClick={() => setOpenMenuId(null)}
                              style={{ padding: '7px 10px', borderRadius: 6, textDecoration: 'none', fontSize: 13, color: 'var(--ink)' }}
                            >
                              HL7 exchange
                            </Link>
                          )}
                          {user?.role === 'admin' && (
                            <button
                              type="button"
                              onClick={() => toggle(p)}
                              style={{ padding: '7px 10px', borderRadius: 6, border: 'none', background: 'transparent', textAlign: 'left', fontSize: 13, color: '#b91c1c' }}
                            >
                              Deactivate account
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

export function StaffDirectory() {
  const [rows, setRows] = useState<Staff[]>([])
  const [typeFilter, setTypeFilter] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api.get<Staff[]>('/admin/staff')
      .then((r) => setRows(r.data))
      .catch((e) => setError(messageFromError(e)))
  }, [])

  async function toggle(staff: Staff) {
    const nextActive = !staff.is_active
    try {
      await api.patch(`/admin/users/${staff.user_id}/status`, { is_active: nextActive })
      setRows((prev) => prev.map((s) => (s.id === staff.id ? { ...s, is_active: nextActive } : s)))
    } catch (e) {
      setError(messageFromError(e))
    }
  }

  const filtered = typeFilter ? rows.filter((s) => s.staff_type === typeFilter) : rows

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div className="page-heading" style={{ marginBottom: 0 }}>
          <h1>Staff accounts</h1>
          <p>Only administrators can manage staff accounts.</p>
        </div>
        <Link className="small primary link-button" to="/admin/staff/new" style={{ textDecoration: 'none', padding: '9px 14px' }}>
          + Create staff
        </Link>
      </div>

      <div className="panel" style={{ padding: 20 }}>
        {error && <p className="error" role="alert">{error}</p>}

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          style={{ marginBottom: 14 }}
          aria-label="Filter staff by type"
        >
          <option value="">All types</option>
          <option value="dentist">Dentist</option>
          <option value="receptionist">Receptionist</option>
          <option value="radiologist">Radiologist</option>
          <option value="assistant">Assistant</option>
        </select>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Staff member</th>
                <th>Type</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const initial = (s.first_name?.[0] || s.email?.[0] || 'S').toUpperCase()
                const typeLabel = s.staff_type.charAt(0).toUpperCase() + s.staff_type.slice(1)
                return (
                  <tr key={s.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <span style={{
                          width: 36,
                          height: 36,
                          borderRadius: '50%',
                          background: '#dcfce7',
                          color: '#166534',
                          display: 'inline-grid',
                          placeItems: 'center',
                          fontWeight: 700,
                          fontSize: 14,
                          flexShrink: 0,
                        }}>
                          {initial}
                        </span>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--ink)' }}>
                            {s.first_name} {s.last_name}
                          </div>
                          <div className="hint" style={{ fontSize: 12, margin: 0 }}>
                            {s.email}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>{typeLabel}</td>
                    <td>
                      <span style={{
                        background: s.is_active ? '#dcfce7' : '#fee2e2',
                        color: s.is_active ? '#166534' : '#991b1b',
                        padding: '3px 10px',
                        borderRadius: 999,
                        fontSize: 12,
                        fontWeight: 600,
                      }}>
                        {s.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="small secondary"
                        onClick={() => toggle(s)}
                        style={{ color: s.is_active ? '#b91c1c' : '#0f766e' }}
                      >
                        {s.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}


function formatAccountRole(account: User) {
  if (account.role === 'admin') return 'Admin'
  if (account.role === 'patient') return 'Patient'
  const staffLabel = account.staff_type
    ? account.staff_type.charAt(0).toUpperCase() + account.staff_type.slice(1)
    : ''
  return staffLabel ? `Clinical staff · ${staffLabel}` : 'Clinical staff'
}

const AccountRow = memo(function AccountRow({
  account,
  isCurrentUser,
  onToggle,
}: {
  account: User
  isCurrentUser: boolean
  onToggle: (account: User) => void
}) {
  const initial = (account.email?.[0] || 'U').toUpperCase()
  return (
    <tr>
      <td>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            background: '#f1f5f9',
            color: '#475569',
            display: 'inline-grid',
            placeItems: 'center',
            fontWeight: 700,
            fontSize: 14,
            flexShrink: 0,
          }}>
            {initial}
          </span>
          <div>
            <div style={{ fontWeight: 600, color: 'var(--ink)' }}>
              {account.email}{' '}
              {isCurrentUser && <span className="hint" style={{ fontWeight: 400 }}>(you)</span>}
            </div>
            <div className="hint" style={{ fontSize: 12, margin: 0 }}>
              ID {account.id}
            </div>
          </div>
        </div>
      </td>
      <td>{formatAccountRole(account)}</td>
      <td>
        <span style={{
          background: account.is_active ? '#dcfce7' : '#fee2e2',
          color: account.is_active ? '#166534' : '#991b1b',
          padding: '3px 10px',
          borderRadius: 999,
          fontSize: 12,
          fontWeight: 600,
        }}>
          {account.is_active ? 'Active' : 'Inactive'}
        </span>
      </td>
      <td style={{ textAlign: 'center' }}>
        <button
          type="button"
          className="small secondary"
          disabled={account.role === 'admin' && account.is_active}
          onClick={() => onToggle(account)}
          style={{ color: account.is_active ? '#b91c1c' : '#0f766e' }}
        >
          {account.is_active ? 'Deactivate' : 'Activate'}
        </button>
      </td>
    </tr>
  )
})

export function AccountsDirectory() {
  const { user } = useAuth()
  const [accounts, setAccounts] = useState<User[]>([])
  const [roleFilter, setRoleFilter] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api.get<User[]>('/admin/users')
      .then((r) => setAccounts(r.data))
      .catch((e) => setError(messageFromError(e)))
  }, [])

  const toggle = useCallback(async (account: User) => {
    const nextActive = !account.is_active
    try {
      await api.patch(`/admin/users/${account.id}/status`, { is_active: nextActive })
      setAccounts((prev) => prev.map((a) => (a.id === account.id ? { ...a, is_active: nextActive } : a)))
    } catch (e) {
      setError(messageFromError(e))
    }
  }, [])

  const filtered = roleFilter ? accounts.filter((a) => a.role === roleFilter) : accounts

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="page-heading" style={{ marginBottom: 0 }}>
        <h1>Manage accounts</h1>
      </div>

      <div className="panel" style={{ padding: 20 }}>
        {error && <p className="error" role="alert">{error}</p>}

        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          style={{ marginBottom: 14 }}
          aria-label="Filter accounts by role"
        >
          <option value="">All roles</option>
          <option value="admin">Admin</option>
          <option value="clinical_staff">Clinical staff</option>
          <option value="patient">Patient</option>
        </select>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Status</th>
                <th style={{ textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <AccountRow
                  key={a.id}
                  account={a}
                  isCurrentUser={a.id === user?.id}
                  onToggle={toggle}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
