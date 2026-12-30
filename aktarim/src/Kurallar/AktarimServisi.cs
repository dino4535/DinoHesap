using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

namespace DinoAktarim
{
    /// <summary>Ön kontrol ve aktarım adımları. Oturumun açıldığı thread'de çalıştırılır.</summary>
    public class AktarimServisi
    {
        readonly INetsisOturum _n; readonly Ayarlar _a; readonly SubeAyari _sube; readonly string _sirket;
        public Action<int, int, Satir> Ilerleme = (i, n, s) => { };

        public AktarimServisi(INetsisOturum netsis, Ayarlar ayarlar, SubeAyari sube, string sirket)
        { _n = netsis; _a = ayarlar; _sube = sube; _sirket = sirket; }

        static string Anahtar(Satir s) => s.BelgeNo + "|" + s.CariKod;

        /// <summary>İkisini birlikte kontrol eder: aynı nakdin iki kez yazılması ya da hiç yazılmaması yakalanır.</summary>
        public void Kontrol(IReadOnlyList<FaturaSatiri> faturalar, IReadOnlyList<TahsilatSatiri> tahsilatlar)
        {
            Kurallar.Bagla(faturalar, tahsilatlar); Kontrol(faturalar); Kontrol(tahsilatlar);
        }

        /// <summary>Netsis'teki Satış Fiyatı 4'ü dosyadaki perakende fiyattan farklı ürünler: kod → (Netsis, dosya).</summary>
        public readonly SortedDictionary<string, (decimal netsis, decimal dosya)> FiyatFarklari = new SortedDictionary<string, (decimal, decimal)>();

        public void Kontrol(IReadOnlyList<FaturaSatiri> satirlar)
        {
            Kurallar.DosyaKontrol(satirlar); Kurallar.PerakendeOranlariniBul(satirlar, _a.KdvOrani); FiyatFarklari.Clear();
            var aday = satirlar.Where(s => s.Durum == Durum.Bekliyor).ToList();
            if (aday.Count == 0) return;
            var stok = _n.Stoklar(aday.SelectMany(s => s.Kaynak.DETAILS).Where(d => d.QUANTITY > 0).Select(d => d.PRODUCT.CODE.Trim()).Distinct());
            var cari = _n.Cariler(aday.Select(s => s.CariKod).Distinct());
            var var_ = _n.Faturalar(aday.Select(s => s.BelgeNo));
            var nakitli = aday.Where(s => s.KismiNakit).ToList();
            var fis = nakitli.Count == 0 ? new List<KasaHareketi>() : _n.KasaFisleri(nakitli.Select(s => s.BelgeNo).Concat(nakitli.SelectMany(s => s.Tahsilatlar).Select(t => t.BelgeNo).Where(x => x != null)));
            bool Kasada(string no, string kod) => fis.Any(k => k.FisNo == no && k.CariKod == kod);
            foreach (var s in aday)
            {
                s.NakitKasada = s.Iliski == OdemeIliskisi.Ayni && s.Tahsilatlar.All(t => Kasada(t.BelgeNo, t.CariKod));
                if (var_.Contains(Anahtar(s)))
                {
                    if (s.NakitTahsilat > 0 && !Kasada(s.BelgeNo, s.CariKod))
                    {
                        s.YalnizNakit = true; s.Uyarilar.Clear(); s.Bilgiler.Clear(); s.Uyarilar.Add("Fatura Netsis'te kayıtlı ama nakdi kasada yok. Seçerseniz yalnızca nakit yazılır"); s.Sonuclandir(); continue;
                    }
                    s.Belirle(Durum.Aktarilmis, "Netsis'te kayıtlı"); continue;
                }
                if (s.NakitKasada) { s.Uyarilar.Clear(); s.Bilgiler.Add("Nakdi kasada zaten var, yalnızca fatura yazılır"); }
                s.Stoklar = stok;
                if (s.Kaynak.TOTAL_DISCOUNT > 0 && string.IsNullOrWhiteSpace(_sube.IskontoHesabi)) s.Hatalar.Add(Kurallar.IskontoHesabiYok);
                if (Kurallar.YilUyumsuz(_sirket, s.Tarih)) s.Hatalar.Add($"Fatura yılı {s.Tarih.Year}, seçili şirket {_sirket}");
                var eksik = s.Kaynak.DETAILS.Where(d => d.QUANTITY > 0).Select(d => d.PRODUCT.CODE.Trim()).Where(k => !stok.ContainsKey(k)).Distinct().ToList();
                if (eksik.Count > 0) s.Hatalar.Add("Stok kartı yok: " + string.Join(", ", eksik));
                else
                {
                    var kalemler = Kurallar.Cevir(s, _a, _sube).Kalemler; var kdv = Kurallar.OzelMatrahKdv(kalemler, _a.KdvOrani);
                    var farkli = new List<string>();
                    if (s.PerakendeOrani is decimal oran)
                        foreach (var k in kalemler)
                        {
                            var dosya = Math.Round(k.Fiyat / oran, 2, MidpointRounding.AwayFromZero); if (Math.Abs(dosya - k.PerakendeFiyat) < 0.02m) continue;
                            FiyatFarklari[k.StokKodu] = (k.PerakendeFiyat, dosya); farkli.Add($"{k.StokKodu} Netsis {k.PerakendeFiyat:N2}, dosyaya göre {dosya:N2}");
                        }
                    if (farkli.Count > 0) s.Uyarilar.Add("Stok kartındaki Satış Fiyatı 4 güncel değil: " + string.Join("; ", farkli.Distinct().Take(4)) + (farkli.Distinct().Count() > 4 ? "…" : ""));
                    else if (Math.Abs(kdv - s.Kaynak.TAXAMOUNT) > 1m) s.Uyarilar.Add($"Netsis'teki Satış Fiyatı 4'e göre KDV {kdv:N2}, dosyada {s.Kaynak.TAXAMOUNT:N2}. KDV'yi kontrol edin");
                }
                s.CariYok = !cari.Contains(s.CariKod);
                if (s.CariYok) s.Bilgiler.Add("Yeni cari açılacak");
                s.Sonuclandir();
            }
        }

