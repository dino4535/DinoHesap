/** İptal Faturalar ekranının sunucu sözleşmesi. Tarihler YYYY-MM-DD, tutarlar TL. */
export type IptalTuru = 'E_FATURA' | 'E_ARSIV' | 'BELIRSIZ'
export type IptalFatura = {
  /** Satış dosyasının günü */
  tarih: string
  depo: string
  pozisyon: string
  temsilci: string
  tur: IptalTuru
  /** 16 karakterlik resmî fatura numarası */
  faturaNo: string
  /** Satış dosyasındaki kod */
  kod: string
  /** Faturanın kesildiği an, sunucudaki gibi: YYYY-MM-DDTHH:mm:ss */
  kesim: string
  cariKod: string
  unvan: string
  vergiNo: string
  /** HHSATIS, VADELISATIS… */
  satisTuru: string
  kdv: number
  /** Ödenecek tutar (dosyadaki NETAMOUNT, KDV dahil) */
  toplam: number
}
export type IptalSuzgeci = { bas: string; bit: string; depo: string; tur: IptalTuru | '' }

const sorgu = (s: IptalSuzgeci) => new URLSearchParams({ bas: s.bas, bit: s.bit, depot: s.depo, tur: s.tur }).toString()

export async function iptalleriGetir(s: IptalSuzgeci): Promise<IptalFatura[]> {
  const r = await fetch(`/api/iptal-faturalar?${sorgu(s)}`)
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return ((await r.json()) as { satirlar: IptalFatura[] }).satirlar
}

/** Excel dosyasını indirir; oturum başlığı gerektiği için bağlantı yerine fetch kullanılır. */
export async function iptalExceli(s: IptalSuzgeci): Promise<{ ad: string; veri: Blob }> {
  const r = await fetch(`/api/iptal-faturalar/excel?${sorgu(s)}`)
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return { ad: `iptal-faturalar_${s.bas}_${s.bit}.xlsx`, veri: await r.blob() }
}
