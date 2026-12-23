// Bayi (cari) anlık bakiyesi.
//
// Netsis resmi muhasebedir; satış (ISMS / DIST2K dosyası) ve banka (Manim) hareketleri Netsis'e
// gecikmeli işlenir. Anlık bakiye bu yüzden:
//
//   Netsis kesin bakiye (şu ana kadarki tüm borç − alacak)
//   + Netsis'e henüz işlenmemiş faturaların havale + vadeli kısmı
//   − Netsis'e henüz işlenmemiş vadeli nakit tahsilatlar
//   − Manim'e gelmiş ama Netsis'e aktarılmamış havaleler
//
// "İşlenmiş mi" sorusu tarihle değil, belge numarası / cari + gün + tutar eşleşmesiyle cevaplanır;
// böylece hiçbir hareket iki kez sayılmaz.

/**
 * Satış dosyasındaki e-fatura numarasını Netsis'in sakladığı biçime çevirir.
 * Netsis 16 karakterlik numarayı (D362026000011306) yıldan sonraki ilk sıfırı atarak 15 karaktere indirir
 * (D36202600011306).
 */
export function netsisBelgeNo(legalNumber?: string): string {
  const s = String(legalNumber ?? '').trim().toUpperCase()
  if (s.length === 16) return s.slice(0, 7) + s.slice(8)
  return s
}

export interface BayiBalanceInputs {
  /** Netsis kesin bakiye (borç − alacak, tüm zamanlar). */
  netsisKesin: number
  /** Netsis'te bulunamayan faturaların havale + vadeli toplamı. */
  bekleyenFatura: number
  /** Netsis'te bulunamayan vadeli nakit tahsilatların toplamı. */
  bekleyenTahsilat: number
  /** Manim'de olup Netsis'e aktarılmamış gelen havaleler. */
  aktarilmamisHavale: number
  /**
   * Gün sonu modunda: o günden sonra gelen ve o gün söz verilen havaleyi (havaleli fatura + vadeli
   * tahsilat havalesi) karşılayan tutar.
   */
  sonradanGelenHavale?: number
}

export interface BayiBalanceBreakdown extends BayiBalanceInputs {
  anlik: number
}

export function computeBayiLiveBalance(x: BayiBalanceInputs): BayiBalanceBreakdown {
  const n = (v: number) => Number(v) || 0
  const anlik =
    n(x.netsisKesin) + n(x.bekleyenFatura) - n(x.bekleyenTahsilat) - n(x.aktarilmamisHavale) - n(x.sonradanGelenHavale ?? 0)
  return {
    netsisKesin: n(x.netsisKesin),
    bekleyenFatura: n(x.bekleyenFatura),
    bekleyenTahsilat: n(x.bekleyenTahsilat),
    aktarilmamisHavale: n(x.aktarilmamisHavale),
    sonradanGelenHavale: n(x.sonradanGelenHavale ?? 0),
    anlik: Math.round(anlik * 100) / 100,
  }
}

/** Bir tahsilatın Netsis'teki alacak satırıyla eşleşme anahtarı: cari | gün | tutar. */
export function collectionMatchKey(cari: string, day: string, amount: number): string {
  return `${String(cari ?? '').trim().toUpperCase()}|${String(day ?? '').slice(0, 10)}|${(Number(amount) || 0).toFixed(2)}`
}

// ---------------------------------------------------------------------------
// Grup mahsubu: aynı depoda aynı vergi numarasına sahip cariler tek bayi sayılır.
// Bir caride fazla ödeme (alacak bakiye) varsa, bu fazla grubun diğer carilerindeki
// en eski borçtan başlayarak kapatılır (FIFO).
// ---------------------------------------------------------------------------

export interface OpenDebtItem {
  /** Borcun tarihi (YYYY-MM-DD). */
  day: string
  amount: number
}

export interface GroupMember {
  code: string
  /** Mahsuptan önceki bakiye (pozitif: borç, negatif: fazla ödeme). */
  balance: number
  /** Borç kalemleri; sıra önemsiz. */
  debtItems: OpenDebtItem[]
}

export interface GroupMemberResult {
  code: string
  before: number
  after: number
  /** after − before: borçlularda negatif (kapatılan), fazla ödeyenlerde pozitif (kullanılan fazla). */
  mahsup: number
}

const UNKNOWN_DAY = '0000-00-00'
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Bakiyeyi oluşturan açık borç kalemlerini bulur: carinin kendi tahsilatları en eski borçları zaten
 * kapattığı için açık kalanlar en yeni borçlardır. Kalemler bakiyeyi karşılamazsa kalan kısım tarihi
 * bilinmeyen (en eski sayılan) bir kalem olarak eklenir.
 */
export function openDebtItems(balance: number, items: OpenDebtItem[]): OpenDebtItem[] {
  let remaining = round2(Number(balance) || 0)
  if (remaining <= 0) return []
  const newestFirst = [...items].filter((x) => (Number(x.amount) || 0) > 0).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))
  const out: OpenDebtItem[] = []
  for (const it of newestFirst) {
    if (remaining <= 0) break
    const take = Math.min(remaining, Number(it.amount) || 0)
    out.push({ day: it.day, amount: round2(take) })
    remaining = round2(remaining - take)
  }
  if (remaining > 0) out.push({ day: UNKNOWN_DAY, amount: remaining })
  return out
}