        public void Kontrol(IReadOnlyList<TahsilatSatiri> satirlar)
        {
            Kurallar.DosyaKontrol(satirlar);
            var aday = satirlar.Where(s => s.Durum == Durum.Bekliyor).ToList();
            if (aday.Count == 0) return;
            var cari = _n.Cariler(aday.Select(s => s.CariKod).Distinct());
            var kasa = _n.KasaTahsilatlari(_sube.Kasa, aday.Min(s => s.Tarih.Date), aday.Max(s => s.Tarih.Date));
            // Aynı fiş hangi kasada olursa olsun kayıtlı sayılır; kasa ayarı değişince ikinci kez yazılmasın.
            var fisler = _n.KasaFisleri(aday.Select(s => s.BelgeNo));
            var faturaFisi = _n.KasaFisleri(aday.Select(s => s.FaturaNo).Where(x => x != null));
            foreach (var s in aday)
            {
                if (fisler.Any(k => k.FisNo == s.BelgeNo && k.CariKod == s.CariKod && k.Tarih.Date == s.Tarih.Date)) { s.Belirle(Durum.Aktarilmis, "Kasada kayıtlı"); continue; }
                var onceki = faturaFisi.Where(k => k.FisNo == s.FaturaNo && k.CariKod == s.CariKod).ToList();
                if (s.Fatura?.Iliski == OdemeIliskisi.Ayni)
                {
                    if (onceki.Count > 0) { s.Belirle(Durum.Aktarilmis, "Faturayla birlikte kasaya yazılmış"); continue; }
                    if (AyniOdemeHaric(s)) continue;
                }
                else if (s.Fatura?.Iliski != OdemeIliskisi.Ayri && onceki.FirstOrDefault(k => Math.Abs(k.Tutar - s.Tutar) <= 0.05m) is KasaHareketi o)
                    s.Uyarilar.Add($"Bu faturanın {o.Tutar:N2} nakdi {o.Tarih:dd.MM.yyyy} tarihinde kasaya yazılmış: aynı ödeme olabilir");
                if (s.Fatura?.Iliski == OdemeIliskisi.Belirsiz) s.Uyarilar.Add("Faturada da nakit ödeme var ve kalan borçla tutmuyor: aynı para mı kontrol edin");
                if (s.Fatura?.Durum == Durum.Iptal) s.Uyarilar.Add("Bağlı olduğu fatura iptal");
                if (kasa.Any(k => k.CariKod == s.CariKod && k.Tarih.Date == s.Tarih.Date && k.Tutar == s.Tutar))
                    s.Uyarilar.Add("Kasada aynı cari, gün ve tutarda başka fiş var: eski programla aktarılmış olabilir");
                if (Kurallar.YilUyumsuz(_sirket, s.Tarih)) s.Hatalar.Add($"Tahsilat yılı {s.Tarih.Year}, seçili şirket {_sirket}");
                if (!cari.Contains(s.CariKod)) s.Hatalar.Add("Cari Netsis'te yok");
                s.Sonuclandir();
            }
        }

