using System;
using System.Collections.Generic;

namespace DinoAktarim
{
    public class NetsisKalem
    {
        public string StokKodu; public decimal Miktar, Fiyat, PerakendeFiyat;
        /// <summary>Satırın KDV dahil iskonto tutarı.</summary>
        public decimal IskontoTutari;
        public decimal IskontoYuzde => Miktar * Fiyat > 0 ? IskontoTutari * 100 / (Miktar * Fiyat) : 0;
    }

    public class NetsisFatura
    {
        public string No, YasalNo, CariKod, CariAd, VergiNo, Plasiyer, Proje, KasaKodu;
        /// <summary>Kaynak dosyadaki benzersiz fatura kodu.</summary>
        public string DisRef;
        /// <summary>Netsis ödeme kodu; tanımlı değilse null.</summary>
        public string OdemeKodu;
        /// <summary>Cari kartı yoksa faturayla birlikte açılacak cari.</summary>
        public YeniCari YeniCari;
        public DateTime Tarih, Vade;
        public int VadeGun, Depo;
        public bool Kapali;
        /// <summary>Açık faturada dosyadaki nakit ödeme; faturayla birlikte kasaya tahsilat olarak yazılır.</summary>
        public decimal NakitTahsilat;
        public decimal IskontoTutari, KdvOrani, BeklenenToplam, BeklenenKdv;
        public List<NetsisKalem> Kalemler = new List<NetsisKalem>();
    }

    public class YeniCari { public string HesapOneki, Kod, Ad, VergiNo, RuhsatNo, Plasiyer, RaporKodu5; public int Sube; }

    public class NetsisTahsilat
    {
        public string FisNo, KasaKodu, CariKod, CariAd, FaturaNo, Plasiyer, Proje, Aciklama;
        public DateTime Tarih;
        public decimal Tutar;
    }

    public class StokBilgi { public string Kod; public decimal PerakendeFiyat; }
    public class KasaHareketi { public string FisNo, CariKod; public DateTime Tarih; public decimal Tutar; }

    public class FaturaSonucu
    {
        /// <summary>Kaydetmeden hesaplamada null.</summary>
        public string KayitliNo;
        public decimal Toplam, Kdv;
        public List<string> Notlar = new List<string>();
    }

    /// <summary>Bu programın Netsis'e yazdığı, silinebilecek belge.</summary>
    public class YazilanBelge
    {
        public bool Fatura, Efatura, Secili, Silindi;
        public string No, CariKod, CariAd, Anahtar, Sonuc = "";
        public int Sube; public DateTime Tarih, Kayit; public decimal Tutar;
    }

    /// <summary>Kullanıcıya olduğu gibi gösterilebilecek hata.</summary>
    public class AktarimHatasi : Exception
    {
        public AktarimHatasi(string mesaj, Exception ic = null) : base(mesaj, ic) { }
    }

    /// <summary>Belge kayıt anında Netsis'te bulundu; hata değil, atlanır.</summary>
    public class ZatenKayitliHatasi : AktarimHatasi { public ZatenKayitliHatasi(string mesaj) : base(mesaj) { } }

    /// <summary>Tek şirket ve şubeye açılmış Netsis oturumu. Yalnızca açıldığı thread'de kullanılır.</summary>
    public interface INetsisOturum : IDisposable
    {
        Dictionary<string, StokBilgi> Stoklar(IEnumerable<string> kodlar);
        HashSet<string> Cariler(IEnumerable<string> kodlar);
        /// <summary>Kayıtlı satış faturaları, "no|cari" biçiminde.</summary>
        HashSet<string> Faturalar(IEnumerable<string> nolar);
        /// <summary>Verilen fiş numaralarıyla kasaya girmiş kayıtlar; tarih ve kasa ayırmaz.</summary>
        List<KasaHareketi> KasaFisleri(IEnumerable<string> fisNolar);
        List<KasaHareketi> KasaTahsilatlari(string kasa, DateTime ilk, DateTime son);
        void CariAc(YeniCari cari);
        FaturaSonucu FaturaIsle(NetsisFatura fatura, bool kaydet);
        void TahsilatYaz(NetsisTahsilat tahsilat, bool kaydet);
        /// <summary>Verilen fiş numaralarıyla kasadan cariye yapılmış çıkışlar, "fiş|cari" biçiminde.</summary>
        HashSet<string> KasaCikislari(IEnumerable<string> fisNolar);
        /// <summary>Kasadan cariye çıkış: cari borçlanır (temsilci açığı).</summary>
        void KasaCikisYaz(NetsisTahsilat cikis, bool kaydet);
        /// <summary>Netsis'te bulunan belgeyi bu uygulama mı yazdı?</summary>
        bool Bizim(string tur, string belgeNo, string cariKod);
        /// <summary>Aktarımdan önce topluca okunabilecek bilgileri okur.</summary>
        void Hazirla(IEnumerable<NetsisFatura> faturalar);
        /// <summary>Mükerrer kontrolünü kayıt işleminin içinde yapıyor mu? Yapıyorsa ayrıca sorulmaz.</summary>
        bool MukerreriKendiDenetler { get; }
        /// <summary>Cari kartı henüz olmayan fatura kaydetmeden denenebilir mi?</summary>
        bool YeniCariDenenir { get; }
        /// <summary>Tahsilat kaydetmeden denenebilir mi?</summary>
        bool TahsilatDenenir { get; }
    }
}
