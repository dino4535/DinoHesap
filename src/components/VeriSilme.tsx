import { useMemo, useState } from 'react'
import { deleteDataByDateDepot, deleteDataByImportFile, fetchImportFiles, type ImportFileRow } from '../data/api'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr } from '../domain/format'
import { gunlereAyir } from '../domain/yuklemeler'
import { Modal } from './Modal'
import type { Bildir } from './YonetimPage'

const SAYFA = 20
type Silinecek = { tur: 'gun'; tarih: string; depo: string; dosyalar: string[] } | { tur: 'dosya'; ad: string }

/** Yüklenen günler ve dosyaları; ikisi de tek yerden silinir. */
export function VeriSilme(props: { userName: string; dosyalar: ImportFileRow[]; onDosyalar: (l: ImportFileRow[]) => void; bildir: Bildir }) {
  const { userName, bildir } = props
  const gunler = useMemo(() => gunlereAyir(props.dosyalar), [props.dosyalar])
  const [sinir, setSinir] = useState(SAYFA)
  const [secim, setSecim] = useState<Silinecek | null>(null)
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')

  const sil = async (x: Silinecek) => {
    setMesgul(true)
    setHata('')
    const r = await (x.tur === 'gun' ? deleteDataByDateDepot({ userName, date: x.tarih, depot: x.depo }) : deleteDataByImportFile({ userName, fileName: x.ad })).catch(() => null)
    if (!r?.ok) {
      setMesgul(false)
      setHata(r?.message || 'Silinemedi')
      return
    }
    const l = await fetchImportFiles({ userName }).catch(() => null)
    if (l?.ok) props.onDosyalar(l.files)
    setMesgul(false)
    setSecim(null)
    bildir('success', x.tur === 'gun' ? `${formatDateTr(x.tarih)} ${depotLabel(x.depo)} verileri silindi` : `${x.ad} silindi`)
  }

  return (
    <section className="netsis-panel netsis-liste">
      <div className="yonetim-baslik">
        <div>
          <h3>Veri silme</h3>
          <p className="netsis-alt">Yanlış yüklenen günü ya da dosyayı siler. Silinen veri geri gelmez. Netsis'e aktarılmış pozisyonu olan gün silinemez, önce aktarım geri alınmalıdır.</p>
        </div>
      </div>
      <div className="netsis-kaydir">
        <table className="netsis-tablo yonetim-gunler">
          <thead>
            <tr>
              <th>Gün ve depo</th>
              <th>Yüklenen dosya</th>
              <th><span className="netsis-gizli">İşlem</span></th>
            </tr>
          </thead>
          <tbody>
            {gunler.length === 0 ? (
              <tr><td colSpan={3} className="netsis-bos-satir">Yüklenmiş dosya yok.</td></tr>
            ) : null}
            {gunler.slice(0, sinir).map((g) => (
              <tr key={`${g.tarih}|${g.depo}`}>
                <td>
                  <strong>{g.tarih ? formatDateTr(g.tarih) : 'Tarihsiz'}</strong>
                  <div className="netsis-alt">{depotLabel(g.depo) || 'Depo yok'}</div>
                </td>
                <td>
                  <ul>
                    {g.dosyalar.map((f) => (
                      <li key={f.fileName}>
                        <span>
                          {f.fileName}
                          <span className="netsis-alt">{f.importedAt ? formatDateTimeTr(f.importedAt) : ''}</span>
                        </span>
                        <button className="netsis-baglanti" type="button" onClick={() => setSecim({ tur: 'dosya', ad: f.fileName })}>Dosyayı sil</button>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="netsis-islem">
                  {g.tarih && g.depo ? <button className="btn btn-secondary yonetim-sil" type="button" onClick={() => setSecim({ tur: 'gun', tarih: g.tarih, depo: g.depo, dosyalar: g.dosyalar.map((f) => f.fileName) })}>Günü sil</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {gunler.length > sinir ? <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + SAYFA)}>Daha eski günleri göster</button> : null}
      {secim ? (
        <Modal title={secim.tur === 'gun' ? `${formatDateTr(secim.tarih)} ${depotLabel(secim.depo)} silinsin mi?` : 'Dosya silinsin mi?'} open onClose={() => !mesgul && setSecim(null)}>
          <p className="netsis-ozet">
            {secim.tur === 'gun'
              ? `Bu günün ${secim.dosyalar.length} dosyası, bütün pozisyonları, ödeme tipi değişiklikleri ve kapatılmış hesapları silinir.`
              : `${secim.ad} dosyasından gelen kayıtlar ve bunlara bağlı hesaplar silinir.`}{' '}
            Bu işlem geri alınamaz.
          </p>
          {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
          <div className="netsis-dugmeler">
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={() => setSecim(null)}>Vazgeç</button>
            <button className="btn btn-danger" type="button" disabled={mesgul} onClick={() => void sil(secim)}>{mesgul ? 'Siliniyor…' : 'Kalıcı olarak sil'}</button>
          </div>
        </Modal>
      ) : null}
    </section>
  )
}
