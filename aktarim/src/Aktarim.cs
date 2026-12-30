using System;
using System.Collections.Generic;
using System.Data;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;

namespace DinoAktarim
{
    /// <summary>
    /// Aktarımın web sunucusuna satır satır bildirilen adımı. Olay: basladi, basliyor, sonuc, bitti, durduruldu, hata.
    /// "basliyor" belge yazılmadan önce gider: cevabı kaybolan belge yeniden denemede bizim yazdığımız olarak tanınır.
    /// </summary>
    public class AktarimOlayi
    {
        public string Olay, Tur, BelgeNo, CariKod, CariAd, Durum, Mesaj; public decimal Tutar, Kasa; public int Toplam;
        /// <summary>Netsis'te kayıtlı bulunan belgeyi bu uygulama yazmış: cevabı daha önce kaybolmuş olabilir.</summary>
        public bool Bizim;
    }
    public class BelgeAnahtari { public string Tur, BelgeNo, CariKod; }

    /// <summary>Hesabı kapanmış tek pozisyonun belgelerini Netsis'e yazar.</summary>
    public static class AktarimIsi
    {
        /// <summary>Adı TEST ile başlamayan şirkete ancak sunucuda ayrıca onaylanmışsa yazılır.</summary>
        public static bool YazmaAcik(string sirket, string canliOnay) => sirket.StartsWith("TEST", StringComparison.OrdinalIgnoreCase) || (canliOnay ?? "").Split(',').Any(x => string.Equals(x.Trim(), sirket, StringComparison.OrdinalIgnoreCase));

