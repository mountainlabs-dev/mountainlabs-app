// Turkish, German and Japanese for the text the main process shows: menus, file dialogs, and the progress and
// error messages it sends to the window. The window's own text is in locales/ (see i18n.js).
// The window tells the main process its language (ipc 'set-language'); until then the system
// language decides.

const TR = {
  // Menus
  'File': 'Dosya',
  'Edit': 'Düzen',
  'View': 'Görünüm',
  'Window': 'Pencere',
  'Help': 'Yardım',
  'About Mountain Labs': 'Mountain Labs Hakkında',
  'Services': 'Servisler',
  'Hide Mountain Labs': 'Mountain Labs\'i Gizle',
  'Hide Others': 'Diğerlerini Gizle',
  'Show All': 'Tümünü Göster',
  'Quit Mountain Labs': 'Mountain Labs\'ten Çık',
  'Quit': 'Çık',
  'Close Window': 'Pencereyi Kapat',
  'Undo': 'Geri Al',
  'Redo': 'Yinele',
  'Cut': 'Kes',
  'Copy': 'Kopyala',
  'Paste': 'Yapıştır',
  'Select All': 'Tümünü Seç',
  'Reload': 'Yeniden Yükle',
  'Force Reload': 'Zorla Yeniden Yükle',
  'Toggle Developer Tools': 'Geliştirici Araçlarını Aç/Kapat',
  'Actual Size': 'Gerçek Boyut',
  'Zoom In': 'Yakınlaştır',
  'Zoom Out': 'Uzaklaştır',
  'Toggle Full Screen': 'Tam Ekranı Aç/Kapat',
  'Minimize': 'Küçült',
  'Zoom': 'Büyüt',
  'Bring All to Front': 'Tümünü Öne Getir',
  'Close': 'Kapat',
  'User Guide': 'Kullanım Kılavuzu',
  'Mountain Labs Website': 'Mountain Labs Web Sitesi',
  'Limits and Sources': 'Sınırlar ve Kaynaklar',
  "Remove": "Kaldır",
  "Cancel": "Vazgeç",
  "Remove {name} from the archive?": "{name} arşivden kaldırılsın mı?",
  "Its {count} records and Air Coach history are deleted from this computer. This cannot be undone. Export it first if you want to keep a copy. If you connect it again, it starts with what is still in its memory.": "{count} kaydı ve Hava Koçu geçmişi bu bilgisayardan silinir. Bu geri alınamaz. Bir kopyasını saklamak istiyorsanız önce dışa aktarın. Cihazı yeniden bağlarsanız, belleğinde kalan kayıtlarla yeniden başlar.",
  'Settings…': 'Ayarlar…',
  'Export…': 'Dışa Aktar…',
  'Show Archive in Finder': 'Arşivi Finder\'da Göster',
  'Show Archive Folder': 'Arşiv Klasörünü Göster',
  'Sync from Device': 'Cihazdan Eşitle',
  'Today': 'Bugün',
  'Analyses': 'Analizler',
  'My Plan': 'Planım',
  'Archive': 'Arşiv',
  'Device': 'Cihaz',
  'Open Mountain Labs': 'Mountain Labs\'i aç',
  'Sync now': 'Şimdi eşitle',
  'Still running in the background': 'Arka planda çalışmaya devam ediyor',
  'The archive keeps syncing while Odak is plugged in. To quit, right-click the icon in the notification area › Quit.':
    'Odak takılıyken arşiv eşitlenir. Tamamen çıkmak için bildirim alanındaki simgeye sağ tıkla › Çık.',
  'Choose the archive folder': 'Arşiv klasörünü seç',
  'Use this folder': 'Bu klasörü kullan',
  'Export': 'Dışa Aktar',
  'Choose where to save the export': 'Dışa aktarmanın kaydedileceği yeri seç',
  'Export here': 'Buraya aktar',
  'Nothing to export yet.': 'Henüz dışa aktarılacak bir şey yok.',

  // File dialogs
  'JSON Files': 'JSON dosyaları',
  'CSV Files': 'CSV dosyaları',
  'UF2 Files': 'UF2 dosyaları',
  'Text Files': 'Metin dosyaları',
  'HTML Files': 'HTML dosyaları',
  'Save Device History': 'Cihaz Geçmişini Kaydet',
  'Save Calibration File': 'Kalibrasyon Dosyasını Kaydet',
  'Open Calibration File': 'Kalibrasyon Dosyası Aç',
  'Calibration File': 'Kalibrasyon dosyası',
  'Export Odak Backup': 'Odak Yedeğini Dışa Aktar',
  'Odak Backup': 'Odak yedeği',
  'Import Odak Backup or History': 'Odak Yedeği veya Geçmişi İçe Aktar',
  'Odak Backup or History': 'Odak yedeği veya geçmişi',
  'Save Support Report': 'Destek Raporunu Kaydet',
  'Export Console Output': 'Konsol Çıktısını Dışa Aktar',
  'Choose the RPI-RP2 drive': 'RPI-RP2 sürücüsünü seçin',
  'Odak is in update mode. Choose the RPI-RP2 drive to install the firmware.':
    'Odak güncelleme modunda. Yazılımı yüklemek için RPI-RP2 sürücüsünü seçin.',
  'Install Firmware': 'Yazılımı Yükle',

  // Errors and notices sent to the window
  'Failed to list serial ports': 'Seri portlar listelenemedi',
  'Serial port error': 'Seri port hatası',
  'Data logging error': 'Veri kaydı hatası',
  'Not connected to device': 'Cihaza bağlı değil',
  'No device connected. Hold BOOTSEL while plugging Odak in to start update mode.':
    'Bağlı cihaz yok. Güncelleme modunu başlatmak için Odak\'ı BOOTSEL düğmesini basılı tutarak takın.',
  'Flash successful': 'Yükleme başarılı',
  'Odak was reset but did not take the firmware. Drag the .uf2 file onto the RPI-RP2 drive yourself.':
    'Odak yeniden başlatıldı ama yazılımı almadı. .uf2 dosyasını RPI-RP2 sürücüsüne kendiniz sürükleyin.',
  'Firmware update cancelled. Odak stays in update mode until you unplug it.':
    'Yazılım güncellemesi iptal edildi. Odak, fişten çekilene kadar güncelleme modunda kalır.',
  'The downloaded firmware did not match its checksum, so it was not installed. Try again later.':
    'İndirilen yazılımın sağlama toplamı tutmadı, bu yüzden yüklenmedi. Daha sonra yeniden deneyin.',
  'The downloaded file is not a UF2 firmware image.': 'İndirilen dosya bir UF2 yazılım dosyası değil.',
  'The downloaded firmware is not for this Odak, so it was not installed.': 'İndirilen yazılım bu Odak için değil, bu yüzden yüklenmedi.',
  'macOS Full Disk Access is required.\n\nTo grant access:\n1. Open System Settings > Privacy & Security > Full Disk Access.\n2. Add and enable this app (or your Terminal if running from CLI).\n3. Restart the app and try again.':
    'macOS Tam Disk Erişimi gerekli.\n\nErişim vermek için:\n1. Sistem Ayarları > Gizlilik ve Güvenlik > Tam Disk Erişimi\'ni açın.\n2. Bu uygulamayı ekleyip etkinleştirin (komut satırından çalıştırıyorsanız Terminal\'i).\n3. Uygulamayı yeniden başlatıp tekrar deneyin.',
  'Copying the firmware file timed out. Please check the Odak connection and try again.':
    'Yazılım dosyasının kopyalanması zaman aşımına uğradı. Odak bağlantısını kontrol edip tekrar deneyin.',
};

