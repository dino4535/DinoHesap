using System;
using System.Collections.Generic;
using System.Linq;

namespace DinoAktarim
{
    /// <summary>Netsis'e bağlanmayan, bellekte çalışan oturum: --demo ve testler için.</summary>
    public class DemoOturum : INetsisOturum
    {
        public readonly Dictionary<string, StokBilgi> StokTablosu = new Dictionary<string, StokBilgi>();
        public readonly HashSet<string> CariTablosu = new HashSet<string>(), FaturaTablosu = new HashSet<string>();
        public readonly List<KasaHareketi> KasaTablosu = new List<KasaHareketi>();
        public readonly List<YeniCari> AcilanCariler = new List<YeniCari>();
        public Func<NetsisFatura, decimal> KdvHesabi = f => Kurallar.OzelMatrahKdv(f.Kalemler, f.KdvOrani);
        public Action<NetsisFatura> KayitSonrasi = f => { };

        public Dictionary<string, StokBilgi> Stoklar(IEnumerable<string> k) => k.Where(StokTablosu.ContainsKey).ToDictionary(x => x, x => StokTablosu[x]);
        public HashSet<string> Cariler(IEnumerable<string> k) => new HashSet<string>(k.Where(CariTablosu.Contains));
        public HashSet<string> Faturalar(IEnumerable<string> n) { var s = new HashSet<string>(n); return new HashSet<string>(FaturaTablosu.Where(x => s.Contains(x.Split('|')[0]))); }
        public List<KasaHareketi> KasaFisleri(IEnumerable<string> n) { var s = new HashSet<string>(n); return KasaTablosu.Where(k => s.Contains(k.FisNo)).ToList(); }
        public List<KasaHareketi> KasaTahsilatlari(string kasa, DateTime a, DateTime b) => KasaTablosu.Where(k => k.Tarih >= a && k.Tarih <= b).ToList();
        public void CariAc(YeniCari c) { AcilanCariler.Add(c); CariTablosu.Add(c.Kod); }

        public bool MukerreriKendiDenetler => false;
        public void Hazirla(IEnumerable<NetsisFatura> f) { }
        public bool YeniCariDenenir => true;
        public bool TahsilatDenenir => true;

        public FaturaSonucu FaturaIsle(NetsisFatura f, bool kaydet)
        {
            var toplam = Math.Round(f.Kalemler.Sum(k => k.Miktar * k.Fiyat - k.IskontoTutari), 2);
            var r = new FaturaSonucu { Toplam = toplam, Kdv = KdvHesabi(f) };
            TutarDenetimi.Kontrol(f, r.Toplam, r.Kdv, 0.05m);
            if (!kaydet) return r;
            if (f.YeniCari != null) CariAc(f.YeniCari);
            FaturaTablosu.Add(f.No + "|" + f.CariKod);
            if (f.NakitTahsilat > 0) { KasaTablosu.Add(new KasaHareketi { FisNo = f.No, CariKod = f.CariKod, Tarih = f.Tarih, Tutar = f.NakitTahsilat }); r.Notlar.Add($"Nakit {f.NakitTahsilat:N2} kasaya yazıldı"); }
            KayitSonrasi(f);
            r.KayitliNo = f.No;
            return r;
        }

        public void TahsilatYaz(NetsisTahsilat t, bool kaydet) { if (kaydet) KasaTablosu.Add(new KasaHareketi { FisNo = t.FisNo, CariKod = t.CariKod, Tarih = t.Tarih, Tutar = t.Tutar }); }
        public readonly List<KasaHareketi> CikisTablosu = new List<KasaHareketi>();
        public HashSet<string> KasaCikislari(IEnumerable<string> n) { var s = new HashSet<string>(n); return new HashSet<string>(CikisTablosu.Where(k => s.Contains(k.FisNo)).Select(k => k.FisNo + "|" + k.CariKod)); }
        public void KasaCikisYaz(NetsisTahsilat t, bool kaydet) { if (kaydet) CikisTablosu.Add(new KasaHareketi { FisNo = t.FisNo, CariKod = t.CariKod, Tarih = t.Tarih, Tutar = t.Tutar }); }
        public bool Bizim(string tur, string no, string cari) => false;
        public void Dispose() { }
    }
}
