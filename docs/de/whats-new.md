# Neuigkeiten in Kiosko

Die letzten Versionen, die neueste zuerst: was dir auffallen wird und was du
dafür tun musst. Aktualisiere mit `npm install -g kiosko` (oder mit dem
Windows-Installer von der
[Release-Seite](https://github.com/kiosko-lcd/kiosko/releases)) und starte
Kiosko neu. Aktualisierte Plugins kommen über **Plugins** im Editor. Die
vollständige Liste mit jeder Korrektur steht in
[CHANGELOG.md](../../CHANGELOG.md) (auf Englisch).

Die Zahlen stammen aus den Messungen, die für jede Änderung gemacht wurden.
„Auf dem Rechner des Autors“ heißt: eine echte Linux-Installation mit drei
USB-Panels, einem ESP32-Bildschirm und rund 30 Plugins; bei dir sehen sie
anders aus.

## 0.2.37: Kioskitos Gesicht und leichtere Zwischenspiele

- **Das Kioskito-Widget** (Grundlagen): Kioskitos Gesicht, überrascht,
  solange ein KI-Agent auf dich wartet, zufrieden für zehn Minuten, nachdem
  einer fertig ist, schlafend außerhalb deiner Arbeitszeit und sonst
  lächelnd. Ab und zu blinzelt oder zwinkert es. Dazu gibt es eine Figur
  für den 3D-Druck, die im Kopf den 1,47"-WLAN-Bildschirm trägt
  (brand/mascot/desk), ein noch nicht gedruckter Entwurf.
- **Der Editor warnt vor Einbrennen**, wenn die Kacheln eines Bildschirms
  länger als 10 Minuten an derselben Stelle bleiben und die
  Pixelverschiebung klein ist, und bietet zwei Lösungen mit einem Klick: eine
  gespiegelte Seite im Wechsel oder eine Verschiebung um 6 Pixel.
- **Zwischenspiele kosten weniger auf einem Panel, das kopfüber oder
  seitlich montiert ist**: 19 % weniger CPU pro Bild auf einem um 180°
  gedrehten 1920×462-Panel. Auf dem Rechner des Maintainers machten die
  Zwischenspiele alle fünf Minuten den Großteil von Kioskos CPU aus.
- **Widgets füllen große Kacheln**: auf einem ganzen Monitor werden Karten
  größer gemalt, und Listenzeilen wachsen mit der Kachel.
- **Jede Version besteht eine Abhängigkeitsprüfung**, und das Docker-Image
  wird vor der Veröffentlichung und jede Woche auf bekannte Schwachstellen
  geprüft.

## 0.2.36: Der Editor fragt, wer du bist

- **Nur du kannst den Editor benutzen.** Bisher konnte jedes Programm auf
  dem Rechner die Konfiguration von Kiosko (mit Tokens und Passwörtern)
  lesen oder ändern. Jetzt öffnen `kiosko editor`, `kiosko start --open` und
  das Tray-Symbol den Editor mit einem Link, der dich einmal anmeldet; die
  Sitzung hält eine Woche ab der letzten Nutzung. In einem anderen Browser
  gibt `kiosko editor --code` einen Code zum Eintippen. `kiosko editor
  --sign-out` beendet alle Sitzungen.
- **Wenn ein Skript oder Home Assistant Warnungen setzt** (`/api/alerts`):
  Lege einen Push-Namen an, setze das Häkchen bei der Erlaubnis für
  Warnungen und schicke sein Token mit (`Authorization: Bearer <token>`),
  wie bei [Home Assistant](../homeassistant.md). Pushes, etwa die des
  Wartezimmers, funktionieren wie bisher.
- **„Panels erkennen“ liest keine Datei mehr auf Anfrage einer Webseite**,
  um sie anderswohin zu schicken. Gefunden bei einer Sicherheitsprüfung;
  kein Hinweis, dass es ausgenutzt wurde.

## 0.2.35: Kiosko in Docker und ein Feld mit Verknüpfungen

- **Kiosko im Container** auf einem Heimserver, einem NAS oder einem
  Raspberry Pi: `ghcr.io/kiosko-lcd/kiosko`, für `amd64` und `arm64`. Alles,
  was Kiosko speichert, liegt in einem Volume; zum Aktualisieren ziehst du
  das neue Image. Wie es an deine USB-Bildschirme kommt, steht unter
  [Docker](../docker.md).
- **shortcuts ist jetzt ein offizielles Plugin** (optional): Tasten auf einem
  Touchscreen, die einen Link oder ein Programm öffnen, einen Befehl
  ausführen, die Wiedergabe steuern, die Lautstärke ändern, das Mikrofon
  stummschalten oder den Rechner sperren. Du findest es unter **Plugins**.
- **Korrekturen aus einer Neuinstallation unter Windows und Linux**: eine
  `config.json` mit BOM (wie sie Windows PowerShell schreibt) hält Kiosko
  nicht mehr vom Start ab; die erste Seite zeigt Claudes Nutzungsleiste nur
  dort, wo Agenten verwendet werden; ein Plugin unter Windows zu
  installieren gibt keine Node-Warnung mehr aus.

## 0.2.34: sieben weitere offizielle Plugins

- **comics, daily, sports, timer, sheet, ups und disks sind jetzt
  offiziell** (optional, keines wird standardmäßig installiert): der Comic
  des Tages; jeden Tag ein Zitat, ein Witz, ein Fakt, ein Wort und eine
  Quizfrage; die Formel 1; Timer und eine Anzeigetafel; eine Tabelle als
  Zahl, Tabelle oder Rangliste; deine USV und der Zustand deiner Festplatten.
  Du findest sie unter **Plugins** und im
  [Store](https://kioskolcd.dev/store/).
- **Aktualisierte Plugins**: weather 0.3.0 (Sonne und Mond, ist heute normal,
  bald Regen), calendar 0.5.0 (Geburtstage und Feiertage), uptime 0.2.0 (die
  Statusseiten deiner Anbieter), flights 0.2.0 (Flughafenwetter) und mirror
  0.3.0 (Tage ohne …, Wartung). Aktualisiere sie unter **Plugins**.
- **Keine Warnung mehr wegen Installationsskripten bei npm.** Die
  USB-Bibliothek steckt jetzt im Paket, `npm install -g kiosko` muss nichts
  mehr erlauben lassen.

## 0.2.33: Kioskito im Infobereich

- **Kioskito sitzt neben deiner Uhr**, unter Linux, Windows und macOS. Ein
  Klick öffnet den Editor; sein Gesicht zeigt, ob Kiosko läuft und ob eine
  Warnung aktiv ist, und jede Warnung kommt als Benachrichtigung. Führe
  einmal `kiosko tray install` aus; unter Windows erledigt das der
  Installer (ein angehaktes Kästchen). Windows versteckt neue Symbole
  zunächst hinter dem Pfeil neben der Uhr: zieh Kioskito neben die Uhr.
  Mehr in [der Anleitung zum Infobereich](../tray.md).
- **Ein belegter Port hält Kiosko nicht mehr auf.** Belegt ein anderes
  Programm Port 7420, nimmt Kiosko den nächsten freien und sagt es dir; der
  Infobereich und `kiosko editor` finden ihn.
- **Der Browser-Tab zeigt das orange Kiosko-Symbol**, nicht mehr das alte
  blaue.
- **Der Editor flackert nicht mehr**, bevor Kioskito dich begrüßt.

## 0.2.32: sicherere Konfiguration und Plugins

- **Das Symbol eines Plugins kann im Editor keinen Code mehr ausführen.**
  Ein Plugin konnte seinem Widget ein SVG-Symbol mit einem Skript darin
  geben, und der Editor führte es mit vollem Zugriff auf Kiosko aus. Kein
  offizielles Plugin tat das. Solche Symbole werden jetzt als Bilder
  gezeichnet, und der Editor blockiert Skripte in der Seite ohnehin.
- **`kiosko config import --apply` schickt deine Konfiguration nur an dein
  eigenes Kiosko.** Bisher bekam sie, samt Passwörtern, jedes Programm, das
  auf dem Port von Kiosko antwortete. Jetzt muss das laufende Kiosko
  beweisen, dass es diese Datei verwendet.
- **Eine Konfiguration mit einem anderen MQTT-Broker zu importieren,
  schickt ihm nicht mehr dein Passwort.** Das Passwort wird geleert, und der
  Import bittet dich, es neu einzugeben.
- **Die Rückkehr zu einer älteren Kiosko-Version verliert keine
  Einstellungen mehr**, die eine neuere geschrieben hat.
- **Die Bilder im Store erscheinen sofort**, auch offline, statt 52
  kaputter, bis der Katalog geladen war.

## 0.2.31: Windows ohne falsche Trojaner-Warnung

- **Microsoft Defender hält Kiosko nicht mehr für einen Trojaner.** Unter
  Windows hatte Defender begonnen, die Art, wie Kiosko mit deiner Sitzung
  startet, als `Trojan:Win32/Commando.C!ml` zu melden; nach einem Neustart
  startete Kiosko dann nicht. Jetzt startet Kiosko über `kioskow.exe`, eine
  Kopie seines eigenen Node.js, die kein Fenster öffnet, ganz ohne Skript.
  Aktualisiere mit dem Installer von der Release-Seite, der deine
  Installation umstellt. Wenn du Kiosko unter Windows mit npm installiert
  hast, führe danach `kiosko service install` erneut aus.
- **kitchen 0.1.1**: Der Kellner läuft nicht mehr durch die Wand.
  Aktualisiere ihn unter **Plugins**.

## 0.2.30: Kioskito schaltet deine Panels ein

- **Das ist Kioskito, Kioskos Maskottchen**: ein kleines LCD-Panel, das
  läuft. Beim Start von Kiosko zeigt jedes Panel, wie es schlafend mit dem
  Stecker seines Kabels hereinkommt, das Logo einsteckt und aufwacht,
  während das Logo in den Farben deines Themes aufleuchtet. Beim ersten
  Start zeigt es auf die Adresse des Editors. Ohne Kioskito starten:
  `bootAnimation: false`.
- **Kiosko ist orange**, in Kioskitos Farbe: Editor, Website und Store.
  Text auf Orange ist jetzt dunkel, Schaltflächen sind gut lesbar. Die
  Themes deiner Panels ändern sich nicht.
- **Sieben neue Plugins, optional**: **flights** (Flugzeuge über deinem
  Zuhause), **kindle** (ein gejailbreakter Kindle als E-Ink-Bildschirm, im
  Test), **azure**, **office**, **flow**, **kitchen** und **aquarium**.
  Installiere sie unter **Plugins → Store**.
- **Problem melden** (Einstellungen → Allgemein oder Aktivität) erstellt
  einen Fehlerbericht mit den technischen Angaben; Namen, Ordner und
  Zugangsdaten sind schon verborgen. Du liest ihn, bevor etwas rausgeht.
- **Bildschirme → Touch** stellt den Touch-Modus eines Bildschirms im
  Editor ein. Tipps auf Kacheln, die sich ständig bewegen (eine laufende
  Stoppuhr), gehen nicht mehr verloren.
- **Die Bildschirm-Firmware ist 0.1.7**, in den neuen Farben: Kiosko
  bietet sie deinen gekoppelten ESP32-Bildschirmen an.

## 0.2.29: Konzerte, Preise und Telegram; kein Aufwand für Unsichtbares

- **Drei neue Plugins, optional**: **events** (Konzerte, Theater und
  Unternehmungen in deiner Nähe und die Künstler, denen du folgst),
  **prices** (beobachtet Produkte in Online-Shops und meldet, wenn der Preis
  fällt) und **telegram** (öffentliche Kanäle wie Schnäppchen-Kanäle und die
  Gruppen deines Bots). Installiere sie unter **Plugins → Store**.
- **Kiosko holt keine Daten mehr für Seiten, die kein Panel zeigen kann**:
  eine Seite, die eine angeheftete Seite auf einem Bildschirm ohne Touch
  verdeckt, oder eine ausgeschaltete Seite oder ein ausgeschalteter
  Bildschirm. Was eine Warnung auslösen kann, bekommt weiter seine Daten.
- **Ein Plugin von Dritten, das niemand nutzt, schläft**: Sein Prozess
  endet nach zwei Minuten und belegt keinen Speicher, und er startet von
  selbst, sobald ein Widget, eine Quelle oder eine Aufgabe ihn braucht. Die
  Seite Plugins zeigt *schläft*.
- **Der Plugin-Store auf kioskolcd.dev sieht auf dem Handy richtig aus.**

## 0.2.28: Einstellungen in Reitern, Bildschirme in Reihenfolge

- **Einstellungen hat sechs Reiter**, wie Bildschirme: **Panels**,
  **Standort und Arbeitszeit**, **Datenquellen**, **Integrationen**,
  **Allgemein** und **Erweitert**. Datenquellen hat einen Filter, und sein
  Reiter zeigt „!", wenn eine Quelle ausfällt. Bei 1440×900 waren es rund
  6.100 px zum Scrollen; jetzt passt jeder Bereich ins Fenster, außer
  Datenquellen.
- **Bildschirme lassen sich ordnen** (Zeile ziehen, Alt+↑ / Alt+↓ oder das
  Menü **Mehr**) **und duplizieren**: Die Kopie bleibt virtuell, bis du ihre
  Verbindung wählst. Die Ansicht Bildschirme kann **rückgängig machen und
  wiederholen** (Strg/⌘+Z).
- **Eine Änderung kurz vor dem Ein- oder Ausschalten eines Plugins oder
  einer Aufgabe bleibt erhalten.** Sie ging verloren, und der Editor sagte,
  die Konfiguration sei in einem anderen Tab geändert worden.
- **Eine neue Installation bringt die mitgelieferten Plugins aktuell mit.**
  `npm install -g kiosko` installierte agents, calendar, homeassistant und
  fünf weitere ein bis zwei Versionen zu alt. Wenn du vorher installiert
  hast, aktualisiere sie unter **Plugins → Updates**.

## 0.2.27: die Seite Bildschirme, ein Bildschirm nach dem anderen

- **Bildschirme zeigt einen Bildschirm nach dem anderen**: links die
  Liste deiner Bildschirme mit ihrem Zustand, rechts der gewählte mit
  Livebild, Übersicht und fünf Reitern (**Verbindung**, **Bild**,
  **Alarme**, **Zwischenspiele**, **Erweitert**). Der Reiter bleibt, wenn du
  einen anderen Bildschirm wählst, so ist dieselbe Einstellung bei jedem
  einen Klick entfernt. Bei fünf Bildschirmen waren es rund 11.500 px zum
  Scrollen, jetzt passt alles ins Fenster.
- **Die Verbindung eines gekoppelten WLAN- oder Browser-Bildschirms zu
  ändern, fragt vorher nach**, weil die Kopplung dabei verloren geht. Beim
  Löschen eines Bildschirms steht da, welcher es ist.

## 0.2.26: Bildschirme, die laut aufrufen, und Plugins, die sagen, was sie kosten

- **Ein Browser-Bildschirm kann laut aufrufen**: ein Signalton, oder
  Signalton und vorgelesener Aufruf („A 42, Raum 3“), wenn ein Alarm ihn
  übernimmt oder ein Widget darum bittet, wie die Aufrufe eines
  Wartezimmers. **Ton: Signaltöne und gesprochene Aufrufe** auf der Karte
  des Bildschirms einschalten und den Bildschirm einmal berühren: Browser
  spielen vor einer Berührung nichts ab.
- **Die nächste Nummer von einem anderen Computer aufrufen**: Mit
  **Pushes aus dem Netzwerk** erreichen die Empfangsseite (`/call/`) und
  Pushes von anderen Computern im Netzwerk Kiosko, jeweils mit eigenem
  Token.
- **Plugins sagen, was sie kosten**: Speicher und Prozessor auf der Karte
  jedes Plugins, und eine Warnung beim Hinzufügen eines Widgets, nur wenn
  diesem Rechner davon zu wenig bleibt. Ein isoliertes Plugin bekommt eine
  passende Speichergrenze statt 256 MB für alle: Der Bilderrahmen startet
  bei großen Bildern nicht mehr ständig neu.
- **Die Besuche von Home Assistant** bleiben nach einem Neustart des
  Rechners nicht mehr bei „Lese den Verlauf…“ stehen.

## 0.2.25: Bildschirme, sicher vor den Quantencomputern von morgen

- **Was an deine ESP32- und Browser-Bildschirme geht, bleibt privat**, auch
  vor einem künftigen Quantencomputer: Kopplung und jede Sitzung nutzen
  zusätzlich ML-KEM-768. Ein ESP32-Bildschirm braucht Firmware 0.1.6:
  **Firmware auf 0.1.6 aktualisieren** auf seiner Karte. Danach BOOT am
  Bildschirm drücken und **Neu koppeln**, damit auch sein Schlüssel
  quantensicher ist.
  Offene Browser-Bildschirme laden sich selbst neu.
- **Das alte Protokoll der WLAN-Bildschirme entfällt in der ersten Version
  nach dem 3. Februar 2027**: Bis dahin nennt Kioskos Protokoll jeden
  Bildschirm mit älterer Firmware.

## 0.2.24: Widgets, die auf Tippen antworten, Alarme, die gehen, sieben neue Plugins

- **Ein Widget antippen**: Auf einem Handy oder Tablet blättert Kioskos
  Liste um und das Bild zeigt das nächste; auch Plugins können auf ein
  Tippen antworten. Ausprobieren mit **Tippen** im Livebild eines
  Bildschirms im Editor.
- **Alarme verschwinden von selbst** nach 15 Minuten vom Panel (Info- und
  Warnungsalarme; kritische bleiben, bis du sie gesehen hast), und eine gesehene kommt nicht wieder, auch nicht nach einem
  Neustart. Einstellbar in den Warnungs-Einstellungen jedes Bildschirms.
- **Anstiege in Grün oder Rot**: Einstellungen → Anstiege in. Automatisch
  heißt Rot auf Chinesisch und Grün sonst.
- **Browser-Bildschirme über HTTPS**, mit Kioskos eigenem Zertifikat oder
  deinem: „HTTPS“ in [Browser-Bildschirme](browser-screens.md). Dazu eine
  Anleitung für einen Fernseher mit Fire TV Stick oder Chromecast.
- **Sieben neue Plugins** unter **Plugins → Store**: 3D-Drucker,
  Fotorahmen, Streaming (OBS, Twitch, YouTube), Nahverkehr, Märkte, ein
  Aufrufsystem für Wartezimmer und die Erreichbarkeit deiner Dienste.

## 0.2.23: ein altes Handy, das man antippen kann

- **Einen Browser-Bildschirm antippen**: Ein Tippen schließt die Warnung,
  weckt einen schlafenden Bildschirm, zeigt das nächste Widget einer Kachel
  oder geht zur nächsten Seite, die dann eine Minute bleibt. Mit der Maus
  ausprobieren: **Tippen** im Livebild des Bildschirms im Editor. Siehe
  „Berührung“ in [Browser-Bildschirme](browser-screens.md).
- **Ein altes Handy oder Tablet als Bildschirm**: ein leichterer Viewer (ein
  Sechstel des Speichers auf einem langsamen Tablet), der nach einem
  Netzausfall oder Neustart von selbst zurückkommt, und eine Anleitung:
  „Ein altes Handy oder Tablet als Bildschirm“ in
  [Browser-Bildschirme](browser-screens.md).
- **Behoben**: Animationen in einer Kachel wurden auf Browser- und
  WLAN-Bildschirmen abgeschnitten, vor allem auf einem Handy im Hochformat.
- **Einmal nach dem Update** die offenen Browser-Bildschirme neu laden,
  damit sie den neuen Viewer bekommen. Ab jetzt tun sie das selbst.

## 0.2.22: nur, was sich ändert, und pünktlich

- **Browser- und WLAN-Bildschirme bekommen nur, was sich geändert hat**:
  Eine laufende Uhr sind ein paar KB statt des ganzen Bildes, und ein ESP32
  zeichnet sie in 2–3 ms statt in etwa 80. Ein neu geladenes Tablet zeigt
  sein Bild sofort wieder. WLAN-Bildschirme brauchen die Firmware 0.1.5:
  *Firmware auf 0.1.5 aktualisieren* auf der Karte des
  Bildschirms.
- **Animationen laufen pünktlich**: Jedes Bild geht vorab mit dem Moment
  hinaus, in dem es gezeigt wird, nach einer Uhr, die alle Bildschirme
  teilen.
- **cats 0.2.5**: Derselbe Raum auf zwei Bildschirmen macht die Gesten
  gleichzeitig. Aktualisieren über **Plugins**.
- **Für Plugin-Autoren**: `animationSync` spielt die Animationen eines
  Widgets auf allen Bildschirmen, die es zeigen, gleichzeitig ab.

## 0.2.21: deine Metriken auf dem Panel

- **Neues Plugin, metrics**: Prometheus, Alertmanager und Grafana. Eine
  PromQL-Abfrage als große Zahl, Diagramm oder Ampel; die aktiven Alarme,
  die kritischen im Vollbild; und Grafana-Panels, von Grafana selbst in der
  genauen Größe ihrer Kachel gezeichnet, hell oder dunkel wie dein Design. Installieren mit `kiosko plugins
  add metrics`.
- **Für Plugin-Autoren**: `fetchSize` teilt dem `fetch` eines Widgets die
  Größe seiner Kachel mit und ob das Design seines Bildschirms dunkel ist,
  für Bilder, die anderswo entstehen und passen sollen.

## 0.2.20: auf einem Mac ausprobiert

- **Kiosko unter macOS, echt ausprobiert** auf einem Mac mit Apple Silicon
  und einem USB-Panel. Korrekturen daraus: Der Dienst nutzt `launchctl
  bootstrap`, Protokollzeiten sind lokal, und die Neustart-Hinweise passen
  zum jeweiligen System.
- **Ein bestätigter Alarm bleibt bestätigt.** Alarme eines isolierten
  Plugins (etwa „Ohne Herunterfahren stehen geblieben“ von disks) kamen
  jede Minute wieder, auch nach „Gesehen“.
- **Plugin-Updates**: system 0.2.4 misst den Speicher unter macOS wie die
  Aktivitätsanzeige; switchbot 0.2.0 liest SwitchBot-Sensoren auch unter
  macOS.

## 0.2.19: Das Design folgt der Tageszeit

- **Das Design kann mit der Tageszeit wechseln**: in den **Einstellungen**,
  unter den Designs, **Je nach Tageszeit wechseln** einschalten und Wechsel
  zu einer Uhrzeit oder bei Sonnenauf- oder -untergang (± Minuten)
  hinzufügen. Zum Beispiel Graphite bei Sonnenaufgang und Midnight bei
  Sonnenuntergang. Jeder Bildschirm kann eigene haben.
- **Plugin-Updates**: homeassistant 0.4.0 zählt Besuche (ein Katzenklo, eine
  Tür) und warnt, wenn ein Tag ungewöhnlich ist; das neue Plugin **disks**
  zeigt Zustand, Temperatur und Tage ohne Absturz der Laufwerke, ohne root
  (Linux).

## 0.2.18: Korrekturen, drei weitere offizielle Plugins

- **ntfy, share und board sind jetzt offizielle Plugins**, auf der Seite
  Plugins und im Store angeboten (nie standardmäßig installiert).
- **Das Widget eines isolierten Plugins bleibt nicht mehr bei „Startet…“
  hängen**, wenn es Live-Daten anforderte, während das Plugin startete oder
  neu gestartet wurde.
- **Alarmtitel passen auf kleine Bildschirme**: „In Progress 5/3“ wird auf
  einem 480×320-Panel nicht mehr zu „In Prog…“ gekürzt; lange Titel nehmen
  zwei oder drei Zeilen.
- **Ein `file`-Bildschirm in `/proc` oder `/sys` friert Kiosko nicht mehr
  ein**: Der Bildschirm sagt, dass der Ordner nicht nutzbar ist.
- **Plugin-Update**: homeassistant 0.3.2 weiß, wann ein Kamerabild
  aufgenommen wurde (Blink meldet es), und kann die Uhrzeit anzeigen.

## 0.2.17: Plugins mit Zaun, Hintergrundaufgaben

- **Plugins von Dritten laufen eingezäunt.** Ein Plugin, das nicht von
  Kiosko selbst stammt, läuft jetzt in einem eigenen Prozess, in dem es nur
  tun kann, was es angibt: seine Ordner lesen und das Netzwerk oder
  Programme nur nutzen, wenn es das sagt. Deine Tokens sieht es nie, und
  sein Speicher ist auf 256 MB begrenzt. Kiosko-eigene Plugins laufen wie
  bisher. Wenn ein Plugin von Dritten nicht mehr funktioniert, schalte auf
  der Seite Plugins seinen Schalter **Isoliert** aus. Jedes isolierte
  Plugin braucht etwa 140 MB (etwa 38 MB davon für sich). Unter Windows
  noch nicht. Siehe
  [Isolation](../plugins.md#isolation) (auf Englisch).
- **Kiosko liest den Code eines Plugins und sagt dir, was er tut**: Die
  Seite Plugins zeigt bei Plugins von Dritten, ob ihr Code das Netzwerk,
  Programme, Dateien oder Umgebungsvariablen nutzt, die sie nicht angeben,
  und der Store markiert solche Versionen. `kiosko plugins audit` macht das
  im Terminal.
- **Hintergrundaufgaben**: Plugins können jetzt geplante Arbeit erledigen,
  auch wenn kein Widget sie zeigt. Jede Aufgabe ist aus, bis du sie auf
  der Karte des Plugins auf der Seite **Plugins** einschaltest; dort steht,
  wann sie zuletzt lief, wie es ausging und wann sie das nächste Mal läuft.
- **Sieben weitere offizielle Plugins**: art, chess, clocks, electricity,
  network, runners und world gibt es jetzt auf der Seite Plugins als
  optionale offizielle Plugins, und der Store, der mit Kiosko kommt, führt
  alle 31 offiziellen Plugins in den fünf Sprachen. electricity trägt den
  Hinweis „Nur nützlich in Spanien“.
- **Ein ruhigeres Systemjournal**: Routinezeilen wie jede Animation stehen
  nur noch auf der Seite **Aktivität** im Editor; `KIOSKO_DEBUG=1` gibt sie
  auch aus.
- **Für Plugin-Autoren**: Fähigkeiten (`requires`, `hasCapability`),
  Quellen, die andere Quellen lesen, und Bildschirme aus Plugins, mit an
  E-Ink angepassten Bildern. Siehe
  [Writing Kiosko plugins](../plugins.md) (auf Englisch).
- **Plugin-Updates**: cats 0.2.4 malt sein erstes Bild nach einem Neustart
  in etwa 60 ms statt 240 ms; mirror 0.2.4 (**Läuft gerade**) und gitlab
  0.3.1 starten viel weniger Programme.

**Drei neue Plugins auf npm**, noch nicht im Store: installiere sie über
**Plugins → Von npm installieren**.

- **kiosko-plugin-ntfy**: Benachrichtigungen von ntfy oder Gotify, mit
  einem Vollbild-Alarm für dringende. Home Assistant, Uptime Kuma, Grafana,
  GitHub Actions und Cron-Skripte können schon dorthin senden.
- **kiosko-plugin-share**: Schick einen Link oder einen kurzen Text vom
  Handy, und das Panel zeigt ihn groß, mit einem QR-Code, den man quer durch
  den Raum scannen kann.
- **kiosko-plugin-board**: dein Kanban-Board aus GitHub Projects, GitLab,
  Trello oder Linear: Karten pro Spalte, WIP-Limits, was deins ist und was
  feststeckt.

## 0.2.16: halb so viel Speicher

- **Etwa halb so viel Speicher.** Unter Linux stellt Kiosko beim Start die
  Speicherverwaltung des Systems jetzt selbst für sich ein. Auf dem Rechner
  des Autors ging es von etwa 1,1 GB auf etwa 0,55 GB, bei gleicher
  CPU-Last. Nichts einzurichten; `KIOSKO_MALLOC=system` schaltet es ab.
- **Bildschirme mit eigenem Thread lassen alte Bilder los**, die nichts mehr
  zeigt (ein Regenradar schickt alle 10 Minuten ein neues).
- **News 0.3.2**: Nachrichtenfotos erscheinen jetzt auch auf Bildschirmen,
  die in einem eigenen Thread malen, und das Plugin hält weniger im
  Speicher.

## 0.2.15: jeder Browser als Bildschirm

- **Ein altes Tablet oder Handy als Bildschirm.** Schalte im Editor
  **Netzwerk-Bildschirme** ein, öffne auf dem Tablet die angezeigte Adresse
  (oder scanne den QR-Code) und gib den Code ein, den das Tablet zeigt. Das
  Bild passt sich dem Gerät an und dreht sich mit, und nach einem Neuladen
  oder einem WLAN-Abbruch kommt es von selbst zurück. Siehe
  [Browser-Bildschirme](browser-screens.md). Experimentell.
- **Kacheln überspringen Widgets, die nichts zu zeigen haben.** Wechseln sich
  mehrere Widgets in einer Kachel ab, gibt eines, das leer ist, noch lädt
  oder fehlschlägt, seine Runde ab. So siehst du kein „lädt“ und keinen
  Fehler mehr, während ein anderes Widget etwas zu zeigen hat. Jedes Widget
  hat eine neue Einstellung, **Wenn es nichts anzuzeigen hat**: „Runde
  abgeben“ (Standard), „Ausblenden“ oder „Immer zeigen“.
- **Weniger CPU.** Bildschirme verwenden ihre Leinwände wieder, es werden
  viel weniger Hilfsprogramme gestartet (von etwa 30 pro Minute auf 9), und
  Text wird nach einem Neustart schneller gemalt. Ein Bildschirm, dessen
  Panel seit einer Minute fehlt, gibt außerdem seinen Thread frei (etwa
  45 MB). Von 0.2.12 bis 0.2.15 ging Kiosko auf dem Rechner des Autors von
  **etwa 23 % eines Kerns auf etwa 2 %**.
- **Kontextregeln können ein bestimmtes Profil einer Quelle lesen**, im
  Editor unter **Quelle** gewählt.
- **Niedrige Karten-Kacheln zeigen wieder ihr Widget**: Auf einer Karte von
  etwa 50 px Höhe oder weniger fällt der Titel weg, wenn er dem Widget keinen
  Platz ließe.
- **Sandbox-Modus, für Entwickler.** `kiosko start --sandbox` startet ein
  Wegwerf-Kiosko, das dein echtes nie berührt und sich nach 2 Stunden selbst
  beendet. Siehe [Sandbox-Modus](../sandbox.md) (auf Englisch).
- **Plugin-Updates**: Die meisten offiziellen Plugins sagen Kiosko jetzt,
  wenn sie nichts zu zeigen haben (agents, art, calendar, chess, electricity,
  gaming, github, gpu, homeassistant, logs, network, runners, usage, world);
  system und switchbot brauchen weniger CPU.

## 0.2.14: keine Arbeit für Bilder, die niemand sieht

- Ein Bild, das aussieht wie das, das schon auf dem Panel ist, wird weder
  kodiert noch gesendet; eine Uhr ohne Sekunden malt einmal pro Minute neu;
  zwei Kopien desselben Widgets teilen sich eine Abfrage. In einem Test mit
  der Konfiguration des Autors sank die CPU-Last von 16,9 % auf etwa 10 %
  eines Kerns, mit denselben Bildern auf den Panels.
- Der USB-Sender in `contrib/usb-sender` schläft, bis es ein neues Bild
  gibt: 0,1 % statt 1,7 % eines Kerns auf einem Test-Panel. Installiere ihn
  nach seiner README neu, um das zu bekommen.

## 0.2.13: Bildschirme pausieren, wenn ihr Panel fehlt

- Ein Bildschirm, dessen Panel ausgesteckt, offline oder ausgeschaltet ist,
  wird nicht mehr gemalt, und Daten, die nur er braucht, werden nicht mehr
  abgefragt. Er kommt von selbst zurück, mit einem vollständigen Bild,
  sobald das Panel wieder da ist.
- USB-Panels und ESP32-Bildschirme machen das von selbst. Bei einem
  Bildschirm vom Typ „Bilddatei“ schalte **Pausieren, wenn das Panel
  ausgesteckt ist** ein und wähle, woran Kiosko es erkennt: an der
  USB-Seriennummer des Panels (**Seriennummern erkennen** listet sie auf), an
  einer Herzschlag-Datei des Senders oder an einem Befehl.
- Mit drei Bildschirmen und nur einem eingesteckten Panel: vorher etwa 22 %
  eines Kerns, nachher etwa 7 %.

## 0.2.12: Seiten nach Kontext, Quellprofile, JSON-Widgets

- **Seiten, die von selbst kommen**, während ein Programm läuft, wenn ein
  Wert eine Schwelle überschreitet, in einem Zeitfenster oder wenn ein Widget
  dringend ist. Der Editor sagt, warum eine Seite gerade zu sehen ist. Siehe
  [Seiten](pages.md).
- **Quellprofile**: zwei Nachrichtenstapel, getrennte Kalender, mehrere
  GitHub-, GitLab- oder Home-Assistant-Konten, und jede Kachel zeigt das,
  das du wählst. Siehe [Datenquellen](data-sources.md).
- **JSON-Widgets und Push**: Zeige einen Wert, eine Liste oder eine Zeile
  Text von einer beliebigen JSON-Adresse, oder schicke Daten aus deinen
  eigenen Skripten, mit einem Token aus **Einstellungen → Push**. Siehe
  [JSON-Widgets und Push](rest-webhook.md).
- **ESP32-Bildschirme**: ein Nachtmodus, der die Hintergrundbeleuchtung zu
  den Stunden deiner Wahl dimmt (Firmware 0.1.4), der Editor bietet
  Firmware-Updates an (nie automatisch), und ein Web-Installer auf
  [kioskolcd.dev/flash](https://kioskolcd.dev/flash/) bespielt ein neues
  Board aus Chrome oder Edge.

**Sieben neue Plugins**, im Store: **Plugins → Store**.

- **art**: jeden Tag ein gemeinfreies Kunstwerk aus vier großen Museen.
- **chess**: das tägliche Lichess-Rätsel, mit einem Gamecontroller oder der
  Tastatur zu lösen.
- **clocks**: die Uhrzeit in Worten, binär, als Nixie-Röhren, eine Sanduhr
  für deinen Arbeitstag und das Spiel des Lebens, das die Uhrzeit zeichnet.
- **electricity**: der Strompreis pro Stunde und die günstigsten Stunden
  (vorerst der spanische PVPC-Tarif).
- **network**: Latenz, Paketverlust, WLAN, öffentliche IP, Pi-hole oder
  AdGuard Home, und ein Alarm, wenn die Verbindung abbricht.
- **runners**: deine CI-Runner, ihre Jobs und wie viel Platte ihre Caches
  belegen.
- **world**: Tag und Nacht auf einer Weltkarte, die Städte deines Teams und
  die Erde aus Sicht der Wettersatelliten.

**Aktualisierte Plugins**: calendar 0.4.0 bringt **Deine Woche in
Terminen**; news, calendar, github, gitlab und homeassistant können
Quellprofile; news bekommt einen Themenfilter pro Kachel.
