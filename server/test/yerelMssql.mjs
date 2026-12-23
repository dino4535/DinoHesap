// 'mssql' yerine LocalDB'ye Windows oturumuyla bağlanan sürücü. Yalnızca testlerde kullanılır.
import base from 'mssql'
import v8 from 'mssql/msnodesqlv8.js'

export const baglanti = (db) =>
  `Driver={ODBC Driver 17 for SQL Server};Server=(localdb)\\MSSQLLocalDB;Database=${db};Trusted_Connection=yes;`

class YerelHavuz extends v8.ConnectionPool {
  constructor(c) {
    super({ connectionString: baglanti(c.database) })
  }
}
export default { ...base, ConnectionPool: YerelHavuz }
