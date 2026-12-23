import { useEffect, useMemo, useState } from 'react'
import { fetchImportFiles, silineceklerGetir, veriSil, type ImportFileRow, type SilinecekPozisyon, type SilmeIstegi } from '../data/api'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr } from '../domain/format'
import { Modal } from './Modal'
import type { Bildir } from './YonetimPage'

const SAYFA = 20
const TURLER = {
  dosya: ['Dosyayı sil', 'Yüklenen bir dosyayı, getirdiği kayıtlar ve bunlara bağlı hesaplarla birlikte siler.'],
  gun: ['Günü sil', 'Seçilen günün bütün verisini siler. Tek depo ya da bütün depolar seçilebilir.'],
  pozisyon: ['Pozisyon verilerini sil', 'Yalnızca seçtiğiniz pozisyonların o günkü verisini siler. Diğer pozisyonlara dokunmaz.'],
} as const
type Tur = keyof typeof TURLER
const HESAP = { yok: ['Başlanmadı', ''], taslak: ['Taslak', 'uyari'], onay: ['Onay bekliyor', 'uyari'], kapali: ['Kapandı', 'aktarilmis'] } as const
const BUTUN_DEPOLAR = '*'

function toplam(l: SilinecekPozisyon[]) {
  const t = { pozisyon: l.length, fatura: 0, tahsilat: 0, hesap: 0, kapali: 0 }
  for (const p of l) {
    t.fatura += p.fatura
    t.tahsilat += p.tahsilat
    if (p.hesap !== 'yok') t.hesap++
    if (p.hesap === 'kapali') t.kapali++
  }
  return t
}

const kilitli = (p: SilinecekPozisyon) => p.aktarilmis || p.loomis
/** Silmeyi engelleyen pozisyonlar ve önce ne yapılacağı. */
function engelMetni(l: SilinecekPozisyon[]) {
  const kodlar = (x: SilinecekPozisyon[]) => x.map((p) => p.kod).join(', ')
  const aktarilan = l.filter((p) => p.aktarilmis)
  const gonderilen = l.filter((p) => p.loomis)
  return [
    aktarilan.length > 0 ? `${kodlar(aktarilan)} Netsis'e aktarılmış. Önce Netsis Aktarımı ekranından geri alın.` : '',
    gonderilen.length > 0 ? `${kodlar(gonderilen)} nakdi Loomis'e gönderilmiş. Önce Nakit Takibi ekranından gönderimi geri alın.` : '',
  ].filter(Boolean).join(' ')
}

