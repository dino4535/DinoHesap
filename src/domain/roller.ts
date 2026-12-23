import type { RoleCode, ScreenPermissions } from '../data/api'

export const ROLLER: Array<{ kod: RoleCode; ad: string; aciklama: string }> = [
  { kod: 'ADMIN', ad: 'Admin', aciklama: 'Bütün ekranlar, ayarlar, geri alma ve veri silme' },
  { kod: 'PLAN_MUHASEBE', ad: 'Planlama/Muhasebe', aciklama: "Hesap kapatma ve Netsis'e aktarım" },
  { kod: 'SHEF', ad: 'Şef', aciklama: 'Hesap kapatma, Netsis aktarımı olmadan' },
]
export const roleLabel = (kod: RoleCode) => ROLLER.find((r) => r.kod === kod)?.ad ?? 'Şef'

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
  return { canMain: true, canMutabakat: true, canBayiHavaleMatch: true, canPositionRepresentative: true, canNetsisAktarim: kod === 'PLAN_MUHASEBE', canUserAdmin: false }
}
