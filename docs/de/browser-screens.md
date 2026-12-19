# Browser-Bildschirme (Tablets, Handys)

> **Neu, experimentell.** Jeder Browser in deinem Netzwerk kann einen
> Kiosko-Bildschirm im Vollbild zeigen: ein altes Tablet an der Wand, ein
> übriges Handy auf dem Schreibtisch. Keine Hardware zu kaufen, keine
> Firmware: eine Adresse öffnen, einen Code im Editor eingeben, fertig. Für
> kleine WLAN-Bildschirme mit Kioskos eigener Firmware siehe
> [remote-screens.md](remote-screens.md).

Was du bekommst:

- **Koppeln mit einem Code.** Der Browser zeigt einen 6-stelligen Code; du
  gibst ihn im Editor ein. Nur ein Browser, den du gekoppelt hast, bekommt
  Bilder, und die gehen verschlüsselt über das Netz.
- **Er folgt dem Gerät.** Der Bildschirm übernimmt die Größe des
  Browserfensters und dreht sich, wenn sich das Tablet dreht.
- **Er kommt von selbst zurück.** Nachdem das Tablet geschlafen hat, das WLAN
  weg war oder die Seite neu geladen wurde, verbindet er sich ohne neues
  Koppeln und zeigt sofort das aktuelle Bild.
- **Der Editor bleibt privat.** Browser sprechen mit einem zweiten, kleinen
  Server, der nur die Bildschirmseite ausliefert; der Editor lauscht weiterhin
  nur auf diesem Computer.
