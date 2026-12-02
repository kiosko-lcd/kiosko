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

## Encender las pantallas por la red

Están apagadas hasta que las enciendas. En el editor, **Pantallas**, abajo del
todo: **Pantallas por la red (navegadores)**. Enciéndelas y elige:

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
nueva, usa **Volver a emparejar** en la tarjeta de esa pantalla.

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
hace nada. El toque siguiente ya cuenta.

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

Cada pantalla puede cambiarlo en el fichero de configuración (todos los
campos son opcionales):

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
  (`https`, o `http://127.0.0.1`, mira [Modo cable](#modo-cable-android-por-usb)).
  Una página en `http://192.168.x.x` no lo es.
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
4. En la tableta, abre `http://127.0.0.1:7429/` y emparéjala como arriba.

`adb reverse` dura hasta que se desenchufa el cable o se reinicia la tableta:
entonces vuelve a ejecutarlo (puede hacerlo un pequeño script o una regla de
udev).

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

- El *Desplazamiento de píxel (anti quemado)*, en los ajustes de la
  pantalla, mueve la imagen un poco cada 8 minutos. En un móvil, 2 píxeles es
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

## Seguridad

Lo que expone el servidor de pantallas por la red, a cualquiera de tu red:

- la página del visor (su HTML, su script, su estilo y su icono);
- un WebSocket donde un navegador demuestra que tiene una clave de
  emparejamiento o espera a ser emparejado mostrando un código.

Todo lo demás responde 404. Es un servidor aparte, no el del editor con menos
permisos: no tiene ninguna ruta al editor, a su API, a la configuración, a los
registros ni a los plugins, y el editor sigue escuchando solo en 127.0.0.1.

Cómo se confía en los navegadores:

- **Emparejamiento**: es SPAKE2 (el mismo que el de las pantallas ESP32),
  sobre el código que muestra el navegador: alguien tiene que leerlo en la
  pantalla y escribirlo en el editor. Un código erróneo no revela nada, hace
  que el navegador saque otro y obliga a esperar al siguiente intento (5 s,
  doblando hasta un minuto).
- **Sesiones**: en cada conexión, los dos lados demuestran que tienen la clave
  sobre nonces nuevos, y después cada mensaje va sellado con
  ChaCha20-Poly1305 con claves creadas para esa conexión. Un navegador sin una
  clave válida no recibe ninguna imagen; un mensaje que no se puede abrir
  termina la sesión.
- **Límites**: 32 conexiones a la vez, 4 WebSockets por dirección, 8
  navegadores esperando, 4 KB por mensaje de un navegador; una página de otro
  sitio no puede abrir el WebSocket.
- **Revocar**: *Revocar* en la tarjeta de la pantalla quita la clave de la
  configuración y le dice al navegador que la olvide; vuelve a mostrar un
  código. *Olvidar el emparejamiento* en el menú de la página hace lo mismo
  desde la tableta.

De qué no protege:

- La página se sirve por HTTP sin cifrar: quien pueda manipular el tráfico de
  tu red local podría servirle a la tableta una página modificada. El modo
  cable, o una red de confianza, lo evita.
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
  emparejarla.

Los mensajes están en
[packages/core/src/browser/protocol.ts](../../packages/core/src/browser/protocol.ts):
los del protocolo de pantallas remotas ([remote-screen.md](../remote-screen.md))
sobre un WebSocket, con el navegador conectando y hablando primero. El visor
recibe los fotogramas por partes, cada una mostrada en su momento según un
reloj compartido con Kiosko
([Frames in parts](../remote-screen.md#frames-in-parts)): a la tableta solo le
llega lo que cambia (un reloj que avanza son unos pocos KB, no la imagen
entera), y al recargar vuelve a ver la imagen al instante.
