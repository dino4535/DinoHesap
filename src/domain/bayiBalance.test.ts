import { describe, expect, it } from 'vitest'
import { allocateGroupCredit, allocateGroupFifoByDue, cappedLateTransfer, collectionMatchKey, computeBayiLiveBalance, netsisBelgeNo, openDebtItems } from './bayiBalance'

describe('netsisBelgeNo', () => {
  it('16 karakterlik e-fatura numarasını Netsis biçimine çevirir', () => {
    expect(netsisBelgeNo('D362026000011306')).toBe('D36202600011306')
  })
  it('boşlukları ve küçük harfi düzeltir', () => {
    expect(netsisBelgeNo(' d362026000011306 ')).toBe('D36202600011306')
  })
  it('farklı uzunluktaki numaraya dokunmaz', () => {
    expect(netsisBelgeNo('D36202600011306')).toBe('D36202600011306')
    expect(netsisBelgeNo(undefined)).toBe('')
  })
})

describe('computeBayiLiveBalance', () => {
  it('kesin bakiyeye bekleyenleri ekler/düşer', () => {
    expect(
      computeBayiLiveBalance({ netsisKesin: 120000, bekleyenFatura: 15000, bekleyenTahsilat: 2000, aktarilmamisHavale: 10000 }).anlik,
    ).toBe(123000)
  })
  it('her şey Netsis\'e işlendiyse kesin bakiyeye eşittir', () => {
    expect(computeBayiLiveBalance({ netsisKesin: 5000.5, bekleyenFatura: 0, bekleyenTahsilat: 0, aktarilmamisHavale: 0 }).anlik).toBe(5000.5)
  })
  it('kuruş yuvarlama hatası üretmez', () => {
    expect(computeBayiLiveBalance({ netsisKesin: 0.1, bekleyenFatura: 0.2, bekleyenTahsilat: 0, aktarilmamisHavale: 0 }).anlik).toBe(0.3)
  })
})

describe('collectionMatchKey', () => {
  it('cari, gün ve tutarı normalize eder', () => {
    expect(collectionMatchKey(' d281 ', '2026-12-17T11:11:00', 220)).toBe('D281|2026-12-17|220.00')
  })
})


describe('openDebtItems', () => {
  it('bakiyeyi en yeni borçlardan oluşturur', () => {
    expect(
      openDebtItems(150, [
        { day: '2026-12-01', amount: 100 },
        { day: '2026-12-10', amount: 100 },
        { day: '2026-12-05', amount: 100 },
      ]),
    ).toEqual([
      { day: '2026-12-10', amount: 100 },
      { day: '2026-12-05', amount: 50 },
    ])
  })
  it('kalemler yetmezse kalanı tarihi bilinmeyen kalem yapar', () => {
    expect(openDebtItems(120, [{ day: '2026-12-10', amount: 100 }])).toEqual([
      { day: '2026-12-10', amount: 100 },
      { day: '0000-00-00', amount: 20 },
    ])
  })
  it('borç yoksa boş', () => {
    expect(openDebtItems(-50, [{ day: '2026-12-10', amount: 100 }])).toEqual([])
  })
})

