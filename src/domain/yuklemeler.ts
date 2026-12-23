import type { ImportFileRow } from '../data/api'

/** Yüklemeleri gün ve depoya göre toplar; en yeni gün üstte. */
export function gunlereAyir(dosyalar: ImportFileRow[]) {
  const m = new Map<string, { tarih: string; depo: string; dosyalar: ImportFileRow[] }>()
  for (const f of dosyalar) {
    if (!(f.fileName ?? '').trim()) continue
    const tarih = (f.fileDate ?? '').trim()
    const depo = (f.depotCode ?? '').trim()
    const k = `${tarih}|${depo}`
    const g = m.get(k) ?? { tarih, depo, dosyalar: [] }
    g.dosyalar.push(f)
    m.set(k, g)
  }
  return Array.from(m.values()).sort((a, b) => b.tarih.localeCompare(a.tarih) || a.depo.localeCompare(b.depo))
}
