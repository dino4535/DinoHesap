using System;
using System.Collections.Generic;
using Newtonsoft.Json;

namespace DinoAktarim
{
    public class SubeAyari
    {
        public string Ad { get; set; } = "";
        public int Sube { get; set; }
        public string Kasa { get; set; } = "";
        /// <summary>Tahsilatın yazılacağı şube; boşsa fatura şubesi.</summary>
        public int? KasaSubesi { get; set; }
        public string Proje { get; set; } = "1";
        public int Depo { get; set; }
        /// <summary>600: KDV'siz satış.</summary>
        public string SatisHesabi { get; set; } = "";
        /// <summary>391: bayiye satış tutarının içindeki KDV.</summary>
        public string KdvHesabi { get; set; } = "";
        /// <summary>391: bayi kârının KDV'si.</summary>
        public string OzelMatrahHesabi { get; set; } = "";
        /// <summary>Satış iskontoları (borç çalışır). Boşsa iskontolu fatura yazılmaz.</summary>
        public string IskontoHesabi { get; set; } = "";
        /// <summary>Yeni açılan cari hesaplarının başlangıcı, ör. 120-04-99-</summary>
        public string CariHesapOneki { get; set; } = "";
        /// <summary>E-fatura dizaynı; boşsa eski programdaki eşleme.</summary>
        public string Xslt { get; set; } = "";
        [JsonIgnore] public string XsltYolu => !string.IsNullOrWhiteSpace(Xslt) ? Xslt.Trim() : $@"D:\Netsis\Standard9\TemelSet\XSLT\E_{(Sube == 2 ? "MNS" : Sube == 4 ? "IZM" : "SLH")}NOR.xslt";

        public SubeAyari Kopya() => (SubeAyari)MemberwiseClone();

        /// <summary>Eski programda hesabı bilinen şubelerin (2, 4, 7) boş alanlarını doldurur. Diğerleri elle tanımlanır.</summary>
        public SubeAyari BosHesaplariDoldur()
        {
            if (Sube >= 0 && string.IsNullOrWhiteSpace(CariHesapOneki)) CariHesapOneki = $"120-{Sube:D2}-99-";
            if (Sube != 2 && Sube != 4 && Sube != 7) return this;
            if (string.IsNullOrWhiteSpace(SatisHesabi)) SatisHesabi = $"600-{Sube:D2}-01-0001";
            if (string.IsNullOrWhiteSpace(KdvHesabi)) KdvHesabi = $"391-{Sube:D2}-01-0003";
            if (string.IsNullOrWhiteSpace(OzelMatrahHesabi)) OzelMatrahHesabi = $"391-{Sube:D2}-01-0004";
            return this;
        }
        /// <summary>Tanımlanmamış ilk hesabın adı; hepsi varsa null.</summary>
        public string EksikHesap() => string.IsNullOrWhiteSpace(SatisHesabi) ? "satış hesabını" : string.IsNullOrWhiteSpace(KdvHesabi) ? "hesaplanan KDV hesabını" : string.IsNullOrWhiteSpace(OzelMatrahHesabi) ? "özel matrah hesabını" : string.IsNullOrWhiteSpace(CariHesapOneki) ? "yeni cari başlangıcını" : null;
        public override string ToString() => string.IsNullOrWhiteSpace(Ad) ? $"Şube {Sube}" : $"{Sube} – {Ad}";
    }

    public class KasaAyari
    {
        public string Kod { get; set; } = "";
        public string Ad { get; set; } = "";
        /// <summary>Kasa hareketinin yazılacağı şube; fatura şubesinden farklı olabilir.</summary>
        public int? Sube { get; set; }
    }

    public enum OdemeTipi { Nakit, Havale, NakitVeHavale, Vadeli }

    /// <summary>Kuralların kullandığı ayarlar. Bağlantı bilgisi sunucu ortamından, diğerleri istekle gelir.</summary>
    public class Ayarlar
    {
        public string SqlSunucu = "", VtKullanici = "", VtSifre = "";
        public decimal KdvOrani = 20, Tolerans = 0.05m;
        public string CariRaporKodu5 = "SIGARA";
        /// <summary>Ödeme tipinin Netsis'teki ödeme kodu (TBLCAODEMAS). Boşsa faturaya ödeme kodu yazılmaz.</summary>
        public Dictionary<OdemeTipi, string> OdemeKodlari = new Dictionary<OdemeTipi, string>();
        public string OdemeKodu(OdemeTipi t) => OdemeKodlari.TryGetValue(t, out var k) && !string.IsNullOrWhiteSpace(k) ? k.Trim() : null;
        public string Json() => JsonConvert.SerializeObject(this);
        public static Ayarlar JsonOku(string j) => JsonConvert.DeserializeObject<Ayarlar>(j, new JsonSerializerSettings { ObjectCreationHandling = ObjectCreationHandling.Replace }) ?? new Ayarlar();
    }

    public static class Gunluk
    {
        public static bool Kapali;
        public static void Yaz(string m) { if (!Kapali) Console.WriteLine($"{DateTime.Now:HH:mm:ss} {m}"); }
        public static void Hata(string yer, Exception ex) => Yaz($"HATA {yer}: {ex}");

        /// <summary>Sorgu sürelerinin yazıldığı dosya (SURE_DOSYASI); boşsa yazılmaz. Belge, cari ve tutar içermez.</summary>
        public static string SureDosyasi = Environment.GetEnvironmentVariable("SURE_DOSYASI") ?? "";
        static readonly object _sureKilidi = new object();
        public static void Sure(string m)
        {
            Yaz(m); if (SureDosyasi == "") return;
            try { lock (_sureKilidi) System.IO.File.AppendAllText(SureDosyasi, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {m}{Environment.NewLine}"); }
            catch (Exception ex) { Hata("Süre dosyası", ex); } // ölçüm yazılamadı diye aktarım bozulmasın
        }
    }

    public static class TutarDenetimi
    {
        public static void Kontrol(NetsisFatura f, decimal toplam, decimal kdv, decimal tolerans)
        {
            if (Math.Abs(toplam - f.BeklenenToplam) > tolerans || Math.Abs(kdv - f.BeklenenKdv) > tolerans)
                throw new AktarimHatasi($"Kaydedilmedi: Netsis hesabı dosyayı tutmuyor. Toplam {toplam:N2} (dosya {f.BeklenenToplam:N2}), KDV {kdv:N2} (dosya {f.BeklenenKdv:N2})");
        }
    }
}
