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
    /// Netsis kontrol servisi. Yalnızca web sunucusundan, ortak anahtarla çağrılır. Bu sürümde Netsis'e yazan uç yoktur.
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
            app.MapGet("/sirketler", () => Yanit(200, new { sirketler }));
            app.MapGet("/tanimlar", (string sirket) => Calistir(sirketler, sirket, () => new SubeAyari { Sube = -1 }, (o, _) => new { kasalar = o.Kasalar(), odemeKodlari = o.OdemeKodlari().Select(x => new { kod = x.Key, ad = x.Value }) }));
            app.MapPost("/kontrol", async (HttpRequest r) =>
            {
                KontrolIstegi i;
                using (var o = new StreamReader(r.Body, Encoding.UTF8)) i = JsonConvert.DeserializeObject<KontrolIstegi>(await o.ReadToEndAsync(), Json);
                if (i?.Sube == null || i.Dosya == null) return Yanit(400, new { hata = "Eksik istek" });
                return await Calistir(sirketler, i.Sirket, () => i.Sube, (o, a) => KontrolServisi.Calistir(i, o, a));
            });
            app.Run();
        }

        static IResult Yanit(int durum, object x) => Results.Content(JsonConvert.SerializeObject(x, Json), "application/json", Encoding.UTF8, durum);

        static async Task<IResult> Calistir(System.Collections.Generic.List<string> izinli, string sirket, Func<SubeAyari> sube, Func<SqlOturum, Ayarlar, object> is_)
        {
            if (!izinli.Contains(sirket)) return Yanit(422, new { hata = $"{sirket} şirketi bu sunucuda açık değil. Açık olanlar: {string.Join(", ", izinli)}" });
            await Sira.WaitAsync();
            try
            {
                var a = new Ayarlar { SqlSunucu = Ortam("NETSIS_SQL_SERVER"), VtKullanici = Ortam("NETSIS_SQL_USER"), VtSifre = Ortam("NETSIS_SQL_PASSWORD") };
                // Yalnızca testlerde: Windows oturumuyla LocalDB
                var yerel = Ortam("NETSIS_TEST_BAGLANTI");
                if (yerel == "" && (a.SqlSunucu == "" || a.VtKullanici == "" || a.VtSifre == "")) throw new AktarimHatasi("Netsis bağlantısı tanımlı değil: SQL sunucusu, kullanıcı ve şifreyi ayar dosyasına yazın.");
                return await Task.Run(() => { using (var o = yerel != "" ? new SqlOturum(a, sube(), yerel + ";Database=" + sirket) : new SqlOturum(a, sirket, sube())) return Yanit(200, is_(o, a)); });
            }
            catch (AktarimHatasi ex) { Gunluk.Hata("İstek", ex); return Yanit(422, new { hata = ex.Message }); }
            catch (SqlException ex) { Gunluk.Hata("SQL", ex); return Yanit(502, new { hata = "Netsis veritabanı hatası: " + ex.Message }); }
            finally { Sira.Release(); }
        }
    }
}
