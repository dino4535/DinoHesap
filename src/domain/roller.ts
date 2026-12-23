import type { RoleCode, ScreenPermissions } from '../data/api'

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

/** Kullanıcı yönetimi yalnızca Admin rolüyle gelir, tek tek verilemez. */
export const EKRANLAR: Array<{ izin: Exclude<keyof ScreenPermissions, 'canUserAdmin'>; ad: string }> = [
  { izin: 'canMain', ad: 'Pozisyon Hesabı' },
  { izin: 'canMutabakat', ad: 'Mutabakat ve Gün Sonu' },
  { izin: 'canBayiHavaleMatch', ad: 'Bayi Havale Eşleme' },
  { izin: 'canPositionRepresentative', ad: 'Pozisyon - Temsilci' },
  { izin: 'canNetsisAktarim', ad: 'Netsis Aktarımı' },
]

export function defaultPermissionsForRole(kod: RoleCode): ScreenPermissions {
  if (kod === 'ADMIN') {
    return { canMain: true, canMutabakat: true, canBayiHavaleMatch: true, canPositionRepresentative: true, canNetsisAktarim: true, canUserAdmin: true }
  }
  if (kod === 'TEMSILCI') return { canMain: true, canMutabakat: true, canBayiHavaleMatch: false, canPositionRepresentative: false, canNetsisAktarim: false, canUserAdmin: false }
  return { canMain: true, canMutabakat: true, canBayiHavaleMatch: true, canPositionRepresentative: true, canNetsisAktarim: kod === 'PLAN_MUHASEBE', canUserAdmin: false }
}
