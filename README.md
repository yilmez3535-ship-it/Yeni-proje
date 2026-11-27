# ARAMIZDA KALSIN

**Cevaplar gizli. Tepkiler gerçek.**

Arkadaşlarla aynı odada, herkesin kendi telefonundan aynı anda oynadığı gerçek zamanlı parti oyunu. Üyelik yok, şifre yok: isim ve avatar seçip oyuna girilir.

**Oyna:** https://yilmez3535-ship-it.github.io/Yeni-proje/

## Nasıl oynanır

1. Bir kişi **Oda kur**'a dokunur, adını ve avatarını seçer. Moderatör odur, ama o da oynar.
2. Diğerleri ekrandaki **QR kodu** okutur ya da 5 haneli **oda kodunu** girer (3–12 kişi).
3. İsteğe bağlı: televizyona bağlı bir bilgisayarda **Katılım → TV bağlantısı** açılır. Sorular ve sonuçlar büyük ekranda görünür; cevaplar telefonlarda gizli kalır.
4. Herkes **Hazırım** deyince moderatör **Oyunu başlat**'a basar. Gerisini oyunun sunucusu yönetir.

## Bölümler

| Bölüm | Ne oluyor |
|---|---|
| Çoğunluğa Karşı | İkilemlerde hem kendi seçimini yap hem de çoğunluğu tahmin et |
| Anonim İtiraflar | Gizli cevaplar karışık sırayla açılır, kimin yazdığını tahmin edersiniz |
| Arkadaş Mahkemesi | Absürt, kurgusal olaylar; sanık 30 saniye savunur, jüri karar verir |
| Ortalık Karışsın | "Aramızdan kim…" ve rol dağıtma oylamaları, ardından tartışma |
| Beni Ne Kadar Tanıyorsun? | Sırayla biri odakta, diğerleri cevabını tahmin eder |
| Korku Gecesi | *Mavi Köşk'ün Son Misafirleri*: 6 finalli, 4 bulmacalı interaktif hikâye |
| İçimde Kalmıştı | Samimi sorular, isimsiz cevaplar, isteyen sahiplenir |
| Mesaj Postası | Yalnızca alıcının görebildiği özel, olumlu notlar |
| Gecenin Ödülleri | Herkese farklı, olumlu bir unvan ve indirilebilir hatıra kartı |

Rastgele **Şimşek Turları** ve **Altın Soru** (çift puan) bonusları, tartışma süreleri ve oyunculara isimleriyle hitap eden bir sunucu oyunu akışta tutar. Veri tabanında 351 özgün soru, senaryo ve hikâye düğümü var; aynı soru tekrar edilmez.

**Moderatör ayarları:** oyun süresi (30/60/90 dk/sınırsız), cevap süresi, korku, mizah, duygusallık ve tartışma seviyesi, ses efektleri, rastgele bonus. Oyun sırasında duraklat/devam, turu geç, bölümü atla, beklemeden ilerle, finale geç, odayı kapat ve verileri sil.

Her soru açıklama yapmadan **pas geçilebilir**; pas ceza getirmez.

## Teknik

- Saf HTML/CSS/JavaScript (ES modülleri), derleme adımı yok. GitHub Pages'te barındırılır; bilgisayar kapalıyken de çalışır.
- Gerçek zamanlı iletişim: herkese açık MQTT sunucusu (WebSocket); yedek sunuculara otomatik geçiş.
- **Gizlilik:** Tüm trafik oda kodundan türetilen anahtarla AES-GCM ile şifrelenir. Cevaplar ayrıca oyunu yöneten cihazın ECDH anahtarına mühürlenir; açıklama anına kadar diğer oyuncular ve TV göremez. Sunucuda düz metin isim ya da cevap tutulmaz, konu adları oda kodunu açık etmez.
- Yönetici cihaz (varsa TV, yoksa moderatör) koparsa oyun motorunu çevrimiçi başka bir cihaz devralır; cevaplar otomatik yeniden gönderilir.
- Telefon kapanıp açılınca ya da internet kısa süre kesilince oyuncu aynı kimlikle kaldığı yerden devam eder.
- Her oyuncu her soruya tek cevap verir; puanlar yönetici cihazda hesaplanır ve herkese aynı anda yayılır.
- PWA: ana ekrana eklenebilir, uygulama kabuğu çevrimdışı açılır.
- Gizli API anahtarı yok; istemciye sızabilecek bir anahtar kullanılmıyor.

## Test

```
node test/server.mjs . 8787        # yerel statik sunucu + MQTT broker
node test/e2e.cjs                  # 5 telefon + TV ile uçtan uca oyun (Playwright)
```

`.github/workflows/canli-test.yml` her yayında aynı testi canlı adres ve gerçek ortak sunucu üzerinde çalıştırır; sonuçlar `canli-test-sonuclari` dalına yazılır.
