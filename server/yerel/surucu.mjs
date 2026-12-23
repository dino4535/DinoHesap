// Yerelde 'mssql' yerine geçer: '(localdb)' sunucusuna Windows oturumuyla, diğer sunuculara (Netsis) normal yolla bağlanır.
import base from 'mssql'
import v8 from 'mssql/msnodesqlv8.js'
import odbc from 'msnodesqlv8'

export const YEREL = '(localdb)'
/** Uygulamanın kendi LocalDB örneği; testlerin ve başka programların kullandığı MSSQLLocalDB ile çakışmaz. */
export const ORNEK = 'DinoHesap'

const baglanti = (db) => `Driver={ODBC Driver 17 for SQL Server};Server=(localdb)\\${ORNEK};Database=${db};Trusted_Connection=yes;`

/** mssql bağlantı hatasının ayrıntısını kaybeder; asıl nedeni doğrudan sürücüden okur. */
export const baglantiHatasi = () =>
  new Promise((tamam) =>
    odbc.open(baglanti('master'), (e, c) => {
      if (c) c.close(() => undefined)
      const l = (Array.isArray(e) ? e : e ? [e] : []).map((x) => x?.message).filter(Boolean)
      tamam(l.join('\n') || 'neden bilinmiyor')
    }),
  )

class Havuz {
  constructor(c) {
    return c.server === YEREL
      ? new v8.ConnectionPool({
          connectionString: baglanti(c.database),
        })
      : new base.ConnectionPool(c)
  }
}
export default { ...base, ConnectionPool: Havuz }
