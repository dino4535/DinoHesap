import type { Express } from 'express'
import type mssql from 'mssql'

type Bagimlilik = {
  havuz: () => Promise<mssql.ConnectionPool>
  /** Kullanıcı aktif değilse null */
  rol: (pool: mssql.ConnectionPool, userName: string) => Promise<string | null>
}

export function nakitUclari(_app: Express, _b: Bagimlilik) {}
