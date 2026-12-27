import { Link } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import Icon, { type IconName } from '../components/Icon'

type ActionCard = { title: string; description: string; href: string; icon: IconName; tone: string; label: string }

export default function Dashboard() {
  const { user } = useAuth()
  const role = user?.role
  const root = role === 'admin' ? '/admin' : role === 'clinical_staff' ? '/staff' : '/patient'
  const isPatient = role === 'patient'
  const isAdmin = role === 'admin'

  const doctor = user?.staff_type === 'dentist'
  const radiologist = user?.staff_type === 'radiologist'
  const office = user?.staff_type === 'assistant' || user?.staff_type === 'receptionist'
  const cards: ActionCard[] = isPatient ? [
    { title:'My appointments',description:'Review and manage upcoming visits.',href:'/appointments',icon:'calendar',tone:'teal',label:'Visits' },
    { title:'My medical record',description:'Your clinical history and care plan.',href:'/history',icon:'clipboard',tone:'blue',label:'Health records' },
    { title:'My bills',description:'View paid invoices and outstanding balances.',href:'/billing',icon:'credit-card',tone:'orange',label:'Finances' },
  ] : radiologist ? [
    { title:'Radiology worklist',description:'View assigned exam requests, patient details and upload results.',href:'/radiology',icon:'scan',tone:'teal',label:'Exams' },
    { title:'Imaging history',description:'Review the patient’s previous scans by date.',href:'/imaging',icon:'file',tone:'blue',label:'Images' },
  ] : doctor ? [
    { title:'My appointments',description:'Only patients with appointments assigned to your account.',href:'/appointments',icon:'calendar',tone:'teal',label:'Schedule' },
    { title:'My patients',description:'Clinical charts, plans and prescriptions.',href:'/history',icon:'clipboard',tone:'blue',label:'Medical records' },
    { title:'DICOM & CDSS',description:'Review prior scans and clinician-reviewed AI findings.',href:'/imaging',icon:'scan',tone:'violet',label:'Imaging' },
    { title:'Order an X-ray',description:'Send an examination request to the radiology worklist.',href:'/radiology',icon:'file',tone:'orange',label:'Orders' },
  ] : office ? [
    { title:'Clinic appointments',description:'Book, cancel and reschedule visits.',href:'/appointments',icon:'calendar',tone:'teal',label:'Schedule' },
    { title:'Register patient',description:'Create patient account and contact record.',href:'/patients/new',icon:'user-plus',tone:'blue',label:'Registration' },
    { title:'Billing & payments',description:'Collect confirmed payments against completed services.',href:'/billing',icon:'credit-card',tone:'orange',label:'Cashier' },
    { title:'HL7 scheduling',description:'Exchange SIU appointment messages.',href:'/hl7-appointments',icon:'activity',tone:'violet',label:'Interoperability' },
  ] : [
    { title:'Appointments',description:'Clinic-wide bookings and doctor schedules.',href:'/appointments',icon:'calendar',tone:'teal',label:'Schedule' },
    { title:'Patients',description:'Manage patient accounts and clinical records.',href:'/patients',icon:'users',tone:'blue',label:'Directory' },
    { title:'Radiology orders',description:'Monitor requests and their results.',href:'/radiology',icon:'scan',tone:'violet',label:'Imaging' },
    { title:'Billing',description:'Invoices and patient payments.',href:'/billing',icon:'credit-card',tone:'orange',label:'Financials' },
    { title:'Clinic setup',description:'Doctor schedules, services and chairs.',href:'/catalog',icon:'settings',tone:'blue',label:'Admin' },
  ]

  const heading = isPatient ? 'Your care, all in one place.' : isAdmin ? 'Your clinic, clearly organized.' : 'A smoother day starts here.'
  const greeting = isPatient ? 'PATIENT PORTAL' : isAdmin ? 'ADMIN DASHBOARD' : 'STAFF WORKSPACE'
  const supporting = isPatient
    ? 'Find appointments, review your records, and keep your information up to date in your secure patient portal.'
    : 'Everything you need to coordinate appointments, support patients, and keep your clinic moving.'
  const primaryAction = isPatient ? 'Book an appointment' : 'View appointments'

  return <div className="dashboard-page">
    <section className="dashboard-hero">
      <div className="hero-copy">
        <div className="hero-kicker"><span className="hero-kicker-dot"/>{greeting}</div>
        <h1>{heading}</h1>
        <p>{supporting}</p>
        <div className="hero-actions">
          <Link className="hero-button" to={`${root}/appointments`}>{primaryAction}<Icon name="arrow-right" size={18}/></Link>
          {isAdmin && <Link className="hero-quiet-link" to="/admin/catalog">Manage clinic settings <Icon name="arrow-up-right" size={16}/></Link>}
          {isPatient && <Link className="hero-quiet-link" to="/patient/profile">View my profile <Icon name="arrow-up-right" size={16}/></Link>}
        </div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <div className="hero-orbit hero-orbit-outer"/><div className="hero-orbit hero-orbit-inner"/>
        <div className="hero-art-disc"><Icon name="tooth" size={70}/></div>
        <div className="hero-float hero-float-one"><Icon name="heart" size={18}/></div>
        <div className="hero-float hero-float-two"><Icon name="sparkles" size={18}/></div>
      </div>
    </section>

    <div className="workspace-strip" aria-label="Workspace information">
      <div><div className="strip-icon"><Icon name="shield" size={18}/></div><span><strong>Role-based access</strong><small>Your account has dedicated permissions</small></span></div>
      <div><div className="strip-icon"><Icon name="clock" size={18}/></div><span><strong>Weekly availability</strong><small>Doctor schedules in Cairo time</small></span></div>
      <div><div className="strip-icon"><Icon name="heart" size={18}/></div><span><strong>Connected care</strong><small>Patient-focused clinical workspace</small></span></div>
    </div>

    <div className="section-title-row"><div><span className="eyebrow">EXPLORE YOUR WORKSPACE</span><h2>Quick access</h2><p>Choose where you want to go next.</p></div><span className="section-count">{cards.length} sections</span></div>
    <div className="card-grid dashboard-card-grid">
      {cards.map((card) => <Link key={card.href} to={root + card.href} className="feature-card">
        <div className="feature-top"><span className={`feature-icon tone-${card.tone}`}><Icon name={card.icon} size={24}/></span><Icon name="arrow-up-right" size={18} className="feature-external"/></div>
        <small>{card.label}</small><h3>{card.title}</h3><p>{card.description}</p>
        <span className="feature-cta">Open workspace <Icon name="arrow-right" size={16}/></span>
      </Link>)}
    </div>
    <div className="dashboard-bottom"><div><Icon name="shield" size={20}/><span><strong>Secure by design</strong><small>Access to clinical information is controlled by your account role.</small></span></div><Icon name="tooth" size={33} className="dashboard-bottom-mark"/></div>
  </div>
}
