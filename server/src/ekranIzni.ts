/** Yönetim ekranında kullanıcıya açılıp kapatılan ekranlar. Netsis ve Yönetim kendi uçlarında denetlenir. */
export type EkranIzinleri = {
  canMain: boolean
  canMutabakat: boolean
  canBayiHavaleMatch: boolean
  canPositionRepresentative: boolean
  canNetsisAktarim: boolean
}
type Ekran = keyof EkranIzinleri

const HESAP: Ekran[] = ['canMain', 'canMutabakat']
const MUTABAKAT: Ekran[] = ['canMutabakat']
const BAYI: Ekran[] = ['canMutabakat', 'canBayiHavaleMatch']
const HERHANGI: Ekran[] = [
  'canMain',
  'canMutabakat',
  'canBayiHavaleMatch',
  'canPositionRepresentative',
  'canNetsisAktarim',
]

/**
 * Hangi uç hangi ekrandan kullanılıyor; ekranlardan biri açıksa uç da açıktır.
 * 'acik': girişte her ekranın kullandığı uç. 'kendi': yetkisini rolüyle kendisi denetler.
 * Listede olmayan uç kapalıdır; yeni eklenen uç unutulursa açık kalmaz.
 */
const KURALLAR: Array<[yontem: string, yol: RegExp, izin: Ekran[] | 'acik' | 'kendi']> = [
  ['POST', /^\/ui-events$/, 'acik'],
  ['GET', /^\/(?:import-files|settings\/mutabakat|position-representatives|baglantilar)$/, 'acik'],
  ['*', /^\/(?:users|admin|netsis|nakit)(?:\/|$)/, 'kendi'],
  ['PUT', /^\/settings\//, 'kendi'],
  ['POST', /^\/settings\/cash-devices\/test$/, 'kendi'],

  ['POST', /^\/import$/, ['canMain']],
  ['GET', /^\/import\/jobs\//, ['canMain']],
  ['GET', /^\/positions$/, HERHANGI],
  ['GET', /^\/(?:positions\/[^/]+|mutabakat)$/, ['canMain', 'canMutabakat', 'canBayiHavaleMatch']],
  ['POST', /^\/allocations\//, HESAP],

  ['POST', /^\/mutabakat(?:\/|$)/, MUTABAKAT],
  ['GET', /^\/(?:mutabakat-archive|cash-counts|reports|iptal-faturalar|fatura-kontrol)(?:\/|$)/, MUTABAKAT],
  ['POST', /^\/(?:iptal-faturalar|fatura-kontrol)\//, MUTABAKAT],
  ['GET', /^\/(?:settings\/cash-devices|edits)$/, MUTABAKAT],

  ['GET', /^\/manim\//, BAYI],
  ['POST', /^\/(?:bayi-live-balances|cari-balances|isms-balances|cari-day-credits|cari-credit-window)$/, BAYI],
  ['GET', /^\/cari-ara$/, ['canMutabakat', 'canPositionRepresentative']],
  ['*', /^\/position-representatives(?:\/|$)/, ['canPositionRepresentative']],
]

/** Kullanıcının ekran izinleri bu isteğe yetiyor mu? Yetiyorsa boş, değilse gösterilecek metin döner. */
export function ekranEngeli(izinler: EkranIzinleri, yontem: string, yol: string): string {
  const y = yol.toLowerCase().replace(/\/+$/, '')
  // Express, HEAD isteğini GET ucuna gönderir.
  const m = yontem === 'HEAD' ? 'GET' : yontem
  const izin = KURALLAR.find(([k, re]) => (k === '*' || k === m) && re.test(y))?.[2]
  if (izin === 'acik' || izin === 'kendi') return ''
  return izin?.some((x) => izinler[x]) ? '' : 'Bu ekran size kapalı. Yöneticinizden izin isteyin.'
}
