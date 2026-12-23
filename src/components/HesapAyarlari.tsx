import { useCallback, useEffect, useState } from 'react'
import { fetchCashDeviceSettings, saveCashDeviceSetting, testCashDeviceConnection, updateMutabakatSettings, type DepotCashDeviceSetting, type ImportFileRow } from '../data/api'
import { DEPOLAR, depotLabel } from '../domain/depo'
import { formatDateTimeTr } from '../domain/format'
import type { Bildir } from './YonetimPage'

/** Hesap kapatmayla ilgili ayarlar: fark limiti ve depoların kasa sayım cihazları. */
export function HesapAyarlari(props: { userName: string; dosyalar: ImportFileRow[]; farkLimiti: number; onFarkLimiti: (n: number) => void; bildir: Bildir }) {
  const { userName, bildir } = props
  const [limit, setLimit] = useState(String(props.farkLimiti).replace('.', ','))
  const [mesgul, setMesgul] = useState(false)
  const [cihazlar, setCihazlar] = useState<DepotCashDeviceSetting[]>([])
  const [acik, setAcik] = useState('')

  const oku = useCallback(async () => {
    const r = await fetchCashDeviceSettings({ userName }).catch(() => null)
    if (r?.ok) setCihazlar(r.settings)
  }, [userName])
  useEffect(() => {
    void oku()
  }, [oku])

  const sayi = Number(limit.trim().replace(',', '.'))
  const gecerli = limit.trim() !== '' && Number.isFinite(sayi) && sayi >= 0
  const depolar = Array.from(new Set([...DEPOLAR.map(([k]) => k as string), ...props.dosyalar.map((f) => (f.depotCode ?? '').trim()), ...cihazlar.map((c) => c.depotCode)])).filter(Boolean)

  return (
    <>
      <section className="netsis-panel">
        <h3>Mutabakat fark limiti</h3>
        <p className="netsis-alt">Torba ile girilen tutar arasındaki fark bu limite kadar "tutuyor" sayılır.</p>
        <form
          className="yonetim-satir"
          onSubmit={async (e) => {
            e.preventDefault()
            setMesgul(true)
            const r = await updateMutabakatSettings({ userName, diffLimitTl: sayi }).catch(() => null)
            setMesgul(false)
            if (!r?.ok || !r.settings) return bildir('error', r?.message || 'Fark limiti kaydedilemedi')
            props.onFarkLimiti(r.settings.diffLimitTl)
            setLimit(String(r.settings.diffLimitTl).replace('.', ','))
            bildir('success', 'Mutabakat fark limiti kaydedildi')
          }}
        >
          <div className={`netsis-alan ${gecerli ? '' : 'eksik'}`}>
            <label htmlFor="farkLimiti">Limit (TL)</label>
            <input id="farkLimiti" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </div>
          <button className="btn btn-primary" type="submit" disabled={mesgul || !gecerli || sayi === props.farkLimiti}>Kaydet</button>
        </form>
      </section>

      <section className="netsis-panel netsis-liste">
        <div className="yonetim-baslik">
          <div>
            <h3>Kasa sayım cihazları</h3>
            <p className="netsis-alt">Mutabakatta sayım fişleri deponun cihazından okunur.</p>
          </div>
        </div>
        <ul className="yonetim-cihazlar">
          {depolar.map((d) => {
            const c = cihazlar.find((x) => x.depotCode === d)
            return (
              <li key={d}>
                <div className="yonetim-cihaz">
                  <strong>{depotLabel(d)}</strong>
                  <span>{c ? `${c.deviceIp}, kullanıcı ${c.deviceUser}` : 'Cihaz tanımlı değil'}</span>
                  <span className="netsis-alt">{c?.updatedAt ? `${c.updatedBy ?? ''} ${formatDateTimeTr(c.updatedAt)}` : ''}</span>
                  <button className="btn btn-secondary" type="button" aria-expanded={acik === d} onClick={() => setAcik(acik === d ? '' : d)}>{acik === d ? 'Kapat' : c ? 'Değiştir' : 'Tanımla'}</button>
                </div>
                {acik === d ? (
                  <CihazFormu
                    userName={userName}
                    depo={d}
                    cihaz={c}
                    bildir={bildir}
                    onBitti={() => {
                      setAcik('')
                      void oku()
                    }}
                  />
                ) : null}
              </li>
            )
          })}
        </ul>
      </section>
    </>
  )
}

function CihazFormu(props: { userName: string; depo: string; cihaz?: DepotCashDeviceSetting; bildir: Bildir; onBitti: () => void }) {
  const { userName, depo, cihaz, bildir } = props
  const [ip, setIp] = useState(cihaz?.deviceIp ?? '')
  const [kullanici, setKullanici] = useState(cihaz?.deviceUser ?? '')
  const [sifre, setSifre] = useState('')
  const [is, setIs] = useState<'' | 'dene' | 'kaydet'>('')
  const dolu = !!ip.trim() && !!kullanici.trim() && !!sifre
  const bilgi = { userName, deviceIp: ip.trim(), deviceUser: kullanici.trim(), devicePassword: sifre }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        setIs('kaydet')
        const r = await saveCashDeviceSetting({ ...bilgi, depotCode: depo }).catch(() => null)
        setIs('')
        if (!r?.ok) return bildir('error', r?.message || 'Cihaz kaydedilemedi')
        bildir('success', `${depotLabel(depo)} sayım cihazı kaydedildi`)
        props.onBitti()
      }}
    >
      <div className="netsis-form uc">
        <div className="netsis-alan">
          <label htmlFor="cihazIp">IP adresi</label>
          <input id="cihazIp" value={ip} onChange={(e) => setIp(e.target.value)} />
        </div>
        <div className="netsis-alan">
          <label htmlFor="cihazKullanici">Cihaz kullanıcısı</label>
          <input id="cihazKullanici" value={kullanici} onChange={(e) => setKullanici(e.target.value)} autoComplete="off" />
        </div>
        <div className="netsis-alan">
          <label htmlFor="cihazSifre">Cihaz şifresi</label>
          <input id="cihazSifre" type="password" value={sifre} onChange={(e) => setSifre(e.target.value)} autoComplete="new-password" />
          {cihaz ? <span className="netsis-alt">Değişiklik için yeniden yazın.</span> : null}
        </div>
      </div>
      <div className="netsis-dugmeler">
        <button
          className="btn btn-secondary"
          type="button"
          disabled={!dolu || is !== ''}
          onClick={async () => {
            setIs('dene')
            const r = await testCashDeviceConnection(bilgi).catch(() => null)
            setIs('')
            if (r?.ok) bildir('success', `Cihaza bağlanıldı, bugün ${Number(r.count ?? 0)} sayım var`)
            else bildir('error', r?.message || 'Cihaza bağlanılamadı')
          }}
        >
          {is === 'dene' ? 'Deneniyor…' : 'Bağlantıyı dene'}
        </button>
        <button className="btn btn-primary" type="submit" disabled={!dolu || is !== ''}>{is === 'kaydet' ? 'Kaydediliyor…' : 'Kaydet'}</button>
      </div>
    </form>
  )
}