const DE = {
  // Menus
  'File': 'Ablage',
  'Edit': 'Bearbeiten',
  'View': 'Darstellung',
  'Window': 'Fenster',
  'Help': 'Hilfe',
  'About Mountain Labs': 'Über Mountain Labs',
  'Services': 'Dienste',
  'Hide Mountain Labs': 'Mountain Labs ausblenden',
  'Hide Others': 'Andere ausblenden',
  'Show All': 'Alle einblenden',
  'Quit Mountain Labs': 'Mountain Labs beenden',
  'Quit': 'Beenden',
  'Close Window': 'Fenster schließen',
  'Undo': 'Widerrufen',
  'Redo': 'Wiederholen',
  'Cut': 'Ausschneiden',
  'Copy': 'Kopieren',
  'Paste': 'Einsetzen',
  'Select All': 'Alles auswählen',
  'Reload': 'Neu laden',
  'Force Reload': 'Neu laden erzwingen',
  'Toggle Developer Tools': 'Entwicklerwerkzeuge ein/aus',
  'Actual Size': 'Originalgröße',
  'Zoom In': 'Vergrößern',
  'Zoom Out': 'Verkleinern',
  'Toggle Full Screen': 'Vollbild ein/aus',
  'Minimize': 'Im Dock ablegen',
  'Zoom': 'Zoomen',
  'Bring All to Front': 'Alle nach vorne bringen',
  'Close': 'Schließen',
  'User Guide': 'Bedienungsanleitung',
  'Mountain Labs Website': 'Mountain Labs Website',
  'Limits and Sources': 'Grenzwerte und Quellen',
  "Remove": "Entfernen",
  "Cancel": "Abbrechen",
  "Remove {name} from the archive?": "{name} aus dem Archiv entfernen?",
  "Its {count} records and Air Coach history are deleted from this computer. This cannot be undone. Export it first if you want to keep a copy. If you connect it again, it starts with what is still in its memory.": "Seine {count} Messwerte und der Luft-Coach-Verlauf werden von diesem Computer gelöscht. Das lässt sich nicht rückgängig machen. Exportieren Sie es vorher, wenn Sie eine Kopie behalten möchten. Wenn Sie es wieder anschließen, beginnt es mit dem, was noch in seinem Speicher ist.",
  'Settings…': 'Einstellungen …',
  'Export…': 'Exportieren …',
  'Show Archive in Finder': 'Archiv im Finder zeigen',
  'Show Archive Folder': 'Archivordner zeigen',
  'Sync from Device': 'Vom Gerät abgleichen',
  'Today': 'Heute',
  'Analyses': 'Analysen',
  'My Plan': 'Mein Plan',
  'Archive': 'Archiv',
  'Device': 'Gerät',
  'Open Mountain Labs': 'Mountain Labs öffnen',
  'Sync now': 'Jetzt abgleichen',
  'Still running in the background': 'Läuft im Hintergrund weiter',
  'The archive keeps syncing while Odak is plugged in. To quit, right-click the icon in the notification area › Quit.':
    'Solange Odak angeschlossen ist, wird das Archiv abgeglichen. Zum Beenden mit der rechten Maustaste auf das Symbol im Infobereich klicken › Beenden.',
  'Choose the archive folder': 'Archivordner wählen',
  'Use this folder': 'Diesen Ordner verwenden',
  'Export': 'Exportieren',
  'Choose where to save the export': 'Speicherort für den Export wählen',
  'Export here': 'Hierhin exportieren',
  'Nothing to export yet.': 'Noch nichts zu exportieren.',

  // File dialogs
  'JSON Files': 'JSON-Dateien',
  'CSV Files': 'CSV-Dateien',
  'UF2 Files': 'UF2-Dateien',
  'Text Files': 'Textdateien',
  'HTML Files': 'HTML-Dateien',
  'Save Device History': 'Geräteverlauf speichern',
  'Save Calibration File': 'Kalibrierungsdatei speichern',
  'Open Calibration File': 'Kalibrierungsdatei öffnen',
  'Calibration File': 'Kalibrierungsdatei',
  'Export Odak Backup': 'Odak-Sicherung exportieren',
  'Odak Backup': 'Odak-Sicherung',
  'Import Odak Backup or History': 'Odak-Sicherung oder Verlauf importieren',
  'Odak Backup or History': 'Odak-Sicherung oder Verlauf',
  'Save Support Report': 'Supportbericht speichern',
  'Export Console Output': 'Konsolenausgabe exportieren',
  'Choose the RPI-RP2 drive': 'RPI-RP2-Laufwerk wählen',
  'Odak is in update mode. Choose the RPI-RP2 drive to install the firmware.':
    'Odak ist im Update-Modus. Wählen Sie das Laufwerk RPI-RP2, um die Firmware zu installieren.',
  'Install Firmware': 'Firmware installieren',

  // Errors and notices sent to the window
  'Failed to list serial ports': 'Serielle Anschlüsse konnten nicht aufgelistet werden',
  'Serial port error': 'Fehler am seriellen Anschluss',
  'Data logging error': 'Fehler bei der Datenaufzeichnung',
  'Not connected to device': 'Nicht mit dem Gerät verbunden',
  'No device connected. Hold BOOTSEL while plugging Odak in to start update mode.':
    'Kein Gerät verbunden. Halten Sie BOOTSEL gedrückt, während Sie Odak einstecken, um den Update-Modus zu starten.',
  'Flash successful': 'Installation erfolgreich',
  'Odak was reset but did not take the firmware. Drag the .uf2 file onto the RPI-RP2 drive yourself.':
    'Odak wurde neu gestartet, hat die Firmware aber nicht übernommen. Ziehen Sie die .uf2-Datei selbst auf das Laufwerk RPI-RP2.',
  'Firmware update cancelled. Odak stays in update mode until you unplug it.':
    'Firmware-Update abgebrochen. Odak bleibt im Update-Modus, bis Sie es abstecken.',
  'The downloaded firmware did not match its checksum, so it was not installed. Try again later.':
    'Die geladene Firmware passte nicht zu ihrer Prüfsumme und wurde nicht installiert. Versuchen Sie es später erneut.',
  'The downloaded file is not a UF2 firmware image.': 'Die geladene Datei ist keine UF2-Firmware.',
  'The downloaded firmware is not for this Odak, so it was not installed.': 'Die geladene Firmware ist nicht für diesen Odak und wurde deshalb nicht installiert.',
  'macOS Full Disk Access is required.\n\nTo grant access:\n1. Open System Settings > Privacy & Security > Full Disk Access.\n2. Add and enable this app (or your Terminal if running from CLI).\n3. Restart the app and try again.':
    'macOS benötigt den Festplattenvollzugriff.\n\nSo erteilen Sie ihn:\n1. Systemeinstellungen > Datenschutz & Sicherheit > Festplattenvollzugriff öffnen.\n2. Diese App hinzufügen und aktivieren (oder das Terminal, wenn Sie sie von dort starten).\n3. Die App neu starten und es erneut versuchen.',
  'Copying the firmware file timed out. Please check the Odak connection and try again.':
    'Das Kopieren der Firmware hat zu lange gedauert. Prüfen Sie die Verbindung zu Odak und versuchen Sie es erneut.',
};