- **HTTPS, wo nichts unverschlüsselt übertragen werden darf**: mit einem
  Zertifikat, das Kiosko erstellt, oder dem deiner Organisation. Siehe
  [HTTPS](#https-verschlüsselte-seiten).
- **Ton**, wenn du ihn einschaltest: ein Signalton und ein kurzer,
  vorgelesener Satz, für die Aufrufe eines Wartezimmers oder einen Alarm.
  Siehe [Ton](#ton).

## Netzwerk-Bildschirme einschalten

Sie sind aus, bis du sie einschaltest. Im Editor unter **Bildschirme**, der letzte
Eintrag der Liste: **Netzwerk-Bildschirme (Browser)**. Schalte sie ein und wähle:

- **Lauschen auf**: *Das lokale Netzwerk* (alle Schnittstellen, die übliche
  Wahl), *Nur dieser Computer* (für ein Tablet am USB-Kabel, siehe
  [Kabelmodus](#kabelmodus-android-per-usb)) oder eine Adresse dieses
  Computers.
- **Port**: 7429, außer er ist schon belegt.

Die Karte zeigt dann die zu öffnende Adresse (eine pro Netzwerkschnittstelle
dieses Computers) und einen QR-Code dazu.

In der Konfigurationsdatei sieht das so aus:

```json
"networkScreens": { "enabled": true, "host": "0.0.0.0", "port": 7429 }
```

Deine Firewall muss das Tablet zu diesem Port durchlassen (unter Windows
Node.js in privaten Netzwerken erlauben, wenn danach gefragt wird).

## Einen Browser hinzufügen

1. Öffne auf dem Tablet oder Handy die Adresse, die der Editor zeigt, z. B.
   `http://192.168.1.20:7429/` (oder scanne den QR-Code). Die Seite zeigt
   einen großen 6-stelligen Code und darunter, welcher Browser es ist, und 4
   Zeichen seiner ID.
2. Im Editor: **Bildschirme → Bildschirm hinzufügen → Browser (Tablet,
   Handy…)**. Die Browser, die auf das Koppeln warten, werden mit Größe und
   Adresse aufgelistet.
3. Wähle deinen (wartet nur einer, ist er schon gewählt) und gib seinen Code
   ein. Ein falscher Code wird abgelehnt, der Browser zeigt einen neuen, und
   der nächste Versuch muss etwas warten (nach jedem falschen Code länger).
4. Ein neuer Bildschirm erscheint, mit der Größe des Browsers und seiner
   ersten Seite. Bearbeite ihn wie jeden anderen.

Tippe auf die Seite für Vollbild. Halte irgendwo gedrückt (oder tippe in die
obere rechte Ecke) für ihr Menü: Vollbild und Kopplung vergessen.

Um einen Browser mit einem bestehenden statt einem neuen Bildschirm zu
koppeln, nimm **Neu koppeln** im Reiter **Verbindung** dieses Bildschirms.

Solange kein Browser einen Bildschirm zeigt (Tab geschlossen, Tablet im
Ruhezustand oder nicht im Netz), zeichnet Kiosko nichts dafür, wie bei
einem abgesteckten Panel; kommt ein Browser zurück, bekommt er sofort ein
neues Bild.

## Berührung

Ein Tippen aufs Bild geht an Kiosko, das entscheidet, was es tut, in dieser
Reihenfolge:

1. **Ein Alarm** auf dem Bildschirm: wird geschlossen, auf allen
   Bildschirmen (wie **Gesehen** im Editor). Ein kritischer verlangt ein
   zweites Tippen innerhalb von 3 Sekunden („Zum Schließen erneut tippen“).
   Einer, der sich nicht schließen lässt, bleibt.
2. **Ein Bildschirm im Ruhezustand** (*Panel schwarz, wenn alles inaktiv ist*):
   wacht 30 Sekunden auf, und das Tippen tut sonst nichts.
3. **Ein Zwischenspiel**: wird abgebrochen, die Seite kommt zurück (nicht
   eines, das unter **Spielen** gespielt wird).
4. **Eine Kachel mit mehr als einem Widget**: ihr nächstes Widget.
5. Alles andere: **die nächste Seite**.

Was ein Tippen gewählt hat, bleibt eine Minute, und so lange wechseln die
Seiten nicht: Jemand schaut hin. Danach wechseln sie wieder (eine
angeheftete Seite kommt zurück).

Hatte sich das unter dem Finger gerade von selbst geändert (das Widget der
Kachel war dran, die Seite wechselte oder ein Alarm kam weniger als 0,7 s
vorher), wirkt das Tippen nicht auf das Neue: Es holt zurück, was da war,
oder tut bei einem Alarm nichts. Das nächste Tippen zählt. Ein Widget, das
sich nur mit der Zeit neu zeichnet (eine Uhr, die weiterläuft, eine
Stoppuhr, die zählt), hat sich nicht geändert: Das Tippen zählt sofort.

Auf der Seite:

- Solange sie nicht im Vollbild ist, schaltet das erste Tippen nur ins
  Vollbild, wie bisher. Gedrückt halten öffnet weiter ihr Menü, und die Ecke
  oben rechts gehört weiter der Seite.
- Ein Tippen ist Finger auflegen und heben in weniger als einer halben
  Sekunde, ohne ihn zu bewegen: Ziehen oder langes Drücken wird nicht
  gesendet. Ein Mausklick zählt.
- Ein Ring markiert die Stelle sofort; das neue Bild folgt einen Augenblick
  später.
- Tippen auf die schwarzen Ränder um das Bild wird ignoriert.

Was ein Tippen bewirkt und die Wartezeit nach einer Änderung stellt jeder
Bildschirm im Editor ein: **Bildschirme → Touch**. **Navigieren** (Standard)
ändert nur, was zu sehen ist: die Liste oben und Widgets, die beim Tippen
etwas anderes zeigen (die nächste Seite einer Liste, einen Tag der
Vorhersage). **Alles** gibt das Tippen auch an Widgets, deren Tippen etwas
tut (eine Stoppuhr starten, einen Punkt zählen, ein Licht einschalten); mit
**Navigieren** zeigt ein Tippen auf sie nur das nächste Widget oder die
nächste Seite, und sie zeigen kein „Tippen zum …“. **Aus** ignoriert
Tippen. Der Rest steht in der Konfigurationsdatei (alle Felder optional):

```json
"touch": { "mode": "navigate", "holdMs": 60000, "wakeMs": 30000, "settleMs": 700, "alerts": "dismiss", "feedback": true }
```

`"mode": "off"` ignoriert Tippen; `"alerts": "none"` lässt Alarme in Ruhe;
`"feedback": false` lässt den Ring weg; `"settleMs": 0` lässt die
0,7-s-Regel weg.

Im Editor tippt **Tippen** auf dem Livebild eines Bildschirms (Bildschirme)
jeden Bildschirm mit der Maus an und zeigt, was das Tippen bewirkt hat:
praktisch zum Ausprobieren ohne Tablet.

Nur ein gekoppelter Browser kann tippen: Das Tippen reist verschlüsselt, in
derselben Sitzung wie das Bild.

## Ton

Ein Browser-Bildschirm kann Ton abspielen: einen kurzen Signalton und, wenn
verlangt, einen Satz, den die Stimme des Browsers selbst vorliest, in
Kioskos Sprache. Das braucht ein Wartezimmer: Ein Aufruf klingt, und der
Fernseher sagt „Nummer A 42, Raum 3“.

- **Pro Bildschirm einschalten**: sein Reiter **Alarme** → **Ton: Signaltöne und
  gesprochene Aufrufe**, dazu die **Lautstärke**. **Ton testen** spielt
  sofort einen Signalton und „Tontest“ darauf, ob der Schalter an ist oder
  nicht.
- **Was klingt**: ein Alarm mit `sound`, wenn er den Bildschirm übernimmt
  (`chime`, oder `speak`, um auch seinen Titel vorzulesen); und ein Widget,
  das einen verlangt: die Aufrufe des
  [Wartezimmers](https://github.com/kiosko-lcd/kiosko-plugin-waiting-room)
  (für Plugins: [plugins.md](../plugins.md#sound)). Jedes klingt einmal pro
  Bildschirm, und nichts, was älter als eine Minute ist: Ein Neustart oder
  ein Bildschirm, der zurückkommt, wiederholt keine alten Aufrufe.
- **Ruhezeiten**: die des Bildschirms (**Vollbild-Alarme**) machen ihn auch
  still, außer bei einem kritischen Alarm. Ein ausgeschalteter Bildschirm
  bleibt still.
- **Die erste Berührung**: Ein Browser spielt nichts ab, bis jemand die
  Seite berührt hat (seine Autoplay-Regel). Ein Bildschirm mit einem
  wartenden Ton zeigt **Tippen, um den Ton einzuschalten**; ein Tippen, und
  er spielt (den letzten, wenn er vor weniger als einer halben Minute kam).
  Berühre ihn einmal beim Einrichten und nach dem Neuladen. Das Menü der
  Seite (gedrückt halten) hat auch **Ton einschalten**, das zur Kontrolle
  einen Signalton spielt. Ein Kiosk-Browser, der Autoplay erlaubt (Chrome
  mit `--autoplay-policy=no-user-gesture-required`, *Autoplay videos* in
  Fully Kiosk), braucht keine Berührung.
- **Die Stimme** ist die des Geräts: seine Sprachausgabe für diese Sprache
  (Android: Einstellungen → System → Sprachen → Sprachausgabe). Ohne eine
  nimmt der Browser eine andere oder sagt nichts; der Signalton klingt
  trotzdem.
- **Die Signaltöne** macht die Seite selbst (keine Tondateien): `ding`,
  `dingdong` (Aufrufe, Standard) und `soft`. Alarme: `soft` für Info,
  `dingdong` für eine Warnung, `ding` für einen kritischen.
- **Nie Namen**: Vorgelesen werden Nummern und Ziele; das Wartezimmer sagt
  nie einen Namen, und ein Plugin darf es auch nicht.
- USB-Panels und WLAN-Bildschirme (ESP32) haben keinen Lautsprecher: Sie
  ignorieren es. Eine Seite, die vor Kiosko 0.2.26 geöffnet wurde, spielt
  nichts: neu laden (der Reiter **Alarme** des Bildschirms
  sagt es).

## Größe und Ausrichtung

Mit **Der Browsergröße folgen** (Standard) übernimmt der Bildschirm die Größe
des Browserfensters in Gerätepixeln (die längere Seite höchstens 1920) und
wechselt zwischen Quer- und Hochformat, wenn das Gerät es tut; seine Seiten
werden dabei neu angeordnet wie bei jedem Panel, das du drehst. Kleine
Änderungen (eine Adressleiste, die kommt und geht) werden ignoriert. Schalte
es aus, um eine selbst gewählte Größe zu behalten: der Browser zeigt das Bild
dann so groß, wie es passt.

## Den Bildschirm wach halten

Browser lassen den Bildschirm ausgehen, außer die Seite bittet sie, es nicht
zu tun. Die Seite tut, was sie kann:

- **Wake Lock**, wo der Browser es erlaubt: nur auf sicheren Seiten (`https`
  mit einem Zertifikat, dem das Gerät vertraut, siehe
  [HTTPS](#https-verschlüsselte-seiten), oder `http://127.0.0.1`, siehe
  [Kabelmodus](#kabelmodus-android-per-usb)). Eine Seite unter
  `http://192.168.x.x` gehört nicht dazu.
- Sonst ein **winziges stummes Video**, das ständig läuft und die meisten
  mobilen Browser wach hält (Chrome zählt es, egal wie klein: es spielt einen
  Stream, den die Seite selbst erzeugt). Manche zählen ein stummes Video
  nicht: dann nimm eine der Möglichkeiten unten.

Das Menü der Seite zeigt, was gerade wirkt. Zuverlässiger, egal welcher
Browser:

- Die Einstellung des Geräts selbst: die längste Bildschirm-Zeitüberschreitung;
  unter Android hält *Entwickleroptionen → Aktiv lassen* ihn beim Laden an.
- Eine **Kiosk-Browser-App** (unter Android Apps wie Fully Kiosk Browser; auf
  dem iPad *Geführter Zugriff* mit *Automatische Sperre: Nie*): Vollbild, wach
  gehalten, beim Booten neu gestartet. Richte sie auf die Adresse der Seite.
- Die Seite zum Home-Bildschirm hinzufügen öffnet sie ohne die Leisten des
  Browsers.

## Kabelmodus (Android per USB)

Ein Android-Tablet am USB-Kabel erreicht Kiosko ganz ohne Netzwerk, und zwar
als sichere Seite (Wake Lock funktioniert also):

1. Aktiviere auf dem Tablet *Entwickleroptionen → USB-Debugging*; schließe es
   an und erlaube den Computer.
2. Lass im Editor die Netzwerk-Bildschirme auf **Nur dieser Computer**
   lauschen (`"host": "127.0.0.1"`): nichts ist im Netzwerk erreichbar.
3. Führe auf dem Computer `adb reverse tcp:7429 tcp:7429` aus.
4. Öffne auf dem Tablet `http://127.0.0.1:7429/` (`https://` mit
   eingeschaltetem [HTTPS](#https-verschlüsselte-seiten)) und kopple es wie
   oben.

`adb reverse` hält, bis das Kabel abgezogen wird oder das Tablet neu startet:
dann erneut ausführen (ein kleines Skript oder eine udev-Regel kann das
übernehmen).

## HTTPS (verschlüsselte Seiten)

Wo im Netzwerk nichts unverschlüsselt übertragen werden darf (die Regeln
eines Krankenhauses, eines Büros, eines Wartezimmers mit Bildschirmen an der
Wand), schalte HTTPS ein: Die Seite, ihr Skript und der WebSocket gehen dann
über TLS, am selben Port. Ohne HTTPS sind Bilder und Antipp-Eingaben zwischen
Kiosko und jedem gekoppelten Browser schon verschlüsselt (siehe
[Sicherheit](#sicherheit)), die Seite selbst aber kommt als einfaches http.

HTTPS macht sie außerdem zu einer sicheren Seite: Sobald das Gerät dem
Zertifikat vertraut, lässt **Wake Lock** den Bildschirm an.

Im Editor unter **Bildschirme → Netzwerk-Bildschirme → Verschlüsselung
(HTTPS)**:

- **Aus**: einfaches http, wie bisher.
- **An, mit Kioskos eigenem Zertifikat**: nichts vorzubereiten. Siehe
  [Kioskos eigenes Zertifikat](#kioskos-eigenes-zertifikat).
- **An, mit meinem Zertifikat**: ein Zertifikat und ein Schlüssel von dir.
  Siehe [Dein eigenes Zertifikat](#dein-eigenes-zertifikat).

Die Adresse der Seite ist dann `https://192.168.1.20:7429/`. In der
Konfigurationsdatei:

```json
"networkScreens": {
  "enabled": true, "host": "0.0.0.0", "port": 7429,
  "tls": { "mode": "self-signed", "names": ["bildschirme.beispiel.lan"] }
}
```

```json
"tls": { "mode": "files", "cert": "/etc/kiosko/bildschirme.pem", "key": "/etc/kiosko/bildschirme.key" }
```

### Kioskos eigenes Zertifikat

Kiosko erstellt in seinem Ordner (`tls/`, neben `config.json`):

- eine kleine eigene **Zertifizierungsstelle** (`ca.crt`, 10 Jahre gültig),
  und
- damit das **Zertifikat** des Servers, für den Hostnamen dieses Computers
  (`mein-pc` und `mein-pc.local`), seine Adressen und die **weiteren Namen**,
  die du angibst (sein Name im DNS deines Netzwerks, z. B.
  `bildschirme.beispiel.lan`). Es gilt 397 Tage; Kiosko erstellt von selbst
  einen Monat vor Ablauf ein neues, und wenn dieser Computer eine neue Adresse
  bekommt.

Browser kennen diese Zertifizierungsstelle nicht und warnen deshalb (*Dies
ist keine sichere Verbindung*), bis das Gerät ihr vertraut. Entweder:

- **Installiere die Zertifizierungsstelle auf dem Gerät**, einmal. Sein
  Browser öffnet die Seite dann ohne Warnung, und Wake Lock funktioniert. Der
  Editor zeigt ihren Fingerabdruck (SHA-256), eine Schaltfläche zum
  Herunterladen und die Adresse, die du auf dem Gerät selbst öffnest,
  `https://<Adresse>:7429/ca.crt`, mit QR-Code (der Browser warnt dieses eine
  Mal: weiter). Prüfe vor dem Installieren, dass der Fingerabdruck, den das
  Gerät zeigt, der des Editors ist.
  - **Android**: *Einstellungen → Sicherheit → Verschlüsselung und
    Anmeldedaten → Zertifikat installieren → CA-Zertifikat*, und
    `kiosko-ca.crt` aus den Downloads wählen (die Hersteller verschieben
    dieses Menü: in den Einstellungen nach „Zertifikat“ suchen). Chrome
    vertraut ihr sofort, Firefox für Android nur mit seiner Einstellung
    *CA-Zertifikate von Drittanbietern verwenden*.
  - **iPad, iPhone**: die Adresse in Safari öffnen und den Download erlauben;
    dann *Einstellungen → Allgemein → VPN und Geräteverwaltung*, das Profil
    installieren, und unter *Einstellungen → Allgemein → Info →
    Zertifikatsvertrauenseinstellungen* volles Vertrauen dafür einschalten.
  - **Windows** (ein PC als Bildschirm): die Datei öffnen, *Zertifikat
    installieren → Lokaler Computer → Vertrauenswürdige
    Stammzertifizierungsstellen*. In einer Domäne kann die IT-Abteilung sie
    per Gruppenrichtlinie verteilen.
  - **macOS**: die Datei öffnen und in der *Schlüsselbundverwaltung* auf
    *Immer vertrauen* stellen.
  - **Fire TV** und andere Geräte, die keine installieren können: nimm dein
    eigenes Zertifikat, oder akzeptiere die Warnung.
- **Oder akzeptiere die Warnung** auf dem Gerät (*Erweitert → Weiter*). Die
  Seite bleibt verschlüsselt, aber der Browser markiert sie als nicht sicher,
  fragt nach einem Neustart vielleicht wieder und verweigert ihr womöglich
  Wake Lock. Die Zertifizierungsstelle zu installieren ist besser.

Die Zertifizierungsstelle ist **eingezäunt**: Sie kann nur für die Namen
dieses Computers bürgen, für die Namen, die beim Erstellen angegeben waren,
für die Adressen lokaler Netzwerke (`10.x`, `172.16–31.x`, `192.168.x`,
`100.64–127.x`, Link-Local und ihre IPv6-Gegenstücke) und für die
öffentlichen Adressen, die dieser Computer damals hatte. Ein Gerät, das sie
installiert, vertraut ihr für nichts anderes, selbst wenn jemand ihren
Schlüssel kopiert hätte. (Ein Browser, der den Zaun nicht liest, nimmt ihre
Zertifikate trotzdem an: installiere sie nur auf den Geräten, die Bildschirme
zeigen.) Ihr Schlüssel bleibt in Kioskos Ordner, nur für deinen Benutzer
lesbar.

Ein später hinzugefügter Name oder eine öffentliche Adresse liegt außerhalb
des Zauns: Der Editor zeigt sie als nicht abgedeckt. **Neue
Zertifizierungsstelle** erstellt eine andere, die sie abdeckt, und jedes Gerät
muss die neue installieren. Nimm das auch, wenn der Schlüssel kopiert worden
sein könnte.

### Dein eigenes Zertifikat

Ein Zertifikat der Zertifizierungsstelle deiner Organisation (der ihre Geräte
schon vertrauen, per MDM oder Gruppenrichtlinie) oder einer öffentlichen wie
Let's Encrypt (für einen Namen im öffentlichen DNS, mit DNS-Challenge):

- **Zertifikatsdatei**: PEM, zuerst das Zertifikat des Servers und danach die
  Zwischenzertifikate (eine `fullchain.pem`), oder ein PKCS#12-Paket
  (`.pfx`, `.p12`) mit seinem Schlüssel.
- **Datei des privaten Schlüssels**: PEM. Nicht nötig bei einer `.pfx` oder
  einer PEM mit beidem.
- **Passphrase**, falls der Schlüssel oder das Paket eine hat.

Das Zertifikat muss den Namen oder die Adresse abdecken, die die Bildschirme
öffnen (z. B. `https://bildschirme.beispiel.lan:7429/`): Der Editor zeigt die
Adressen, die es nicht abdeckt, und bietet die Namen des Zertifikats als
Adresse der Seite an. Kiosko läuft als dein Benutzer, der beide Dateien lesen
können muss (Let's Encrypt lässt seine Dateien nur für root lesbar: kopiere
sie mit einem Deploy-Hook, `certbot renew --deploy-hook …`).

Kiosko schaut jede Minute nach den Dateien: Ersetzte Dateien (eine
Erneuerung) werden ab dann verwendet, ohne Neustart und ohne die Bildschirme
zu trennen. Laden die neuen nicht (ein Schlüssel, der nicht zum Zertifikat
passt, mitten in einem Kopiervorgang), bleibt das bisherige in Gebrauch, und
der Editor sagt, warum. Der Editor warnt außerdem zwei Wochen, bevor das
Zertifikat abläuft.

### Was sich mit HTTPS ändert

- **Nichts in einfachem http.** Ein Browser, der `http://…:7429/` öffnet,
  bekommt nichts: Die Verbindung wird geschlossen. Es sei denn, du schaltest
  **http:// auf https:// umleiten** ein: Dann bekommt er eine Umleitung zur
  selben Adresse über https, und sonst nichts. Lässt sich das Zertifikat nicht
  laden (eine fehlende Datei, eine falsche Passphrase), lauscht der Server gar
  nicht, niemals stattdessen einfaches http; Kiosko versucht es jede Minute
  erneut.
- **Kopple die Browser neu.** Für einen Browser ist `https://…` eine andere
  Website als `http://…`, mit eigenem Speicher: Jeder Browser, der gekoppelt
  war, öffnet die neue Adresse und zeigt einen Code; kopple ihn mit **Neu
  koppeln** an seinem Bildschirm. Eine Seite, die auf der http-Adresse offen
  blieb, folgt der Umleitung von selbst (wenn sie eingeschaltet ist).
- **Der Kabelmodus** geht auch: öffne `https://127.0.0.1:7429/` auf dem
  Tablet.
- **Ein Browser, der das Zertifikat ablehnt** (er bricht die Verbindung ab),
  erscheint im Editor, mit seiner Adresse und der Uhrzeit: ein Gerät, das noch
  einzurichten ist.
- **Der Schlüsselaustausch ist post-quanten-sicher** mit einem Browser, der
  ihn anbietet (aktuelle Versionen von Chrome, Edge, Firefox und Safari tun
  das): X25519MLKEM768, damit heute Mitgeschnittenes später nicht durch das
  Brechen von X25519 lesbar wird. Dafür braucht es ein Node mit OpenSSL 3.5
  oder neuer (`node -p process.versions.openssl`); ein älterer Browser
  bekommt wie bisher X25519. Was ein Bildschirm zeigt, versiegelt ohnehin sein
  eigenes Protokoll (Protokoll 2, ebenfalls mit ML-KEM); HTTPS schützt die
  Seite selbst.

### Der Rest von Kiosko im Netzwerk

Für ein Netzwerk, in dem nichts unverschlüsselt übertragen werden darf:

- **Der Editor** und seine API lauschen auf `127.0.0.1`: Sie verlassen diesen
  Computer nie. Um ihn von einem anderen aus zu nutzen, hol ihn per SSH:
  `ssh -N -L 7420:127.0.0.1:7420 du@kiosko-rechner`. Öffne ihn nicht mit
  `--host` für das Netzwerk: Er hat keine Anmeldung, also würde HTTPS das
  nicht sicher machen.
- **WLAN-Bildschirme** (ESP32) verschlüsseln nach dem Koppeln jede Nachricht
  (ChaCha20-Poly1305, siehe [remote-screens.md](remote-screens.md)).
- **Pushes** aus Skripten gehen an den Port des Editors: auf diesem Computer
  oder durch einen SSH-Tunnel. Mit **Pushes aus dem Netzwerk** schicken
  andere Computer sie stattdessen an diesen Server, über sein HTTPS
  ([rest-webhook.md](rest-webhook.md#von-einem-anderen-computer)).
- **Home Assistant** über MQTT: gib einen `mqtts://`-Broker an
  ([homeassistant.md](../homeassistant.md)).
- **Plugins** holen ihre Daten von den Adressen, die man ihnen gibt (meist
  `https`-Dienste); eine URL, die du in einem Widget eingibst, wird so
  verwendet, wie sie ist.

## Ein altes Handy oder Tablet als Bildschirm

Ein Handy oder Tablet, das du nicht mehr nutzt, ist ein guter Bildschirm an
der Wand oder auf dem Schreibtisch, den ganzen Tag an. Was du wissen solltest,
bevor du eins dort monatelang hängen lässt.

### Welche Geräte gehen

Die Seite braucht Chrome 80, Firefox 78 oder Safari 14 oder neuer (ihre
Kryptografie ist einfaches JavaScript, das ältere Browser nicht ausführen).

- **Android 5 oder neuer, mit aktuellem Chrome** aus Play: das neueste
  Chrome für Android 5 ist 95, für 6 ist es 106, für 7 ist es 119, für 8 und
  9 ist es 138. Unter Android 4.4 reicht nur die Chrome-App (81): lohnt sich
  nicht.
- **Fire-Tablets** mit Fire OS 7 oder neuer (Silk ist Chromium).
- **iPad Air 2, iPad mini 4, iPad (5. Generation)** oder neuer. Nicht das
  iPad 4 und nicht das iPad mini 2 und 3 (iOS 12).
- **Ein Fernseher** mit Fire TV Stick oder Chromecast mit Google TV: siehe
  [Ein Fernseher mit Fire TV Stick oder Chromecast](#ein-fernseher-mit-fire-tv-stick-oder-chromecast).
- **Ein Echo Show**, Amazons Alexa-Lautsprecher mit Bildschirm, in seinem
  Browser Silk: siehe [Ein Echo Show](#ein-echo-show-alexa).

Gemessen auf einem emulierten Handy (720×1280) und Tablet (1200×1920), mit
einer 4- bis 6-mal langsameren CPU als die eines Desktops und einem WLAN mit
8 Mbit/s: was über das Netz geht, wie sehr die Seite das Gerät beschäftigt
und was Kiosko fürs Malen ausgibt.

| Seite | Netz | Das Gerät | Kiosko |
|---|---|---|---|
| Eine Uhr mit Sekunden | 3–5 KB/s | 1–2 % | 2–7 % eines Kerns |
| Eine volle Seite (vier Grafiken jede Sekunde) | 75–130 KB/s | 2–10 % | 6–20 % |
| Eine Animation in einer kleinen Kachel | 30–50 KB/s | 4–10 % | 10–20 % |
| Eine Animation über fast den ganzen Bildschirm | 160–240 KB/s | 5–10 % | 20–45 % |
| Ein Interludium im Vollbild, 12 fps | 230–430 KB/s | 12–38 % | 40 % (Handy) bis 110 % (Tablet) |

Ein großes Tablet kostet Kiosko am meisten, solange sich etwas bewegt: senke
**Max. Animations-fps** seines Bildschirms, wenn Kioskos Computer ein kleiner
ist.

### Chrome oder ein Kiosk-Browser

**Chrome** geht: Adresse öffnen, koppeln, für Vollbild tippen, und *Zum
Startbildschirm hinzufügen*, um sie ohne Adressleiste zu öffnen. Aber nach
einem Neustart des Handys startet es nicht von selbst, und eine
Benachrichtigung kann die Seite verdecken.

**Fully Kiosk Browser** (Android 6 oder neuer) ist dafür gemacht. Trag die
Adresse der Seite als *Start URL* ein und schalte *Keep Screen On* und
*Launch on Boot* ein; der *Kiosk Mode* (in der kostenpflichtigen Version)
hält Leute vom Rest des Handys fern. Er zeigt die Seite in der System-WebView:
halte *Android System WebView* über Play aktuell.

Auf dem iPad: *Geführter Zugriff* (*Einstellungen → Bedienungshilfen*) hält
es in Safari, und *Einstellungen → Anzeige & Helligkeit → Automatische
Sperre: Nie* hält es an.

### Android-Einstellungen

- *Entwickleroptionen → Aktiv lassen*: der Bildschirm bleibt beim Laden an.
  (Um die Entwickleroptionen zu sehen, tippe in *Über das Telefon* siebenmal
  auf *Build-Nummer*.)
- *Display → Bildschirm-Zeitlimit*: das längste.
- *Displaysperre*: keine, damit es nach einem Neustart gleich zum Browser
  geht.
- *Akku* (oder *Apps → der Browser → Akku*): *Uneingeschränkt* oder *Nicht
  optimieren* für den Browser, damit das Energiesparen ihm nicht das Netz
  abdreht.
- Android 7 und älter: *WLAN → Erweitert → WLAN im Ruhemodus aktiviert
  lassen: Immer*.
- *Automatisch drehen* aus bei einem Handy fest an der Wand: der Bildschirm
  folgt dem Gerät und soll sich nicht drehen, wenn jemand dagegenstößt.

### Den Akku schonen

Ein Handy, das monatelang Tag und Nacht am Strom hängt, **bläht seinen Akku
auf**, und ein aufgeblähter Akku kann brennen. Zwei Auswege:

- **Eine Ladegrenze**, wo das Gerät eine hat: *Akku schützen* von Samsung
  (85 %), *Battery Care* von Sony, der Akkuschutzmodus der Lenovo-Tablets.
  Einschalten und angesteckt lassen.
- **Eine smarte Steckdose**, die es zwischen etwa 30 und 80 % lädt. Home
  Assistant kann sie schalten: die App *Home Assistant Companion* auf dem
  Handy meldet seinen Akkustand, und eine Automatisierung schaltet die
  Steckdose:

```yaml
- alias: "Küchenhandy: zwischen 30 und 80 % laden"
  trigger:
    - platform: numeric_state
      entity_id: sensor.kuchenhandy_battery_level
      below: 30
      id: low
    - platform: numeric_state
      entity_id: sensor.kuchenhandy_battery_level
      above: 80
      id: full
  action:
    - service: "switch.turn_{{ 'on' if trigger.id == 'low' else 'off' }}"
      target:
        entity_id: switch.ladegerat_kuchenhandy
```

Ein Akku, der schon aufgebläht ist (die Rückseite wölbt sich, der Bildschirm
hebt sich): Handy abstecken und nicht mehr benutzen.

### AMOLED-Bildschirme

Ein AMOLED-Bildschirm (die meisten Handys der letzten Jahre, wenige Tablets)
**brennt ein**, was monatelang stillsteht: Kachelränder, Titel, eine Uhr. Ein
LCD nicht; für einen Bildschirm, der den ganzen Tag läuft, lieber eins davon.

- **Der Editor warnt**, wenn die Kacheln eines Bildschirms länger als 10
  Minuten an derselben Stelle bleiben und die Pixelverschiebung klein ist, in
  der Übersicht des Bildschirms und im Reiter **Bild**, und behebt es mit einem
  Klick: eine gespiegelte Seite, die sich alle 25 Sekunden mit ihr abwechselt,
  oder eine Verschiebung um 6 Pixel.
- *Pixelverschiebung (gegen Einbrennen)* im Reiter **Bild** des
  Bildschirms verschiebt das Bild alle 8 Minuten ein wenig. Auf einem Handy
  sind 2 Pixel wenig: gib ihr in der Konfigurationsdatei mehr,
  `"pixelShift": { "enabled": true, "amplitude": 6, "periodMs": 480000 }`.
- Ein dunkles Theme: auf AMOLED sind schwarze Pixel aus.
- Nachts aus: eine Automatisierung auf dem Schalter *Display* des
  Bildschirms in Home Assistant (siehe [homeassistant.md](../homeassistant.md))
  macht ihn schwarz.
- Die Helligkeit nicht höher, als der Raum braucht.

### Montage und Platz

- Lass den Ladeanschluss erreichbar, mit einem Kabel, das im rechten Winkel
  abgeht, und einem guten 5-V-Ladegerät.
- Lass es atmen: keine geschlossene Hülle, keine direkte Sonne, weg von der
  Heizung. Wärme und Laden zusammen verschleißen den Akku am schnellsten.
- In gutem WLAN-Empfang: ein schwaches Signal zeigt sich als Pausen in den
  Animationen, nicht in der Uhr.

### Was die Seite von selbst tut

- Zurück nach einem WLAN-Ausfall oder einem Neustart von Kiosko, mit dem
  Bild und ohne Neuladen: sie versucht es nach etwa 2 s wieder, dann
  seltener, bis alle 15 s, und sofort, wenn das Gerät wieder online ist; eine
  Verbindung, die sich in 10 s nicht öffnet, wird neu versucht.
- 10 s verborgen (Bildschirm aus, eine andere App davor): sie gibt die
  Verbindung frei, also malt Kiosko nicht mehr für sie und das Handy nimmt
  keine Bilder mehr an. Wieder vorn, kommt das Bild sofort.
- Wird Kiosko aktualisiert, lädt eine offen gebliebene Seite einmal neu, wenn
  sich auf ihr nichts bewegt, um die neue Seite zu holen.
- Die Bilder einer vorab gesendeten Animation werden ein paar auf einmal
  dekodiert (höchstens 32 MB), damit eine große animierte Kachel den Speicher
  eines alten Tablets nicht erschöpft.

## Ein Fernseher mit Fire TV Stick oder Chromecast

Ein Streaming-Stick macht jeden Fernseher mit HDMI zu einem großen
Bildschirm für Kiosko. Die, die die Seite selbst öffnen können, haben
Android darunter und nehmen denselben Kiosk-Browser wie ein Handy, Fully
Kiosk Browser. Noch nicht an einem echten Stick ausprobiert: Wenn du einen
einrichtest, erzähl uns, wie es lief.

- **Fire TV** mit Fire OS 7 oder neuer (*Einstellungen → Mein Fire TV →
  Info*). Nicht der **Fire TV Stick 4K Select** und die anderen Fire TV mit
  Vega OS: Sie installieren keine Android-Apps. Ihr Browser Silk zeigt die
  Seite, öffnet sie nach einem Neustart aber nicht von selbst.
- **Chromecast mit Google TV** (HD oder 4K) und **Google TV Streamer**.
  Nicht die älteren Chromecasts ohne Fernbedienung: Sie zeigen nur, was ein
  Handy oder ein Computer an sie streamt.

Auf einem Fire TV:

1. *Einstellungen → Mein Fire TV → Info*: Wähle siebenmal den Namen des
   Geräts, dann erscheinen die *Entwickleroptionen* unter *Mein Fire TV*.
2. Installiere **Downloader** aus dem Appstore und erlaube ihn unter *Mein
   Fire TV → Entwickleroptionen → Unbekannte Apps installieren*.
3. Öffne in Downloader `fully-kiosk.com` und installiere die APK von Fully
   Kiosk Browser.
4. In Fully: die Adresse der Seite als *Start URL*, *Keep Screen On* und
   *Launch on Boot* an. Der Kopplungscode erscheint auf dem Fernseher; gib
   ihn im Editor ein, wie bei einem Handy.
5. *Einstellungen → Display und Töne → Bildschirmschoner → Startzeit:
   Nie*.

Auf einem Google TV: *Einstellungen → System → Info*, wähle siebenmal
*Android TV OS-Build*; installiere **Downloader** aus Google Play und
erlaube ihn unter *Einstellungen → Apps → Sicherheit & Einschränkungen →
Unbekannte Quellen*; dann die Schritte 3 und 4. Mit *Keep Screen On*
startet der Bildschirmschoner nicht.

Und der Fernseher:

- **Versorge den Stick mit seinem eigenen Netzteil**, nicht über den USB-
  Anschluss des Fernsehers: Der geht mit dem Fernseher aus, und der Stick
  startet jedes Mal neu (*Launch on Boot* holt die Seite zurück, eine
  Minute später).
- **Die Timer des Fernsehers**: Viele schalten sich nach ein paar Stunden
  ohne Tastendruck aus (*Automatisch ausschalten*, Energiespar-
  Einstellungen). Schalte das ab oder nutze es für die Nacht: Ein Fernseher
  braucht 60–120 W, weit mehr als ein Handy. Home Assistant kann ihn auch
  aus- und einschalten.
- **OLED-Fernseher** brennen ein wie AMOLED-Handys: siehe
  [AMOLED-Bildschirme](#amoled-bildschirme).
- **Größe**: Die Seite verlangt auf jedem Fernseher 1920×1080, so viel wie
  ein großes Tablet. Auf einem kleinen Computer senke **Max.
  Animations-fps** dieses Bildschirms.

## Ein Echo Show (Alexa)

Ein Echo Show, Amazons Alexa-Lautsprecher mit Bildschirm, zeigt einen
Kiosko-Bildschirm in seinem eigenen Browser Silk, ohne etwas darauf zu
installieren. Ausprobiert auf einem Echo Show 5: Das Bild füllte den
Bildschirm, blieb bei Kiosko, ohne zum Startbildschirm von Alexa
zurückzukehren, und ein Tippen schloss eine Warnung. Die anderen Echo Show
mit Silk (8, 10, 15) sollten genauso funktionieren; noch nicht ausprobiert.

1. Schalte die Netzwerk-Bildschirme ein und lass HTTPS aus: Der Echo kann
   das Zertifikat von Kiosko nicht installieren, also öffnet er die
   einfache `http://`-Adresse.
2. Sag „Alexa, öffne Silk“ und tippe die Adresse ein, die der Editor zeigt,
   z. B. `http://192.168.1.20:7429/`. Die Seite zeigt den Kopplungscode.
3. Gib den Code im Editor ein, wie bei jedem Browser.
4. Tippe auf das Bild für Vollbild. Kiosko übernimmt die Größe selbst:
   960×480 auf einem Echo Show 5 (960×380, solange die Leiste von Silk zu
   sehen ist), 1920×1080 auf einem Echo Show 15.

Gut zu wissen:

- **Nach einem Neustart oder Stromausfall** öffnet sich Silk nicht von
  selbst: Sag wieder „Alexa, öffne Silk“ und öffne die Seite (sie steht im
  Verlauf von Silk). Sie bleibt gekoppelt: kein neuer Code nötig.
- **Alexa funktioniert weiter**: Während sie antwortet oder etwas zeigt,
  verdeckt sie die Seite; danach kommt das Bild von Kiosko zurück.
- **Nur einfaches http**, also kein Wake Lock: Die Seite hält den
  Bildschirm mit ihrem stummen Video wach.
- **Ein kleiner Bildschirm**: Auf die 960×480 des Echo Show 5 passen drei
  oder vier Kacheln, die man vom Schreibtisch aus lesen kann; Nachrichten
  oder dem Kalender gibst du eine breite Kachel.
- **Warum kein Alexa-Skill**: Ein Skill läuft in Amazons Cloud, die deinen
  Kiosko aus dem Internet erreichen müsste, und er schließt sich nach kurzer
  Zeit. Der Browser braucht beides nicht.

## Sicherheit

Was der Server für Netzwerk-Bildschirme jedem in deinem Netzwerk anbietet:

- die Anzeigeseite (ihr HTML, Skript, Stil und Symbol);
- einen WebSocket, über den ein Browser entweder beweist, dass er einen
  Kopplungsschlüssel hat, oder mit einem angezeigten Code auf das Koppeln
  wartet;
- mit [Kioskos eigenem Zertifikat](#kioskos-eigenes-zertifikat) das
  Zertifikat seiner Zertifizierungsstelle (`/ca.crt`), das kein Geheimnis
  enthält;
- nur mit **Pushes aus dem Netzwerk** (standardmäßig aus): `POST` (oder
  `PUT`) `/api/push/<name>`, jeweils mit dem Token des Push-Namens und
  denselben Grenzen wie am Port des Editors, und die Empfangsseite
  (`/call/`), die auch kein Geheimnis enthält
  ([rest-webhook.md](rest-webhook.md#von-einem-anderen-computer)). Einen
  Push lesen oder vergessen geht weiter nur am Port des Editors; eine
  Adresse, die in einer Minute zehn falsche Tokens schickt, wartet den Rest
  der Minute.

Alles andere antwortet mit 404. Es ist ein eigener Server, nicht der des
Editors mit weniger Rechten: er hat keinen Weg zum Editor, seiner API, der
Konfiguration, den Protokollen oder den Plugins, und der Editor lauscht
weiterhin nur auf 127.0.0.1.

Wie Browsern vertraut wird:

- **Koppeln** läuft über SPAKE2 zusammen mit ML-KEM-768 (wie bei den
  ESP32-Bildschirmen, Protokoll 2), mit dem
  Code, den der Browser zeigt: jemand muss ihn vom Bildschirm ablesen und im
  Editor eingeben. Ein falscher Code verrät nichts, lässt den Browser einen
  neuen ziehen und den nächsten Versuch warten (5 s, verdoppelt bis zu einer
  Minute).
- **Sitzungen**: bei jeder Verbindung beweisen beide Seiten mit frischen
  Nonces, dass sie den Schlüssel haben; danach wird jede Nachricht mit
  ChaCha20-Poly1305 unter eigens für diese Verbindung erzeugten Schlüsseln
  versiegelt, die aus dem Schlüssel und einem frischen ML-KEM-768-Geheimnis
  entstehen: was heute mitgeschnitten wird, lässt sich später nicht durch
  Brechen elliptischer Kurven mit einem Quantencomputer öffnen. Ein Browser,
  der vor Protokoll 2 gekoppelt wurde, behält seinen Schlüssel (auch seine
  Sitzungen bekommen das ML-KEM-Geheimnis); kopple ihn neu, damit auch der
  Schlüssel selbst quantensicher ist. Ein Browser ohne gültigen Schlüssel bekommt kein Bild; eine
  Nachricht, die sich nicht öffnen lässt, beendet die Sitzung.
- **Grenzen**: 32 Verbindungen gleichzeitig, 4 WebSockets pro Adresse, 8
  wartende Browser, 4 KB pro Nachricht eines Browsers; eine Seite einer
  anderen Website kann den WebSocket nicht öffnen.
- **Widerrufen**: *Widerrufen* im Reiter **Verbindung** des Bildschirms entfernt den
  Schlüssel aus der Konfiguration und sagt dem Browser, ihn zu vergessen; er
  zeigt wieder einen Code. *Kopplung vergessen* im Menü der Seite tut dasselbe
  vom Tablet aus.
- **HTTPS**, wenn eingeschaltet ([HTTPS](#https-verschlüsselte-seiten)): TLS
  1.2 oder neuer um all das herum, und nichts in einfachem http am Port (oder
  nur eine Umleitung). Kiosko sendet keinen `Strict-Transport-Security`-Header:
  Ein Browser, der ihn bekäme, ließe für diesen Namen nie wieder jemanden an
  einer Zertifikatswarnung vorbei, an keinem seiner Ports.

Wogegen es nicht schützt:

- Ohne [HTTPS](#https-verschlüsselte-seiten) kommt die Seite über einfaches
  HTTP: wer den Verkehr in deinem lokalen Netzwerk manipulieren kann, könnte
  dem Tablet eine veränderte Seite ausliefern. HTTPS mit einem Zertifikat, dem
  das Gerät vertraut, der Kabelmodus oder ein Netzwerk, dem du vertraust,
  verhindern das. (Ein Gerät, das nur eine Zertifikatswarnung akzeptiert hat,
  kann Kioskos Zertifikat nicht von einem anderen unterscheiden.)
- Der Kopplungsschlüssel liegt im Speicher des Browsers: wer das Tablet
  entsperrt in der Hand hat, kann ihn kopieren. Widerrufe ein Tablet, das du
  verlierst.
- Jeder in deinem Netzwerk kann die Seite öffnen, und ein Gerät kann sich in
  die Liste der wartenden Browser setzen; das Koppeln braucht trotzdem den
  Code auf *deinem* Tablet. Prüfe Adresse und die 4 Zeichen, bevor du ihn
  eingibst.

## Fehlersuche

- **Die Seite öffnet sich nicht**: steht auf der Karte *An, Port 7429*? Ist
  das Tablet im selben Netzwerk, und lässt die Firewall es durch? Probiere die
  anderen Adressen, die die Karte auflistet.
- **Kein Browser in der Liste**: die Seite muss offen sein und einen Code
  zeigen. Ein Tablet, das mit offener Seite eingeschlafen ist, verschwindet
  nach einer halben Minute aus der Liste; wecke es.
- **Das Bild bleibt stehen, wenn das Tablet schläft**: siehe
  [Den Bildschirm wach halten](#den-bildschirm-wach-halten). Es geht von
  selbst weiter, wenn das Tablet aufwacht.
- **Wieder ein Code, obwohl es lief**: der Bildschirm wurde widerrufen oder in
  Kiosko entfernt, oder der Speicher des Browsers wurde gelöscht. Kopple ihn
  neu. Auch nach dem Ein- oder Ausschalten von HTTPS: Die Seite ist für den
  Browser dann eine andere Website.
- **Eine Zertifikatswarnung, oder gar nichts, mit HTTPS**: öffne die
  `https://`-Adresse, nicht `http://`. Installiere Kioskos
  Zertifizierungsstelle auf dem Gerät
  ([Kioskos eigenes Zertifikat](#kioskos-eigenes-zertifikat)), oder prüfe, ob
  dein Zertifikat die Adresse abdeckt, die du öffnest (die Karte zeigt die,
  die es nicht abdeckt, und die Browser, die es abgelehnt haben).
- **Kein Ton**: Ist der **Ton** des Bildschirms an, und außerhalb seiner
  Ruhezeiten? Berühre den Bildschirm einmal (**Tippen, um den Ton
  einzuschalten**). **Ton testen** in seinem Reiter **Alarme**: „keine Seite mit Ton“
  heißt eine alte Seite, neu laden. Immer noch still: die
  Medienlautstärke des Geräts und eine Sprachausgabe für die Sprache.

Die Nachrichten stehen in
[packages/core/src/browser/protocol.ts](../../packages/core/src/browser/protocol.ts):
die des Protokolls für entfernte Bildschirme ([remote-screen.md](../remote-screen.md))
über einen WebSocket, wobei der Browser die Verbindung aufbaut und zuerst
spricht. Der Viewer bekommt die Bilder in Teilen, jeder zu seinem Zeitpunkt
nach einer mit Kiosko geteilten Uhr angezeigt
([Frames in parts](../remote-screen.md#frames-in-parts)): Ein Tablet bekommt
nur, was sich ändert (eine laufende Uhr sind ein paar KB, nicht das ganze
Bild), und nach dem Neuladen ist das Bild sofort wieder da. Ein Viewer, der
Ton abspielt, sagt `sound: 1` in seinem INFO und bekommt CUE `{chime, say,
lang, vol}`, versiegelt wie der Rest; ältere Viewer bekommen es nie.