export function allocateGroupCredit(members: GroupMember[]): Record<string, GroupMemberResult> {
  const result: Record<string, GroupMemberResult> = {}
  for (const m of members) result[m.code] = { code: m.code, before: round2(m.balance), after: round2(m.balance), mahsup: 0 }

  const creditors = members.filter((m) => m.balance < 0)
  const pool = round2(creditors.reduce((s, m) => s - m.balance, 0))
  if (pool <= 0) return result

  const queue = members
    .filter((m) => m.balance > 0)
    .flatMap((m) => openDebtItems(m.balance, m.debtItems).map((it) => ({ ...it, code: m.code })))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0))

  let left = pool
  for (const it of queue) {
    if (left <= 0) break
    const take = round2(Math.min(left, it.amount))
    result[it.code].after = round2(result[it.code].after - take)
    left = round2(left - take)
  }
  const used = round2(pool - left)

  // Kullanılan fazla, fazla ödeyen carilerden fazlalıkları oranında düşülür.
  let distributed = 0
  creditors.forEach((m, idx) => {
    const share = idx === creditors.length - 1 ? round2(used - distributed) : round2((used * -m.balance) / pool)
    distributed = round2(distributed + share)
    result[m.code].after = round2(result[m.code].after + share)
  })

  for (const r of Object.values(result)) r.mahsup = round2(r.after - r.before)
  return result
}

/** Gün sonundan sonra gelen havalelerden, o gün söz verilen havale tutarı kadarı dikkate alınır. */
export function cappedLateTransfer(arrivedAfter: number, promised: number): number {
  const a = Math.max(0, Number(arrivedAfter) || 0)
  const p = Math.max(0, Number(promised) || 0)
  return round2(Math.min(a, p))
}

/**
 * Vade bazlı grup FIFO (ISMS kuralı): grubun tüm ödemeleri, grubun tüm borç kalemlerini — ödeyen
 * carinin kendi faturaları dahil — vadesi en eskiden başlayarak kapatır. Sonuçta grubun toplam
 * bakiyesi, vadesi en yeni borç kalemlerinde açık kalır; her cari kendi açık kalemlerinin toplamı
 * kadar borçlu görünür. Toplam bakiye negatifse (fazla ödeme) bütün borçlar kapanır ve fazla,
 * fazla ödeyen carilerde fazlalıkları oranında kalır.
 *
 * `debtItems` içindeki `day` vade tarihidir.
 */
export function allocateGroupFifoByDue(members: GroupMember[]): Record<string, GroupMemberResult> {
  const result: Record<string, GroupMemberResult> = {}
  for (const m of members) result[m.code] = { code: m.code, before: round2(m.balance), after: 0, mahsup: 0 }
  const total = round2(members.reduce((s, m) => s + (Number(m.balance) || 0), 0))

  if (total <= 0) {
    // Tüm borçlar kapanır; fazla, fazla ödeyenlerde fazlalıkları oranında kalır.
    const creditors = members.filter((m) => m.balance < 0)
    const pool = creditors.reduce((s, m) => s - m.balance, 0)
    let distributed = 0
    creditors.forEach((m, idx) => {
      const share = idx === creditors.length - 1 ? round2(total - distributed) : round2((total * -m.balance) / pool)
      distributed = round2(distributed + share)
      result[m.code].after = share
    })
  } else {
    // Vadesi en yeni kalemlerden geriye doğru, toplam bakiye kadar kalem açık kalır.
    const items = members
      .flatMap((m) => m.debtItems.filter((x) => (Number(x.amount) || 0) > 0).map((x) => ({ ...x, code: m.code })))
      .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.code < b.code ? 1 : a.code > b.code ? -1 : 0))
    let remaining = total
    for (const it of items) {
      if (remaining <= 0) break
      const take = round2(Math.min(remaining, Number(it.amount) || 0))
      result[it.code].after = round2(result[it.code].after + take)
      remaining = round2(remaining - take)
    }
    if (remaining > 0) {
      // Kalem geçmişi yetmezse kalan, her carinin kendi kalemleriyle açıklanamayan bakiyesi oranında paylaştırılır.
      const unexplained = members.map((m) => ({
        code: m.code,
        u: Math.max(0, m.balance - m.debtItems.reduce((s, x) => s + Math.max(0, Number(x.amount) || 0), 0)),
      }))
      const totalU = unexplained.reduce((s, x) => s + x.u, 0)
      const weights = totalU > 0 ? unexplained : members.map((m) => ({ code: m.code, u: Math.max(0, m.balance) }))
      const totalW = weights.reduce((s, x) => s + x.u, 0) || 1
      let given = 0
      const withWeight = weights.filter((x) => x.u > 0)
      withWeight.forEach((x, idx) => {
        const share = idx === withWeight.length - 1 ? round2(remaining - given) : round2((remaining * x.u) / totalW)
        given = round2(given + share)
        result[x.code].after = round2(result[x.code].after + share)
      })
    }
  }

  for (const r of Object.values(result)) r.mahsup = round2(r.after - r.before)
  return result
}
