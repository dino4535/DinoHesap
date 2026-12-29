import { describe, expect, it } from 'vitest'
import type { KontrolFaturasi } from '../data/faturaKontrol'
import { elogoHucresi, faturaSuz, kontrolOzeti, netsisHucresi, suzgecler } from './faturaKontrol'

const f = (x: Partial<KontrolFaturasi> = {}): KontrolFaturasi => ({
  faturaNo: 'D362026000000001',
  kod: 'F',
  tur: 'E_FATURA',
  iptal: false,
  kesim: '2026-12-28T10:00:00',
  pozisyon: 'P1',
  temsilci: 'Işıl Kaya',
  cariKod: 'C1',
  unvan: 'ŞİRİN BÜFE',
  tutar: 100,
  elogo: { varlik: 'VAR', kod: 1300, aciklama: 'Başarıyla tamamlandı', iptal: false },
  netsis: 'VAR',
  sorunlar: [],
  ...x,
})
const yok = f({
  elogo: { varlik: 'YOK', kod: null, aciklama: '', iptal: false },
  netsis: 'YOK',
  sorunlar: ['ELOGO_YOK', 'NETSIS_YOK'],
  tutar: 0.1,
})
const bilinmiyor = f({
  elogo: { varlik: 'BILINMIYOR', kod: null, aciklama: '', iptal: false },
  netsis: 'BILINMIYOR',
  tutar: 0.2,
})
const l = [f(), yok, bilinmiyor]

it('özet üç kaynağı sayar; bilinmeyen ne var ne yok sayılır', () => {
  expect(kontrolOzeti(l)).toEqual({
    toplam: { adet: 3, tutar: 100.3 },
    elogo: { VAR: 1, YOK: 1, BILINMIYOR: 1 },
    netsis: { VAR: 1, YOK: 1, BILINMIYOR: 1 },
    sorunlu: { adet: 1, tutar: 0.1 },
  })
})
describe('süzgeç', () => {
  it('yalnızca var olan sorunlar düğme olur', () => {
    expect(suzgecler(l).map((x) => [x.anahtar, x.adet])).toEqual([
      ['sorunlu', 1],
      ['ELOGO_YOK', 1],
      ['NETSIS_YOK', 1],
      ['hepsi', 3],
    ])
  })
  it('sorun ve aramaya göre süzer', () => {
    expect(faturaSuz(l, 'sorunlu', '')).toEqual([yok])
    expect(faturaSuz(l, 'NETSIS_YOK', '')).toEqual([yok])
    expect(faturaSuz(l, 'hepsi', 'IŞIL')).toHaveLength(3)
    expect(faturaSuz(l, 'hepsi', 'olmayan')).toEqual([])
  })
})
describe('hücreler', () => {
  const e = (x: Partial<KontrolFaturasi['elogo']>, sorunlar: KontrolFaturasi['sorunlar'] = []) =>
    elogoHucresi(f({ elogo: { ...f().elogo, ...x }, sorunlar }))
  it('e-Logo: tamamlanan, yolda olan, hatalı, iptal, yok ve bakılmamış ayrılır', () => {
    expect(e({})).toEqual({ tur: 'aktarilmis', metin: 'Var', alt: '' })
    // e-Arşiv: GİB'e raporlandı
    expect(e({ kod: 40, aciklama: 'Fatura raporlandı' })).toEqual({ tur: 'aktarilmis', metin: 'Var', alt: '' })
    expect(e({ kod: 50, aciklama: "GIB'e gönderildi" })).toEqual({
      tur: 'hazir',
      metin: 'Var',
      alt: "GIB'e gönderildi",
    })
    expect(e({ kod: 1160, aciklama: 'Şema hatası' }, ['ELOGO_HATA'])).toEqual({
      tur: 'sorun',
      metin: 'Hatalı',
      alt: 'Şema hatası',
    })
    expect(e({ iptal: true })).toEqual({ tur: 'eski', metin: 'İptal edildi', alt: '' })
    expect(e({ varlik: 'YOK', kod: null }, ['ELOGO_YOK'])).toEqual({ tur: 'sorun', metin: 'Yok', alt: '' })
    expect(e({ varlik: 'BILINMIYOR', kod: null })).toEqual({ tur: '', metin: 'Bakılmadı', alt: '' })
  })
  it("dosyada iptal faturanın Netsis'te olmaması sorun değildir", () => {
    expect(netsisHucresi(f({ iptal: true, netsis: 'YOK' }))).toEqual({ tur: '', metin: 'Yok' })
    expect(netsisHucresi(yok)).toEqual({ tur: 'sorun', metin: 'Yok' })
    expect(netsisHucresi(f({ iptal: true, sorunlar: ['NETSIS_FAZLA'] }))).toEqual({ tur: 'sorun', metin: 'Var' })
    expect(netsisHucresi(f())).toEqual({ tur: 'aktarilmis', metin: 'Var' })
  })
})
