# DICOM Viewer, annotations and 3D (Raghad's module)

## What it does
| Feature | Where | Notes |
| --- | --- | --- |
| Zoom, pan, rotate, flip, invert | `ImageViewer.tsx` | Wheel = zoom at cursor; tools in the toolbar |
| Interactive window / level | `ImageViewer.tsx` | Drag with the Window/Level tool, sliders, presets (Auto, Full range, Bone, Soft tissue, Lung for CT) |
| Sharpen, smooth, noise reduction | `imageFilters.ts` | Unsharp mask, Gaussian blur, 3x3 median. Run in the browser, original data is never changed |
| Measurements | `ImageViewer.tsx`, `viewMath.ts` | Length, rectangle and ellipse (area). In mm when the DICOM has PixelSpacing, otherwise pixels |
| Annotations and notes | `ImageViewer.tsx` | Arrow, text label, study notes. Saved to the database, clinicians only |
| Save annotated image to the patient record | `ImageViewer.tsx` + `/imaging/.../snapshots` | Exports the current view (with annotations and CDSS boxes) as PNG |
| Comparison mode | `CompareView.tsx` | Two studies of the same patient side by side, optional linked zoom/pan/rotation (e.g. CT vs MRI, old vs new) |
| MPR (axial, sagittal, coronal) | `VolumeViewer.tsx` | Linked crosshair, per-plane sliders, window controls. Needs a multi-slice series |
| 3D volume rendering | `VolumeViewer.tsx`, `volumeTools.ts` | CPU ray casting: shaded surface or maximum intensity, adjustable threshold, drag to rotate |

## Data flow
1. Single image: `POST /api/v1/imaging/studies` (unchanged). The viewer reads raw 16-bit pixels from `GET .../pixels` and `GET .../pixels/meta`.
2. CT/CBCT series: select all slices and upload with `POST /api/v1/imaging/series`. Slices are sorted by position, stacked and stored as one raw `uint16` volume (limited to 256 x 256 x 256 voxels). The viewer loads it from `GET .../volume` and `GET .../volume/meta`.

## New endpoints (all under /api/v1)
- `POST /imaging/series`, `GET /imaging/studies/{id}/pixels`, `.../pixels/meta`, `.../volume`, `.../volume/meta`
- `GET|POST /imaging/studies/{id}/annotations`, `DELETE /imaging/annotations/{id}`
- `POST /imaging/studies/{id}/snapshots`, `GET /imaging/patients/{id}/snapshots`, `GET /imaging/snapshots/{id}/image`

## New tables (migration `d4a9e17c3b52`)
`imaging_volumes` (one row per series), `imaging_annotations` (kind, geometry JSON, text), `imaging_snapshots` (saved annotated PNGs).

## Permissions
- Patients: can open their own studies and use view tools (zoom, pan, window/level, filters, MPR, 3D). They cannot see annotations, notes or snapshots.
- Clinical staff (not receptionists) and admins: can upload, annotate, save snapshots.

## Limitations to state in the report
- MPR and volume rendering only apply to CT/CBCT series. A 2D panoramic X-ray is a single image.
- The stored volume is downsampled to at most 256 voxels per axis; the 3D view uses at most 112.
- 3D rendering is a simple CPU ray caster, intended for orientation, not for diagnosis.
- The viewer is decision support. Measurements are only as accurate as the DICOM PixelSpacing.
- Filters are display-only; they do not modify the stored image.
