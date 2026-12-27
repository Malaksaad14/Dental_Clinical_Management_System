import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { api, messageFromError } from '../api/client'
import type { Invoice } from '../types'

const money = (value: string | number) =>
  Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const STATUS_BADGE: Record<string, { bg: string; fg: string; label: string }> = {
  paid: { bg: '#dcfce7', fg: '#166534', label: 'Paid' },
  partially_paid: { bg: '#fef3c7', fg: '#92400e', label: 'Partially paid' },
  unpaid: { bg: '#fee2e2', fg: '#991b1b', label: 'Unpaid' },
  cancelled: { bg: '#e2e8f0', fg: '#475569', label: 'Cancelled' },
}

export default function Invoices() {
  const { user } = useAuth()
  const root = user?.role === 'admin' ? '/admin' : '/staff'
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    api.get<Invoice[]>('/api/v1/invoices')
      .then((res) => setInvoices(res.data))
      .catch((err) => setError(messageFromError(err)))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    api.get<{ id: number; first_name: string; last_name: string }[]>('/patients')
      .then((res) => {
        const m: Record<string, string> = {}
        res.data.forEach((pt) => { m[String(pt.id)] = pt.first_name + ' ' + pt.last_name })
        setNames(m)
      })
      .catch(() => {})
  }, [])

  const activeInvoices = invoices.filter((inv) => inv.status !== 'cancelled')
  const totalInvoiced = activeInvoices.reduce((sum, inv) => sum + Number(inv.total), 0)
  const totalCollected = activeInvoices.reduce((sum, inv) => sum + Number(inv.amount_paid), 0)
  const totalOutstanding = activeInvoices.reduce((sum, inv) => sum + Number(inv.balance_due), 0)

  const filtered = invoices.filter((inv) => {
    if (statusFilter && inv.status !== statusFilter) return false
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      const patientLabel = (names[String(inv.patient_id)] ?? String(inv.patient_id)).toLowerCase()
      return inv.invoice_number.toLowerCase().includes(q) || patientLabel.includes(q)
    }
    return true
  })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div className="page-heading" style={{ marginBottom: 0 }}>
          <h1>Billing</h1>
          <p>All patient invoices.</p>
        </div>
        <Link className="primary" to={`${root}/billing/new`} style={{ textDecoration: 'none' }}>
          + New invoice
        </Link>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
        <div style={{ background: '#f1f5f9', borderRadius: 12, padding: '16px 20px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>Total invoiced</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: 'var(--ink)', marginTop: 4 }}>{money(totalInvoiced)}</div>
        </div>
        <div style={{ background: '#dcfce7', borderRadius: 12, padding: '16px 20px', border: '1px solid #bbf7d0' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#166534' }}>Collected</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: '#166534', marginTop: 4 }}>{money(totalCollected)}</div>
        </div>
        <div style={{ background: '#fef3c7', borderRadius: 12, padding: '16px 20px', border: '1px solid #fde68a' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#92400e' }}>Outstanding</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: '#92400e', marginTop: 4 }}>{money(totalOutstanding)}</div>
        </div>
      </div>

      <div className="panel" style={{ padding: 20 }}>
        {error && <p className="error" role="alert">{error}</p>}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          <input
            type="search"
            placeholder="Search invoice # or patient..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: '1 1 220px' }}
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ minWidth: 180 }}>
            <option value="">All statuses</option>
            <option value="paid">Paid</option>
            <option value="partially_paid">Partially paid</option>
            <option value="unpaid">Unpaid</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        {loading ? (
          <p className="hint">Loading invoices...</p>
        ) : filtered.length === 0 ? (
          <p className="hint" style={{ margin: 0 }}>{invoices.length === 0 ? 'No invoices yet.' : 'No invoices match the selected filter.'}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Patient</th>
                  <th>Date</th>
                  <th>Total</th>
                  <th>Balance</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => {
                  const badge = STATUS_BADGE[inv.status] ?? { bg: '#e2e8f0', fg: '#334155', label: inv.status.replace('_', ' ') }
                  return (
                    <tr key={inv.id}>
                      <td><Link to={`${root}/billing/${inv.id}`} style={{ fontWeight: 600 }}>{inv.invoice_number}</Link></td>
                      <td>{names[String(inv.patient_id)] ?? inv.patient_id}</td>
                      <td>{inv.issue_date}</td>
                      <td>{money(inv.total)}</td>
                      <td>{money(inv.balance_due)}</td>
                      <td>
                        <span style={{
                          background: badge.bg,
                          color: badge.fg,
                          padding: '3px 10px',
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}>
                          {badge.label}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
