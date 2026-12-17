# Odak eşik değerleri ve kaynakları

Firmware v2.9.20 (feat/report-30d). Tek kaynak: `src/aqi_utils/air_limits.h`. Anasayfa,
Hepsi-bir-arada, Son 24 saat, Günüm / Hafta / Ay / 30 gün, Hava Koçu ve buzzer aynı sınırları
kullanır. GUI'deki metinler bu belgeden alınmalı.

## 1. Yaprak ve seviyeler

| Seviye | Yaprak | GUI etiketi (EN / TR) |
|---|---|---|
| 0 | Beyaz | Good / İyi |
| 1 | Yarım | Fair / Orta |
| 2 | Siyah | Poor / Zayıf |
| 3 | (yaprak yok, siyah kalır) | Bad / Kötü |

Seviye 3 yalnızca gün değerlendirmelerinde, Son 24 saat sayfasında ve Hava Koçu'nda kullanılır.
VOC'de seviye 3 yoktur.

Yaprağın titrememesi için açılma tarafında %5 histerezis var: siyahtan yarıma, değer siyah
sınırının %95'inin altına inince geçer; yarımdan beyaza da aynı şekilde.

## 2. Kirleticiler

| Ölçüm                            | Beyaz (İyi) | Yarım (Orta)  | Siyah (Zayıf) | Kötü   | Kaynak                                    |
| -------------------------------- | ----------- | ------------- | ------------- | ------ | ----------------------------------------- |
| CO2 (ppm)                        | ≤ 950       | 951 – 1199    | 1200 – 5000   | > 5000 | EN 16798-1 kategori I / II; UBA; TRGS 900 |
| PM2.5 (µg/m³)                    | ≤ 15        | > 15 – 37,5   | > 37,5 – 75   | > 75   | WHO 2021, 24 saat: AQG / IT-3 / IT-1      |
| PM10 (µg/m³)                     | ≤ 45        | > 45 – 75     | > 75 – 150    | > 150  | WHO 2021, 24 saat: AQG / IT-3 / IT-1      |
| PM1 (µg/m³)                      | ≤ 15        | > 15 – 37,5   | > 37,5 – 75   | > 75   | WHO'nun PM1 değeri yok: PM2.5 sınırları   |
| TVOC (tahmini, mg/m³)            | ≤ 0,50      | > 0,50 – 0,95 | > 0,95        | yok    | RESET Air / WELL 0,50; UBA (AIR) 0,95     |
| (cihazın kullandığı VOC indeksi) | ≤ 190       | 191 – 303     | > 303         | yok    | Sensirion çevrimi                         |

### CO2

EN 16798-1 CO2 sınırlarını **dış havanın üstündeki fark** olarak verir:

| Oda | Kategori I | II | III |
|---|---|---|---|
| Ofis, sınıf | +550 | +800 | +1350 |
| Yatak odası | +380 | +550 | +950 |

Odak dış havayı 400 ppm kabul eder: beyaz yaprak **+550 = 950 ppm**'e kadar (kategori I),
siyah yaprak **+800 = 1200 ppm**'den itibaren (kategori II'nin sınırı). 950 ppm aynı zamanda
yatak odası kategori II'dir.

- 1200 ppm'in kendisi siyah sayılır. Standartta tam +800 hâlâ kategori II'nin içindedir;
  Odak sınırı temkinli tarafta tutar.
- Bugün dış hava yaklaşık 420–425 ppm olduğundan bu sınırlar standarttan yaklaşık 20 ppm daha
  sıkıdır.

Bağlam için: UBA (2008) CO2 kılavuz değerleri 1000 ppm altı hijyenik olarak zararsız, 1000–2000
dikkat çekici, 2000 üstü kabul edilemez. ASR A3.6 (işyeri) 1000 ppm'de havalandırmayı önerir,
2000 ppm'de zorunlu tutar. 5000 ppm TRGS 900 işyeri sınır değeridir (8 saatlik vardiya ortalaması).

### VOC → TVOC

SGP40 göreli bir **VOC indeksi** verir: 100 = odanın her zamanki havası. Odak bunu Sensirion'ın
WELL Building Standard çevrimiyle (uygulama notu, denklem 4) tahmini TVOC'ye çevirir:

  TVOC [µg/m³] = (ln(501 − indeks) − 6,24) × (−996,94)

