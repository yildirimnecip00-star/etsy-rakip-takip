# Etsy Rakip Takip + Analiz Paneli

Etsy satıcıları için ücretsiz iki araç:

1. **Rakip Takip (userscript)** — Etsy'de gezerken rakip dükkân ve ürün verilerini tek tıkla kaydeder: fiyat, indirim, yorum sayısı, rozetler ve dükkân toplam satış sayısı. Sol sekmeli panelde dükkân dükkân inceleyebilirsin.
2. **Analiz Paneli (HTML)** — Rakip verini boyut bazlı fiyat tablosuna çevirir ve Etsy istatistik CSV'nden listing'lerinin hangisinin SEO, hangisinin fiyat/foto sorunu yaşadığını teşhis eder.

> Bu araçlar otomatik tarama (bot) **yapmaz**. Sen sayfada gezerken, senin tıklamanla, zaten ekranda görünen veriyi kaydeder. Tüm veri kendi tarayıcında saklanır, hiçbir sunucuya gönderilmez.

---

## Kurulum — Rakip Takip Scripti (5 dakika)

### 1. Tampermonkey'i kur
Tarayıcına Tampermonkey eklentisini ekle:
- Chrome / Edge / Opera: mağazada "Tampermonkey" ara ve ekle
- Firefox: Add-ons'ta "Tampermonkey" ara ve ekle

Kurulumdan sonra tarayıcının sağ üstünde siyah-beyaz Tampermonkey simgesi görünür.

> **Chrome kullanıcıları:** Eklentiler sayfasında (chrome://extensions) sağ üstten **Geliştirici modu**'nu açman gerekebilir; Tampermonkey açıldığında seni yönlendirir.

### 2. Script'i ekle
- Bu repodaki `etsy-rakip-takip-v3.user.js` dosyasına tıkla → **Raw** düğmesine bas.
- Tampermonkey otomatik olarak kurulum ekranı açar → **Install / Kur**'a bas. Bu kadar.

Otomatik ekran açılmazsa: Tampermonkey simgesi → **Yeni script oluştur** → içindeki her şeyi sil → dosyanın içeriğini yapıştır → Ctrl+S ile kaydet.

### 3. Kullan
1. Etsy'de herhangi bir **rakip dükkân sayfasına** git → sağ alttaki **◆ Rakip** düğmesi → **Bu sayfayı yakala**. Sayfadaki tüm ürünler + dükkânın toplam satış sayısı kaydedilir.
2. Önemli rakip ürünleri **ürün (listing) sayfasından tek tek** de yakala — yorum sayısı ve puan sadece ürün sayfasından okunur.
3. **◆ Rakip → Rakip panelini aç** — soldaki sekmelerden dükkân seç, fiyatları, indirimleri, değişimleri gör.
4. **1 hafta sonra aynı dükkânları tekrar yakala.** Panel farkları gösterir: kim fiyat düşürdü, kim kaç satış yaptı, hangi ürün dönüyor.

---

## Kurulum — Analiz Paneli (1 dakika)

1. `etsy-analiz-paneli.html` dosyasını indir (Raw → sağ tık → farklı kaydet) ve çift tıklayıp tarayıcıda aç. Kurulum yok.
2. **Rakip Takibi sekmesi:** Userscript'te **JSON dışa aktar** ile indirdiğin dosyayı sürükle-bırak → boyut bazlı (16x16, 20x20, lumbar…) rakip fiyat tablosu ve değişim listesi.
3. **Listing Teşhisi sekmesi:** Etsy Shop Manager'dan indirdiğin istatistik CSV'sini bırak → her listing için teşhis (SEO sorunu / foto-fiyat sorunu / çalışıyor) ve öncelik sıralı aksiyon listesi.

---

## Panelde ne görürsün?

| Bölüm | Ne gösterir |
|---|---|
| Genel Bakış | Tüm dükkânların özeti, satış hızları, son fiyat hareketleri |
| Dükkân sekmeleri | O rakibin ürünleri: fiyat, indirim %, fiyat geçmişi grafiği, yorum, rozetler |
| Dükkân satış hızı | İki yakalama arasındaki **gerçek** satış farkı → satış/gün → tahmini ciro |
| Tahm. satış sütunu | Yorum artışı × 5 kuralıyla ürün bazlı **tahmini** satış (kesin veri değildir) |

Kırmızı nokta = o dükkânda fiyat değişimi var.

## Sık sorulanlar

**Verilerim nereye gidiyor?** Hiçbir yere. Tampermonkey'in kendi deposunda, senin tarayıcında durur. JSON dışa aktarma da senin bilgisayarına dosya indirir, o kadar.

**Etsy buna izin veriyor mu?** Script sadece senin ziyaret ettiğin, herkese açık sayfalarda görünen veriyi, senin tıklamanla kaydeder — otomatik gezinme/istek yapmaz. Yine de makul kullan: günde yüzlerce sayfa yakalamak yerine haftalık tur yeterli.

**"Veri okunamadı" uyarısı alıyorum.** Sayfanın tamamen yüklenmesini bekleyip tekrar dene. Devam ederse Etsy sayfa yapısını değiştirmiş olabilir — issue aç.

**Tahmini ciro ne kadar doğru?** Satış adedi farkı gerçektir; ciro tahmini ise "satış/gün × takipteki ürünlerin ortalama fiyatı" formülüyle kaba bir kıyas aracıdır. Karar verirken sıralama için kullan, kesin rakam olarak değil.

**Fiyatlar sıfır/saçma görünüyor.** Eski (v1) sürümden kalan bozuk kayıtlar olabilir. ◆ Rakip → Tüm veriyi sil → yeniden yakala.

---

*Bu araçlar Claude (Anthropic) ile geliştirildi. Kod bilmene gerek yok — soru ve önerilerin için issue açabilirsin.*
