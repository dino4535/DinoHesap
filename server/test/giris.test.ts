import { afterAll, beforeAll, expect, it } from 'vitest'
import { sunucuAc } from './yerelSunucu.mjs'

let s: Awaited<ReturnType<typeof sunucuAc>>
const json = { 'Content-Type': 'application/json' }
const giris = async (userName: string, password: string, ip = '88.1.1.1') => {
  const r = await fetch(`${s.adres}/api/auth/login`, { method: 'POST', headers: { ...json, 'X-Forwarded-For': ip }, body: JSON.stringify({ userName, password }) })
  return { durum: r.status, token: r.ok ? ((await r.json()) as { token: string }).token : '' }
}
const iste = (yol: string, token: string, method = 'GET', govde?: unknown) =>
  fetch(s.adres + yol, { method, headers: { ...json, Authorization: `Bearer ${token}` }, body: govde ? JSON.stringify(govde) : undefined }).then(async (r) => ({ durum: r.status, metin: await r.text() }))
const ekle = (userName: string, password: string, roleCode: string) =>
  fetch(`${s.adres}/api/users`, { method: 'POST', headers: { ...json, 'x-admin-secret': s.adminSecret }, body: JSON.stringify({ userName, password, roleCode }) }).then((r) => r.status)
beforeAll(async () => {
  s = await sunucuAc(3157)
})
afterAll(() => s?.kapat())

it('yönetici yeni şifre verince eski şifre ve açık oturumlar geçersiz olur', async () => {
  expect(await ekle('yonetici', 'uzun-sifre', 'ADMIN')).toBe(200)
  expect(await ekle('kisa', '1234567', 'SHEF')).toBe(400)
  expect(await ekle('sef', 'ilk-sifre', 'SHEF')).toBe(200)
  const { token: yonetici } = await giris('yonetici', 'uzun-sifre')
  const { token: eski } = await giris('sef', 'ilk-sifre')
  expect((await iste('/api/import-files', eski)).durum).toBe(200)

  // Şifre gönderilmezse hiçbir şey değişmez
  expect((await iste('/api/users/sef', yonetici, 'PUT', { roleCode: 'SHEF', isActive: true, password: '' })).durum).toBe(200)
  expect((await iste('/api/import-files', eski)).durum).toBe(200)
  expect(await iste('/api/users/sef', yonetici, 'PUT', { roleCode: 'SHEF', isActive: true, password: 'kisa' })).toMatchObject({ durum: 400, metin: 'Şifre en az 8 karakter olmalı' })
  expect((await iste('/api/users/sef', eski, 'PUT', { roleCode: 'ADMIN', password: 'kendim-verdim' })).durum).toBe(403)

  expect((await iste('/api/users/sef', yonetici, 'PUT', { roleCode: 'SHEF', isActive: true, password: 'ikinci-sifre' })).durum).toBe(200)
  expect((await iste('/api/import-files', eski)).durum).toBe(401)
  expect((await giris('sef', 'ilk-sifre')).durum).toBe(401)
  const { token: yeni } = await giris('sef', 'ikinci-sifre')
  expect((await iste('/api/import-files', yeni)).durum).toBe(200)
})

it('silinip aynı adla açılan kullanıcının eski oturumu geçmez', async () => {
  await ekle('gecici', 'birinci-sifre', 'SHEF')
  const { token } = await giris('gecici', 'birinci-sifre')
  const { token: yonetici } = await giris('yonetici', 'uzun-sifre')
  expect((await iste('/api/users/gecici', yonetici, 'DELETE')).durum).toBe(200)
  await ekle('gecici', 'baska-sifre', 'SHEF')
  expect((await iste('/api/import-files', token)).durum).toBe(401)
})

it('hatalı giriş denemeleri adrese göre sınırlanır; başka adresteki kullanıcı etkilenmez', async () => {
  for (let i = 0; i < 10; i++) expect((await giris('sef', 'yanlis', '88.2.2.2')).durum).toBe(401)
  expect((await giris('sef', 'ikinci-sifre', '88.2.2.2')).durum).toBe(429)
  expect((await giris('sef', 'ikinci-sifre', '88.3.3.3')).durum).toBe(200)
  // Aynı adresten çok sayıda farklı ad denemek de durur
  const l = await Promise.all(Array.from({ length: 50 }, (_, i) => giris(`deneme${i}`, 'yanlis', '88.4.4.4')))
  expect(l.every((x) => x.durum === 401)).toBe(true)
  expect((await giris('yonetici', 'uzun-sifre', '88.4.4.4')).durum).toBe(429)
})
