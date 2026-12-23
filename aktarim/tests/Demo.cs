using System;
using System.Linq;

namespace DinoAktarim
{
    public static class Demo
    {
        /// <summary>
        /// Dosyadaki ürün ve carileri taşıyan bellek içi Netsis kurar. Perakende fiyat, satış
        /// fiyatının 0,955 oranından geri hesaplanır; her 20. cari "yeni" bırakılır.
        /// </summary>
        public static DemoOturum Hazirla(SatisDosyasi d)
        {
            var n = new DemoOturum();
            foreach (var x in d.INVOICES.SelectMany(i => i.DETAILS))
                if (!n.StokTablosu.ContainsKey(x.PRODUCT.CODE))
                    n.StokTablosu[x.PRODUCT.CODE] = new StokBilgi { Kod = x.PRODUCT.CODE, PerakendeFiyat = Math.Round(x.PRICE / 0.955m, 2) };
            foreach (var c in d.INVOICES.Select(i => i.CUSTOMER.CODE).Distinct().Where((c, i) => i % 20 != 0)) n.CariTablosu.Add(c);
            foreach (var t in d.COLLECTIONS) n.CariTablosu.Add(t.CUSTOMER.CODE);
            return n;
        }
    }
}
