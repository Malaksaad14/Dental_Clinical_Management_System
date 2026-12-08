export interface Study {
  id: number
  patient_id: number
  region: string
  modality: string | null
  original_filename: string
  width: number
  height: number
  created_at: string
  is_series: boolean
}