        public static void Calistir(KontrolIstegi i, bool uyarililar, INetsisOturum n, Ayarlar a, Action<AktarimOlayi> bildir, CancellationToken iptal)
        {
            // Sonucu gönderirken Netsis'teki kaydın sahibini ve hata sonrası kaydın yine de oluşup oluşmadığını kesinleştirir.
            void Sonuc(AktarimOlayi o)
            {
                try
                {
                    if (o.Durum == Durum.Aktarilmis.ToString()) o.Bizim = n.Bizim(o.Tur, o.BelgeNo, o.CariKod);
                    else if (o.Durum == Durum.Basarisiz.ToString() && !(o.Mesaj ?? "").StartsWith("DİKKAT") && n.Bizim(o.Tur, o.BelgeNo, o.CariKod)) o.Mesaj = "DİKKAT: hata alındı ama kayıt Netsis'te oluşmuş. " + o.Mesaj;
                }
                catch (Exception ex) { Gunluk.Hata("Sahiplik " + o.BelgeNo, ex); if (o.Durum == Durum.Basarisiz.ToString()) o.Mesaj = "Kaydın oluşup oluşmadığı doğrulanamadı. " + o.Mesaj; }
                bildir(o);
            }
            void Hata(string m) => bildir(new AktarimOlayi { Olay = "hata", Mesaj = m });
            if (i.Pozisyonlar.Count != 1) { Hata("Her aktarım tek pozisyon içindir."); return; }
            var kod = i.Pozisyonlar[0].Kod; var gun = KontrolServisi.Coz(i, n, a); var poz = gun.Sonuc.Pozisyonlar[0];
            if (poz.Torba == null) { Hata("Hesap kaydedilmemiş, torba karşılaştırılamıyor."); return; }
            if (!poz.TorbaTutuyor) { Hata(string.Join(" ", poz.Sorunlar)); return; }

            var faturalar = gun.Faturalar.Where(s => s.Pozisyon == kod).ToList(); var ekler = gun.Ekler.Where(x => x.poz == kod).ToList();
            var tahsilatlar = gun.Tahsilatlar.Where(s => s.Pozisyon == kod && !gun.Ekler.Any(x => x.s == s)).ToList(); var ekGiris = ekler.Where(x => x.s != null).Select(x => x.s).ToList();
            bool Yazilacak(Durum d) => d != Durum.Iptal && d != Durum.Haric;
            var toplam = faturalar.Cast<Satir>().Concat(tahsilatlar).Concat(ekGiris).Count(s => Yazilacak(s.Durum)) + gun.Aciklar.Count;
            bildir(new AktarimOlayi { Olay = "basladi", Toplam = toplam }); n.Hazirla(faturalar.Where(s => s.Durum == Durum.Hazir || s.Durum == Durum.Uyari).Select(s => Kurallar.Cevir(s, a, i.Sube)));

            // Durdurulduysa false döner; başlamış belge her zaman tamamlanır.
            bool Isle<T>(IEnumerable<T> satirlar, string tur, Action<T> yaz) where T : Satir
            {
                foreach (var s in satirlar)
                {
                    if (!Yazilacak(s.Durum)) continue; if (iptal.IsCancellationRequested) return false;
                    var o = new AktarimOlayi { Tur = s is FaturaSatiri f && f.YalnizNakit ? "nakit" : tur, BelgeNo = s.BelgeNo, CariKod = s.CariKod, CariAd = s.CariAd, Tutar = s.Tutar, Kasa = s is FaturaSatiri y ? Duzeltme.KasayaGiren(y.Kaynak) : s.Tutar };
                    AktarimOlayi Olay(string olay, string durum, string mesaj) => new AktarimOlayi { Olay = olay, Tur = o.Tur, BelgeNo = o.BelgeNo, CariKod = o.CariKod, CariAd = o.CariAd, Tutar = o.Tutar, Kasa = o.Kasa, Durum = durum, Mesaj = mesaj };
                    if (s.Durum == Durum.Hazir || s.Durum == Durum.Uyari && uyarililar) { bildir(Olay("basliyor", null, null)); yaz(s); Sonuc(Olay("sonuc", s.Durum.ToString(), s.Mesaj)); }
                    else Sonuc(Olay("sonuc", s.Durum == Durum.Uyari ? "Atlandi" : s.Durum.ToString(), s.Mesaj));
                }
                return true;
            }
            var surer = Isle(faturalar, "fatura", s => gun.Servis.Isle(new[] { s }, true, default));
            // Tahsilatın carisi bu aktarımdaki faturayla açılmış olabilir.
            if (surer && faturalar.Any(s => s.CariYok && s.Durum == Durum.Aktarildi) && tahsilatlar.Concat(ekGiris).Any(s => s.Durum == Durum.Hata)) gun.Servis.Kontrol(tahsilatlar.Concat(ekGiris).ToList());
            surer = surer && Isle(tahsilatlar, "tahsilat", s => gun.Servis.Isle(new[] { s }, true, default)) && Isle(ekGiris, "duzeltme", s => gun.Servis.Isle(new[] { s }, true, default));
            if (surer)
                foreach (var (e, y) in gun.Aciklar)
                {
                    if (iptal.IsCancellationRequested) { surer = false; break; }
                    AktarimOlayi Olay(string olay, string durum, string mesaj) => new AktarimOlayi { Olay = olay, Tur = "duzeltme", BelgeNo = y.BelgeNo, CariKod = y.CariKod, CariAd = y.CariAd, Tutar = y.Tutar, Kasa = y.Kasa, Durum = durum, Mesaj = mesaj };
                    if (y.Durum != Durum.Hazir.ToString()) { Sonuc(Olay("sonuc", y.Durum, y.Mesaj)); continue; }
                    bildir(Olay("basliyor", null, null));
                    try
                    {
                        n.KasaCikisYaz(new NetsisTahsilat { FisNo = y.BelgeNo, KasaKodu = i.Sube.Kasa, Proje = i.Sube.Proje, CariKod = y.CariKod, CariAd = y.CariAd ?? "", Plasiyer = kod, Tarih = i.Tarih.Date, Tutar = y.Tutar, Aciklama = "TEMSILCI HESAP ACIGI" }, true);
                        bildir(Olay("sonuc", Durum.Aktarildi.ToString(), "Kaydedildi"));
                    }
                    catch (ZatenKayitliHatasi ex) { Sonuc(Olay("sonuc", Durum.Aktarilmis.ToString(), ex.Message)); }
                    catch (Exception ex) { Gunluk.Hata(y.BelgeNo, ex); Sonuc(Olay("sonuc", Durum.Basarisiz.ToString(), ex.Message)); }
                }
            bildir(new AktarimOlayi { Olay = surer ? "bitti" : "durduruldu" });
        }

