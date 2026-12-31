using System;
using System.Data.SqlClient;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Newtonsoft.Json;
using Newtonsoft.Json.Converters;
using Newtonsoft.Json.Serialization;

namespace DinoAktarim
{
    /// <summary>
    /// Netsis kontrol ve aktarım servisi. Yalnızca web sunucusundan, ortak anahtarla çağrılır.
    /// Veritabanı adı ekrandan yazılır; NETSIS_SIRKETLER doluysa yalnızca oradakiler açılır. Adı TEST ile başlamayan şirkete yazmak için adı NETSIS_CANLI_ONAY içinde geçmeli.
    /// </summary>
    public static class Program
    {
        public static readonly JsonSerializerSettings Json = new JsonSerializerSettings
        {
            FloatParseHandling = FloatParseHandling.Decimal, ObjectCreationHandling = ObjectCreationHandling.Replace, NullValueHandling = NullValueHandling.Ignore,
            ContractResolver = new CamelCasePropertyNamesContractResolver { NamingStrategy = new CamelCaseNamingStrategy { ProcessDictionaryKeys = false } }, Converters = { new StringEnumConverter() }
        };
        /// <summary>Netsis metinlerinin 1254/1252 kod sayfaları .NET 8'de ayrıca tanıtılır.</summary>
        [System.Runtime.CompilerServices.ModuleInitializer] internal static void KodSayfalari() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        static readonly SemaphoreSlim Sira = new SemaphoreSlim(1);
        static string Ortam(string ad, string yoksa = "") => Environment.GetEnvironmentVariable(ad)?.Trim() is { Length: > 0 } x ? x : yoksa;