/** Yanlış yüklenen veriyi dosya, gün ya da pozisyon olarak siler. */
export function VeriSilme(props: { userName: string; dosyalar: ImportFileRow[]; tarih: string; depo: string; onDosyalar: (l: ImportFileRow[]) => void; bildir: Bildir }) {
  const { userName, dosyalar, bildir } = props
  const [tur, setTur] = useState<Tur>('dosya')
  const [sinir, setSinir] = useState(SAYFA)
  const [secilenTarih, setTarih] = useState(props.tarih)
  const [secilenDepo, setDepo] = useState(props.depo)
  const [secili, setSecili] = useState<string[]>([])
  const [liste, setListe] = useState<{ tarih: string; surum: number; pozisyonlar: SilinecekPozisyon[]; hata: string } | null>(null)
  const [surum, setSurum] = useState(0)
  const [onay, setOnay] = useState<{ istek: SilmeIstegi; tarih: string; baslik: string; pozisyonlar: SilinecekPozisyon[] | null } | null>(null)
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')

  const tarihler = useMemo(() => [...new Set(dosyalar.map((f) => f.fileDate ?? '').filter(Boolean))].sort().reverse(), [dosyalar])
  const tarih = tarihler.includes(secilenTarih) ? secilenTarih : (tarihler[0] ?? '')
  const depolar = useMemo(() => [...new Set(dosyalar.filter((f) => f.fileDate === tarih).map((f) => f.depotCode ?? '').filter(Boolean))].sort(), [dosyalar, tarih])
  const depo = depolar.includes(secilenDepo) || (tur === 'gun' && secilenDepo === BUTUN_DEPOLAR) ? secilenDepo : (depolar[0] ?? '')

  useEffect(() => {
    if (!tarih) return
    let gecerli = true
    silineceklerGetir(tarih)
      .then((pozisyonlar) => gecerli && setListe({ tarih, surum, pozisyonlar, hata: '' }))
      .catch((e: unknown) => gecerli && setListe({ tarih, surum, pozisyonlar: [], hata: e instanceof Error ? e.message : 'Pozisyonlar alınamadı' }))
    return () => {
      gecerli = false
    }
  }, [tarih, surum])

  const guncel = liste?.tarih === tarih && liste.surum === surum ? liste : null
  const pozisyonlar = (guncel?.pozisyonlar ?? []).filter((p) => depo === BUTUN_DEPOLAR || p.depo === depo)
  const silinebilir = pozisyonlar.filter((p) => !kilitli(p))
  const engelli = pozisyonlar.filter(kilitli)
  const secilenler = silinebilir.filter((p) => secili.includes(p.kod))
  const ozet = toplam(pozisyonlar)
  const depoAdi = depo === BUTUN_DEPOLAR ? 'bütün depolar' : depotLabel(depo)

  const degistir = (is: () => void) => {
    is()
    setSecili([])
  }
  const sor = (x: NonNullable<typeof onay>) => {
    setHata('')
    setOnay(x)
  }
  const dosyaSor = async (f: ImportFileRow) => {
    const gun = f.fileDate ?? ''
    // Dosyanın günü için gidecek kayıtlar da gösterilir; alınamazsa silme yine onayla yapılabilir.
    const l = gun ? await silineceklerGetir(gun).catch(() => null) : null
    sor({ istek: { tur: 'dosya', dosya: f.fileName }, tarih: gun, baslik: `${f.fileName} silinsin mi?`, pozisyonlar: l?.filter((p) => p.depo === f.depotCode) ?? null })
  }

  const sil = async () => {
    if (!onay) return
    setMesgul(true)
    setHata('')
    try {
      const s = await veriSil(onay.istek)
      const l = await fetchImportFiles({ userName }).catch(() => null)
      props.onDosyalar(l?.ok ? l.files : dosyalar)
      setSurum((n) => n + 1)
      setSecili([])
      setOnay(null)
      bildir('success', `Silindi: ${s.fatura} fatura, ${s.tahsilat} tahsilat, ${s.hesap} hesap.`)
    } catch (e) {
      setHata(e instanceof Error ? e.message : 'Silinemedi')
    } finally {
      setMesgul(false)
    }
  }

  const engel = onay?.pozisyonlar?.filter(kilitli) ?? []
  const gidecek = onay?.pozisyonlar ? toplam(onay.pozisyonlar) : null

  return (
    <section className="netsis-panel netsis-liste">
      <div className="yonetim-baslik">
        <div>
          <h3>Veri silme</h3>
          <p className="netsis-alt">Silinen veri geri gelmez; gerekirse dosyayı yeniden yükleyin. Netsis'e aktarılmış ya da nakdi Loomis'e gönderilmiş pozisyon silinemez; önce aktarımı ya da gönderimi geri alın.</p>
        </div>
      </div>
      <div className="silme-tur">
        <div className="netsis-secenekler" role="group" aria-label="Ne silinecek">
          {(Object.keys(TURLER) as Tur[]).map((t) => (
            <button key={t} type="button" aria-pressed={tur === t} onClick={() => degistir(() => setTur(t))}>{TURLER[t][0]}</button>
          ))}
        </div>
        <p className="netsis-alt">{TURLER[tur][1]}</p>
      </div>

      {tarihler.length === 0 && dosyalar.length === 0 ? <p className="netsis-bos">Yüklenmiş dosya yok.</p> : null}

      {tur === 'dosya' && dosyalar.length > 0 ? (
        <>
          <div className="netsis-kaydir">
            <table className="netsis-tablo">
              <thead>
                <tr><th>Dosya</th><th>Gün</th><th>Depo</th><th>Yüklenme</th><th><span className="netsis-gizli">İşlem</span></th></tr>
              </thead>
              <tbody>
                {dosyalar.slice(0, sinir).map((f) => (
                  <tr key={f.fileName}>
                    <td className="silme-ad">{f.fileName}</td>
                    <td className="netsis-no">{f.fileDate ? formatDateTr(f.fileDate) : ''}</td>
                    <td>{f.depotCode ? depotLabel(f.depotCode) : ''}</td>
                    <td className="netsis-no">{f.importedAt ? formatDateTimeTr(f.importedAt) : ''}</td>
                    <td className="netsis-islem"><button className="btn btn-secondary yonetim-sil" type="button" onClick={() => void dosyaSor(f)}>Dosyayı sil</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dosyalar.length > sinir ? <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + SAYFA)}>Daha eski dosyaları göster</button> : null}
        </>
      ) : null}

      {tur !== 'dosya' && tarih ? (
        <>
          <div className="silme-kapsam">
            <div className="netsis-alan">
              <label htmlFor="silmeTarih">Gün</label>
              <select id="silmeTarih" value={tarih} onChange={(e) => degistir(() => setTarih(e.target.value))}>
                {tarihler.map((t) => <option key={t} value={t}>{formatDateTr(t)}</option>)}
              </select>
            </div>
            <div className="netsis-alan">
              <label htmlFor="silmeDepo">Depo</label>
              <select id="silmeDepo" value={depo} onChange={(e) => degistir(() => setDepo(e.target.value))}>
                {depolar.map((d) => <option key={d} value={d}>{depotLabel(d)}</option>)}
                {tur === 'gun' && depolar.length > 1 ? <option value={BUTUN_DEPOLAR}>Bütün depolar</option> : null}
              </select>
            </div>
            {tur === 'gun' ? (
              <button
                className="btn btn-danger"
                type="button"
                disabled={!guncel || !!guncel.hata || engelli.length > 0}
                onClick={() => sor({ istek: { tur: 'gun', tarih, depo: depo === BUTUN_DEPOLAR ? '' : depo, butunDepolar: depo === BUTUN_DEPOLAR }, tarih, baslik: `${formatDateTr(tarih)}, ${depoAdi} silinsin mi?`, pozisyonlar })}
              >
                Günü sil
              </button>
            ) : (
              <button
                className="btn btn-danger"
                type="button"
                disabled={secilenler.length === 0}
                onClick={() => sor({ istek: { tur: 'pozisyon', tarih, depo, pozisyonlar: secilenler.map((p) => p.kod) }, tarih, baslik: secilenler.length === 1 ? `${secilenler[0].kod} verileri silinsin mi?` : `${secilenler.length} pozisyonun verileri silinsin mi?`, pozisyonlar: secilenler })}
              >
                {secilenler.length > 1 ? `${secilenler.length} pozisyonu sil` : 'Seçileni sil'}
              </button>
            )}
          </div>
          {guncel?.hata ? <div className="netsis-bildirim sorun" role="alert">{guncel.hata}</div> : null}
          {tur === 'gun' && engelli.length > 0 ? (
            <div className="netsis-bildirim sorun" role="status">Bu gün silinemez: {engelMetni(engelli)}</div>
          ) : null}
          <div className="netsis-kaydir netsis-satirlar">
            <table className="netsis-tablo">
              <thead>
                <tr>
                  {tur === 'pozisyon' ? (
                    <th className="netsis-secim-kutusu">
                      <input type="checkbox" aria-label="Hepsini seç" checked={silinebilir.length > 0 && secilenler.length === silinebilir.length} disabled={silinebilir.length === 0} onChange={(e) => setSecili(e.target.checked ? silinebilir.map((p) => p.kod) : [])} />
                    </th>
                  ) : null}
                  <th>Pozisyon</th>
                  {depo === BUTUN_DEPOLAR ? <th>Depo</th> : null}
                  <th>Temsilci</th>
                  <th className="td-num">Fatura</th>
                  <th className="td-num">Tahsilat</th>
                  <th>Hesap</th>
                </tr>
              </thead>
              <tbody>
                {!guncel ? <tr><td colSpan={7} className="netsis-bos-satir">Pozisyonlar alınıyor…</td></tr> : null}
                {guncel && !guncel.hata && pozisyonlar.length === 0 ? <tr><td colSpan={7} className="netsis-bos-satir">Bu günde pozisyon yok.</td></tr> : null}
                {pozisyonlar.map((p) => (
                  <tr key={`${p.depo}|${p.kod}`} className={tur === 'pozisyon' && secili.includes(p.kod) && !kilitli(p) ? 'secili' : ''}>
                    {tur === 'pozisyon' ? (
                      <td className="netsis-secim-kutusu">
                        <input id={`sil-${p.kod}`} type="checkbox" disabled={kilitli(p)} checked={!kilitli(p) && secili.includes(p.kod)} onChange={(e) => setSecili(e.target.checked ? [...secili, p.kod] : secili.filter((k) => k !== p.kod))} />
                      </td>
                    ) : null}
                    <td><strong>{tur === 'pozisyon' ? <label htmlFor={`sil-${p.kod}`}>{p.kod}</label> : p.kod}</strong></td>
                    {depo === BUTUN_DEPOLAR ? <td>{depotLabel(p.depo)}</td> : null}
                    <td>{p.ad}</td>
                    <td className="td-num">{p.fatura}</td>
                    <td className="td-num">{p.tahsilat}</td>
                    <td>{p.aktarilmis ? <span className="netsis-rozet sorun">Netsis'e aktarıldı</span> : null}{p.aktarilmis && p.loomis ? ' ' : null}{p.loomis ? <span className="netsis-rozet sorun">Loomis'e gönderildi</span> : null}{kilitli(p) ? null : <span className={`netsis-rozet ${HESAP[p.hesap][1]}`}>{HESAP[p.hesap][0]}</span>}</td>
                  </tr>
                ))}
              </tbody>
              {tur === 'gun' && pozisyonlar.length > 0 ? (
                <tfoot><tr><td colSpan={depo === BUTUN_DEPOLAR ? 3 : 2}>{ozet.pozisyon} pozisyon</td><td className="td-num">{ozet.fatura}</td><td className="td-num">{ozet.tahsilat}</td><td>{ozet.kapali} kapanmış hesap</td></tr></tfoot>
              ) : null}
            </table>
          </div>
        </>
      ) : null}

      {onay ? (
        <Modal title={onay.baslik} open onClose={() => !mesgul && setOnay(null)}>
          {onay.istek.tur === 'pozisyon' ? <p className="netsis-ozet">{formatDateTr(onay.istek.tarih)}, {depotLabel(onay.istek.depo)}: <strong>{onay.istek.pozisyonlar.join(', ')}</strong></p> : null}
          {gidecek ? (
            <dl className="netsis-rakamlar">
              {onay.istek.tur !== 'pozisyon' ? <div><dt>Pozisyon</dt><dd>{gidecek.pozisyon}</dd></div> : null}
              <div><dt>Fatura</dt><dd>{gidecek.fatura}</dd></div>
              <div><dt>Tahsilat</dt><dd>{gidecek.tahsilat}</dd></div>
              <div><dt>Girilmiş hesap</dt><dd>{gidecek.hesap}</dd></div>
              <div className={gidecek.kapali ? 'sorun' : ''}><dt>Kapanmış hesap</dt><dd>{gidecek.kapali}</dd></div>
            </dl>
          ) : null}
          <p className="netsis-ozet">Kayıtlar, ödeme tipi değişiklikleri ve girilen hesaplar silinir. Bu işlem geri alınamaz.</p>
          {engel.length > 0 ? <div className="netsis-bildirim sorun" role="alert">Silinemez: {engelMetni(engel)}</div> : null}
          {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
          <div className="netsis-dugmeler">
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={() => setOnay(null)}>Vazgeç</button>
            <button className="btn btn-danger" type="button" disabled={mesgul || engel.length > 0} onClick={() => void sil()}>{mesgul ? 'Siliniyor…' : 'Kalıcı olarak sil'}</button>
          </div>
        </Modal>
      ) : null}
    </section>
  )
}
