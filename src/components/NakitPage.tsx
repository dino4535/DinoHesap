import { useEffect, useState } from 'react'
import type { ImportFileRow } from '../data/api'
import { depotLabel } from '../domain/depo'
import { aralikHatasi, bugun, depoListesi, varsayilanAralik, type Aralik } from '../domain/nakit'
import { NakitGunleri } from './NakitGunleri'
import { NakitKasa } from './NakitKasa'
import { NakitLoomis } from './NakitLoomis'

const SEKMELER = [['gunler', 'Günlük nakit'], ['loomis', 'Loomis gönderimleri'], ['kasa', 'Netsis kasası ile karşılaştır']] as const
type Sekme = (typeof SEKMELER)[number][0]

/** Kapanan hesaplardan depoya giren nakit, Loomis'e gönderilmesi ve Netsis kasasıyla karşılaştırılması. */
export function NakitPage(props: { yazabilir: boolean; tarih: string; depo: string; dosyalar: ImportFileRow[] }) {
  const [aralik, setAralik] = useState<Aralik>(() => ({ ...varsayilanAralik(props.tarih, bugun()), depo: props.depo }))
  const [sekme, setSekme] = useState<Sekme>('gunler')
  const [surum, setSurum] = useState(0)
  const [bildirim, setBildirim] = useState<{ mesaj: string } | null>(null)
  const depolar = depoListesi(props.dosyalar, aralik.depo)
  const hata = aralikHatasi(aralik.bas, aralik.bit)
  const degistir = (x: Partial<Aralik>) => setAralik((a) => ({ ...a, ...x }))
  const yenile = () => setSurum((n) => n + 1)
  const degisti = (mesaj: string) => {
    setBildirim({ mesaj })
    yenile()
  }
  useEffect(() => {
    if (!bildirim) return
    const z = window.setTimeout(() => setBildirim(null), 7000)
    return () => window.clearTimeout(z)
  }, [bildirim])

  return (
    <div className="netsis nakit">
      <div className="netsis-ust nakit-ust">
        <div className="netsis-alan">
          <label htmlFor="nakitBas">Başlangıç</label>
          <input id="nakitBas" type="date" value={aralik.bas} max={aralik.bit || undefined} onChange={(e) => degistir({ bas: e.target.value })} />
        </div>
        <div className="netsis-alan">
          <label htmlFor="nakitBit">Bitiş</label>
          <input id="nakitBit" type="date" value={aralik.bit} min={aralik.bas || undefined} onChange={(e) => degistir({ bit: e.target.value })} />
        </div>
        <div className="netsis-alan">
          <label htmlFor="nakitDepo">Depo</label>
          <select id="nakitDepo" value={aralik.depo} onChange={(e) => degistir({ depo: e.target.value })}>
            <option value="">Bütün depolar</option>
            {depolar.map((d) => <option key={d} value={d}>{depotLabel(d)}</option>)}
          </select>
        </div>
        <div className="netsis-ust-islem">
          <button className="btn btn-secondary" type="button" disabled={!!hata} onClick={yenile}>Yenile</button>
        </div>
      </div>

      <div className="netsis-panel netsis-liste">
        <div className="netsis-sekmeler" role="tablist" aria-label="Nakit takibi">
          {SEKMELER.map(([k, ad]) => (
            <button key={k} id={`nakitSekme-${k}`} type="button" role="tab" aria-selected={sekme === k} aria-controls="nakitIcerik" onClick={() => setSekme(k)}>{ad}</button>
          ))}
        </div>
        <div id="nakitIcerik" role="tabpanel" aria-labelledby={`nakitSekme-${sekme}`}>
          {hata ? (
            <div className="nakit-sekme"><p className="netsis-bildirim uyari" role="status">{hata}</p></div>
          ) : (
            <>
              {/* Öbür sekmelere bakıp dönünce seçim kaybolmasın diye açık kalır. */}
              <div className="nakit-sekme" hidden={sekme !== 'gunler'}><NakitGunleri yazabilir={props.yazabilir} aralik={aralik} surum={surum} onDegisti={degisti} onYenile={yenile} /></div>
              {sekme === 'loomis' ? <div className="nakit-sekme"><NakitLoomis yazabilir={props.yazabilir} aralik={aralik} surum={surum} onDegisti={degisti} onYenile={yenile} /></div> : null}
              {sekme === 'kasa' ? (
                <div className="nakit-sekme">
                  {aralik.depo ? (
                    <NakitKasa yazabilir={props.yazabilir} aralik={aralik} surum={surum} onDegisti={degisti} />
                  ) : (
                    <div className="nakit-depo-sor">
                      <p>Her deponun Netsis kasası ayrıdır. Hangi depoyu karşılaştıralım?</p>
                      <div>{depolar.map((d) => <button key={d} className="btn btn-secondary" type="button" onClick={() => degistir({ depo: d })}>{depotLabel(d)}</button>)}</div>
                    </div>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="toast-stack" role="status">
        {bildirim ? (
          <div className="toast success">
            <div className="toast-message">{bildirim.mesaj}</div>
            <button className="toast-close" type="button" aria-label="Bildirimi kapat" onClick={() => setBildirim(null)}>×</button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
