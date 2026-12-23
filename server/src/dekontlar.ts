/** Pozisyonun bankaya yatırdığı tutarlar; temsilci parayı birden çok kez ya da birden çok bankaya yatırmış olabilir. */
export type Dekont = { banka: string; tutar: number; dekontNo: string; tarih: string; aciklama: string }

const metin = (x: unknown, n: number) => String(x ?? '').trim().slice(0, n)
const iso = (x: unknown) => {
  const d = x instanceof Date ? x : new Date(metin(x, 40))
  return x && !Number.isNaN(d.getTime()) ? d.toISOString() : ''
}
const coz = (x: unknown): Dekont => {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  return { banka: metin(o.banka, 64), tutar: Math.round((Number(o.tutar) || 0) * 100) / 100, dekontNo: metin(o.dekontNo, 64), tarih: iso(o.tarih), aciklama: metin(o.aciklama, 512) }
}

/** Veritabanı satırındaki dekontlar; eski kayıtlarda tek dekont ayrı kolonlardadır. */
export function dekontlariOku(s: Record<string, unknown>): Dekont[] {
  if (s.DekontlarJson) {
    try {
      const l: unknown = JSON.parse(String(s.DekontlarJson))
      if (Array.isArray(l)) return l.map(coz)
    } catch {
      /* bozuksa eski kolonlara bakılır */
    }
  }
  const tek = coz({ banka: s.BankName, tutar: s.BankDepositAmount, dekontNo: s.DekontNo, tarih: s.BankReceiptDateTime, aciklama: s.BankExplanation })
  return tek.tutar > 0 ? [tek] : []
}

/** Ekrandan gelen dekontlar ve bunların özet kolonları. Hatalıysa kullanıcıya gösterilecek metni döner. */
export function dekontlariHazirla(govde: Record<string, unknown>): { hata: string } | { liste: Dekont[]; banka: string | null; toplam: number | null; dekontNo: string | null; aciklama: string | null; tarih: Date | null } {
  const liste = Array.isArray(govde.dekontlar)
    ? govde.dekontlar.map(coz)
    : dekontlariOku({ BankName: govde.bankName, BankDepositAmount: govde.bankDepositAmount, DekontNo: govde.dekontNo, BankReceiptDateTime: govde.bankReceiptDateTime, BankExplanation: govde.bankExplanation })
  if (liste.length > 50) return { hata: 'Bir pozisyona en çok 50 dekont eklenebilir' }
  const gorulen = new Set<string>()
  for (const d of liste) {
    if (!d.banka) return { hata: 'Her dekont için banka seçin' }
    if (d.tutar <= 0) return { hata: 'Her dekont için yatan tutarı girin' }
    const k = `${d.banka}|${d.dekontNo}`
    if (d.dekontNo && gorulen.has(k)) return { hata: `${d.dekontNo} numaralı dekont iki kez eklenmiş` }
    gorulen.add(k)
  }
  if (liste.length === 0) return { liste, banka: null, toplam: null, dekontNo: null, aciklama: null, tarih: null }
  const digerleri = liste.length > 1 ? ` (+${liste.length - 1})` : ''
  return {
    liste,
    banka: Array.from(new Set(liste.map((d) => d.banka))).join(' + ').slice(0, 64),
    toplam: Math.round(liste.reduce((t, d) => t + d.tutar, 0) * 100) / 100,
    dekontNo: liste[0].dekontNo ? liste[0].dekontNo.slice(0, 64 - digerleri.length) + digerleri : null,
    aciklama: liste[0].aciklama || null,
    tarih: liste[0].tarih ? new Date(liste[0].tarih) : null,
  }
}