        /// <summary>Aynı paranın tahsilat kaydı, faturayla yazılacaksa aktarım dışı kalır.</summary>
        static bool AyniOdemeHaric(TahsilatSatiri t)
        {
            var f = t.Fatura; if (f == null || f.Iliski != OdemeIliskisi.Ayni || f.Durum == Durum.Hata || !Kurallar.KapaliMi(f.Kaynak) && f.NakitTahsilat == 0) return false;
            if (Kurallar.KapaliMi(f.Kaynak) && f.Durum == Durum.Aktarilmis) { t.Uyarilar.Add("Kapalı faturası kayıtlı ama nakdi kasada görünmüyor"); return false; }
            t.Belirle(Durum.Haric, "Aynı ödeme faturayla birlikte yazılıyor (Faturalar sekmesi)"); return true;
        }

        /// <summary>Faturanın nakdi ekranda değiştirilince bağlı tahsilatı günceller: 0 yapılırsa para Tahsilatlar'dan yazılır.</summary>
        public static void NakitDegisti(FaturaSatiri f)
        {
            if (f.Iliski != OdemeIliskisi.Ayni || f.Durum == Durum.Bekliyor) return;
            foreach (var t in f.Tahsilatlar.Where(t => t.Durum == Durum.Haric || t.Durum == Durum.Hazir || t.Durum == Durum.Hesaplandi))
                if (!AyniOdemeHaric(t)) { t.Belirle(Durum.Hazir, "Faturadaki nakit 0 yapıldı, buradan yazılır"); t.Secili = true; }
        }

        public void Isle(IReadOnlyList<FaturaSatiri> satirlar, bool kaydet, CancellationToken iptal)
        {
            _n.Hazirla(satirlar.Select(s => Kurallar.Cevir(s, _a, _sube)));
            Dolas(satirlar, iptal, s =>
            {
                if (s.YalnizNakit)
                {
                    if (!kaydet && !_n.TahsilatDenenir) { s.Mesaj = "NetOpenX ile nakit kaydetmeden denenemez"; return; }
                    _n.TahsilatYaz(Kurallar.NakitCevir(s, _sube), kaydet); var m = $"Fatura kayıtlıydı, nakit {s.NakitTahsilat:N2} ";
                    if (kaydet) { s.Belirle(Durum.Aktarildi, m + "kasaya yazıldı"); TahsilatiKapat(s); } else { s.Durum = Durum.Hesaplandi; s.Mesaj = m + "sorunsuz yazılabiliyor, kaydedilmedi"; }
                    return;
                }
                var f = Kurallar.Cevir(s, _a, _sube);
                if (kaydet && !_n.MukerreriKendiDenetler && _n.Faturalar(new[] { f.No }).Contains(Anahtar(s))) { s.Belirle(Durum.Aktarilmis, "Netsis'te kayıtlı"); return; }
                var not = new List<string>();
                // Aynı aktarımda önceki fatura cariyi açmış olabilir.
                if (s.CariYok && !_n.Cariler(new[] { s.CariKod }).Contains(s.CariKod))
                {
                    if (!kaydet && !_n.YeniCariDenenir) { s.Mesaj = "Cari henüz açılmadığı için denenemedi"; return; }
                    f.YeniCari = Kurallar.CariOlustur(s, _a, _sube); not.Add(kaydet ? "Yeni cari açıldı" : "Yeni cari açılacak");
                }
                var r = _n.FaturaIsle(f, kaydet);
                not.AddRange(r.Notlar);
                if (!kaydet)
                {
                    s.Durum = Durum.Hesaplandi;
                    s.Mesaj = string.Join(" • ", new[] { $"Sorunsuz, kaydedilmedi. Toplam {r.Toplam:N2}, KDV {r.Kdv:N2}" }.Concat(not));
                    return;
                }
                if (r.KayitliNo != f.No) not.Insert(0, $"DİKKAT: Netsis numarayı {r.KayitliNo} yaptı");
                s.Belirle(Durum.Aktarildi, string.Join(" • ", new[] { "Kaydedildi" }.Concat(not))); TahsilatiKapat(s);
            }, s => kaydet && !s.YalnizNakit && _n.Faturalar(new[] { s.BelgeNo }).Contains(Anahtar(s)));
        }

