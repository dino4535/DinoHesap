import { expect, it } from 'vitest'
import type { EslesmeSatiri, SubeOzeti } from '../data/faturaEslestirme'
import { elogoAyrintisi, numaralar, sonucDugmeleri, sorunSayisi } from './faturaEslestirme'

const ozet: SubeOzeti[] = [
  { sube: 4, ad: '4 İzmir', toplam: 10, sayilar: { TAMAM: 7, RED: 1, KAGIT: 2 } },
  { sube: null, ad: 'Şubesi belirsiz', toplam: 3, sayilar: { NETSIS_YOK: 2, GECERSIZ: 1 } },
]
it('sonuç düğmeleri seçilen şubeyi sayar, boş sonuç görünmez', () => {
  const d = (sube: string) => sonucDugmeleri(ozet, sube).map((x) => [x.anahtar, x.adet])
  expect(d('')).toEqual([['SORUNLU', 3], ['NETSIS_YOK', 2], ['RED', 1], ['TAMAM', 7], ['GECERSIZ', 1], ['KAGIT', 2], ['HEPSI', 13]])
  expect(d('BELIRSIZ')).toEqual([['SORUNLU', 2], ['NETSIS_YOK', 2], ['GECERSIZ', 1], ['HEPSI', 3]])
  expect(sorunSayisi(ozet[0])).toBe(1)
})
it('e-Logo ayrıntısı ve numaralar', () => {
  const x = { tur: 'E_FATURA', yanit: 2, kod: 1300, aciklama: 'Başarıyla tamamlandı' } as EslesmeSatiri
  expect(elogoAyrintisi(x)).toBe('e-Fatura, Reddedildi')
  expect(elogoAyrintisi({ ...x, kod: 1160, aciklama: 'Şema hatası', yanit: null })).toBe('e-Fatura, Şema hatası')
  expect(elogoAyrintisi({ ...x, tur: null })).toBe('')
  expect(numaralar({ netsisNo: 'D36202600000001', resmiNo: 'D362026000000001' })).toEqual({ ust: 'D362026000000001', alt: 'Netsis: D36202600000001' })
  expect(numaralar({ netsisNo: '', resmiNo: 'D362026000000001' }).alt).toBe("Netsis'te yok")
})
