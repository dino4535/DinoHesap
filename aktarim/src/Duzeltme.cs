using System;
using System.Collections.Generic;
using System.Linq;

namespace DinoAktarim
{
    /// <summary>
    /// Hesap kapatmada değiştirilen ödeme tiplerini dosyadaki kayda işler; bundan sonraki kurallar değişikliği dosyada
    /// öyle gelmiş gibi görür. Kasaya giden nakit = dosyadaki nakit ± nakde giren ya da çıkan tutar.
    /// </summary>
    public static class Duzeltme
    {
        static string Buyuk(string x) => (x ?? "").Trim().ToUpperInvariant();
        static bool NakitTipi(string t) => t == "NAKIT" || t == "VADETAH";
        static bool BankaTipi(string t) => t == "HAVALE" || t == "BANKCARD" || t == "VADETAHHAV";

        static readonly Dictionary<string, string> Adlar = new Dictionary<string, string>
        { ["NAKIT"] = "Nakit", ["HAVALE"] = "Havale", ["VADELI"] = "Vadeli", ["BANKCARD"] = "Bankcard", ["VADETAH"] = "Vadeli tahsilat", ["VADETAHHAV"] = "Vadeli tahsilat havale" };
        static string Ad(string t) => Adlar.TryGetValue(t, out var a) ? a : t;

        static string OdemeTipi(Kod form)
        {
            var kod = Buyuk(form?.CODE); var ad = Buyuk(form?.DESCRIPTION);
            if (kod == "CASH" || kod == "NAKIT" || ad == "NAKIT" || ad == "NAKİT") return "NAKIT";
            if (kod == "BANKCARD" || kod == "CARD") return "BANKCARD";
            return kod == "VADELI" ? "VADELI" : "HAVALE";
        }

        /// <summary>Tipleri toplar ve kaydın tutarına oranlar; tutarı olmayanlar atılır.</summary>
        static Dictionary<string, decimal> Topla(IEnumerable<(string tip, decimal tutar)> l, decimal toplam)
        {
            var d = l.Where(x => x.tutar > 0).GroupBy(x => x.tip).ToDictionary(g => g.Key, g => g.Sum(x => x.tutar)); var t = d.Values.Sum();
            if (t <= 0) return d;
            return Math.Abs(t - toplam) <= 0.005m ? d : d.ToDictionary(x => x.Key, x => x.Value * toplam / t);
        }
        static string Yaz(Dictionary<string, decimal> d) => string.Join(" + ", d.Count == 1 ? d.Keys.Select(Ad) : d.Select(x => $"{Ad(x.Key)} {x.Value:N2}"));

        /// <summary>Değişikliğin açıklamasını döner; ödeme tipi değiştirilmemişse null.</summary>
        public static string Uygula(DosyaFatura f)
        {
            if (f.DAGILIM == null || f.DAGILIM.Count == 0 || !Kurallar.AktarilabilirDurum(f)) return null;
            var toplam = f.NETAMOUNT; var odemeler = f.PAYMENTS ?? new List<Odeme>();
            var yeni = Topla(f.DAGILIM.Select(x => (Buyuk(x.type), x.amount)), toplam); if (yeni.Count == 0) return null;
            // Düzeltme ekranının başlangıç hali: vadeli satışta tamamı vadeli, sıcak satışta ödemelerin dağılımı.
            var vadeli = Buyuk(f.SALESTYPE).Contains("VADEL");
            var eski = vadeli ? new Dictionary<string, decimal> { ["VADELI"] = toplam } : Topla(odemeler.Select(o => (OdemeTipi(o.PAYMENTFORM), o.AMOUNT)), toplam);
            if (eski.Count == 0) eski["NAKIT"] = toplam;

            decimal Nakit(Dictionary<string, decimal> d) => d.Where(x => NakitTipi(x.Key)).Sum(x => x.Value);
            var dosyada = odemeler.Where(o => OdemeTipi(o.PAYMENTFORM) == "NAKIT").Sum(o => o.AMOUNT);
            var nakit = Math.Round(Math.Min(Math.Max(dosyada + Nakit(yeni) - Nakit(eski), 0), toplam), 2); var kalan = toplam - nakit;
            var banka = Math.Round(Math.Min(kalan, yeni.Where(x => BankaTipi(x.Key)).Sum(x => x.Value)), 2);

            f.PAYMENTS = new List<Odeme>();
            if (nakit > 0) f.PAYMENTS.Add(new Odeme { AMOUNT = nakit, PAYMENTFORM = new Kod { CODE = "CASH", DESCRIPTION = "Nakit" } });
            if (banka > 0) f.PAYMENTS.Add(new Odeme { AMOUNT = banka, PAYMENTFORM = new Kod { CODE = "HAVALE", DESCRIPTION = "Havale" } });
            f.SALESTYPE = kalan - banka > 0.005m ? "VADELISATIS" : "HHSATIS";
            f.OUTSTANDINGAMOUNT = null; // dosyadaki kalan borç eski ödemelere göreydi
            return $"Ödeme tipi: {Yaz(eski)} → {Yaz(yeni)}";
        }

        public static string Uygula(DosyaTahsilat t)
        {
            if (t.DAGILIM == null || t.DAGILIM.Count == 0) return null;
            var yeni = Topla(t.DAGILIM.Select(x => (Buyuk(x.type), x.amount)), t.AMOUNT); if (yeni.Count == 0) return null;
            var eski = t.PAYMENTFORM?.DESCRIPTION?.Trim(); var nakit = Math.Round(yeni.Where(x => NakitTipi(x.Key)).Sum(x => x.Value), 2);
            if (nakit > 0) { t.AMOUNT = nakit; t.PAYMENTFORM = new Kod { CODE = "VADETAH", DESCRIPTION = "Vadeli Tahsilat" }; }
            else t.PAYMENTFORM = new Kod { CODE = "VADETAHHAV", DESCRIPTION = Yaz(yeni) };
            return $"Ödeme tipi: {eski} → {Yaz(yeni)}";
        }

        /// <summary>Kaydın kasaya yazılacak nakdi.</summary>
        public static decimal KasayaGiren(DosyaFatura f) => !Kurallar.AktarilabilirDurum(f) ? 0 : Kurallar.KapaliMi(f) ? f.NETAMOUNT : Kurallar.KismiNakit(f);
        public static decimal KasayaGiren(DosyaTahsilat t) => Kurallar.NakitTahsilatMi(t) ? t.AMOUNT : 0;
    }
}
