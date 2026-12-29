import { describe, expect, it } from 'vitest'
import type { LoomisGonderimi } from '../data/nakit'
import { formAdi, loomisDokumu, tutarYazisi } from './loomisDokum'

const satir = (pozisyon: string, tutar: number, kupurler: Record<string, number> | null) => ({
  tarih: '2026-12-21',
  pozisyon,
  temsilci: 'Ayşe Demir',
  tutar,
  kupurler,
})
const gonderim = (satirlar: LoomisGonderimi['satirlar']): LoomisGonderimi => ({
  id: 12,
  depo: 'DIST2K',
  tarih: '2026-12-22',
  fisNo: '',
  aciklama: '',
  toplam: satirlar.reduce((n, s) => n + s.tutar, 0),
  gonderen: 'muhasebe',
  zaman: '2026-12-22T08:00:00Z',
  iptal: null,
  satirlar,
})

describe('banknot dökümü', () => {
  it('hesapların banknotları toplanır; bozuk para adet değil tutardır', () => {
    const d = loomisDokumu(
      gonderim([satir('P1', 1012.5, { 200: 4, 100: 2, 1: 12.5 }), satir('P2', 255, { 200: 1, 50: 1, 5: 1 })]),
    )
    expect(d.kupurler).toEqual([
      { kupur: 200, adet: 5, tutar: 1000 },
      { kupur: 100, adet: 2, tutar: 200 },
      { kupur: 50, adet: 1, tutar: 50 },
      { kupur: 20, adet: 0, tutar: 0 },
      { kupur: 10, adet: 0, tutar: 0 },
      { kupur: 5, adet: 1, tutar: 5 },
      { kupur: 1, adet: null, tutar: 12.5 },
    ])
    expect(d.adet).toBe(9)
    expect(d.fark).toBe(0)
    expect(d.uyusmayan).toEqual([])
  })
  it('dökümü olmayan ya da tutmayan hesap gizlenmez', () => {
    const d = loomisDokumu(
      gonderim([satir('P1', 300, null), satir('P2', 200, { 200: 1 }), satir('P3', 100, { 100: 2 })]),
    )
    expect(d.fark).toBe(200)
    expect(d.uyusmayan).toEqual([
      { tarih: '2026-12-21', pozisyon: 'P1', fark: 300 },
      { tarih: '2026-12-21', pozisyon: 'P3', fark: -100 },
    ])
  })
  it('farklar birbirini götürse de hesaplar söylenir', () => {
    const d = loomisDokumu(gonderim([satir('P1', 100, { 200: 1 }), satir('P2', 200, { 100: 1 })]))
    expect(d.fark).toBe(0)
    expect(d.uyusmayan.map((x) => x.pozisyon)).toEqual(['P1', 'P2'])
  })
  it('kuruş artığı fark sayılmaz', () => {
    expect(loomisDokumu(gonderim([satir('P1', 0.1, { 1: 0.1 }), satir('P2', 0.2, { 1: 0.2 })])).fark).toBe(0)
  })
})

it('tutar yazıyla: para belgelerindeki gibi bitişik', () => {
  expect(tutarYazisi(1000)).toBe('Yalnız bin Türk lirası')
  expect(tutarYazisi(2550.5)).toBe('Yalnız ikibinbeşyüzelli Türk lirası elli kuruş')
  expect(tutarYazisi(101001)).toBe('Yalnız yüzbirbinbir Türk lirası')
  expect(tutarYazisi(1000000)).toBe('Yalnız birmilyon Türk lirası')
  expect(tutarYazisi(1234567.89)).toBe(
    'Yalnız birmilyonikiyüzotuzdörtbinbeşyüzaltmışyedi Türk lirası seksendokuz kuruş',
  )
  expect(tutarYazisi(0.05)).toBe('Yalnız beş kuruş')
  expect(tutarYazisi(0)).toBe('Yalnız sıfır Türk lirası')
})

it('PDF adı depo, tarih ve form numarası taşır', () => {
  expect(formAdi(gonderim([satir('P1', 1, null)]))).toBe('Loomis-Nakit-Teslim-Izmir-2026-12-22-12')
})