const JA = {
  // Menus
  'File': 'ファイル',
  'Edit': '編集',
  'View': '表示',
  'Window': 'ウインドウ',
  'Help': 'ヘルプ',
  'About Mountain Labs': 'Mountain Labsについて',
  'Services': 'サービス',
  'Hide Mountain Labs': 'Mountain Labsを非表示',
  'Hide Others': 'ほかを非表示',
  'Show All': 'すべてを表示',
  'Quit Mountain Labs': 'Mountain Labsを終了',
  'Quit': '終了',
  'Close Window': 'ウインドウを閉じる',
  'Undo': '取り消す',
  'Redo': 'やり直す',
  'Cut': 'カット',
  'Copy': 'コピー',
  'Paste': 'ペースト',
  'Select All': 'すべてを選択',
  'Reload': '再読み込み',
  'Force Reload': '強制的に再読み込み',
  'Toggle Developer Tools': 'デベロッパツールの表示/非表示',
  'Actual Size': '実際のサイズ',
  'Zoom In': '拡大',
  'Zoom Out': '縮小',
  'Toggle Full Screen': 'フルスクリーンの切り替え',
  'Minimize': 'しまう',
  'Zoom': '拡大/縮小',
  'Bring All to Front': 'すべてを手前に移動',
  'Close': '閉じる',
  'User Guide': '使い方ガイド',
  'Mountain Labs Website': 'Mountain Labs Webサイト',
  'Limits and Sources': '基準値と出典',
  "Remove": "削除",
  "Cancel": "キャンセル",
  "Remove {name} from the archive?": "{name} をアーカイブから削除しますか?",
  "Its {count} records and Air Coach history are deleted from this computer. This cannot be undone. Export it first if you want to keep a copy. If you connect it again, it starts with what is still in its memory.": "{count} 件の記録とエアコーチの履歴がこのコンピュータから削除されます。元に戻すことはできません。コピーを残したい場合は先に書き出してください。再び接続すると、本体のメモリに残っている記録から始まります。",
  'Settings…': '設定…',
  'Export…': '書き出す…',
  'Show Archive in Finder': 'アーカイブをFinderに表示',
  'Show Archive Folder': 'アーカイブフォルダを表示',
  'Sync from Device': 'デバイスから同期',
  'Today': '今日',
  'Analyses': '分析',
  'My Plan': 'マイプラン',
  'Archive': 'アーカイブ',
  'Device': 'デバイス',
  'Open Mountain Labs': 'Mountain Labsを開く',
  'Sync now': '今すぐ同期',
  'Still running in the background': 'バックグラウンドで実行中です',
  'The archive keeps syncing while Odak is plugged in. To quit, right-click the icon in the notification area › Quit.':
    'Odakが接続されている間、アーカイブは同期を続けます。終了するには、通知領域のアイコンを右クリック › 終了を選んでください。',
  'Choose the archive folder': 'アーカイブフォルダを選択',
  'Use this folder': 'このフォルダを使用',
  'Export': '書き出し',
  'Choose where to save the export': '書き出し先を選択',
  'Export here': 'ここに書き出す',
  'Nothing to export yet.': '書き出すデータはまだありません。',

  // File dialogs
  'JSON Files': 'JSONファイル',
  'CSV Files': 'CSVファイル',
  'UF2 Files': 'UF2ファイル',
  'Text Files': 'テキストファイル',
  'HTML Files': 'HTMLファイル',
  'Save Device History': 'デバイスの履歴を保存',
  'Save Calibration File': 'キャリブレーションファイルを保存',
  'Open Calibration File': 'キャリブレーションファイルを開く',
  'Calibration File': 'キャリブレーションファイル',
  'Export Odak Backup': 'Odakのバックアップを書き出す',
  'Odak Backup': 'Odakのバックアップ',
  'Import Odak Backup or History': 'Odakのバックアップまたは履歴を読み込む',
  'Odak Backup or History': 'Odakのバックアップまたは履歴',
  'Save Support Report': 'サポートレポートを保存',
  'Export Console Output': 'コンソール出力を書き出す',
  'Choose the RPI-RP2 drive': 'RPI-RP2ドライブを選択',
  'Odak is in update mode. Choose the RPI-RP2 drive to install the firmware.':
    'Odakはアップデートモードです。ファームウェアをインストールするにはRPI-RP2ドライブを選択してください。',
  'Install Firmware': 'ファームウェアをインストール',

  // Errors and notices sent to the window
  'Failed to list serial ports': 'シリアルポートを一覧表示できませんでした',
  'Serial port error': 'シリアルポートのエラー',
  'Data logging error': 'データ記録のエラー',
  'Not connected to device': 'デバイスに接続されていません',
  'No device connected. Hold BOOTSEL while plugging Odak in to start update mode.':
    'デバイスが接続されていません。BOOTSELを押したままOdakを接続すると、アップデートモードになります。',
  'Flash successful': 'インストールが完了しました',
  'Odak was reset but did not take the firmware. Drag the .uf2 file onto the RPI-RP2 drive yourself.':
    'Odakは再起動しましたが、ファームウェアは適用されませんでした。.uf2ファイルをRPI-RP2ドライブに手動でドラッグしてください。',
  'Firmware update cancelled. Odak stays in update mode until you unplug it.':
    'ファームウェアのアップデートを中止しました。Odakは取り外すまでアップデートモードのままです。',
  'The downloaded firmware did not match its checksum, so it was not installed. Try again later.':
    'ダウンロードしたファームウェアがチェックサムと一致しないため、インストールしませんでした。後でもう一度お試しください。',
  'The downloaded file is not a UF2 firmware image.': 'ダウンロードしたファイルはUF2ファームウェアではありません。',
  'The downloaded firmware is not for this Odak, so it was not installed.': 'ダウンロードしたファームウェアはこのOdak用ではないため、インストールしませんでした。',
  'macOS Full Disk Access is required.\n\nTo grant access:\n1. Open System Settings > Privacy & Security > Full Disk Access.\n2. Add and enable this app (or your Terminal if running from CLI).\n3. Restart the app and try again.':
    'macOSのフルディスクアクセスが必要です。\n\nアクセスを許可するには:\n1. システム設定 > プライバシーとセキュリティ > フルディスクアクセスを開きます。\n2. このアプリ(コマンドラインから起動している場合はターミナル)を追加して有効にします。\n3. アプリを再起動して、もう一度お試しください。',
  'Copying the firmware file timed out. Please check the Odak connection and try again.':
    'ファームウェアファイルのコピーがタイムアウトしました。Odakの接続を確認して、もう一度お試しください。',
};

