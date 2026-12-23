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
    /// Yazma: şirket NETSIS_SIRKETLER listesinde olmalı; adı TEST ile başlamıyorsa ayrıca NETSIS_CANLI_ONAY içinde geçmeli.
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
            // Bağlanılabilecek şirketler yalnızca sunucu ortamında tanımlanır; ekrandan genişletilemez.
            var sirketler = Ortam("NETSIS_SIRKETLER", "TEST2026").Split(',').Select(x => x.Trim()).Where(x => Regex.IsMatch(x, @"^\w+$")).ToList();

            var b = WebApplication.CreateBuilder(args); b.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 200L * 1024 * 1024); var app = b.Build();
            app.Use(async (c, sonraki) =>
            {
                if (c.Request.Path != "/saglik" && !CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(c.Request.Headers["X-Aktarim-Anahtar"].ToString())), SHA256.HashData(Encoding.UTF8.GetBytes(anahtar)))) { c.Response.StatusCode = 401; return; }
                await sonraki();
            });
            app.MapGet("/saglik", () => "tamam");
            app.MapGet("/sirketler", () => Yanit(200, new { sirketler, yazilabilir = sirketler.Where(x => AktarimIsi.YazmaAcik(x, Ortam("NETSIS_CANLI_ONAY"))) }));
            app.MapGet("/tanimlar", (string sirket) => Calistir(sirketler, sirket, () => new SubeAyari { Sube = -1 }, (o, _) => new { kasalar = o.Kasalar(), odemeKodlari = o.OdemeKodlari().Select(x => new { kod = x.Key, ad = x.Value }) }));
            app.MapPost("/kontrol", async (HttpRequest r) =>
            {
                var i = await Oku<KontrolIstegi>(r);
                if (i?.Sube == null || i.Dosya == null) return Yanit(400, new { hata = "Eksik istek" });
                return await Calistir(sirketler, i.Sirket, () => i.Sube, (o, a) => KontrolServisi.Calistir(i, o, a));
            });
            app.MapPost("/aktar", async (HttpContext c) =>
            {
                var i = await Oku<AktarimIstegi>(c.Request); if (i?.Sube == null || i.Dosya == null) { await Yanit(400, new { hata = "Eksik istek" }).ExecuteAsync(c); return; }
                await Akis(c, sirketler, i.Sirket, i.Sube, (o, a, bildir) => AktarimIsi.Calistir(i, i.Uyarililar, o, a, bildir, c.RequestAborted));
            });
            app.MapPost("/gerial", async (HttpContext c) =>
            {
                var i = await Oku<GeriAlIstegi>(c.Request); if (i?.Sube == null) { await Yanit(400, new { hata = "Eksik istek" }).ExecuteAsync(c); return; }
                await Akis(c, sirketler, i.Sirket, i.Sube, (o, a, bildir) => GeriAl.Calistir(i.Belgeler, o, i.Sirket, Ortam("YEDEK_KLASORU", "yedek"), bildir, c.RequestAborted));
            });
            app.MapPost("/dogrula", async (HttpRequest r) =>
            {
                var i = await Oku<KontrolIstegi>(r); if (i?.Sube == null || i.Dosya == null) return Yanit(400, new { hata = "Eksik istek" });
                if (!AktarimIsi.YazmaAcik(i.Sirket ?? "", Ortam("NETSIS_CANLI_ONAY"))) return Yanit(422, new { hata = YazmaKapali(i.Sirket) });
                return await Calistir(sirketler, i.Sirket, () => i.Sube, (o, a) => { a.OdemeKodlari = i.OdemeKodlari; return new { rapor = AktarimIsi.Dogrula(i, o, a) }; });
            });
            app.Run();
        }

        static IResult Yanit(int durum, object x) => Results.Content(JsonConvert.SerializeObject(x, Json), "application/json", Encoding.UTF8, durum);

        static async Task<T> Oku<T>(HttpRequest r) { using (var o = new StreamReader(r.Body, Encoding.UTF8)) return JsonConvert.DeserializeObject<T>(await o.ReadToEndAsync(), Json); }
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
        static async Task Akis(HttpContext c, System.Collections.Generic.List<string> izinli, string sirket, SubeAyari sube, Action<SqlOturum, Ayarlar, Action<AktarimOlayi>> is_)
        {
            string ret = !izinli.Contains(sirket) ? $"{sirket} şirketi bu sunucuda açık değil." : !AktarimIsi.YazmaAcik(sirket, Ortam("NETSIS_CANLI_ONAY")) ? YazmaKapali(sirket) : null;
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

        static async Task<IResult> Calistir(System.Collections.Generic.List<string> izinli, string sirket, Func<SubeAyari> sube, Func<SqlOturum, Ayarlar, object> is_)
        {
            if (!izinli.Contains(sirket)) return Yanit(422, new { hata = $"{sirket} şirketi bu sunucuda açık değil. Açık olanlar: {string.Join(", ", izinli)}" });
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
