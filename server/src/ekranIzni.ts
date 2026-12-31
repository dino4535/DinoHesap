/** Yönetim ekranında kullanıcıya açılıp kapatılan ekranlar; menüdeki her ekranın ayrı izni vardır. Yönetim yalnızca Admin rolüyle gelir. */
export const EKRAN_IZINLERI = [
  'canMain',
  'canMutabakat',
  'canGunSonu',
  'canFaturaKontrol',
  'canFaturaEslestirme',
  'canIptal',
  'canNakit',
  'canBayiHavaleMatch',
  'canPositionRepresentative',
  'canNetsisAktarim',
] as const
type Ekran = (typeof EKRAN_IZINLERI)[number]
export type EkranIzinleri = Record<Ekran, boolean>
export type EkranIzniVeYonetim = EkranIzinleri & { canUserAdmin: boolean }

/** dbo.UserScreenPermissions sütunu: canMain → CanMain */
export const izinSutunu = (x: string) => x[0].toUpperCase() + x.slice(1)

/**
 * Kayıttaki ya da istekteki izinler; belirtilmeyen (null) izin role göre dolar.
 * Gün Sonu, Fatura Kontrol ve İptal eskiden Mutabakat izniyle açılırdı: kendi izni belirtilmemişse yine ona uyar.
 * Aynı kural src/domain/roller.ts içindedir. Temsilcinin ekranları sabittir.
 */
export function izinleriCoz(rol: string, kayit?: unknown): EkranIzniVeYonetim {
  const k = (rol !== 'TEMSILCI' && kayit && typeof kayit === 'object' ? kayit : {}) as Record<string, unknown>
  const al = (ad: Ekran, yoksa: boolean) => (typeof k[ad] === 'boolean' ? k[ad] : yoksa)
  const kendiHesabi = rol === 'TEMSILCI'
  const muhasebe = rol === 'ADMIN' || rol === 'PLAN_MUHASEBE'
  const canMutabakat = al('canMutabakat', true)
  const rapor = canMutabakat && !kendiHesabi
  return {
    canMain: al('canMain', true),
    canMutabakat,
    canGunSonu: al('canGunSonu', rapor),
    canFaturaKontrol: al('canFaturaKontrol', rapor),
    canFaturaEslestirme: al('canFaturaEslestirme', muhasebe),
    canIptal: al('canIptal', rapor),
    canNakit: al('canNakit', muhasebe),
    canBayiHavaleMatch: al('canBayiHavaleMatch', !kendiHesabi),
    canPositionRepresentative: al('canPositionRepresentative', !kendiHesabi),
    canNetsisAktarim: al('canNetsisAktarim', muhasebe),
    canUserAdmin: rol === 'ADMIN',
  }
}

const HESAP: Ekran[] = ['canMain', 'canMutabakat']
const MUTABAKAT: Ekran[] = ['canMutabakat']
const BAYI: Ekran[] = ['canMutabakat', 'canBayiHavaleMatch']
const HERHANGI: Ekran[] = [...EKRAN_IZINLERI]

/**
 * Hangi uç hangi ekrandan kullanılıyor; ekranlardan biri açıksa uç da açıktır.
 * 'acik': girişte her ekranın kullandığı uç. 'kendi': yetkisini rolüyle kendisi denetler.
 * Listede olmayan uç kapalıdır; yeni eklenen uç unutulursa açık kalmaz.
 */
const KURALLAR: Array<[yontem: string, yol: RegExp, izin: Ekran[] | 'acik' | 'kendi']> = [
  ['POST', /^\/ui-events$/, 'acik'],
  ['GET', /^\/(?:import-files|settings\/mutabakat|position-representatives|baglantilar)$/, 'acik'],
  ['*', /^\/(?:users|admin|netsis)(?:\/|$)/, 'kendi'],
  ['PUT', /^\/settings\//, 'kendi'],
  ['POST', /^\/settings\/cash-devices\/test$/, 'kendi'],

  ['POST', /^\/import$/, ['canMain']],
  ['GET', /^\/import\/jobs\//, ['canMain']],
  ['GET', /^\/positions$/, HERHANGI],
  ['GET', /^\/(?:positions\/[^/]+|mutabakat)$/, ['canMain', 'canMutabakat', 'canBayiHavaleMatch']],
  ['POST', /^\/allocations\//, HESAP],

  ['POST', /^\/mutabakat(?:\/|$)/, MUTABAKAT],
  ['GET', /^\/(?:mutabakat-archive|cash-counts)(?:\/|$)/, MUTABAKAT],
  // Bu ekranlarda değişiklik yapan uçlar ayrıca role bakar (Admin, Planlama/Muhasebe).
  ['GET', /^\/reports\//, ['canGunSonu']],
  ['*', /^\/fatura-kontrol(?:\/|$)/, ['canFaturaKontrol']],
  ['*', /^\/fatura-eslestirme(?:\/|$)/, ['canFaturaEslestirme']],
  ['*', /^\/iptal-faturalar(?:\/|$)/, ['canIptal']],
  ['*', /^\/nakit(?:\/|$)/, ['canNakit']],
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