// Messages with values in them: [English pattern, Turkish with $1, $2 ..., German, Japanese]
const PATTERNS = [
  [/^Resetting Odak on (.+?)\.\.\.$/, 'Odak yeniden başlatılıyor ($1)...', 'Odak wird neu gestartet ($1) …', 'Odakを再起動しています($1)...'],
  [/^Waiting for Odak to appear as (\S+)\.\.\.$/, 'Odak\'ın $1 olarak görünmesi bekleniyor...', 'Warte darauf, dass Odak als $1 erscheint …', 'Odakが$1として表示されるのを待っています...'],
  [/^Waiting for (\S+)\.\.\. if it does not open by itself, open the \S+ drive in your file manager\.$/,
    '$1 bekleniyor... kendiliğinden açılmazsa $1 sürücüsünü dosya yöneticinizde açın.',
    'Warte auf $1 … öffnet es sich nicht von selbst, öffne das Laufwerk $1 im Dateimanager.', '$1を待っています... 自動で開かない場合は、ファイルマネージャで$1ドライブを開いてください。'],
  [/^Choose the (\S+) drive so the app can copy the firmware onto it\.$/,
    'Uygulamanın yazılımı kopyalayabilmesi için $1 sürücüsünü seçin.',
    'Wähle das Laufwerk $1, damit die App die Firmware darauf kopieren kann.', 'アプリがファームウェアをコピーできるよう、$1ドライブを選択してください。'],
  [/^Copying flash file to Odak \((.+)\)\.\.\.$/, 'Yazılım dosyası Odak\'a kopyalanıyor ($1)...', 'Firmware wird auf Odak kopiert ($1) …', 'ファームウェアをOdakにコピーしています($1)...'],
  [/^Copying the firmware to (.+) failed: timed out after (\d+) s$/, 'Yazılım $1 konumuna kopyalanamadı: $2 sn sonra zaman aşımı',
    'Kopieren der Firmware nach $1 fehlgeschlagen: Zeitüberschreitung nach $2 s', 'ファームウェアを$1にコピーできませんでした: $2秒でタイムアウト'],
  [/^Copying the firmware to (.+) failed: (.+)$/, 'Yazılım $1 konumuna kopyalanamadı: $2', 'Kopieren der Firmware nach $1 fehlgeschlagen: $2', 'ファームウェアを$1にコピーできませんでした: $2'],
  [/^(.+) is not the (\S+) drive\. Try again and choose \S+ in the sidebar\.$/,
    '$1, $2 sürücüsü değil. Tekrar deneyin ve kenar çubuğunda $2 sürücüsünü seçin.',
    '$1 ist nicht das Laufwerk $2. Versuche es erneut und wähle $2 in der Seitenleiste.', '$1は$2ドライブではありません。もう一度、サイドバーで$2を選択してください。'],
  [/^The (\S+) drive did not appear\. Open it in your file manager and try again, or drag the \.uf2 file onto it yourself\.$/,
    '$1 sürücüsü görünmedi. Dosya yöneticinizde açıp tekrar deneyin veya .uf2 dosyasını kendiniz sürükleyin.',
    'Das Laufwerk $1 ist nicht erschienen. Öffne es im Dateimanager und versuche es erneut, oder ziehe die .uf2-Datei selbst darauf.', '$1ドライブが表示されませんでした。ファイルマネージャで開いてもう一度お試しいただくか、.uf2ファイルを手動でドラッグしてください。'],
  [/^Firmware file not found at: (.+)$/, 'Yazılım dosyası bulunamadı: $1', 'Firmware-Datei nicht gefunden: $1', 'ファームウェアファイルが見つかりません: $1'],
  [/^No firmware is published for board (\S+)\.$/, '$1 kartı için yayımlanmış yazılım yok.', 'Für die Platine $1 ist keine Firmware veröffentlicht.', 'ボード$1用のファームウェアは公開されていません。'],
  [/^No answer from (\S+) within (\d+) s$/, '$1 adresinden $2 sn içinde yanıt gelmedi', 'Keine Antwort von $1 innerhalb von $2 s', '$2秒以内に$1から応答がありません'],
  [/^Refusing to download over (\S+) \((.+)\)$/, '$1 üzerinden indirme yapılmıyor ($2)', 'Kein Download über $1 ($2)', '$1経由ではダウンロードしません($2)'],
  [/^timed out after (\d+) s$/, '$1 sn sonra zaman aşımı', 'Zeitüberschreitung nach $1 s', '$1秒でタイムアウト'],
];