describe('allocateGroupCredit', () => {
  it('fazlayı en eski borçtan başlayarak kapatır', () => {
    const r = allocateGroupCredit([
      { code: 'ANA', balance: -150, debtItems: [] },
      { code: 'S1', balance: 100, debtItems: [{ day: '2026-12-10', amount: 100 }] },
      { code: 'S2', balance: 100, debtItems: [{ day: '2026-12-01', amount: 100 }] },
    ])
    expect(r.S2.after).toBe(0)
    expect(r.S1.after).toBe(50)
    expect(r.ANA.after).toBe(0)
    expect(r.S1.mahsup).toBe(-50)
    expect(r.ANA.mahsup).toBe(150)
  })
  it('fazla borçtan büyükse kalan fazla ödeyen caride kalır', () => {
    const r = allocateGroupCredit([
      { code: 'ANA', balance: -500, debtItems: [] },
      { code: 'S1', balance: 200, debtItems: [{ day: '2026-12-10', amount: 200 }] },
    ])
    expect(r.S1.after).toBe(0)
    expect(r.ANA.after).toBe(-300)
  })
  it('birden çok fazla ödeyen varsa kullanımı oranlar ve toplam korunur', () => {
    const members = [
      { code: 'A', balance: -300, debtItems: [] },
      { code: 'B', balance: -100, debtItems: [] },
      { code: 'S', balance: 200, debtItems: [{ day: '2026-12-10', amount: 200 }] },
    ]
    const r = allocateGroupCredit(members)
    expect(r.S.after).toBe(0)
    expect(r.A.after).toBe(-150)
    expect(r.B.after).toBe(-50)
    const before = members.reduce((s, m) => s + m.balance, 0)
    const after = Object.values(r).reduce((s, x) => s + x.after, 0)
    expect(after).toBeCloseTo(before, 2)
  })
  it('fazla yoksa hiçbir şeyi değiştirmez', () => {
    const r = allocateGroupCredit([
      { code: 'S1', balance: 100, debtItems: [] },
      { code: 'S2', balance: 50, debtItems: [] },
    ])
    expect(r.S1.after).toBe(100)
    expect(r.S2.mahsup).toBe(0)
  })
})

describe('cappedLateTransfer', () => {
  it('söz verilen tutarı aşan sonraki ödemeleri saymaz', () => {
    expect(cappedLateTransfer(176274, 0)).toBe(0)
    expect(cappedLateTransfer(100000, 82945)).toBe(82945)
  })
  it('söz verilenden az geldiyse geleni sayar', () => {
    expect(cappedLateTransfer(50000, 82945)).toBe(50000)
  })
})

describe('computeBayiLiveBalance sonradan gelen havale', () => {
  it('sonradan gelen havaleyi düşer', () => {
    expect(computeBayiLiveBalance({ netsisKesin: 231993.93, bekleyenFatura: 0, bekleyenTahsilat: 0, aktarilmamisHavale: 0, sonradanGelenHavale: 82945 }).anlik).toBe(149048.93)
  })
})

describe('allocateGroupFifoByDue', () => {
  it('toplam bakiye vadesi en yeni kalemlerde açık kalır (ödeyenin kendi faturası dahil)', () => {
    const r = allocateGroupFifoByDue([
      { code: 'ANA', balance: -100, debtItems: [{ day: '2026-12-20', amount: 40 }] },
      { code: 'S1', balance: 150, debtItems: [{ day: '2026-12-01', amount: 150 }] },
      { code: 'S2', balance: 80, debtItems: [{ day: '2026-12-15', amount: 80 }] },
    ])
    // toplam 130: en yeni vade ANA 40 (20.12), sonra S2 80 (15.12), sonra S1'den 10
    expect(r.ANA.after).toBe(40)
    expect(r.S2.after).toBe(80)
    expect(r.S1.after).toBe(10)
    expect(r.ANA.after + r.S1.after + r.S2.after).toBe(130)
  })
  it('toplam negatifse borçlar kapanır, fazla ödeyende kalır', () => {
    const r = allocateGroupFifoByDue([
      { code: 'ANA', balance: -500, debtItems: [] },
      { code: 'S1', balance: 200, debtItems: [{ day: '2026-12-10', amount: 200 }] },
    ])
    expect(r.S1.after).toBe(0)
    expect(r.ANA.after).toBe(-300)
  })
  it('kalem geçmişi yetmezse kalanı açıklanamayan bakiye oranında paylaştırır', () => {
    const r = allocateGroupFifoByDue([
      { code: 'A', balance: 300, debtItems: [{ day: '2026-12-10', amount: 100 }] },
      { code: 'B', balance: 50, debtItems: [] },
    ])
    expect(r.A.after).toBe(300)
    expect(r.B.after).toBe(50)
  })
})
