/** İptal E-Faturalar ekranının sunucu sözleşmesi. Tarihler YYYY-MM-DD, tutarlar TL. */
export type ManuelDurum = 'IADE_KESILDI' | 'GIB_IPTAL'
/**
 * bulundu null: alıcı yanıtı henüz sorulmadı, false: fatura e-Logo'da yok. yanit: 0 yok, 1 kabul, 2 red, 3 otomatik kabul, 4 iade edilmiş ya da temel fatura.
 * ulasmadi: GİB reddetti ya da alıcıya teslim edilemedi. iptal: e-Logo'da ayrıca iptal edilmiş; neden: 1 KEP, 2 noter, 3 GİB Portal
 */
export type ElogoKaydi = { bulundu: boolean | null; yanit: 0 | 1 | 2 | 3 | 4 | null; ulasmadi: boolean; durumAciklama: string; iptal: boolean; neden: 1 | 2 | 3 | null; aciklama: string; gun: string; zaman: string }
export type DurumKaydi = { kod: ManuelDurum; ekleyen: string; zaman: string }
export type IptalFatura = {
  /** Satış dosyasının günü */
  tarih: string
  depo: string
  pozisyon: string
  temsilci: string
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
  /** Elle eklenen durum; eklenmediyse null */
  durum: DurumKaydi | null
  /** Son e-Logo sorgusunun sonucu; sorgulanmadıysa null */
  elogo: ElogoKaydi | null
}
/** taninmayan: numarası bilinen serilere uymadığı için listeye alınmayan iptal fatura sayısı */
export type IptalListesi = { satirlar: IptalFatura[]; taninmayan: number }
export type DurumSuzgeci = ManuelDurum | 'BEKLIYOR' | 'TAMAMLANDI' | ''
export type IptalSuzgeci = { bas: string; bit: string; depo: string; durum: DurumSuzgeci }

const sorgu = (s: IptalSuzgeci) => new URLSearchParams({ bas: s.bas, bit: s.bit, depot: s.depo, durum: s.durum }).toString()

export async function iptalleriGetir(s: IptalSuzgeci): Promise<IptalListesi> {
  const r = await fetch(`/api/iptal-faturalar?${sorgu(s)}`)
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return (await r.json()) as IptalListesi
}

/** Seçilen günlerdeki iptal e-Faturaları e-Logo'ya sorar, sonucu saklar ve güncel listeyi döner. */
export async function elogodanSorgula(s: Omit<IptalSuzgeci, 'durum'>): Promise<IptalListesi> {
  const r = await fetch('/api/iptal-faturalar/elogo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bas: s.bas, bit: s.bit, depot: s.depo }),
  })
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return (await r.json()) as IptalListesi
}

/** Durum null ise eklenmiş durum kaldırılır. */
export async function iptalDurumuYaz(faturaNo: string, durum: ManuelDurum | null): Promise<DurumKaydi | null> {
  const r = await fetch('/api/iptal-faturalar/durum', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ faturaNo, durum }),
  })
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return ((await r.json()) as { durum: DurumKaydi | null }).durum
}

/** Excel dosyasını indirir; oturum başlığı gerektiği için bağlantı yerine fetch kullanılır. */
export async function iptalExceli(s: IptalSuzgeci): Promise<{ ad: string; veri: Blob }> {
  const r = await fetch(`/api/iptal-faturalar/excel?${sorgu(s)}`)
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`)
  return { ad: `iptal-e-faturalar_${s.bas}_${s.bit}.xlsx`, veri: await r.blob() }
}
