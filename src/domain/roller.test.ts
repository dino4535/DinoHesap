import { expect, it } from 'vitest'
import { EKRAN_IZINLERI, izinleriCoz as sunucuCoz } from '../../server/src/ekranIzni'
import { EKRANLAR, ROLLER, ekranSayfalari, izinleriCoz } from './roller'

it('ekrandaki izin kuralı sunucudakiyle aynıdır', () => {
  expect(EKRANLAR.map((e) => e.izin).sort()).toEqual([...EKRAN_IZINLERI].sort())
  const kayitlar = [undefined, {}, { canMutabakat: false }, { canMutabakat: false, canIptal: true }, { canNakit: true, canUserAdmin: true }, { canNetsisAktarim: false }]
  for (const { kod } of ROLLER) for (const k of kayitlar) expect(izinleriCoz(kod, k), `${kod} ${JSON.stringify(k)}`).toEqual(sunucuCoz(kod, k))
})
it('menü izne göre kurulur', () => {
  expect(ekranSayfalari(izinleriCoz('TEMSILCI'))).toEqual(['main', 'mutabakat'])
  expect(ekranSayfalari(izinleriCoz('SHEF', { canMain: false, canMutabakat: false, canBayiHavaleMatch: false, canPositionRepresentative: false, canNakit: true }))).toEqual(['nakit'])
  expect(ekranSayfalari(izinleriCoz('ADMIN'))).toHaveLength(EKRANLAR.length + 1)
})