        static void TahsilatiKapat(FaturaSatiri f)
        {
            if (f.Iliski == OdemeIliskisi.Ayni && (f.NakitTahsilat > 0 || Kurallar.KapaliMi(f.Kaynak))) foreach (var t in f.Tahsilatlar) t.Belirle(Durum.Aktarilmis, "Faturayla birlikte kasaya yazıldı");
        }

        public void Isle(IReadOnlyList<TahsilatSatiri> satirlar, bool kaydet, CancellationToken iptal)
        {
            bool Var(TahsilatSatiri s) => _n.KasaFisleri(new[] { s.BelgeNo }).Any(k => k.FisNo == s.BelgeNo && k.CariKod == s.CariKod && k.Tarih.Date == s.Tarih.Date);
            Dolas(satirlar, iptal, s =>
            {
                if (!_n.MukerreriKendiDenetler && Var(s)) { s.Belirle(Durum.Aktarilmis, "Kasada kayıtlı"); return; }
                _n.TahsilatYaz(Kurallar.Cevir(s, _sube), kaydet);
                if (kaydet) s.Belirle(Durum.Aktarildi, "Kaydedildi"); else { s.Durum = Durum.Hesaplandi; s.Mesaj = "Sorunsuz, kaydedilmedi"; }
            }, s => kaydet && Var(s));
        }

        /// <summary>Bir belgenin hatası diğerlerini durdurmaz; hata sonrası kaydın yine de oluşup oluşmadığına bakılır.</summary>
        void Dolas<T>(IReadOnlyList<T> satirlar, CancellationToken iptal, Action<T> is_, Func<T, bool> olustuMu) where T : Satir
        {
            var i = 0;
            foreach (var s in satirlar)
            {
                if (iptal.IsCancellationRequested) return;
                try { is_(s); }
                catch (ZatenKayitliHatasi ex) { s.Belirle(Durum.Aktarilmis, ex.Message); }
                catch (Exception ex)
                {
                    Gunluk.Hata($"{s.BelgeNo} {s.CariKod}", ex);
                    var olustu = "";
                    try { if (olustuMu(s)) olustu = "DİKKAT: hata alındı ama kayıt Netsis'te oluşmuş, elle kontrol edin. "; }
                    catch (Exception ex2) { Gunluk.Hata(s.BelgeNo, ex2); olustu = "Kaydın oluşup oluşmadığı doğrulanamadı. "; }
                    s.Belirle(Durum.Basarisiz, olustu + ex.Message);
                }
                Gunluk.Yaz($"{_sirket}/{_sube.Sube} {s.BelgeNo} {s.CariKod} {s.Tutar} {s.Durum}: {s.Mesaj}");
                Ilerleme(++i, satirlar.Count, s);
            }
        }
    }
}
