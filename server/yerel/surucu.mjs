// Yerelde 'mssql' yerine geçer: '(localdb)' sunucusuna Windows oturumuyla, diğer sunuculara (Netsis) normal yolla bağlanır.
import base from 'mssql'
import v8 from 'mssql/msnodesqlv8.js'

export const YEREL = '(localdb)'

class Havuz {
  constructor(c) {
    return c.server === YEREL
      ? new v8.ConnectionPool({
          connectionString: `Driver={ODBC Driver 17 for SQL Server};Server=(localdb)\\MSSQLLocalDB;Database=${c.database};Trusted_Connection=yes;`,
        })
      : new base.ConnectionPool(c)
  }
}
export default { ...base, ConnectionPool: Havuz }
