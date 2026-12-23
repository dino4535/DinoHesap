import { useEffect, useState } from 'react'
import { netsisAyarOku, netsisAyarYaz, netsisTanimlar, type NetsisAyar, type SubeAyari, type Tanim } from '../data/netsis'
import { Modal } from './Modal'

const DEPOLAR = [['DIST2F', 'Manisa'], ['DIST2K', 'İzmir'], ['DIST28', 'Salihli']] as const
const ODEME = [['Nakit', 'Nakit'], ['Havale', 'Havale'], ['NakitVeHavale', 'Nakit + havale'], ['Vadeli', 'Vadeli']] as const
const ALANLAR: Array<[keyof SubeAyari, string]> = [
  ['sube', 'Şube'], ['kasa', 'Kasa'], ['kasaSubesi', 'Kasa şubesi'], ['depo', 'Depo no'], ['proje', 'Proje'], ['satisHesabi', 'Satış hesabı'],
  ['kdvHesabi', 'Hesaplanan KDV'], ['ozelMatrahHesabi', 'Özel matrah'], ['cariHesapOneki', 'Yeni cari hesabı'],
]
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

export function NetsisAyarModal(props: { onKapat: (degisti: boolean) => void }) {
  const [ayar, setAyar] = useState<NetsisAyar | null>(null)
  const [sirketler, setSirketler] = useState<string[]>([])
  const [yazilabilir, setYazilabilir] = useState<string[]>([])
  const [tanimlar, setTanimlar] = useState<{ kasalar: Tanim[]; odemeKodlari: Tanim[] } | null>(null)
  const [mesaj, setMesaj] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [onay, setOnay] = useState('')

  useEffect(() => {
    netsisAyarOku().then(
      (x) => {
        setAyar(x.ayar)
        setSirketler(x.sirketler)
        setYazilabilir(x.yazilabilir)
        if (x.sirketler.length === 0) setMesaj('Netsis kontrol servisine ulaşılamadı. Şirket listesi alınamadı.')
      },
      (e) => setMesaj(hataMetni(e)),
    )
  }, [])

  const calistir = async (is: () => Promise<void>) => {
    setMesgul(true)
    setMesaj('')
    try {
      await is()
    } catch (e) {
      setMesaj(hataMetni(e))
    } finally {
      setMesgul(false)
    }
  }
  const canli = !!ayar && !/^TEST/i.test(ayar.sirket)
  const alan = (depo: string, ad: keyof SubeAyari, deger: string) => setAyar((a) => a && { ...a, depolar: { ...a.depolar, [depo]: { ...a.depolar[depo], [ad]: deger } } })

  return (
    <Modal title="Netsis ayarları" open onClose={() => props.onKapat(false)} size="wide">
      {mesaj ? <div className="netsis-bildirim sorun" role="alert">{mesaj}</div> : null}
      {ayar ? (
        <div className="netsis-ayar">
          <div className="netsis-secim">
            <div>
              <label htmlFor="ayarSirket">Şirket</label>
              <select id="ayarSirket" value={ayar.sirket} onChange={(e) => setAyar({ ...ayar, sirket: e.target.value, otomatikAktar: false })}>
                {Array.from(new Set([ayar.sirket, ...sirketler])).map((s) => (
                  <option key={s} value={s}>{yazilabilir.includes(s) ? s : `${s} (yalnızca kontrol)`}</option>
                ))}
              </select>
            </div>
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={() => calistir(async () => setTanimlar(await netsisTanimlar(ayar.sirket)))}>
              Kasa ve ödeme kodlarını Netsis'ten getir
            </button>
          </div>
          <p className="netsis-alt">Yalnızca sunucu ayarında açılmış şirketler listelenir. Canlı şirkete yazmak sunucuda ayrıca onaylanmalıdır.</p>
          <label className="netsis-onay-kutu">
            <input type="checkbox" checked={ayar.otomatikAktar === true} onChange={(e) => setAyar({ ...ayar, otomatikAktar: e.target.checked })} />
            <span>
              Hesap kapanınca kendiliğinden aktar
              <span className="netsis-alt">Yalnızca hatası ve uyarısı olmayan, torbası tutan pozisyon aktarılır. Diğerleri bu sayfada bekler.</span>
            </span>
          </label>

          {ayar.otomatikAktar && canli ? (
            <div className="netsis-onay-sirket">
              <div className="netsis-canli">Canlı şirkette hesap kapanınca belgeler sorulmadan gerçek muhasebeye yazılır.</div>
              <label htmlFor="otomatikOnay">Onaylamak için şirket adını yazın: {ayar.sirket}</label>
              <input id="otomatikOnay" value={onay} onChange={(e) => setOnay(e.target.value)} autoComplete="off" />
            </div>
          ) : null}

          <h3>Depolar</h3>
          <div className="netsis-ayar-tablo">
            <table className="mini-table">
              <thead>
                <tr>
                  <th></th>
                  {DEPOLAR.map(([kod, ad]) => (
                    <th key={kod}>{ad}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ALANLAR.map(([k, baslik]) => (
                  <tr key={k}>
                    <td>{baslik}</td>
                    {DEPOLAR.map(([kod, ad]) => (
                      <td key={kod}>
                        <input aria-label={`${ad} ${baslik}`} list={k === 'kasa' ? 'netsisKasalar' : undefined} value={ayar.depolar[kod]?.[k] ?? ''} onChange={(e) => alan(kod, k, e.target.value)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id="netsisKasalar">
              {tanimlar?.kasalar.map((k) => (
                <option key={k.kod} value={k.kod}>{k.ad}</option>
              ))}
            </datalist>
          </div>

          <h3>Ödeme kodları</h3>
          <p className="netsis-alt">Faturaya yazılacak Netsis ödeme kodu. Boş bırakılan tipte kod yazılmaz.</p>
          <div className="netsis-secim">
            {ODEME.map(([k, ad]) => (
              <div key={k}>
                <label htmlFor={`odeme${k}`}>{ad}</label>
                <input id={`odeme${k}`} list="netsisOdeme" value={ayar.odemeKodlari[k] ?? ''} onChange={(e) => setAyar({ ...ayar, odemeKodlari: { ...ayar.odemeKodlari, [k]: e.target.value } })} />
              </div>
            ))}
            <datalist id="netsisOdeme">
              {tanimlar?.odemeKodlari.map((k) => (
                <option key={k.kod} value={k.kod}>{k.ad}</option>
              ))}
            </datalist>
          </div>
          {tanimlar ? <p className="netsis-alt">{tanimlar.kasalar.length} kasa ve {tanimlar.odemeKodlari.length} ödeme kodu alındı. Kutulara tıklayınca listelenir.</p> : null}

          <div className="netsis-dugmeler">
            <button className="btn btn-secondary" type="button" onClick={() => props.onKapat(false)}>
              Vazgeç
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={mesgul}
              onClick={() =>
                calistir(async () => {
                  await netsisAyarYaz(ayar, onay.trim())
                  props.onKapat(true)
                })
              }
            >
              Kaydet
            </button>
          </div>
        </div>
      ) : mesaj ? null : (
        <p>Yükleniyor…</p>
      )}
    </Modal>
  )
}
