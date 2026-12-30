import { expect, it } from 'vitest'
import { GERI_DON_ONAYI } from '../data/yedek'
import { boyutMetni, kaybolacaklar, onayUygun, turMetni } from './yedek'

it('yedeğin boyutu ve nereden geldiği', () => {
  expect(boyutMetni(49_541_120)).toBe('47,2 MB')
  expect(turMetni({ tur: 'ELLE', alan: 'admin' })).toBe('Uygulamadan alındı, admin')
  expect(turMetni({ tur: 'GERI_DONUS_ONCESI', alan: 'admin' })).toContain('kendiliğinden')
  expect(turMetni({ tur: 'OTOMATIK', alan: 'gunluk' })).toBe('Günlük yedek, kendiliğinden')
  expect(turMetni({ tur: 'DIGER', alan: '' })).toContain('Yedekle')
})
it('kaybolacak işler; Netsis belgeleri kaybolmaz, burada sayılmaz', () => {
  expect(kaybolacaklar({ dosya: 0, hesap: 0, netsis: 64 })).toBe('')
  expect(kaybolacaklar({ dosya: 2, hesap: 1200, netsis: 0 })).toBe('2 dosya yüklemesi, 1.200 hesapta yapılan kayıt')
})
it('onay metni Türkçe harflerle karşılaştırılır', () => {
  expect(['GERİ DÖN', ' geri  dön ', 'Geri Dön'].every((x) => onayUygun(x, GERI_DON_ONAYI))).toBe(true)
  expect(['', 'GERI DON', 'evet'].some((x) => onayUygun(x, GERI_DON_ONAYI))).toBe(false)
})
