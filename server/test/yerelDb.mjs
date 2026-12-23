import crypto from 'node:crypto'
import mssql from './yerelMssql.mjs'

/** LocalDB'de geçici bir veritabanı açar; kapat() yalnızca onu siler. */
export async function yerelDb(on = 'HesapTest') {
  const ad = `${on}_${crypto.randomBytes(6).toString('hex')}`
  const ana = await new mssql.ConnectionPool({ database: 'master' }).connect()
  await ana.request().query(`CREATE DATABASE ${ad} COLLATE Latin1_General_CI_AS`)
  const pool = await new mssql.ConnectionPool({ database: ad }).connect()
  return {
    ad,
    pool,
    async kapat() {
      await pool.close()
      await ana.request().query(`ALTER DATABASE ${ad} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${ad}`)
      await ana.close()
    },
  }
}
export const SIL = 'DELETE'
