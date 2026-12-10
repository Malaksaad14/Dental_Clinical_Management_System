import { api } from '../api/client'

export type Hl7AckCode = 'AA' | 'AE' | 'AR'
export type Hl7StatusLabel = 'accepted' | 'error' | 'rejected'

export interface Hl7CommunicationResponse {
  status: Hl7StatusLabel
  ack_code: Hl7AckCode
  message_type: string
  control_id: string
  workflow: string
  summary: string
  ack: string
  parsed_data: Record<string, unknown> | null
  error: string | null
}

export interface Hl7ExamplesResponse {
  endpoint: string
  method: string
  version: string
  supported_types: string[]
  appointment_sample_unavailable?: string
  examples: {
    patient_oru_r01?: string
    appointment_siu_s12?: string
    invalid_structure: string
    unsupported_type: string
  }
}

/**
 * Shared client helper for sending HL7 v2.5.1 messages (ORU^R01, SIU^S12-S15)
 * through the DentaCare HL7 Communication Service and receiving the ACK response.
 */
export async function sendHl7Message(
  message: string,
  expectedPatientId?: number,
): Promise<Hl7CommunicationResponse> {
  const payload = expectedPatientId !== undefined
    ? { message, expected_patient_id: expectedPatientId }
    : { message }
  const { data } = await api.post<Hl7CommunicationResponse>('/hl7/communication/send', payload)
  return data
}

export async function fetchHl7Examples(): Promise<Hl7ExamplesResponse> {
  const { data } = await api.get<Hl7ExamplesResponse>('/hl7/communication/examples')
  return data
}