const LANGUAGES = ['en', 'tr', 'de', 'ja'];
const DICTIONARIES = { tr: TR, de: DE, ja: JA };

/** The language to use before the window says: the system's, if we have it. */
function systemLanguage(locale) {
  const code = String(locale || '').toLowerCase().slice(0, 2);
  return LANGUAGES.includes(code) ? code : 'en';
}

function translate(lang, text, vars) {
  const fill = (out) => (vars ? out.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m)) : out);
  const dictionary = DICTIONARIES[lang];
  if (!dictionary || typeof text !== 'string') return typeof text === 'string' ? fill(text) : text;
  if (dictionary[text] !== undefined) return fill(dictionary[text]);
  for (const [pattern, turkish, german, japanese] of PATTERNS) {
    if (pattern.test(text)) return text.replace(pattern, lang === 'tr' ? turkish : lang === 'ja' ? japanese : german);
  }
  return fill(text);
}

/** What a flasher progress line (English) means for the progress bar. */
function progressStage(line) {
  if (/^Resetting/.test(line)) return 'reset';
  if (/^(Waiting|Choose the|No device connected)/.test(line)) return 'wait';
  if (/^Copying flash file/.test(line)) return 'copy';
  if (/Flash successful/.test(line)) return 'done';
  if (/Error|failed/.test(line)) return 'error';
  return null;
}

