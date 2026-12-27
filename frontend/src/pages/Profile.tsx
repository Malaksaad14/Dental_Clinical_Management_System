import { useEffect, useState, type FormEvent } from 'react'
import { api, messageFromError } from '../api/client'
import type { Patient, Invoice } from '../types'
import { Link } from 'react-router'

export default function Profile() {
  const [data,setData] = useState<Patient|null>(null)
  const [invoices,setInvoices] = useState<Invoice[]>([])
  const [loading,setLoading] = useState(true)
  const [saving,setSaving] = useState(false)
  const [error,setError] = useState('')
  const [success,setSuccess] = useState('')
  useEffect(()=>{
    let alive=true
    api.get<Invoice[]>('/api/v1/invoices/me').then(r=>{if(alive)setInvoices(r.data)}).catch(()=>{})
    api.get<Patient>('/patients/me').then(r=>{if(alive)setData(r.data)}).catch(err=>{if(alive)setError(messageFromError(err))}).finally(()=>{if(alive)setLoading(false)})
    return ()=>{alive=false}
  },[])
  if(loading) return <p>Loading profile...</p>
  if(!data) return <p className="error" role="alert">{error||'Patient profile not found'}</p>
  const fields: [keyof Patient,string][] = [['first_name','First name'],['last_name','Last name'],['phone','Phone'],['address','Address'],['emergency_contact','Emergency contact']]
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(!data)return
    setSaving(true);setError('');setSuccess('')
    try {const r=await api.patch<Patient>('/patients/me',Object.fromEntries(fields.map(([key])=>[key,data[key]])));setData(r.data);setSuccess('Profile saved.')}
    catch(err){setError(messageFromError(err))}
    finally{setSaving(false)}
  }
  return <div className="panel"><div className="page-heading"><h1>My Profile</h1><p>Review and update your own contact information.</p></div>
    <div className="subtle-line">Email: {data.email} · Patient ID: {data.id}</div>
    <form className="form-grid" onSubmit={save}>{fields.map(([key,label])=><label key={key}>{label}<input value={(data[key] as string|null)??''} onChange={e=>setData(prev=>prev?{...prev,[key]:e.target.value}:null)} required={key==='first_name'||key==='last_name'}/></label>)}
      {error&&<p className="error span-all" role="alert">{error}</p>}{success&&<p className="success span-all" role="status">{success}</p>}
      <button className="primary span-all" disabled={saving}>{saving?'Saving...':'Save changes'}</button></form>
    <section className="panel" style={{marginTop:18,padding:18}}>
      <h2 className="section-heading">My invoices & outstanding balance</h2>
      <p><strong>Outstanding:</strong> {invoices.filter(i => i.status !== 'cancelled').reduce((sum, i) => sum + Number(i.balance_due), 0).toFixed(2)} EGP</p>
      {invoices.length ? <div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead><tbody>
      {invoices.map(i => <tr key={i.id}><td>{i.invoice_number}</td><td>{i.issue_date}</td><td>{i.total} EGP</td><td>{i.amount_paid}</td><td>{i.balance_due}</td><td>{i.status}</td></tr>)}
      </tbody></table></div> : <p className="hint">No invoices recorded.</p>}
      <Link to="/patient/billing">See my billing history</Link>
    </section>

  </div>
}
