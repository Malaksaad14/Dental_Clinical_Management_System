import { api } from '../api/client'

export type SiuTrigger = 'S12' | 'S13' | 'S14' | 'S15'

export interface AppointmentExport {
  message: string
  control_id: string
  message_type: string
}

export interface AppointmentSamples {
  ready: boolean
  note?: string
  reason?: string
  patient_id?: number
  dentist_id?: number
  service_code?: string
  examples: Record<string, string>
}

/** Export an EMR appointment as an HL7 v2.5.1 SIU message (default trigger: S12, or S15 if cancelled). */
export async function exportAppointmentMessage(appointmentId: number, trigger?: SiuTrigger): Promise<AppointmentExport> {
  const { data } = await api.get<AppointmentExport>(`/hl7/appointments/${appointmentId}/export`, {
    params: trigger ? { trigger } : undefined,
  })
  return data
}

/** Valid and invalid SIU samples built from real EMR data (patient, dentist, service, free slot). */
export async function fetchAppointmentSamples(patientId?: number, signal?: AbortSignal): Promise<AppointmentSamples> {
  const { data } = await api.get<AppointmentSamples>('/hl7/appointments/samples', {
    params: patientId ? { patient_id: patientId } : undefined,
    signal,
  })
  return data
}

// Sending/receiving goes through the shared Communication Service helper:
//   import { sendHl7Message } from './hl7Communication'