        /// <summary>Günün birer örnek belgesini Netsis'in kendi kayıtlarıyla karşılaştırır. Belgeler yazılıp geri alınır.</summary>
        public static List<string> Dogrula(KontrolIstegi i, SqlOturum n, Ayarlar a)
        {
            var g = KontrolServisi.Coz(i, n, a); var r = new List<string>(); var yazilir = g.Faturalar.Where(s => s.Durum == Durum.Hazir || s.Durum == Durum.Uyari).Where(s => !s.YalnizNakit).ToList();
            void Bolum(string ad, Func<List<string>> is_) { r.Add("=== " + ad); try { r.AddRange(is_()); } catch (AktarimHatasi ex) { r.Add("Denenemedi: " + ex.Message); } r.Add(""); }
            List<string> Fatura(bool kapali)
            {
                var s = yazilir.FirstOrDefault(x => Kurallar.KapaliMi(x.Kaynak) == kapali && !x.CariYok); if (s == null) return new List<string> { "Bu günde denenecek uygun fatura yok (hepsi yazılmış olabilir)." };
                return n.FaturaDogrula(Kurallar.Cevir(s, a, i.Sube));
            }
            Bolum("Kapalı (nakit) fatura", () => Fatura(true)); Bolum("Açık fatura", () => Fatura(false));
            var cari = g.Faturalar.Where(s => !s.CariYok && s.Durum != Durum.Iptal && s.Durum != Durum.Hata).Select(s => (s.CariKod, s.CariAd, s.Pozisyon)).FirstOrDefault();
            NetsisTahsilat Ornek(string no) => new NetsisTahsilat { FisNo = no, KasaKodu = i.Sube.Kasa, Proje = i.Sube.Proje, CariKod = cari.CariKod, CariAd = cari.CariAd, FaturaNo = "", Plasiyer = cari.Pozisyon, Tarih = i.Tarih.Date, Tutar = 1, Aciklama = "DOGRULAMA" };
            if (cari.CariKod != null) { Bolum("Nakit tahsilat", () => n.TahsilatDogrula(Ornek("DOGRULAMA-G"))); Bolum("Kasa çıkışı (temsilci açığı)", () => n.KasaCikisDogrula(Ornek("DOGRULAMA-C"))); }
            return r;
        }
    }

    /// <summary>Bu programın yazdığı belgeleri Netsis'ten kaldırır. Silinen satırlar önce diske yedeklenir.</summary>
    public static class GeriAl
    {
        static readonly string[] Sira = { "duzeltme", "nakit", "tahsilat", "fatura" };

        public static void Calistir(IReadOnlyList<BelgeAnahtari> belgeler, SqlOturum n, string sirket, string yedekKlasoru, Action<AktarimOlayi> bildir, CancellationToken iptal = default)
        {
            bildir(new AktarimOlayi { Olay = "basladi", Toplam = belgeler.Count });
            foreach (var b in belgeler.OrderBy(x => Array.IndexOf(Sira, x.Tur)))
            {
                // Bağlantı koptuysa kimsenin haberi olmadan silmeye devam edilmez.
                if (iptal.IsCancellationRequested) { bildir(new AktarimOlayi { Olay = "durduruldu" }); return; }
                void Sonuc(string durum, string mesaj) => bildir(new AktarimOlayi { Olay = "sonuc", Tur = b.Tur, BelgeNo = b.BelgeNo, CariKod = b.CariKod, Durum = durum, Mesaj = mesaj });
                try
                {
                    var y = new YazilanBelge { Fatura = b.Tur == "fatura", No = b.BelgeNo, CariKod = b.CariKod };
                    if (y.Fatura)
                    {
                        if (!n.Faturalar(new[] { b.BelgeNo }).Contains(b.BelgeNo + "|" + b.CariKod)) { Sonuc("Silindi", "Netsis'te zaten yok"); continue; }
                        if (!n.BizimFatura(b.BelgeNo, b.CariKod)) throw new AktarimHatasi("Fatura bu programla yazılmamış. Netsis ekranından silin.");
                        y.Anahtar = "011" + b.BelgeNo + b.CariKod;
                    }
                    else if ((y.Anahtar = n.KasaAnahtari(b.BelgeNo, b.CariKod)) == null) { Sonuc("Silindi", "Netsis'te zaten yok"); continue; }
                    n.Sil(y, true, kopya => Yedekle(kopya, yedekKlasoru, sirket, b)); Sonuc("Silindi", "Netsis'ten kaldırıldı");
                }
                catch (Exception ex) { Gunluk.Hata("Geri alma " + b.BelgeNo, ex); Sonuc("Basarisiz", ex.Message); }
            }
            bildir(new AktarimOlayi { Olay = "bitti" });
        }

        static void Yedekle(Dictionary<string, DataTable> kopya, string klasor, string sirket, BelgeAnahtari b)
        {
            var yer = Path.Combine(klasor, DateTime.Now.ToString("yyyy-MM-dd")); Directory.CreateDirectory(yer);
            using (var d = new DataSet("belge"))
            {
                foreach (var t in kopya.Values) d.Tables.Add(t.Copy());
                // Şema her dosyada yinelendiği için sıkıştırınca yaklaşık 9 kat küçülür.
                using (var f = File.Create(Path.Combine(yer, Regex.Replace($"{sirket}_{b.Tur}_{b.BelgeNo}_{b.CariKod}_{DateTime.Now:HHmmssfff}", @"[^\w-]", "_") + ".xml.gz"))) using (var z = new GZipStream(f, CompressionLevel.Optimal)) d.WriteXml(z, XmlWriteMode.WriteSchema);
            }
        }
    }
}