        public static void Main(string[] args)
        {
            CultureInfo.DefaultThreadCurrentCulture = CultureInfo.DefaultThreadCurrentUICulture = new CultureInfo("tr-TR");
            var anahtar = Ortam("AKTARIM_ANAHTAR"); if (anahtar.Length < 24) throw new InvalidOperationException("AKTARIM_ANAHTAR en az 24 karakter olmalı.");

            var b = WebApplication.CreateBuilder(args); b.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 200L * 1024 * 1024); var app = b.Build();
            app.Use(async (c, sonraki) =>
            {
                if (c.Request.Path != "/saglik" && !CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(c.Request.Headers["X-Aktarim-Anahtar"].ToString())), SHA256.HashData(Encoding.UTF8.GetBytes(anahtar)))) { c.Response.StatusCode = 401; return; }
                await sonraki();
            });
            app.MapGet("/saglik", () => "tamam");
            app.MapGet("/sirket", (string ad) => Yanit(200, new { izinli = Izinli(ad), yazmaAcik = Izinli(ad) && AktarimIsi.YazmaAcik(ad, Ortam("NETSIS_CANLI_ONAY")), sunucu = Ortam("NETSIS_SQL_SERVER") }));
            app.MapGet("/veritabanlari", () => Calistir("master", () => new SubeAyari { Sube = -1 }, (o, _) => new { adlar = o.Veritabanlari().Where(Izinli) }, true));
            app.MapGet("/veritabani", (string ad) => Calistir(ad, () => new SubeAyari { Sube = -1 }, (o, _) => { var t = o.Tanit(); return new { t.ad, t.kasaSayisi, t.sonFatura, t.eksikYetki, yazmaAcik = AktarimIsi.YazmaAcik(t.ad, Ortam("NETSIS_CANLI_ONAY")) }; }));
            app.MapGet("/tanimlar", (string sirket) => Calistir(sirket, () => new SubeAyari { Sube = -1 }, (o, _) => new { kasalar = o.Kasalar(), odemeKodlari = o.OdemeKodlari().Select(x => new { kod = x.Key, ad = x.Value }) }));
            app.MapGet("/kasa", async (string sirket, string kasa, string bas, string bit) => KasaIstegiHatasi(kasa, bas, bit, out var ilk, out var son) is string hata ? Yanit(400, new { hata }) :
                await Calistir(sirket, () => new SubeAyari { Sube = -1 }, (o, _) => o.KasaHareketleri(kasa, ilk, son)));
            // Verilen Netsis belge numaralarından kayıtlı olanlar: "FATIRS_NO|CARI_KODU"
            app.MapPost("/faturalar", async (HttpRequest r) =>
            {
                var i = await Oku<FaturaSorgusu>(r);
                if (i?.Nolar == null) return Yanit(400, new { hata = "Eksik istek" });
                return await Calistir(i.Sirket, () => new SubeAyari { Sube = -1 }, (o, _) => new { kayitlar = o.Faturalar(i.Nolar) });
            });
            app.MapPost("/fatura-listesi", async (HttpRequest r) =>
            {
                var i = await Oku<FaturaListesiIstegi>(r); if (i == null || i.Yon != "1" && i.Yon != "2") return Yanit(400, new { hata = "Eksik istek" });
                if (i.Nolar != null) return await Calistir(i.Sirket, () => new SubeAyari { Sube = -1 }, (o, _) => new { faturalar = o.FaturaBul(i.Yon, i.Nolar) });
                return KasaIstegiHatasi("-", i.Bas, i.Bit, out var ilk, out var son) is string hata ? Yanit(400, new { hata }) : await Calistir(i.Sirket, () => new SubeAyari { Sube = -1 }, (o, _) => new { faturalar = o.FaturaListesi(i.Yon, ilk, son) });
            });
            app.MapPost("/kontrol", async (HttpRequest r) =>
            {
                var i = await Oku<KontrolIstegi>(r);
                if (i?.Sube == null || i.Dosya == null) return Yanit(400, new { hata = "Eksik istek" });
                return await Calistir(i.Sirket, () => i.Sube, (o, a) => KontrolServisi.Calistir(i, o, a));
            });
            app.MapPost("/aktar", async (HttpContext c) =>
            {
                var i = await Oku<AktarimIstegi>(c.Request); if (i?.Sube == null || i.Dosya == null) { await Yanit(400, new { hata = "Eksik istek" }).ExecuteAsync(c); return; }
                await Akis(c, i.Sirket, i.Sube, (o, a, bildir) => AktarimIsi.Calistir(i, i.Uyarililar, o, a, bildir, c.RequestAborted));
            });
            app.MapPost("/gerial", async (HttpContext c) =>
            {
                var i = await Oku<GeriAlIstegi>(c.Request); if (i?.Sube == null) { await Yanit(400, new { hata = "Eksik istek" }).ExecuteAsync(c); return; }
                await Akis(c, i.Sirket, i.Sube, (o, a, bildir) => GeriAl.Calistir(i.Belgeler, o, i.Sirket, Ortam("YEDEK_KLASORU", "yedek"), bildir, c.RequestAborted));
            });
            app.MapPost("/dogrula", async (HttpRequest r) =>
            {
                var i = await Oku<KontrolIstegi>(r); if (i?.Sube == null || i.Dosya == null) return Yanit(400, new { hata = "Eksik istek" });
                if (!AktarimIsi.YazmaAcik(i.Sirket ?? "", Ortam("NETSIS_CANLI_ONAY"))) return Yanit(422, new { hata = YazmaKapali(i.Sirket) });
                return await Calistir(i.Sirket, () => i.Sube, (o, a) => { a.OdemeKodlari = i.OdemeKodlari; return new { rapor = AktarimIsi.Dogrula(i, o, a) }; });
            });
            app.Run();
        }

        static IResult Yanit(int durum, object x) => Results.Content(JsonConvert.SerializeObject(x, Json), "application/json", Encoding.UTF8, durum);

        static async Task<T> Oku<T>(HttpRequest r) { using (var o = new StreamReader(r.Body, Encoding.UTF8)) return JsonConvert.DeserializeObject<T>(await o.ReadToEndAsync(), Json); }
        static bool Izinli(string ad) => Izinli(Ortam("NETSIS_SIRKETLER"), ad);
        /// <summary>Ad yalnızca harf, rakam ve alt çizgi olabilir: bağlantı metnine başka ayar sokulamaz.</summary>
        public static bool Izinli(string liste, string ad) => Regex.IsMatch(ad ?? "", @"^\w{1,64}\z") && (string.IsNullOrWhiteSpace(liste) || liste.Split(',').Any(x => string.Equals(x.Trim(), ad, StringComparison.OrdinalIgnoreCase)));
        const int EnCokGun = 92;
        /// <summary>Kasa isteği geçerliyse null; değilse kullanıcıya gösterilecek neden.</summary>
        public static string KasaIstegiHatasi(string kasa, string bas, string bit, out DateTime ilk, out DateTime son)
        {
            // Yıl sınırı: SQL Server'ın datetime alanı 1753'ten önceyi almaz, son güne bir gün eklenir.
            static bool Tarih(string x, out DateTime t) => DateTime.TryParseExact(x, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out t) && t.Year >= 1900 && t.Year < 9999;
            son = default; if (!Tarih(bas, out ilk) || !Tarih(bit, out son)) return "Tarihler YYYY-AA-GG biçiminde olmalı.";
            if (string.IsNullOrWhiteSpace(kasa)) return "Kasa kodu boş.";
            if (ilk > son) return "Başlangıç tarihi bitişten sonra olamaz.";
            return (son - ilk).Days >= EnCokGun ? $"En çok {EnCokGun} günlük aralık seçilebilir." : null;
        }
        static string YazmaKapali(string sirket) => $"{sirket} canlı şirket: yazma bu sunucuda onaylanmamış (NETSIS_CANLI_ONAY).";

        static Ayarlar SunucuAyari()
        {
            var a = new Ayarlar { SqlSunucu = Ortam("NETSIS_SQL_SERVER"), VtKullanici = Ortam("NETSIS_SQL_USER"), VtSifre = Ortam("NETSIS_SQL_PASSWORD") };
            if (TestBaglantisi == "" && (a.SqlSunucu == "" || a.VtKullanici == "" || a.VtSifre == "")) throw new AktarimHatasi("Netsis bağlantısı tanımlı değil: SQL sunucusu, kullanıcı ve şifreyi ayar dosyasına yazın.");
            return a;
        }
        /// <summary>Yalnızca testlerde: Windows oturumuyla LocalDB.</summary>
        static string TestBaglantisi => Ortam("NETSIS_TEST_BAGLANTI");
        static SqlOturum Ac(Ayarlar a, string sirket, SubeAyari sube) => TestBaglantisi != "" ? new SqlOturum(a, sube, TestBaglantisi + ";Database=" + sirket) : new SqlOturum(a, sirket, sube);

        /// <summary>İşin adımlarını satır başına bir JSON olarak, oldukça gönderir. Bağlantı koparsa süren belge tamamlanır, sonrakine geçilmez.</summary>
        static async Task Akis(HttpContext c, string sirket, SubeAyari sube, Action<SqlOturum, Ayarlar, Action<AktarimOlayi>> is_)
        {
            string ret = !Izinli(sirket) ? $"{sirket} şirketi bu sunucuda açık değil." : !AktarimIsi.YazmaAcik(sirket, Ortam("NETSIS_CANLI_ONAY")) ? YazmaKapali(sirket) : null;
            if (ret != null) { await Yanit(422, new { hata = ret }).ExecuteAsync(c); return; }
            // Sırada beklerken vazgeçilmişse hiç başlanmaz.
            try { await Sira.WaitAsync(c.RequestAborted); } catch (OperationCanceledException) { return; }
            try
            {
                c.Response.ContentType = "application/x-ndjson; charset=utf-8";
                void Bildir(AktarimOlayi o)
                {
                    if (c.RequestAborted.IsCancellationRequested) return;
                    try { c.Response.WriteAsync(JsonConvert.SerializeObject(o, Json) + "\n").GetAwaiter().GetResult(); c.Response.Body.FlushAsync().GetAwaiter().GetResult(); } catch (Exception ex) when (ex is IOException || ex is OperationCanceledException) { }
                }
                await Task.Run(() =>
                {
                    try { var a = SunucuAyari(); using (var o = Ac(a, sirket, sube.BosHesaplariDoldur())) is_(o, a, Bildir); }
                    catch (AktarimHatasi ex) { Gunluk.Hata("Aktarım", ex); Bildir(new AktarimOlayi { Olay = "hata", Mesaj = ex.Message }); }
                    catch (SqlException ex) { Gunluk.Hata("SQL", ex); Bildir(new AktarimOlayi { Olay = "hata", Mesaj = "Netsis veritabanı hatası: " + ex.Message }); }
                });
            }
            finally { Sira.Release(); }
        }

        static async Task<IResult> Calistir(string sirket, Func<SubeAyari> sube, Func<SqlOturum, Ayarlar, object> is_, bool ic = false)
        {
            if (!ic && !Izinli(sirket)) return Yanit(422, new { hata = $"{sirket} şirketi bu sunucuda açık değil." });
            await Sira.WaitAsync();
            try
            {
                var a = SunucuAyari(); return await Task.Run(() => { using (var o = Ac(a, sirket, sube())) return Yanit(200, is_(o, a)); });
            }
            catch (AktarimHatasi ex) { Gunluk.Hata("İstek", ex); return Yanit(422, new { hata = ex.Message }); }
            catch (SqlException ex) { Gunluk.Hata("SQL", ex); return Yanit(502, new { hata = "Netsis veritabanı hatası: " + ex.Message }); }
            finally { Sira.Release(); }
        }
    }
}
