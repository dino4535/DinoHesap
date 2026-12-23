import { describe, expect, it } from 'vitest'
import { buildUrl, historyModeFor, parseLocation, type NavState } from './navigation'

const loc = (url: string) => {
  const u = new URL(url, 'http://x')
  return { pathname: u.pathname, search: u.search }
}

describe('navigation', () => {
  it('kök adres ana ekrana gider', () => {
    expect(parseLocation(loc('/'))).toEqual({ page: 'main', date: '', depot: '', position: null })
  })

  it('bilinmeyen adres ana ekrana düşer', () => {
    expect(parseLocation(loc('/yok-boyle-bir-sayfa')).page).toBe('main')
  })

  it('tarih, depo ve pozisyonu okur', () => {
    expect(parseLocation(loc('/mutabakat/?tarih=2026-04-20&depo=2K&pozisyon=P%2001'))).toEqual({
      page: 'mutabakat',
      date: '2026-04-20',
      depot: '2K',
      position: 'P 01',
    })
  })

  it('geçersiz tarihi yok sayar', () => {
    expect(parseLocation(loc('/pozisyonlar?tarih=20.04.2026')).date).toBe('')
  })

  it('pozisyonsuz ekranlarda pozisyonu taşımaz', () => {
    expect(parseLocation(loc('/kullanicilar?pozisyon=P01')).position).toBeNull()
    expect(buildUrl({ page: 'end-of-day-report', date: '2026-04-20', depot: '2K', position: 'P01' })).toBe('/gun-sonu?tarih=2026-04-20&depo=2K')
  })

  it('oluşturulan adres geri okunabilir', () => {
    const s: NavState = { page: 'bayi-havale-match', date: '2026-04-20', depot: '2K', position: 'P&01' }
    expect(parseLocation(loc(buildUrl(s)))).toEqual(s)
  })

  it('ekran/pozisyon değişince push, yalnız tarih/depo değişince replace', () => {
    const a: NavState = { page: 'main', date: '2026-04-20', depot: '2K', position: null }
    expect(historyModeFor(a, { ...a, position: 'P01' })).toBe('push')
    expect(historyModeFor(a, { ...a, page: 'mutabakat' })).toBe('push')
    expect(historyModeFor(a, { ...a, date: '2026-04-21' })).toBe('replace')
  })
})
