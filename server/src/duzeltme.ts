type Duzeltme = { type?: unknown; amount?: unknown; cariKod?: unknown }

const CARI_GEREKEN: Record<string, string> = {
  GELMEYEN_HAVALE_NAKIT: 'Gelmeyen havale için müşteri seçin',
  ACIK: 'Temsilci açığı için personel carisi seçin',
  FAZLA: 'Temsilci fazlası için personel carisi seçin',
}

/** Netsis'te bir cariye yazılacak düzeltmelerden carisi seçilmemiş olanların uyarıları. */
export function eksikCariler(duzeltmeler: string | Duzeltme[] | null | undefined): string[] {
  const liste: unknown = typeof duzeltmeler === 'string' ? JSON.parse(duzeltmeler) : duzeltmeler
  if (!Array.isArray(liste)) return []
  const out = new Set<string>()
  for (const d of liste as Duzeltme[]) {
    const mesaj = CARI_GEREKEN[String(d?.type ?? '').trim().toUpperCase()]
    if (mesaj && (Number(d.amount) || 0) !== 0 && !String(d.cariKod ?? '').trim()) out.add(mesaj)
  }
  return Array.from(out)
}
