import { useState } from 'react'
import ImageViewer from './ImageViewer'
import type { Study } from './studyTypes'
import type { ViewState } from './viewMath'

interface Props {
  studies: Study[]
  canAnnotate: boolean
  onSnapshotSaved?: () => void
}

const label = (s: Study) =>
  `#${s.id} ${s.region.toUpperCase()}${s.modality ? ` (${s.modality})` : ''} · ${new Date(s.created_at).toLocaleDateString()}`

export default function CompareView({ studies, canAnnotate, onSnapshotSaved }: Props) {
  const [leftId, setLeftId] = useState<number>(studies[1]?.id ?? studies[0]?.id)
  const [rightId, setRightId] = useState<number>(studies[0]?.id)
  const [sync, setSync] = useState(true)
  const [shared, setShared] = useState<ViewState | null>(null)

  function onChange(v: ViewState) {
    if (sync) setShared(v)
  }

  const pane = (value: number, setValue: (id: number) => void, title: string) => (
    <div style={{ minWidth: 0 }}>
      <label style={{ fontSize: 13, fontWeight: 600 }}>{title}{' '}
        <select value={value} onChange={(e) => setValue(Number(e.target.value))}>
          {studies.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}
        </select>
      </label>
      <ImageViewer key={value} studyId={value} canAnnotate={canAnnotate} enableVoice={canAnnotate} height={480}
        externalView={sync ? shared : null} onViewChange={onChange} onSnapshotSaved={onSnapshotSaved} />
    </div>
  )

  return <div>
    <p style={{ fontSize: 13 }}>
      Compare two studies side by side, for example an earlier and a later X-ray, or CT against MRI.
      Multi-slice series show their middle slice here; open them on their own for MPR and 3D.
    </p>
    <label style={{ fontSize: 13 }}>
      <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} /> Link zoom, pan and rotation
    </label>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 16, marginTop: 8 }}>
      {pane(leftId, setLeftId, 'Left')}
      {pane(rightId, setRightId, 'Right')}
    </div>
  </div>
}
