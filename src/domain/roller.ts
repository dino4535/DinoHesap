import type { RoleCode, ScreenPermissions } from '../data/api'
import type { AppPage } from '../navigation'

export const ROLLER: Array<{ kod: RoleCode; ad: string; aciklama: string }> = [
  { kod: 'ADMIN', ad: 'Admin', aciklama: 'Bütün ekranlar, ayarlar, geri alma ve veri silme' },
  { kod: 'PLAN_MUHASEBE', ad: 'Planlama/Muhasebe', aciklama: "Hesap kapatma ve Netsis'e aktarım" },
  { kod: 'SHEF', ad: 'Şef', aciklama: 'Hesap kapatma, Netsis aktarımı olmadan' },
  { kod: 'TEMSILCI', ad: 'Temsilci', aciklama: 'Yalnızca kendi pozisyonunun hesabını girer ve onaya gönderir' },
]
export const roleLabel = (kod: RoleCode) => ROLLER.find((r) => r.kod === kod)?.ad ?? 'Şef'

export const rolCoz = (x: unknown): RoleCode => ROLLER.find((r) => r.kod === String(x ?? '').trim().toUpperCase())?.kod ?? 'SHEF'
/** Temsilcinin girdiği hesabı onaylayıp kapatabilen roller. */
export const onaylayabilir = (kod: RoleCode) => kod === 'ADMIN' || kod === 'PLAN_MUHASEBE'

/**
 * Menü sırasıyla ekranlar. Kullanıcı yönetimi yalnızca Admin rolüyle gelir, tek tek verilemez.
 * salt: Şef bu ekranı görür ama değişiklik yapamaz.
 */
export const EKRANLAR: Array<{ izin: Exclude<keyof ScreenPermissions, 'canUserAdmin'>; sayfa: AppPage; ad: string; salt?: string }> = [
  { izin: 'canMain', sayfa: 'main', ad: 'Pozisyon Hesabı' },
  { izin: 'canMutabakat', sayfa: 'mutabakat', ad: 'Mutabakat' },
  { izin: 'canGunSonu', sayfa: 'end-of-day-report', ad: 'Gün Sonu Raporu' },
  { izin: 'canFaturaKontrol', sayfa: 'fatura-kontrol', ad: 'Fatura Kontrol', salt: "Şef görür, e-Logo'yu tarayamaz" },
  { izin: 'canFaturaEslestirme', sayfa: 'fatura-eslestirme', ad: 'Fatura Eşleştirme', salt: "Şef görür, e-Logo'yu tarayamaz" },
  { izin: 'canIptal', sayfa: 'iptal', ad: 'İptal E-Faturalar', salt: 'Şef görür, durum ekleyemez' },
  { izin: 'canNakit', sayfa: 'nakit', ad: 'Nakit Takibi', salt: "Şef görür, Loomis'e gönderemez" },
  { izin: 'canBayiHavaleMatch', sayfa: 'bayi-havale-match', ad: 'Bayi Havale Eşleme' },
  { izin: 'canNetsisAktarim', sayfa: 'netsis', ad: 'Netsis Aktarımı' },
  { izin: 'canPositionRepresentative', sayfa: 'position-representative', ad: 'Pozisyon - Temsilci' },
]

/** Belirtilmeyen izin role göre dolar; kural server/src/ekranIzni.ts içindeki izinleriCoz ile aynıdır. */
export function izinleriCoz(rol: RoleCode, kayit?: Partial<ScreenPermissions> | null): ScreenPermissions {
  const k: Partial<ScreenPermissions> = (rol !== 'TEMSILCI' && kayit) || {}
  const al = (ad: keyof ScreenPermissions, yoksa: boolean) => (typeof k[ad] === 'boolean' ? k[ad] : yoksa)
  const kendiHesabi = rol === 'TEMSILCI'
  const canMutabakat = al('canMutabakat', true)
  const rapor = canMutabakat && !kendiHesabi
  return {
    canMain: al('canMain', true),
    canMutabakat,
    canGunSonu: al('canGunSonu', rapor),
    canFaturaKontrol: al('canFaturaKontrol', rapor),
    canFaturaEslestirme: al('canFaturaEslestirme', onaylayabilir(rol)),
    canIptal: al('canIptal', rapor),
    canNakit: al('canNakit', onaylayabilir(rol)),
    canBayiHavaleMatch: al('canBayiHavaleMatch', !kendiHesabi),
    canPositionRepresentative: al('canPositionRepresentative', !kendiHesabi),
    canNetsisAktarim: al('canNetsisAktarim', onaylayabilir(rol)),
    canUserAdmin: rol === 'ADMIN',
  }
}

/** Kullanıcının menüsünde görünen sayfalar; ilki girişte açılır. */
export const ekranSayfalari = (izinler: ScreenPermissions): AppPage[] => [
  ...EKRANLAR.filter((e) => izinler[e.izin]).map((e) => e.sayfa),
  ...(izinler.canUserAdmin ? (['user-admin'] as const) : []),
]