/** Linux: the user is not allowed to open the serial port. */
function linuxSerialPermissionMessage(lang, port, inSnap) {
  if (lang === 'tr') {
    const snapStep = inSnap
      ? 'Odak\'ın USB cihazlarını kullanmasına izin verin:\n    sudo snap connect odak-gui:raw-usb\n\nArdından kullanıcınızı'
      : 'Kullanıcınızı';
    return `${port || 'Seri port'} için erişim izni yok.\n\n` +
      `${snapStep} "dialout" grubuna ekleyin, sonra oturumu kapatıp yeniden açın:\n` +
      '    sudo usermod -aG dialout $USER';
  }
  if (lang === 'de') {
    const snapStepDe = inSnap
      ? 'Erlaube Odak, USB-Geräte zu nutzen:\n    sudo snap connect odak-gui:raw-usb\n\nFüge dann deinen Benutzer'
      : 'Füge deinen Benutzer';
    return `Kein Zugriff auf ${port || 'den seriellen Anschluss'}.\n\n` +
      `${snapStepDe} der Gruppe "dialout" hinzu, melde dich ab und wieder an:\n` +
      '    sudo usermod -aG dialout $USER';
  }
  if (lang === 'ja') {
    const snapStepJa = inSnap
      ? 'OdakにUSBデバイスの使用を許可します:\n    sudo snap connect odak-gui:raw-usb\n\n次に、'
      : '';
    return `${port || 'シリアルポート'}にアクセスする権限がありません。\n\n` +
      `${snapStepJa}ユーザーを"dialout"グループに追加し、ログアウトしてから再度ログインしてください:\n` +
      '    sudo usermod -aG dialout $USER';
  }
  const snapStep = inSnap
    ? 'Allow Odak to use USB devices:\n    sudo snap connect odak-gui:raw-usb\n\nThen add'
    : 'Add';
  return `No permission to access ${port || 'the serial port'}.\n\n` +
    `${snapStep} your user to the "dialout" group, then log out and back in:\n` +
    '    sudo usermod -aG dialout $USER';
}

module.exports = { LANGUAGES, systemLanguage, translate, progressStage, linuxSerialPermissionMessage };
