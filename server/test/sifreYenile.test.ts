import { afterAll, beforeAll, expect, it } from 'vitest'
import { sifreYenile } from '../yerel/sifre-yenile.mjs'
import { sunucuAc } from './yerelSunucu.mjs'

let s: Awaited<ReturnType<typeof sunucuAc>>
const json = { 'Content-Type': 'application/json' }
const giris = async (userName: string, password: string) => {
  const r = await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: json, body: JSON.stringify({ userName, password }) })
  return { durum: r.status, token: r.ok ? ((await r.json()) as { token: string }).token : '' }
}
const dosyalar = (token: string) => fetch(`${s.adres}/api/import-files`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status)
const calistir = async (yanitlar: string[]) => {
  const yazilan: string[] = []
  const ad = await sifreYenile(s.db.pool, async () => yanitlar.shift() ?? Promise.reject(new Error('yanıt bitti')), (x: string) => yazilan.push(x))
  return { ad, metin: yazilan.join('\n'), kalan: yanitlar.length }
}
beforeAll(async () => {
  s = await sunucuAc(3171)
})
afterAll(() => s?.kapat())

it('kullanıcı yokken yol gösterir', async () => {
  await expect(calistir([])).rejects.toThrow('Henüz kullanıcı yok')
})

it('seçilen kullanıcının şifresini yeniler, diğer kullanıcıya dokunmaz', async () => {
  for (const [userName, password, roleCode] of [['ayşe', 'sefin-sifresi', 'SHEF'], ['yönetici', 'unutulan-sifre', 'ADMIN']])
    await fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ userName, password, roleCode }) })
  const { token: eski } = await giris('yönetici', 'unutulan-sifre')
  const { token: sef } = await giris('ayşe', 'sefin-sifresi')
  expect(await dosyalar(eski)).toBe(200)

  // Geçersiz numara, kısa şifre ve tutmayan tekrar yeniden sorulur
  const r = await calistir(['9', 'yönetici', '1', 'kısa', 'yeni-şifre-1', 'yeni-sifre-1', 'yeni-şifre-1', 'yeni-şifre-1'])
  expect(r).toMatchObject({ ad: 'yönetici', kalan: 0 })
  expect(r.metin).toContain('1) yönetici (Yönetici)')
  expect(r.metin).not.toContain('yeni-şifre-1')

  expect((await giris('yönetici', 'unutulan-sifre')).durum).toBe(401)
  expect((await giris('yönetici', 'yeni-şifre-1')).durum).toBe(200)
  expect(await dosyalar(eski)).toBe(401)
  expect(await dosyalar(sef)).toBe(200)
  expect((await giris('ayşe', 'sefin-sifresi')).durum).toBe(200)
})