| Seviye | TVOC (mg/m³) | VOC indeksi | Cihaz ekranında (1 ondalık) |
|---|---|---|---|
| Beyaz (İyi) | ≤ 0,50 | ≤ 190 | 0,0 – 0,5 |
| Yarım (Orta) | 0,51 – 0,95 | 191 – 303 | 0,5 – 0,9 |
| Siyah (Zayıf) | > 0,95 | > 303 | 1,0 ve üstü |

| İndeks | 100 | 150 | 190 | 250 | 303 | 350 | 400 | 450 | 500 |
|---|---|---|---|---|---|---|---|---|---|
| TVOC (mg/m³) | 0,25 | 0,38 | 0,50 | 0,71 | 0,95 | 1,22 | 1,62 | 2,30 | 6,22 |

- 0,50 mg/m³: RESET Air "kabul edilebilir" sınırı ve WELL v1 sınırı.
- 0,95 mg/m³: UBA iç hava komitesi (AIR) önlem değeri (GerES V'nin 95. yüzdeliği).
- 0,95 mg/m³'ün üstü için standart bir değer yok. Bu yüzden VOC'nin "Kötü" seviyesi ve
  "Tehlike!" mesajı yok; siyah yaprakta kalır ve havalandırma önerir.
- Cihaz tek ondalık gösterir; sınırda yalnızca "0,5" iki yaprakta görünebilir. GUI iki ondalık
  göstermeli ve **yukarı yuvarlamalı** (ör. 0,503 → 0,51): böylece gösterilen sayı yaprakla
  her zaman uyuşur. Yaprak kararını indeksten (≤ 190 / ≤ 303) vermek en güvenlisidir.

Kullanıcıya açıkça söylenmeli: TVOC bir tahmindir, laboratuvar ölçümü değildir. İndeks
odanın kendi ortalamasına göre uyum sağlar.

## 3. İklim (yaprak yok, uyarı var)

| Ölçüm | Uyarı | Kaynak |
|---|---|---|
| Sıcaklık | < 18 °C veya > 26 °C | WHO Konut ve Sağlık Kılavuzu 2018 (soğuk mevsimde en az 18 °C); ASR A3.5 (çalışma odaları en fazla 26 °C) |
| Bağıl nem | < %40 veya > %60 | UBA %40–60 önerir; küf riski %60'ın üstünde belirgin artar |

## 4. Anasayfa Hava Kalitesi İndeksi (IAQ, 0–500)

Odak'ın kendi indeksidir. Her kirletici için bir alt indeks hesaplanır; IAQ en yüksek olanıdır
(AQI gibi). Alt indeks yaprak sınırları arasında doğrusal ilerler:

| IAQ | CO2 (ppm) | PM2.5 | PM10 | TVOC (mg/m³) |
|---|---|---|---|---|
| 0 | 400 | 0 | 0 | 0 |
| 50 (yarım yaprak sınırı) | 950 | 15 | 45 | 0,50 |
| 100 (siyah yaprak sınırı) | 1200 | 37,5 | 75 | 0,95 |
| 300 (Tehlike, yalnızca toz) | – | 112,5 | 225 | – |
| 500 | 5000 | 187,5 | 375 | 6,2 |

- 0–50 beyaz yaprak ("Temiz"), 51–99 yarım ("Normal" ve öneri), 100+ siyah (kirleticinin
  başlığı: Havasız, Toz/Duman, Toz/Polen, Kimyasal).
- **Tehlike!** yalnızca toz için: PM2.5 veya PM10'un alt indeksi ≥ 300. CO2 ve VOC "Tehlike"
  göstermez, havalandırma ister.
- "Yürüyüşe çık": IAQ ≤ 25 ve CO2 < 480 ppm. "Dağlar!": IAQ ≤ 25 ve rakım > 1500 m.
- PM1 IAQ'ya girmez. VOC, sensör ısınırken dışarıda kalır.
- Kayıttaki `aqi` alanı farklıdır: yalnızca PM2.5 EPA AQI'dir. GUI'de "IAQ" ile karıştırılmamalı.

### Buzzer (ses açıksa, uyku saatlerinde susar)

| Durum | Uyarı |
|---|---|
| IAQ 100 – 200 (siyah yaprak) | 1 bip |
| IAQ > 200 | 2 bip |
| Anasayfada "Tehlike!" (toz) | 6 bip |

## 5. Hava Koçu

Kirleticiler yukarıdaki yaprak seviyelerini kullanır (0 beyaz … 3 kötü; VOC en fazla siyah).
Yarım yaprak öneri kartı açar (öncelikleriniz uyuyorsa, iki ölçüm üst üste). Siyah yaprak
önceliklerden bağımsız olarak kart açar. Bir eylem işe yaradıktan sonra aynı kirletici için
60 dakika hafif kart gösterilmez. Gece kalitesi gece ortalamalarının yaprağıdır.

Koçun iklim bantları:

| Risk / eylem | Eşikler |
|---|---|
| Alerji (nem) | ≤ %60 düşük, ≤ %70 yüksek, > %70 çok yüksek |
| Enfeksiyon | CO2 yaprağı; nem < %40 veya PM2.5 siyah yaprak bir kademe artırır |
| Yorgunluk | sıcaklık > 26 °C (1), > 28 °C (2); nem < %40 (1) |
| Odak | sıcaklık 20–25 °C iyi; < 20 veya > 25 °C (1); > 27 °C (2) |
| Uyku (gece sıcaklığı) | ≤ 24 °C iyi, ≤ 26 °C orta, > 26 °C zayıf |
| Nemi düşür / artır | > %60 / < %40 |
| Odayı serinlet | > 26 °C (> 28 °C ciddi) |
| Su iç | > 27 °C veya nem < %40 |

Kuru hava kartları (nemi artır, su iç) birlikte günde en çok 3 kez, 5 saat arayla çıkar.

Koçun dayandığı çalışmalar `docs/air_coach_model.md` "Sources" bölümünde (13 kaynak).

## 6. GUI için hazır metinler

"Bu sınırlar neden?" bölümünde ölçüm başına gösterilebilir.

**CO2**
- EN: White leaf up to 950 ppm, black from 1200 ppm. EN 16798-1 sets indoor CO2 as a margin
  above outdoor air: +550 ppm for category I and +800 ppm for category II. With outdoor air at
  400 ppm that is 950 and 1200 ppm. Germany's Federal Environment Agency (UBA) rates below
  1000 ppm as harmless and above 2000 ppm as unacceptable.
- TR: Beyaz yaprak 950 ppm'e kadar, siyah yaprak 1200 ppm'den itibaren. EN 16798-1 iç havadaki
  CO2'yi dış havanın üstündeki fark olarak tanımlar: kategori I için +550, kategori II için
  +800 ppm. Dış hava 400 ppm iken bu 950 ve 1200 ppm eder. Alman Federal Çevre Ajansı (UBA)
  1000 ppm altını zararsız, 2000 ppm üstünü kabul edilemez sayar.

**PM2.5 / PM1**
- EN: White leaf up to 15 µg/m³, the WHO 2021 24-hour guideline. Black above 37.5 µg/m³ (WHO
  interim target 3); above 75 µg/m³ (interim target 1) the day counts as bad. WHO has no PM1
  value, so PM1 uses the same limits.
- TR: Beyaz yaprak 15 µg/m³'e kadar; bu, WHO 2021'in 24 saatlik kılavuz değeridir. 37,5 µg/m³
  üstü siyah (WHO ara hedef 3); 75 µg/m³ üstünde (ara hedef 1) gün "kötü" sayılır. WHO'nun PM1
  değeri olmadığı için PM1 aynı sınırları kullanır.

**PM10**
- EN: White leaf up to 45 µg/m³, the WHO 2021 24-hour guideline. Black above 75 µg/m³ (interim
  target 3); above 150 µg/m³ (interim target 1) the day counts as bad.
- TR: Beyaz yaprak 45 µg/m³'e kadar; bu, WHO 2021'in 24 saatlik kılavuz değeridir. 75 µg/m³ üstü
  siyah (ara hedef 3); 150 µg/m³ üstünde (ara hedef 1) gün "kötü" sayılır.

**VOC**
- EN: The sensor gives a VOC index, where 100 is your room's usual air. Odak turns it into an
  estimated TVOC with Sensirion's formula. White leaf up to 0.50 mg/m³, the RESET Air and WELL
  limit. Black above 0.95 mg/m³, the precautionary value of Germany's indoor air committee. The
  TVOC figure is an estimate, not a laboratory measurement.
- TR: Sensör bir VOC indeksi verir; 100, odanızın her zamanki havasıdır. Odak bunu Sensirion'ın
  formülüyle tahmini TVOC'ye çevirir. Beyaz yaprak 0,50 mg/m³'e kadar; bu, RESET Air ve WELL
  sınırıdır. 0,95 mg/m³ üstü siyah; bu, Almanya iç hava komitesinin önlem değeridir. TVOC değeri
  bir tahmindir, laboratuvar ölçümü değildir.

**Sıcaklık**
- EN: Odak warns below 18 °C (WHO Housing and Health Guidelines, minimum in the cold season) and
  above 26 °C (German workplace rule ASR A3.5).
- TR: Odak 18 °C altında (WHO Konut ve Sağlık Kılavuzu, soğuk mevsimde en düşük değer) ve 26 °C
  üstünde (Alman işyeri kuralı ASR A3.5) uyarır.

**Nem**
- EN: Odak warns below 40 % and above 60 %. Dry air irritates eyes and airways; above 60 %
  the risk of mould rises clearly. Germany's UBA recommends 40–60 %.
- TR: Odak %40 altında ve %60 üstünde uyarır. Kuru hava göz ve solunum yollarını tahriş eder;
  %60 üstünde küf riski belirgin artar. UBA %40–60 arasını önerir.

**IAQ indeksi**
- EN: Odak's index from 0 to 500. Each pollutant gets its own score on the leaf limits and the
  worst one sets the index: 0–50 white leaf, 51–99 half leaf, 100 and above black leaf. From 300,
  dust is shown as an emergency.
- TR: Odak'ın 0–500 arası indeksi. Her kirletici yaprak sınırlarına göre puanlanır, en kötüsü
  indeksi belirler: 0–50 beyaz yaprak, 51–99 yarım, 100 ve üstü siyah. 300'den itibaren toz
  "Tehlike" olarak gösterilir.

## 7. Kaynaklar

- EN 16798-1:2019 kategori tablosu (REHVA Journal özeti): https://rehva.eu/rehva-journal/chapter/new-health-comfort-promoting-cen-standard
- UBA, hijyenik kılavuz değerler (CO2 1000 / 2000 ppm): https://www.umweltbundesamt.de/system/files/medien/4031/bilder/dateien/hygienische_leitwerte_0.pdf
- DGUV IFA, CO2 (ASR A3.6 ve TRGS 900 5000 ppm): https://www.dguv.de/ifa/praxishilfen/innenraumarbeitsplaetze/chemische-einwirkungen/kohlendioxid/index.jsp
- WHO Global Air Quality Guidelines 2021: https://www.ncbi.nlm.nih.gov/books/NBK574591/
- WHO AQG soru-cevap: https://www.who.int/news-room/q-a-detail/who-global-air-quality-guidelines
- Sensirion, "Compliance of Sensirion's VOC Sensors with Building Standards" (GAS_AN_SGP4x_BuildingStandards, v1.1), denklem 1–4
- RESET, TVOC hedeflerinin karşılaştırması: https://reset.build/newsroom/505
- WELL v1 hava kalitesi standartları: https://standard.wellcertified.com/v1/air/air-quality-standards
- UBA iç hava komitesi (AIR), TVOC 950 µg/m³: https://www.umweltbundesamt.de/en/topics/health/commissions-working-groups/german-committee-on-indoor-air-guide-values
- UBA TVOC seviyeleri (PDF): https://umweltbundesamt.de/sites/default/files/medien/4031/bilder/dateien/tvoc_level_20210728_en.pdf
- WHO Housing and Health Guidelines 2018, sıcaklık: https://www.ncbi.nlm.nih.gov/books/NBK535294/
- ASR A3.5 Raumtemperatur (BAuA): https://www.baua.de/DE/Angebote/Regelwerk/ASR/ASR-A3-5
- UBA, doğru havalandırma ve küf: https://www.umweltbundesamt.de/themen/gesundheit/umwelteinfluesse-auf-den-menschen/schimmel/richtig-lueften-schimmelbildung-vermeiden
