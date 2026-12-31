import type mssql from 'mssql'

/** Yanlış veritabanı yazılmış: yeniden denemek düzeltmez, uygulama açılmamalı. */
export class YanlisVeritabani extends Error {}

const metin = (x: string) => `N'${x.replaceAll("'", "''")}'`

/** Veritabanı yoksa oluşturur. Başka uygulamanın veritabanıysa hata verir; içine tablo kurulmaz. */
export async function veritabaniniHazirla(ana: mssql.ConnectionPool, ad: string): Promise<'vardi' | 'olusturuldu'> {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(ad)) throw new YanlisVeritabani(`SQL_DATABASE geçersiz: ${ad}. Harfle başlamalı; yalnızca İngilizce harf, rakam ve _ kullanın.`)
  if (/^(master|model|msdb|tempdb|hesapkapatma)$/i.test(ad)) throw new YanlisVeritabani(`SQL_DATABASE ${ad} olamaz; uygulamanın kendi veritabanının adını yazın, örneğin DinoHesap.`)
  const [{ id }] = (await ana.request().query(`SELECT DB_ID(${metin(ad)}) AS id`)).recordset as Array<{ id: number | null }>
  if (id == null) {
    try {
      await ana.request().batch(`CREATE DATABASE [${ad}] COLLATE Turkish_CI_AS`)
    } catch (e) {
      throw new Error(`${ad} veritabanı yok ve oluşturulamadı. SQL kullanıcısına dbcreator rolü verin ya da veritabanını SSMS ile açıp kullanıcıya db_owner yetkisi verin. (${e instanceof Error ? e.message : e})`)
    }
    return 'olusturuldu'
  }
  const tablolar = ((await ana.request().query(`SELECT name FROM [${ad}].sys.tables WHERE is_ms_shipped = 0`)).recordset as Array<{ name: string }>).map((x) => x.name.toLowerCase())
  if (tablolar.length > 0 && !['users', 'mutabakat', 'satisdosyasi', 'satispozisyon'].every((x) => tablolar.includes(x)))
    throw new YanlisVeritabani(`${ad} başka bir uygulamanın veritabanı; dokunulmadı. .env içindeki SQL_DATABASE değerini değiştirin.`)
  return 'vardi'
}

/** SQL Server hazır olana kadar bekler (sunucu yeniden başlarken o da geç açılabilir). */
export async function veritabaniniBekle(a: { ac: () => Promise<mssql.ConnectionPool>; ad: string; yaz: (x: string) => void; araMs?: number }) {
  for (;;) {
    let ana: mssql.ConnectionPool | null = null
    try {
      ana = await a.ac()
      if ((await veritabaniniHazirla(ana, a.ad)) === 'olusturuldu') a.yaz(`${a.ad} veritabanı oluşturuldu.`)
      return
    } catch (e) {
      if (e instanceof YanlisVeritabani) throw e
      a.yaz(`Veritabanı hazır değil, yeniden denenecek: ${e instanceof Error ? e.message : e}`)
      await new Promise((r) => setTimeout(r, a.araMs ?? 10_000))
    } finally {
      await ana?.close().catch(() => undefined)
    }
  }
}

/** Hiç kullanıcı yoksa .env'deki YONETICI_ADI ve YONETICI_SIFRE ile ilk Admin'i oluşturur; kullanıcı varsa bir şey yapmaz. */
export async function ilkYoneticiyiKur(a: { api: string; anahtar: string; ad?: string; sifre?: string; yaz: (x: string) => void }) {
  const [ad, sifre] = [a.ad?.trim() ?? '', a.sifre ?? '']
  if (!ad || !sifre) return
  const h = { 'Content-Type': 'application/json', 'x-admin-secret': a.anahtar }
  const r = await fetch(`${a.api}/api/users`, { headers: h })
  if (!r.ok) return a.yaz(`İlk yönetici oluşturulamadı: ${await r.text()}`)
  if (((await r.json()) as { users: unknown[] }).users.length > 0) return
  const y = await fetch(`${a.api}/api/users`, { method: 'POST', headers: h, body: JSON.stringify({ userName: ad, password: sifre, roleCode: 'ADMIN' }) })
  a.yaz(y.ok ? `İlk yönetici oluşturuldu: ${ad}` : `İlk yönetici oluşturulamadı: ${await y.text()}`)
}
