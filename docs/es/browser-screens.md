# Pantallas en navegador (tabletas, móviles)

> **Nuevo, experimental.** Cualquier navegador de tu red puede mostrar una
> pantalla de Kiosko a pantalla completa: una tableta vieja en la pared, un
> móvil que te sobra en la mesa. Sin comprar hardware y sin firmware: abres una
> dirección, escribes un código en el editor y listo. Para pantallas Wi-Fi
> pequeñas con el firmware propio de Kiosko, mira
> [remote-screens.md](remote-screens.md).

Lo que tienes:

- **Emparejamiento con un código.** El navegador muestra un código de 6
  cifras y tú lo escribes en el editor. Solo recibe imágenes un navegador que
  hayas emparejado, y viajan cifradas.
- **Se adapta al dispositivo.** La pantalla toma el tamaño de la ventana del
  navegador y gira cuando gira la tableta.
- **Vuelve sola.** Después de que la tableta se duerma, se caiga la Wi-Fi o se
  recargue la página, se reconecta sin volver a emparejar y muestra enseguida
  la imagen actual.
- **El editor sigue siendo privado.** Los navegadores hablan con un segundo
  servidor, pequeño, que solo sirve la página de la pantalla; el editor sigue
  escuchando solo en este ordenador.
- **HTTPS donde no pueda viajar nada sin cifrar**: con un certificado que crea
  Kiosko, o con el de tu organización. Mira [HTTPS](#https-páginas-cifradas).
- **Sonido**, si lo activas: un aviso sonoro y una frase corta leída en voz
  alta, para las llamadas de una sala de espera o una alerta. Mira
  [Sonido](#sonido).

## Encender las pantallas por la red

Están apagadas hasta que las enciendas. En el editor, **Pantallas**, la última
entrada de la lista: **Pantallas por la red (navegadores)**. Enciéndelas y elige:

- **Escuchar en**: *La red local* (todas las interfaces, lo habitual), *Solo
  este ordenador* (para una tableta por cable USB, mira
  [Modo cable](#modo-cable-android-por-usb)), o una dirección de este
  ordenador.
- **Puerto**: 7429, salvo que ya esté ocupado.

La tarjeta muestra entonces la dirección que hay que abrir (una por cada
interfaz de red de este ordenador) y su código QR.

En el archivo de configuración queda así:

```json
"networkScreens": { "enabled": true, "host": "0.0.0.0", "port": 7429 }
```

Tu cortafuegos tiene que dejar que la tableta llegue a ese puerto (en Windows,
permite Node.js en redes privadas cuando te lo pregunte).

## Añadir un navegador

1. En la tableta o el móvil, abre la dirección que muestra el editor, p. ej.
   `http://192.168.1.20:7429/` (o escanea el código QR). La página muestra un
   código grande de 6 cifras y, debajo, qué navegador es y 4 caracteres de su
   identificador.
2. En el editor: **Pantallas → Añadir pantalla → Navegador (tableta,
   móvil…)**. Aparecen los navegadores que esperan a ser emparejados, con su
   tamaño y su dirección.
3. Elige el tuyo (si solo hay uno esperando, ya está elegido) y escribe su
   código. Un código erróneo se rechaza, el navegador muestra otro y el
   siguiente intento tiene que esperar un poco (más tras cada código erróneo).
4. Aparece una pantalla nueva, con el tamaño del navegador y su primera
   página. Edítala como cualquier otra.

Toca la página para ponerla a pantalla completa. Mantén pulsado en cualquier
sitio (o toca la esquina superior derecha) para abrir su menú: pantalla
completa y olvidar el emparejamiento.

Para emparejar un navegador con una pantalla que ya existe en vez de con una
nueva, usa **Volver a emparejar** en la pestaña **Conexión** de esa pantalla.

Mientras ningún navegador muestra una pantalla (la pestaña cerrada, la
tableta dormida o fuera de la red), Kiosko no pinta nada para ella, como
con un panel desenchufado; cuando vuelve un navegador, recibe al momento
una imagen nueva.

## Táctil

Un toque en la imagen va a Kiosko, que decide qué hace, por este orden:

1. **Una alerta** en la pantalla: se descarta, en todas las pantallas (como
   **Visto** en el editor). Una crítica pide un segundo toque en 3 segundos
   («Toca otra vez para descartar»). Una que no se puede descartar se queda.
2. **Una pantalla dormida** (*Panel a negro cuando todo está en reposo*):
   despierta 30 segundos, y el toque no hace nada más.
3. **Un interludio**: se corta y vuelve la página (no uno que se juega desde
   **Jugar**).
4. **Una tesela con más de un widget**: su siguiente widget.
5. Lo demás: **la página siguiente**.

Lo que elige un toque se queda un minuto, y mientras tanto las páginas no
rotan: alguien está mirando. Luego vuelven a rotar (y vuelve la página
fijada, si la hay).

Si lo que había bajo el dedo acababa de cambiar solo (el widget de la
tesela turnó, la página cambió o salió una alerta menos de 0,7 s antes), el
toque no actúa sobre lo nuevo: recupera lo que había o, en una alerta, no
hace nada. El toque siguiente ya cuenta. Un widget que solo se repinta con
el tiempo (un reloj que avanza, un cronómetro que cuenta) no ha cambiado: el
toque cuenta a la primera.

En la página:

- Mientras no está a pantalla completa, el primer toque solo la pone a
  pantalla completa, como antes. Mantener pulsado sigue abriendo su menú, y
  la esquina superior derecha sigue siendo de la página.
- Un toque es apoyar y levantar el dedo en menos de medio segundo, sin
  moverlo: arrastrar o mantener pulsado no se manda. Un clic de ratón
  cuenta.
- Un anillo marca el punto al momento; la imagen nueva llega un instante
  después.
- Los toques en las bandas negras alrededor de la imagen se ignoran.

Cada pantalla cambia qué hace un toque, y la espera tras un cambio, en el
editor: **Pantallas → Tacto**. **Navegar** (lo predeterminado) solo cambia lo
que se ve: la lista de arriba, y los widgets que enseñan otra cosa al
tocarlos (la página siguiente de una lista, un día de la previsión). **Todo**
pasa además el toque a los widgets cuyo toque hace algo (poner en marcha un
cronómetro, sumar un punto, encender una luz); con **Navegar**, tocarlos
solo enseña el widget o la página siguiente, y no dicen «Toca para…».
**Apagado** ignora los toques. Lo demás está en el fichero de configuración
(todos los campos son opcionales):

```json
"touch": { "mode": "navigate", "holdMs": 60000, "wakeMs": 30000, "settleMs": 700, "alerts": "dismiss", "feedback": true }
```

`"mode": "off"` ignora los toques; `"alerts": "none"` deja las alertas en
paz; `"feedback": false` quita el anillo; `"settleMs": 0` quita la regla de
los 0,7 s.

En el editor, **Tocar** en la imagen en vivo de una pantalla (Pantallas)
toca cualquier pantalla con el ratón y dice qué hizo el toque: sirve para
probarlo sin tableta.

Solo un navegador emparejado puede tocar: los toques viajan cifrados, en la
misma sesión que la imagen.

## Sonido

Una pantalla de navegador puede sonar: un aviso corto y, si se pide, una
frase leída en voz alta con la voz del propio navegador, en el idioma de
Kiosko. Es lo que necesita una sala de espera: la llamada suena y la tele
dice «Turno A 42, consulta 3».

- **Se activa por pantalla**: su pestaña **Alertas** → **Sonido: avisos sonoros y
  llamadas habladas**, y su **Volumen**. **Probar el sonido** toca un aviso
  y «Prueba de sonido» en ella al momento, esté activado o no.
- **Qué suena**: una alerta con `sound` cuando toma la pantalla (`chime`, o
  `speak` para leer también su título); y un widget que lo pida: las
  llamadas de la [sala de espera](https://github.com/kiosko-lcd/kiosko-plugin-waiting-room)
  (para plugins: [plugins.md](../plugins.md#sound)). Cada cosa suena una vez
  por pantalla, y nada de hace más de un minuto: un reinicio, o una pantalla
  que vuelve, no repite llamadas viejas.
- **Horas de silencio**: las de la pantalla (**Alertas a pantalla
  completa**) la callan también, salvo una alerta crítica. Una pantalla
  apagada no suena.
- **El primer toque**: un navegador no suena hasta que alguien ha tocado la
  página (su regla de reproducción automática). Una pantalla con un sonido
  esperando muestra **Toca para activar el sonido**; un toque y suena (el
  último, si llegó hace menos de medio minuto). Tócala una vez al montarla, y
  después de recargarla. El menú de la página (mantén pulsado) tiene también
  **Activar el sonido**, que toca un aviso para comprobarlo. Un navegador de
  quiosco con la reproducción automática permitida (Chrome con
  `--autoplay-policy=no-user-gesture-required`, *Autoplay videos* en Fully
  Kiosk) no necesita el toque.
- **La voz** es la del dispositivo: su voz de texto a voz para ese idioma
  (Android: Ajustes → Sistema → Idiomas → Salida de texto a voz). Si no hay,
  el navegador usa otra o no dice nada; el aviso suena igual.
- **Los avisos** los hace la página (sin archivos de sonido): `ding`,
  `dingdong` (las llamadas, por defecto) y `soft`. Alertas: `soft` para
  información, `dingdong` para un aviso, `ding` para una crítica.
- **Nunca nombres**: lo que se lee en voz alta son turnos y destinos; la
  sala de espera nunca dice un nombre, y un plugin tampoco debe.
- Los paneles USB y las pantallas Wi-Fi (ESP32) no tienen altavoz: lo
  ignoran. Una página abierta antes de Kiosko 0.2.26 no suena: recárgala (la
  pestaña **Alertas** de la pantalla lo dice).

## Tamaño y orientación

Con **Seguir el tamaño del navegador** activado (lo predeterminado), la
pantalla toma el tamaño de la ventana del navegador en píxeles del
dispositivo (el lado largo, como mucho 1920) y pasa de horizontal a vertical
cuando lo hace el dispositivo, recolocando sus páginas como en cualquier panel
que gires. Los cambios pequeños (una barra de direcciones que aparece y
desaparece) se ignoran. Desactívalo para mantener un tamaño que fijes tú: el
navegador muestra entonces la imagen tan grande como quepa.

## Mantener la pantalla encendida

Los navegadores dejan que la pantalla se apague salvo que la página les pida
lo contrario. La página hace lo que puede:

- **Wake Lock**, donde el navegador lo permite: solo en páginas seguras
  (`https` con un certificado en el que confíe el dispositivo, mira
  [HTTPS](#https-páginas-cifradas), o `http://127.0.0.1`, mira
  [Modo cable](#modo-cable-android-por-usb)). Una página en
  `http://192.168.x.x` no lo es.
- En los demás casos, un **vídeo diminuto y sin sonido** que no deja de
  reproducirse, lo que mantiene despiertos a la mayoría de los navegadores
  móviles (Chrome lo cuenta sea cual sea su tamaño: reproduce un flujo que
  hace la propia página). Algunos no cuentan un vídeo silenciado: entonces
  usa una de las opciones de abajo.

El menú de la página dice cuál está funcionando. Más fiable, sea cual sea el
navegador:

- El ajuste del propio dispositivo: el tiempo de espera de pantalla más largo;
  en Android, *Opciones para desarrolladores → Pantalla activa* la mantiene
  encendida mientras se carga.
- Una **app de navegador en modo quiosco** (en Android, apps como Fully Kiosk
  Browser; en iPad, *Acceso guiado* con *Bloqueo automático: Nunca*): pantalla
  completa, siempre despierta y arrancada al encender. Apúntala a la dirección
  de la página.
- Añadir la página a la pantalla de inicio la abre sin las barras del
  navegador.

## Modo cable (Android por USB)

Una tableta Android conectada por cable USB puede llegar a Kiosko sin ninguna
red, y como página segura (así que Wake Lock funciona):

1. En la tableta, activa *Opciones para desarrolladores → Depuración por USB*;
   conéctala y acepta el ordenador.
2. En el editor, pon las pantallas por la red a escuchar en **Solo este
   ordenador** (`"host": "127.0.0.1"`): no se expone nada a la red.
3. En el ordenador, ejecuta `adb reverse tcp:7429 tcp:7429`.
4. En la tableta, abre `http://127.0.0.1:7429/` (`https://` con
   [HTTPS](#https-páginas-cifradas) activado) y emparéjala como arriba.

`adb reverse` dura hasta que se desenchufa el cable o se reinicia la tableta:
entonces vuelve a ejecutarlo (puede hacerlo un pequeño script o una regla de
udev).

## HTTPS (páginas cifradas)

Donde no pueda viajar nada sin cifrar por la red (las normas de un hospital,
de una oficina, de una sala de espera con pantallas en la pared), activa
HTTPS: la página, su script y el WebSocket van entonces por TLS, en el mismo
puerto. Sin él, las imágenes y los toques ya viajan cifrados entre Kiosko y
cada navegador emparejado (mira [Seguridad](#seguridad)), pero la página en
sí viaja como http sin cifrar.

HTTPS además la convierte en una página segura: en cuanto el dispositivo
confía en el certificado, **Wake Lock** mantiene la pantalla encendida.

En el editor, **Pantallas → Pantallas por la red → Cifrado (HTTPS)**:

- **No**: http sin cifrar, como hasta ahora.
- **Sí, con el certificado propio de Kiosko**: no hay nada que preparar. Mira
  [El certificado propio de Kiosko](#el-certificado-propio-de-kiosko).
- **Sí, con mi certificado**: un certificado y una clave que das tú. Mira
  [Tu propio certificado](#tu-propio-certificado).

La dirección de la página pasa a ser `https://192.168.1.20:7429/`. En el
fichero de configuración:

```json
"networkScreens": {
  "enabled": true, "host": "0.0.0.0", "port": 7429,
  "tls": { "mode": "self-signed", "names": ["pantallas.ejemplo.lan"] }
}
```

```json
"tls": { "mode": "files", "cert": "/etc/kiosko/pantallas.pem", "key": "/etc/kiosko/pantallas.key" }
```

### El certificado propio de Kiosko

Kiosko crea, en su carpeta (`tls/`, junto a `config.json`):

- una pequeña **autoridad de certificación** propia (`ca.crt`, válida 10
  años), y
- con ella, el **certificado** del servidor, para el nombre de este ordenador
  (`mi-pc` y `mi-pc.local`), sus direcciones y los **Otros nombres** que des
  (su nombre en el DNS de tu red, p. ej. `pantallas.ejemplo.lan`). Vale 397
  días; Kiosko hace uno nuevo él solo un mes antes de que caduque, y cuando
  este ordenador recibe una dirección nueva.

Los navegadores no conocen esa autoridad, así que avisan (*La conexión no es
privada*) hasta que el dispositivo confíe en ella. Una de dos:

- **Instala la autoridad en el dispositivo**, una vez. Su navegador abre
  entonces la página sin aviso, y Wake Lock funciona. El editor muestra la
  huella de la autoridad (SHA-256), un botón para descargarla y la dirección
  que hay que abrir en el propio dispositivo, `https://<dirección>:7429/ca.crt`,
  con un código QR (el navegador avisa esa vez: continúa). Comprueba que la
  huella que muestra el dispositivo es la del editor antes de instalarla.
  - **Android**: *Ajustes → Seguridad → Cifrado y credenciales → Instalar un
    certificado → Certificado de CA*, y elige `kiosko-ca.crt` en Descargas
    (cada fabricante cambia este menú de sitio: busca «certificado» en los
    ajustes). Chrome confía en ella al momento; Firefox para Android, solo con
    su ajuste *Usar certificados de CA de terceros*.
  - **iPad, iPhone**: abre la dirección en Safari y permite la descarga;
    después, *Ajustes → General → VPN y gestión de dispositivos*, instala el
    perfil, y en *Ajustes → General → Información → Ajustes de confianza de
    certificados* activa la confianza total para él.
  - **Windows** (un PC como pantalla): abre el fichero, *Instalar
    certificado → Equipo local → Entidades de certificación raíz de
    confianza*. En un dominio, el departamento de informática puede
    desplegarla con una directiva de grupo.
  - **macOS**: abre el fichero y, en *Acceso a Llaveros*, ponlo en *Confiar
    siempre*.
  - **Fire TV** y otros dispositivos que no pueden instalar una: usa tu propio
    certificado, o acepta el aviso.
- **O acepta el aviso** en el dispositivo (*Configuración avanzada →
  Continuar*). La página sigue cifrada, pero el navegador la marca como no
  segura, puede volver a preguntar tras un reinicio y puede negarle Wake
  Lock. Es mejor instalar la autoridad.

La autoridad está **acotada**: solo puede responder por los nombres de este
ordenador, los nombres dados cuando se creó, las direcciones de las redes
locales (`10.x`, `172.16–31.x`, `192.168.x`, `100.64–127.x`, las de enlace
local y sus equivalentes IPv6) y las direcciones públicas que tenía este
ordenador entonces. Un dispositivo que la instala no confía en ella para
nada más, aunque alguien copiara su clave. (Un navegador que no lee esa cota
acepta igualmente sus certificados: instálala solo en los dispositivos que
muestran pantallas.) Su clave se queda en la carpeta de Kiosko, legible solo
por tu usuario.

Un nombre, o una dirección pública, añadidos después quedan fuera de la cota:
el editor los muestra como no cubiertos. **Nueva autoridad** crea otra que
los cubre, y cada dispositivo tendrá que instalar la nueva. Úsala también si
la clave puede haberse copiado.

### Tu propio certificado

Un certificado de la autoridad de certificación de tu organización (en la que
sus dispositivos ya confían, por MDM o por una directiva de grupo), o de una
pública como Let's Encrypt (para un nombre en el DNS público, con un reto
DNS):

- **Fichero del certificado**: PEM, primero el certificado del servidor y
  después los intermedios (un `fullchain.pem`), o un paquete PKCS#12
  (`.pfx`, `.p12`) que lleve su clave.
- **Fichero de la clave privada**: PEM. No hace falta con un `.pfx`, ni con un
  PEM que lleve los dos.
- **Contraseña**, si la clave o el paquete la tienen.

El certificado tiene que cubrir el nombre o la dirección que abren las
pantallas (p. ej. `https://pantallas.ejemplo.lan:7429/`): el editor muestra
las direcciones que no cubre, y ofrece los nombres del certificado como
dirección de la página. Kiosko se ejecuta con tu usuario, que tiene que poder
leer los dos ficheros (Let's Encrypt los deja legibles solo por root: cópialos
con un *deploy hook*, `certbot renew --deploy-hook …`).

Kiosko mira los ficheros cada minuto: si se sustituyen (una renovación),
sirve los nuevos desde ese momento, sin reiniciar y sin cortar las pantallas.
Si los nuevos no cargan (una clave que no es la del certificado, a mitad de
una copia), sigue sirviendo el anterior y el editor dice por qué. El editor
también avisa dos semanas antes de que caduque el certificado.

### Qué cambia con HTTPS

- **Nada en http sin cifrar.** Un navegador que abre `http://…:7429/` no
  recibe nada: la conexión se cierra. Salvo que actives **Redirigir http:// a
  https://**: entonces recibe una redirección a la misma dirección por https,
  y nada más. Si no se puede cargar el certificado (un fichero que falta, una
  contraseña errónea), el servidor no escucha en absoluto, nunca http sin
  cifrar en su lugar; Kiosko lo vuelve a intentar cada minuto.
- **Vuelve a emparejar los navegadores.** Para un navegador, `https://…` es
  otro sitio distinto de `http://…`, con su propio almacenamiento: cada
  navegador que estaba emparejado abre la dirección nueva y muestra un código;
  emparéjalo con **Volver a emparejar** en su pantalla. Una página que se quedó
  abierta en la dirección http sigue la redirección ella sola (si está
  activada).
- **El modo cable** también funciona: abre `https://127.0.0.1:7429/` en la
  tableta.
- **Un navegador que rechaza el certificado** (corta la conexión) aparece en
  el editor, con su dirección y la hora: un dispositivo que falta por
  preparar.
- **El intercambio de claves es post-cuántico** con un navegador que lo
  ofrece (los Chrome, Edge, Firefox y Safari recientes lo hacen):
  X25519MLKEM768, así que lo que se grabe hoy no podrá leerse más adelante
  rompiendo X25519. Necesita un Node cuyo OpenSSL sea 3.5 o posterior (`node
  -p process.versions.openssl`); un navegador antiguo usa X25519, como antes.
  Lo que muestra una pantalla ya va sellado por su propio protocolo (el 2,
  también con ML-KEM); HTTPS protege la página en sí.

### El resto de Kiosko en la red

Para una red donde no pueda viajar nada sin cifrar:

- **El editor** y su API escuchan en `127.0.0.1`: nunca salen de este
  ordenador. Para usarlo desde otro, tráelo por SSH: `ssh -N -L
  7420:127.0.0.1:7420 tú@máquina-de-kiosko`. No lo abras a la red con
  `--host`: no tiene inicio de sesión, así que HTTPS no lo haría seguro.
- **Las pantallas Wi-Fi** (ESP32) cifran cada mensaje tras emparejarse
  (ChaCha20-Poly1305, mira [remote-screens.md](remote-screens.md)).
- **Los pushes** de scripts van al puerto del editor: en este ordenador, o
  por un túnel SSH. Con **Push desde la red** activado, otros ordenadores
  los mandan a este servidor, por su HTTPS
  ([rest-webhook.md](rest-webhook.md#desde-otro-ordenador)).
- **Home Assistant** por MQTT: da un broker `mqtts://`
  ([homeassistant.md](../homeassistant.md)).
- **Los plugins** traen sus datos de las direcciones que se les dan (la
  mayoría son servicios `https`); una URL que escribes en un widget se usa tal
  cual.

## Un móvil o una tableta viejos como pantalla

Un móvil o una tableta que ya no usas sirven de pantalla en una pared o en la
mesa, encendidos todo el día. Lo que conviene saber antes de dejarlos ahí
durante meses.

### Qué aparatos sirven

La página necesita Chrome 80, Firefox 78 o Safari 14 o posteriores (su
cifrado es JavaScript sin más, que un navegador más viejo no puede ejecutar).

- **Android 5 o posterior, con Chrome actualizado** desde Play: el último
  Chrome para Android 5 es el 95, para el 6 el 106, para el 7 el 119, para el
  8 y el 9 el 138. En Android 4.4 solo vale la app de Chrome (la 81): no
  compensa.
- **Tabletas Fire** con Fire OS 7 o posterior (Silk es Chromium).
- **iPad Air 2, iPad mini 4, iPad (5.ª generación)** o posteriores. No el
  iPad 4 ni los iPad mini 2 y 3 (iOS 12).
- **Una tele** con un Fire TV Stick o un Chromecast con Google TV: mira
  [Una tele con un Fire TV Stick o un Chromecast](#una-tele-con-un-fire-tv-stick-o-un-chromecast).
- **Un Echo Show**, los altavoces con pantalla de Alexa de Amazon, en su
  navegador Silk: mira [Un Echo Show](#un-echo-show-alexa).

Medido en un móvil (720×1280) y una tableta (1200×1920) emulados, con una CPU
de 4 a 6 veces más lenta que la de un ordenador de mesa y una Wi-Fi de
8 Mbit/s: lo que pasa por la red, cuánto ocupa la página al aparato y lo que
gasta Kiosko en pintar para él.

| Página | Red | El aparato | Kiosko |
|---|---|---|---|
| Un reloj con segundos | 3–5 KB/s | 1–2 % | 2–7 % de un núcleo |
| Una página cargada (cuatro gráficas cada segundo) | 75–130 KB/s | 2–10 % | 6–20 % |
| Una animación en una tesela pequeña | 30–50 KB/s | 4–10 % | 10–20 % |
| Una animación en casi toda la pantalla | 160–240 KB/s | 5–10 % | 20–45 % |
| Un interludio a pantalla completa, 12 fps | 230–430 KB/s | 12–38 % | 40 % (móvil) a 110 % (tableta) |

Una tableta grande es lo que más le cuesta a Kiosko mientras algo se mueve:
baja los **Fps máximos de animación** de su pantalla si el ordenador de Kiosko
es pequeño.

### Chrome o un navegador de quiosco

**Chrome** sirve: abre la dirección, empareja, toca para pantalla completa y
*Añadir a pantalla de inicio* para abrirla sin la barra de direcciones. Pero
no arranca solo cuando el móvil se reinicia, y una notificación puede tapar
la página.

**Fully Kiosk Browser** (Android 6 o posterior) está hecho para esto. Pon en
su *Start URL* la dirección de la página y activa *Keep Screen On* y *Launch
on Boot*; el *Kiosk Mode* (en la versión de pago) impide salir al resto del
móvil. Muestra la página en la WebView del sistema: mantén *Android System
WebView* actualizada desde Play.

En un iPad: *Acceso guiado* (*Ajustes → Accesibilidad*) lo deja en Safari, y
*Ajustes → Pantalla y brillo → Bloqueo automático: Nunca* lo mantiene
encendido.

### Ajustes de Android

- *Opciones para desarrolladores → Pantalla activa*: la pantalla no se apaga
  mientras carga. (Para ver las opciones para desarrolladores, toca siete
  veces *Número de compilación* en *Información del teléfono*.)
- *Pantalla → Tiempo de espera de la pantalla*: el más largo.
- *Bloqueo de pantalla*: ninguno, para que tras un reinicio vaya directo al
  navegador.
- *Batería* (o *Aplicaciones → el navegador → Batería*): *Sin restricciones*
  o *No optimizar* para el navegador, para que el ahorro de energía no le
  corte la red.
- Android 7 y anteriores: *Wi-Fi → Avanzado → Mantener la Wi-Fi activa
  durante la suspensión: Siempre*.
- *Girar automáticamente* desactivado en un móvil fijo en la pared: la
  pantalla sigue al aparato, y no debe girar si alguien lo roza.

### Cuidar la batería

Un móvil enchufado día y noche durante meses **acaba con la batería
hinchada**, y una batería hinchada puede arder. Dos salidas:

- **Un límite de carga**, si el aparato lo tiene: *Proteger batería* de
  Samsung (85 %), *Battery Care* de Sony, el modo de protección de batería de
  las tabletas Lenovo. Actívalo y déjalo enchufado.
- **Un enchufe inteligente** que lo cargue entre, por ejemplo, el 30 y el
  80 %. Home Assistant puede manejarlo: la app *Home Assistant Companion* del
  móvil informa de su nivel de batería y una automatización enciende y apaga
  el enchufe:

```yaml
- alias: "Móvil de la cocina: cargar entre el 30 y el 80 %"
  trigger:
    - platform: numeric_state
      entity_id: sensor.movil_cocina_battery_level
      below: 30
      id: low
    - platform: numeric_state
      entity_id: sensor.movil_cocina_battery_level
      above: 80
      id: full
  action:
    - service: "switch.turn_{{ 'on' if trigger.id == 'low' else 'off' }}"
      target:
        entity_id: switch.cargador_movil_cocina
```

Una batería que ya se ha hinchado (la tapa se abomba, la pantalla se
levanta): desenchufa el móvil y deja de usarlo.

### Pantallas AMOLED

Una pantalla AMOLED (la mayoría de los móviles de los últimos años, pocas
tabletas) **se quema** con lo que está quieto durante meses: bordes de
teselas, títulos, un reloj. Una LCD no; para una pantalla encendida todo el
día, mejor una LCD.

- **El editor avisa** cuando las teselas de una pantalla se quedan en el mismo
  sitio más de 10 minutos con un desplazamiento de píxel pequeño, en el resumen
  de la pantalla y en su pestaña **Imagen**, y lo arregla con un clic: una
  página en espejo que se turna con ella cada 25 segundos, o un desplazamiento
  de 6 píxeles.
- El *Desplazamiento de píxel (anti quemado)*, en la pestaña **Imagen**
  de la pantalla, mueve la imagen un poco cada 8 minutos. En un móvil, 2 píxeles es
  poco: en el archivo de configuración dale más, `"pixelShift": { "enabled":
  true, "amplitude": 6, "periodMs": 480000 }`.
- Un tema oscuro: en una AMOLED, los píxeles negros están apagados.
- Apagada de noche: una automatización sobre el interruptor *Display* de la
  pantalla en Home Assistant (mira [homeassistant.md](../homeassistant.md)) la
  pone en negro.
- El brillo, no más alto de lo que pide la habitación.

### Montaje y sitio

- Deja el conector de carga a mano, con un cable que salga en ángulo recto,
  y un buen cargador de 5 V.
- Que respire: sin funda cerrada, sin sol directo y lejos de un radiador. El
  calor y la carga juntos son lo que más gasta la batería.
- Con buena cobertura de la Wi-Fi: una señal débil se nota en pausas de las
  animaciones, no en el reloj.

### Lo que hace la página por su cuenta

- Vuelve tras una caída de la Wi-Fi o un reinicio de Kiosko, con la imagen y
  sin recargar: reintenta al cabo de unos 2 s y después cada vez menos, hasta
  cada 15 s, y enseguida cuando el aparato dice que vuelve a tener red; una
  conexión que no se abre en 10 s se reintenta.
- Oculta 10 s (la pantalla apagada, otra app delante): suelta la conexión,
  así que Kiosko deja de pintar para ella y el móvil deja de recibir
  fotogramas. Al volver delante, la imagen llega enseguida.
- Cuando Kiosko se actualiza, una página que se quedó abierta se recarga una
  vez, cuando no se mueve nada en ella, para coger la página nueva.
- Los fotogramas de una animación enviada por adelantado se descodifican unos
  pocos cada vez (32 MB como mucho), así que una tesela animada grande no
  agota la memoria de una tableta vieja.

## Una tele con un Fire TV Stick o un Chromecast

Un *stick* de streaming convierte cualquier tele con HDMI en una pantalla
grande para Kiosko. Los que pueden abrir la página por su cuenta llevan
Android por dentro, así que usan el mismo navegador de quiosco que un móvil,
Fully Kiosk Browser. Aún no se ha probado en uno de verdad: si montas uno,
cuéntanos cómo fue.

- **Fire TV** con Fire OS 7 o posterior (*Configuración → Mi Fire TV →
  Acerca de*). No el **Fire TV Stick 4K Select** ni los demás Fire TV con
  Vega OS: no instalan apps de Android. Su navegador Silk muestra la página,
  pero no la abre solo tras un reinicio.
- **Chromecast con Google TV** (HD o 4K) y **Google TV Streamer**. No los
  Chromecast antiguos sin mando: solo muestran lo que les envía un móvil o
  un ordenador.

En un Fire TV:

1. *Configuración → Mi Fire TV → Acerca de*: selecciona siete veces el
   nombre del aparato, y aparecen las *Opciones para desarrolladores* en
   *Mi Fire TV*.
2. Instala **Downloader** desde la Appstore y permítelo en *Mi Fire TV →
   Opciones para desarrolladores → Instalar aplicaciones desconocidas*.
3. En Downloader, abre `fully-kiosk.com` e instala el APK de Fully Kiosk
   Browser.
4. En Fully: la dirección de la página como *Start URL*, y *Keep Screen On*
   y *Launch on Boot* activados. El código de emparejamiento sale en la tele;
   escríbelo en el editor, como con un móvil.
5. *Configuración → Pantalla y sonidos → Salvapantallas → Hora de inicio:
   Nunca*.

En un Google TV: *Configuración → Sistema → Información*, selecciona siete
veces *Compilación del SO de Android TV*; instala **Downloader** desde
Google Play y permítelo en *Configuración → Aplicaciones → Seguridad y
restricciones → Fuentes desconocidas*; luego los pasos 3 y 4. Con *Keep
Screen On* no arranca el salvapantallas.

Y la tele:

- **Alimenta el stick con su propio cargador**, no con el USB de la tele:
  ese se apaga con ella, y el stick arranca de cero cada vez (*Launch on
  Boot* devuelve la página, un minuto después).
- **Los temporizadores de la tele**: muchas se apagan tras unas horas sin
  tocar el mando (*Apagado automático*, ajustes de ahorro). Quítalo, o úsalo
  para la noche: una tele gasta 60–120 W, mucho más que un móvil. Home
  Assistant también puede apagarla y encenderla.
- **Las teles OLED** se queman como los móviles AMOLED: mira
  [Pantallas AMOLED](#pantallas-amoled).
- **Tamaño**: la página pide 1920×1080 en cualquier tele, tanto como una
  tableta grande. En un ordenador pequeño, baja los **Fps máximos de
  animación** de esa pantalla.

## Un Echo Show (Alexa)

Un Echo Show, el altavoz con pantalla de Alexa de Amazon, muestra una
pantalla de Kiosko en su propio navegador, Silk, sin instalarle nada.
Probado en un Echo Show 5: la imagen llenó la pantalla, se quedó en Kiosko
sin volver a la pantalla de inicio de Alexa y un toque quitó una alerta. Los
demás Echo Show con Silk (8, 10, 15) deberían ir igual; aún sin probar.

1. [Enciende las pantallas por la red](#encender-las-pantallas-por-la-red) y
   deja HTTPS apagado: el Echo no puede instalar el certificado de Kiosko,
   así que abre la dirección `http://` normal.
2. Di «Alexa, abre Silk» y escribe la dirección que muestra el editor, por
   ejemplo `http://192.168.1.20:7429/`. La página enseña el código de
   emparejamiento.
3. Escribe el código en el editor, como con cualquier navegador
   ([Añadir un navegador](#añadir-un-navegador)).
4. Toca la imagen para ponerla a pantalla completa. Kiosko coge el tamaño
   solo: 960×480 en un Echo Show 5 (960×380 mientras se ve la barra de
   Silk), 1920×1080 en un Echo Show 15.

Conviene saber:

- **Tras reiniciarse o un corte de luz** Silk no se abre solo: vuelve a
  decir «Alexa, abre Silk» y abre la página (está en el historial de Silk).
  Sigue emparejado: no hace falta otro código.
- **Alexa sigue funcionando**: mientras contesta o enseña algo, tapa la
  página; la imagen de Kiosko vuelve después.
- **Solo http**, así que sin Wake Lock: la página mantiene la pantalla
  encendida con su vídeo silenciado (mira
  [Mantener la pantalla encendida](#mantener-la-pantalla-encendida)).
- **Una pantalla pequeña**: en los 960×480 del Echo Show 5 caben tres o
  cuatro teselas que se lean desde la mesa; para noticias o el calendario,
  dales una tesela ancha.
- **Por qué no una skill de Alexa**: una skill corre en la nube de Amazon,
  que tendría que llegar a tu Kiosko desde internet, y se cierra al poco
  rato. El navegador no necesita nada de eso.

## Seguridad

Lo que expone el servidor de pantallas por la red, a cualquiera de tu red:

- la página del visor (su HTML, su script, su estilo y su icono);
- un WebSocket donde un navegador demuestra que tiene una clave de
  emparejamiento o espera a ser emparejado mostrando un código;
- con el [certificado propio de Kiosko](#el-certificado-propio-de-kiosko), el
  certificado de su autoridad (`/ca.crt`), que no contiene ningún secreto;
- solo con **Push desde la red** activado (apagado por defecto): `POST` (o
  `PUT`) `/api/push/<nombre>`, cada uno con el token de su nombre y los
  mismos límites que en el puerto del editor, y la página de recepción
  (`/call/`), que tampoco contiene ningún secreto
  ([rest-webhook.md](rest-webhook.md#desde-otro-ordenador)). Leer u olvidar
  un push sigue en el puerto del editor; una dirección que manda diez tokens
  equivocados en un minuto espera al resto del minuto.

Todo lo demás responde 404. Es un servidor aparte, no el del editor con menos
permisos: no tiene ninguna ruta al editor, a su API, a la configuración, a los
registros ni a los plugins, y el editor sigue escuchando solo en 127.0.0.1.

Cómo se confía en los navegadores:

- **Emparejamiento**: es SPAKE2 junto con ML-KEM-768 (el mismo que el de las
  pantallas ESP32, protocolo 2),
  sobre el código que muestra el navegador: alguien tiene que leerlo en la
  pantalla y escribirlo en el editor. Un código erróneo no revela nada, hace
  que el navegador saque otro y obliga a esperar al siguiente intento (5 s,
  doblando hasta un minuto).
- **Sesiones**: en cada conexión, los dos lados demuestran que tienen la clave
  sobre nonces nuevos, y después cada mensaje va sellado con
  ChaCha20-Poly1305 con claves creadas para esa conexión a partir de la clave
  y de un secreto ML-KEM-768 nuevo: lo que se grabe hoy no se podrá abrir más
  adelante rompiendo las curvas elípticas con un ordenador cuántico. Un
  navegador emparejado antes del protocolo 2 conserva su clave (sus sesiones
  también llevan el secreto ML-KEM); empareja de nuevo para que la propia
  clave sea resistente a la computación cuántica. Un navegador sin una
  clave válida no recibe ninguna imagen; un mensaje que no se puede abrir
  termina la sesión.
- **Límites**: 32 conexiones a la vez, 4 WebSockets por dirección, 8
  navegadores esperando, 4 KB por mensaje de un navegador; una página de otro
  sitio no puede abrir el WebSocket.
- **Revocar**: *Revocar* en la pestaña **Conexión** de la pantalla quita la clave de la
  configuración y le dice al navegador que la olvide; vuelve a mostrar un
  código. *Olvidar el emparejamiento* en el menú de la página hace lo mismo
  desde la tableta.
- **HTTPS**, si está activado ([HTTPS](#https-páginas-cifradas)): TLS 1.2 o
  posterior alrededor de todo lo anterior, y nada en http sin cifrar en el
  puerto (o solo una redirección). Kiosko no envía la cabecera
  `Strict-Transport-Security`: un navegador que la recibiera no dejaría
  nunca más pasar un aviso de certificado para ese nombre, en ninguno de sus
  puertos.

De qué no protege:

- Sin [HTTPS](#https-páginas-cifradas), la página se sirve por HTTP sin
  cifrar: quien pueda manipular el tráfico de tu red local podría servirle a
  la tableta una página modificada. HTTPS con un certificado en el que confíe
  el dispositivo, el modo cable o una red de confianza lo evitan. (Un
  dispositivo que solo aceptó un aviso de certificado no distingue el
  certificado de Kiosko de otro.)
- La clave de emparejamiento se guarda en el almacenamiento del navegador:
  quien tenga la tableta desbloqueada puede copiarla. Revoca una tableta que
  pierdas.
- Cualquiera de tu red puede abrir la página, y un dispositivo puede meterse
  en la lista de navegadores esperando; aun así, emparejar necesita el código
  que muestra *tu* tableta. Comprueba la dirección y los 4 caracteres antes de
  escribirlo.

## Problemas

- **La página no abre**: ¿la tarjeta dice *Encendido, puerto 7429*? ¿Está la
  tableta en la misma red y la deja pasar el cortafuegos? Prueba las otras
  direcciones que muestra la tarjeta.
- **No hay ningún navegador en la lista**: la página tiene que estar abierta y
  mostrando un código. Una tableta que se ha dormido con la página abierta
  desaparece de la lista al cabo de medio minuto; despiértala.
- **La imagen se para cuando la tableta se duerme**: mira
  [Mantener la pantalla encendida](#mantener-la-pantalla-encendida). Se
  reanuda sola cuando la tableta despierta.
- **Vuelve a un código después de haber funcionado**: la pantalla se revocó o
  se borró en Kiosko, o se vació el almacenamiento del navegador. Vuelve a
  emparejarla. También tras activar o desactivar HTTPS: para el navegador, la
  página es entonces otro sitio.
- **Un aviso de certificado, o nada en absoluto, con HTTPS activado**: abre
  la dirección `https://`, no `http://`. Instala la autoridad de Kiosko en el
  dispositivo ([El certificado propio de Kiosko](#el-certificado-propio-de-kiosko)),
  o comprueba que tu certificado cubre la dirección que abres (la tarjeta
  muestra las que no cubre, y los navegadores que lo rechazaron).
- **No suena**: ¿está el **Sonido** de la pantalla activado, y fuera de sus
  horas de silencio? Toca la pantalla una vez (**Toca para activar el
  sonido**). **Probar el sonido** en su pestaña **Alertas**: «ninguna página que
  reproduzca sonido» es una página antigua, recárgala. Si sigue callada: el
  volumen multimedia del dispositivo, y una voz de texto a voz para el
  idioma.

Los mensajes están en
[packages/core/src/browser/protocol.ts](../../packages/core/src/browser/protocol.ts):
los del protocolo de pantallas remotas ([remote-screen.md](../remote-screen.md))
sobre un WebSocket, con el navegador conectando y hablando primero. El visor
recibe los fotogramas por partes, cada una mostrada en su momento según un
reloj compartido con Kiosko
([Frames in parts](../remote-screen.md#frames-in-parts)): a la tableta solo le
llega lo que cambia (un reloj que avanza son unos pocos KB, no la imagen
entera), y al recargar vuelve a ver la imagen al instante. Un visor que
reproduce sonido dice `sound: 1` en su INFO y recibe CUE `{chime, say,
lang, vol}`, sellado como lo demás; los visores anteriores nunca lo reciben.
