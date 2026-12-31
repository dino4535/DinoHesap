import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { ortamDosyalari } from '../src/ortamDosyalari.js'
import { ayarDosyasiniBul } from '../yerel/ayarDosyasi.mjs'

const klasorde = (is: (k: string) => void) => {
  const k = fs.mkdtempSync(path.join(os.tmpdir(), 'dinohesap-ayar-'))
  try {
    is(k)
  } finally {
    fs.rmSync(k, { recursive: true, force: true })
  }
}

it('test ve yerel sunucu kökteki .env dosyasını kendisi okumaz', () => {
  const [modul, calisma] = [path.resolve('/uygulama/server/src'), path.resolve('/uygulama/server')]
  expect(ortamDosyalari({ ENV_DOSYASI: 'kapali' }, modul, calisma)).toEqual([])
  expect(ortamDosyalari({}, modul, calisma)).toEqual(expect.arrayContaining([path.resolve('/uygulama/.env'), path.resolve('/uygulama/server/.env')]))
  // Sunucuyu açan iki yer de bunu yazmalı; yoksa gerçek e-Logo ve banka bilgileri test sunucusuna geçer.
  for (const dosya of ['../test/yerelSunucu.mjs', '../yerel/baslat.mjs']) expect(fs.readFileSync(new URL(dosya, new URL('../src/', import.meta.url)), 'utf8')).toContain("ENV_DOSYASI: 'kapali'")
})

it('yerel-ayar.txt içeriği değişmeden .env olur, var olan .env ezilmez', () => {
  klasorde((k) => {
    const mesaj: string[] = []
    const icerik = "# açıklama\r\nNETSIS_SQL_PASSWORD='a#b $c'\r\n"
    fs.writeFileSync(path.join(k, 'yerel-ayar.txt'), icerik)
    expect(ayarDosyasiniBul(k, (x: string) => mesaj.push(x))).toBe(path.join(k, '.env'))
    expect(fs.readFileSync(path.join(k, '.env'), 'utf8')).toBe(icerik)
    expect(fs.existsSync(path.join(k, 'yerel-ayar.txt'))).toBe(false)
    expect(mesaj.join()).not.toContain('a#b')

    fs.writeFileSync(path.join(k, 'yerel-ayar.txt'), 'ESKI=1')
    ayarDosyasiniBul(k, (x: string) => mesaj.push(x))
    expect(fs.readFileSync(path.join(k, '.env'), 'utf8')).toBe(icerik)
    expect(fs.readFileSync(path.join(k, 'yerel-ayar.txt'), 'utf8')).toBe('ESKI=1')
    expect(mesaj.at(-1)).toContain('artık kullanılmıyor')
  })
  klasorde((k) => expect(ayarDosyasiniBul(k, () => {})).toBe(path.join(k, '.env')))
})
