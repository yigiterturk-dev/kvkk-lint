# kvkk-lint

Bir web sitesini dışarıdan tarayıp KVKK, çerez onayı, ticari ileti (İYS) ve e-ticaret bilgilendirme eksiklerini bulan komut satırı aracı. Her bulgu kanıtı, düzeltme önerisi ve dayandığı mevzuat maddesiyle birlikte gelir.

*A command-line linter that checks a website against Turkish privacy and e-commerce rules (KVKK, cookie consent, commercial e-mail consent, distance-sales disclosures).*

```sh
npx github:yigiterturk-dev/kvkk-lint ornek.com.tr
```

```
https://ornek.com.tr/  ·  6 sayfa tarandı
  aydınlatma metni: https://ornek.com.tr/kvkk
  çerez politikası: bulunamadı

YÜKSEK  Onay işareti olmadan yüklenen izleme betiği: Meta Pixel
        Meta Pixel → https://ornek.com.tr/
        düzeltme: Analitik ve reklam betiklerini kullanıcı çerez bannerından onay verene kadar yüklemeyin…
        dayanak: KVKK m.5 (açık rıza), KVKK Çerez Uygulamaları Rehberi (2022)

ORTA    Bülten/kampanya formunda ayrı ticari ileti onayı yok
        https://ornek.com.tr/iletisim
        düzeltme: Ticari ileti göndermek için ayrı, boş gelen bir onay kutusu kullanın ve onayları İYS'ye kaydedin…
        dayanak: 6563 m.6, Ticari İletişim ve Ticari Elektronik İletiler Yönetmeliği
```

> **Hukuki görüş değildir.** Bu araç otomatik bir ön taramadır: neyin elle kontrol edilmesi gerektiğini gösterir, bir sitenin mevzuata uygun ya da aykırı olduğuna karar vermez. Kesin değerlendirme için bir hukukçuya danışın.

## Neye bakar

| Başlık | Kontrol | Dayanak |
|---|---|---|
| Çerez onayı | Analitik/reklam betikleri (Google, Meta, TikTok, Hotjar, Clarity, Yandex, LinkedIn, X) onay işareti olmadan mı yükleniyor; onay aracı ya da banner var mı; sunucu ilk yanıtta izleme çerezi bırakıyor mu | KVKK m.5, Çerez Uygulamaları Rehberi |
| Aydınlatma metni | Bağlantı var mı; m.10'daki unsurlar (veri sorumlusu, amaç, aktarım, yöntem ve hukuki sebep, m.11 hakları) geçiyor mu; KVKK'ya atıf var mı | KVKK m.10 |
| Formlar | Önceden işaretli onay kutusu; aydınlatma ile açık rızanın tek kutuda birleştirilmesi; kişisel veri toplayan formda aydınlatma bağlantısı; bülten formunda ayrı ticari ileti onayı; HTTP üzerinden form | KVKK m.3, m.5, m.10, m.12; 6563 m.6 |
| Yurt dışı aktarım | Dış alan adlarından yüklenen kaynakların listesi; doğrudan Google Fonts | KVKK m.9 |
| E-ticaret | Mesafeli satış sözleşmesi, ön bilgilendirme formu, iade/cayma bağlantıları; satıcı iletişim bilgileri; ETBİS hatırlatması | 6502 m.48, Mesafeli Sözleşmeler Yön., 6563 m.3 |

## Sınırları

- Sayfaların sunucudan gelen HTML'ini okur, JavaScript çalıştırmaz. Sonradan yüklenen banner, metin ve çerezleri göremez. Bu durumda "yok" demez, **doğrulanamadı** der.
- İzleme betiklerini onay aracının otomatik olarak engelleyip engellemediğini dışarıdan bilemez. Bulgu bu durumu açıkça belirtir.
- İYS kaydı, VERBİS, ETBİS, standart sözleşme bildirimi gibi kayıtları dışarıdan doğrulayamaz.
- Bulguları anahtar kelimelerle tespit eder. Farklı ifade edilmiş metinlerde yanılabilir; bulguyu elle doğrulayın.

## Seçenekler

```
--pages <n>       en fazla taranacak sayfa (varsayılan 8)
--json            sonucu JSON olarak yaz
--fail-on <sev>   bu önemde ya da üstünde bulgu varsa çıkış kodu 1: high|medium|low
```

Çıkış kodları: `0` tamam, `1` `--fail-on` eşiği aşıldı, `2` kullanım hatası ya da site çekilemedi.

Tarayıcı yalnızca herkese açık adreslere istek atar; özel ağ ve bulut metadata adresleri yönlendirmeden sonra da reddedilir. Yerel geliştirmede `KVKK_LINT_ALLOW_PRIVATE_TARGETS=1` ile açılabilir.

## Lisans

MIT
