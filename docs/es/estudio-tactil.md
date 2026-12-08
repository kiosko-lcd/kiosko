# Pantallas táctiles en Kiosko: estudio y diseño (primera iteración: un toque)

Fecha: 2026-12-01. Amplía el punto 59 del [plan](plan.md#pendiente)
(«Entrada desde el dispositivo» de las pantallas ESP32), el 60 (cualquier
navegador como pantalla) y el 68 (plugins que aportan tipos de pantalla).
Era un estudio; las fases T0 y T1 (§8) están hechas desde el 2026-12-02 con
las decisiones de §9, y la T2 (widgets que responden) desde el 2026-12-03.

**Objetivo:** que una pantalla táctil le diga a Kiosko «me han tocado aquí» y
que Kiosko haga algo útil con ello: descartar una alerta, despertar la
pantalla, pasar de página, enseñar el siguiente widget de una pila o dejar que
el widget tocado responda. Solo el **toque simple** (un clic): nada de doble
toque, pulsación larga ni gestos en esta iteración, pero con el modelo
preparado para añadirlos sin romper nada. Los plugins y los Kiosko de hoy
tienen que seguir funcionando igual.

**Cómo se hizo:** lectura en `main` (05671b1) del SDK
(`packages/sdk/src/plugin.ts`, `device.ts`, `capabilities.ts`), del núcleo
(`runtime.ts`, `screen-runner.ts`, `compositor.ts`, `devices.ts`, los hilos
de `threads/` y el aislamiento de `isolation/`), del controlador de pantallas
remotas y de su firmware (`firmware/esp32-screen/main/session.c`,
`ks_proto.h`, `docs/remote-screen.md`), del visor del navegador
(`packages/web/src/viewer/viewer.ts`, `core/src/browser/`) y de la API del
servidor (`packages/server/src/server.ts`). El hardware se buscó en las
páginas de los fabricantes, el registro de componentes de ESP-IDF, MDN y
caniuse; cada dato lleva su fuente en §11 y lo que no se pudo comprobar está
en §10. Ningún dispositivo se ha probado todavía.

---

## 0. Resumen

1. **El navegador es la vía más barata y más amplia.** El visor de pantallas
   por la red (punto 60) ya corre en cualquier tableta o móvil y ya escucha
   los toques para sí (pantalla completa, menú con pulsación larga). Mandar
   el toque a Kiosko es un mensaje más en una sesión que ya está cifrada y
   autenticada. Con eso valen un Android 5 o más con Chrome al día, una
   Fire, un iPad con iOS 14 o más, una Raspberry Pi con su pantalla táctil
   en modo quiosco y cualquier monitor táctil USB conectado al propio PC. No
   hace falta leer `evdev` ni HID desde Node. El mínimo lo pone el visor
   (Chrome 80, Safari 14), no el táctil.
2. **Para hardware dedicado, una ESP32 con táctil y el firmware propio.** El
   protocolo de las pantallas remotas ya numera los fotogramas y los dos
   lados ignoran los mensajes que no conocen: un mensaje nuevo `INPUT`
   (0x1E, pantalla → Kiosko) no rompe ni a un Kiosko viejo ni a un firmware
   viejo. La primera placa propuesta es la Waveshare ESP32-C6-Touch-LCD-1.47
   (~15 $): el mismo chip y el mismo tamaño que la de hoy, con táctil
   capacitivo. Lista corta en §2.4.
3. **El dispositivo detecta el toque; Kiosko decide qué hace.** La pantalla
   manda `{k:"tap", x, y, n}`: dónde, en píxeles del fotograma que mostraba,
   y qué fotograma era. Kiosko localiza la tesela **en ese fotograma** (no en
   el actual: la página pudo cambiar mientras viajaba el toque). El toque no
   es de «toda la pantalla»: se distingue la tesela tocada y, dentro de ella,
   el punto exacto, así que un widget puede tener varias zonas o botones
   (§3.4). Y si lo que había bajo el dedo cambió solo justo antes de tocar
   (la pila turnó, salió una alerta), el toque no actúa sobre lo nuevo:
   recupera lo anterior (§3.5).
4. **Qué hace un toque, por orden** (§3.1): si hay alerta, descartarla; si la
   pantalla duerme, despertarla; si pasa un interludio, cortarlo; si el
   widget tocado sabe responder, él; si no, el siguiente widget de la pila;
   si no, la página siguiente.
5. **Lo que hace un toque se deshace solo.** La página o el widget elegidos
   a mano y la «vista» de un widget vuelven a lo normal tras un rato sin
   tocar (60 s por defecto). Un panel siempre encendido no puede quedarse
   «atascado» donde lo dejó alguien.
6. **Retrocompatible por construcción.** Todo es opcional: los plugins de hoy
   no cambian y ya responden al toque con el comportamiento por defecto
   (pila y página). Un plugin que use `tap` en un Kiosko viejo solo pierde la
   interactividad. La capacidad nueva se llama `touch` (punto 65).
7. **SDK de widgets:** un gancho `tap(ctx)` que devuelve una **vista** nueva
   (estado pequeño, en JSON, que `render` recibe como `ctx.view`), pide
   `refresh` o deja pasar el toque (`pass`). Un widget cuyo toque actúa
   fuera del panel (encender una luz) lo declara con `tapActs`.
8. **SDK de dispositivos:** `capabilities.input` y `ctx.input(e)` para que un
   plugin que trae una pantalla (punto 68) traiga también su táctil.
9. **Seguridad:** solo las pantallas emparejadas pueden tocar; por defecto
   una pantalla táctil solo **navega** (páginas, pilas, vistas, alertas) y
   los widgets que actúan necesitan que el dueño lo permita en esa pantalla.
10. **Se puede empezar sin hardware.** Un clic en la imagen en vivo de la
    pantalla en el editor manda el mismo toque (`POST
    /api/screens/<id>/tap`): sirve para desarrollar plugins y para probar
    toda la lógica antes de comprar nada. Plan en cinco fases en §8.

---

## 1. Qué hay ya en Kiosko

Casi todo lo que hace falta existe; falta el camino de vuelta.

| Pieza | Dónde | Qué aporta al táctil |
|---|---|---|
| Visor del navegador | `packages/web/src/viewer/viewer.ts` | Ya escucha `pointerdown`/`pointerup`: el toque pone pantalla completa y mantiene encendida; la pulsación de 700 ms abre su menú; el botón de la esquina, también. Pinta el fotograma centrado y escalado («contain») en un `<canvas>`. |
| Protocolo del visor | `core/src/browser/protocol.ts`, `hub.ts` | Sesión sellada (ChaCha20-Poly1305) tras el emparejamiento; el visor ya manda `STATE`, `ACK`, `PING`. El hub pasa a su *sink* los tipos que no maneja. Mensajes del visor ≤ 4 KB. |
| Protocolo de las ESP32 | `docs/remote-screen.md`, `remote/link.ts`, `session.c` | `FRAME` lleva número; `ACK {n}` lo devuelve. Kiosko ignora lo que no conoce («PONG and the rest: being alive is enough», `remote/device.ts`) y el firmware también (`default: ESP_LOGW("unknown message")`, `session.c`). `SET` solo lee las claves que conoce (`on_set`). |
| Botones del jugador | `PadEvent`, `runtime.press`, `POST /api/screens/<id>/input`, `ToThread {t:'press'}` | Un ejemplo completo de entrada que ya cruza la API, el runtime y el hilo de la pantalla. El táctil sigue el mismo camino. |
| Fijar página | `runtime.pin`, `POST /api/screens/<id>/pin`, Home Assistant | Cambiar de página a mano ya existe. |
| Alertas | `runtime.ackAlert`, `snoozeAlert`, `dismissible` | Descartar desde fuera ya existe, con su regla (`notDismissible` → 409). |
| Pilas | `layout/stack.ts`, `compose({ forceShown })` | El compositor ya sabe forzar qué widget enseña una tesela (lo usa la vista previa del editor). |
| Teselas del fotograma | `FrameInfo.tiles[].rect`, `tileBoxes()` | Cada fotograma sabe qué tesela ocupa qué rectángulo y qué widget enseña: es el «qué hay bajo el dedo». `tileBoxes` da la caja y el zoom del widget. |
| Dormir y brillo | `sleepWhenIdle`, `device.night`, `setDim` | Despertar con un toque encaja aquí. |
| Refrescar | `runtime.refreshWidget(instanceId)` | Lo que pide `refresh`. |
| Capacidades | `CAPABILITY_SINCE`, `hasCapability`, `requires` | Donde se anuncia `touch`. |
| Dispositivos de plugins | `DeviceDefinition`, `DeviceContext`, `DeviceCapabilities` | Donde se añade la entrada de un dispositivo de terceros. |
| Hilos y aislamiento | `threads/protocol.ts` (`ToThread`), `isolation/protocol.ts` (`Calls`, `hooks`) | Un widget puede vivir en el hilo de su pantalla o en otro proceso: su `tap` se llama allí, con un mensaje nuevo en cada protocolo. |
| Tamaño físico | `screen.diagonalIn` | Permite saber cuántos milímetros mide una tesela y avisar si es demasiado pequeña para un dedo. |

Lo que **no** hay: ningún camino de la pantalla a Kiosko que no sea de
control (ACK, STATE, PING), ni noción de «estado de vista» de un widget,
ni un sitio donde guardar «esta tesela enseña X hasta T por un toque».

---

## 2. Hardware: qué pantallas táctiles baratas sirven

Precios de las tiendas y fichas a 2026-12-01, en la moneda en que aparecen;
los de segunda mano y AliExpress varían mucho (§10).

### 2.1 Tres caminos, y solo dos necesitan código

1. **Un navegador** (el visor del punto 60). Cubre:
   - móviles y tabletas Android viejos;
   - tabletas Fire;
   - iPad antiguos;
   - una Raspberry Pi con pantalla táctil y Chromium en modo quiosco (el
     táctil llega por evdev y libinput, y Chromium lo convierte en eventos de
     puntero);
   - **cualquier monitor táctil USB conectado al PC de Kiosko**: se abre el
     visor en ese monitor a pantalla completa.

   El toque llega como evento de puntero o `click`, en el mismo código para
   todos. Por eso **Kiosko no necesita leer `evdev` ni HID**: hacerlo
   obligaría a aislar el dispositivo del escritorio (`LIBINPUT_IGNORE_DEVICE`),
   a pedir reglas udev y a pelearse con Windows y macOS, que no dejan abrir
   un ratón o un teclado HID desde una aplicación.
2. **Una ESP32 con pantalla táctil y el firmware propio** (punto 59). Es la
   pantalla dedicada más barata (de 5 a 35 $), arranca sola y no tiene
   batería que se hinche. El toque viaja por la sesión cifrada que ya existe
   (§4.6).
3. **Una pantalla de un plugin** (punto 68), para hardware con su propio
   protocolo: `ctx.input` (§4.4).

Paneles USB de sensores: **no se ha encontrado ningún Thermalright, Turing
Smart Screen ni WeAct con táctil**. La Corsair Xeneon Edge (14,5″, táctil
capacitivo de 5 puntos, 249,99 $) sí lo tiene, pero es un monitor HDMI con
táctil USB: cae en el camino 1.

### 2.2 El navegador: qué aparato viejo sirve

El límite real no lo ponen los eventos de puntero, que existen desde Chrome
55 y Safari 13, sino el propio visor. Se compila para **Chrome 80, Firefox 78
y Safari 14** (`packages/web/build.mjs`), porque su cifrado va en JavaScript
puro con `BigInt`: sobre `http://` no hay `crypto.subtle`. El `click` sirve de
respaldo en cualquier navegador.

| Aparato | ¿Sirve? | Notas |
|---|---|---|
| Android 5–9 con Chrome actualizado | Sí | Última versión de Chrome: M95 en Android 5, M106 en 6, 119 en 7 y 138 en 8 y 9. La WebView se actualiza por Play desde Android 5. |
| Android 4.4 | Solo con la app Chrome (M81) | La WebView de fábrica y el navegador de serie se quedan cortos; Fully Kiosk 1.44.1 usa la WebView del sistema. Descartar. |
| Fully Kiosk Browser | Android 6 o más (Android 5: la 1.59.2, ya sin actualizaciones) | Mantiene la pantalla encendida y arranca solo, sin depender del vídeo mudo del visor. |
| Fire HD (Fire OS 7 = Android 9, Fire OS 8 = Android 11) | Sí | Silk se basa en Chromium. La Fire HD 8 de 2024 ha estado a 79,99 $ en oferta. |
| iPad Air 2, mini 4, 5.ª generación o posterior | Sí | Llegan a iOS 15 o más (Safari ≥ 14). Pantalla completa solo «parcial» en iOS. |
| iPad 4, mini 2 y 3 (iOS 12) | No | Safari 12: el visor no carga. |
| Raspberry Pi 3, 4 o 5 con Touch Display 2 (40 $ la de 5″, 60 $ la de 7″, DSI, 5 dedos) | Sí | La guía oficial de modo quiosco pide Pi 3 o más con 1 GB. La Pi 4 de 1 GB cuesta 35 $ y la Pi 5 de 1 GB, 45 $. |
| Pi Zero 2 W (15 $) con pantalla HDMI y táctil USB | Justo | 512 MB, por debajo del mínimo de la guía; no tiene DSI. |
| Pantalla HDMI + táctil USB (Waveshare 7″ C, 1024×600, 43,99 $) | Sí | Sin drivers: vale para una Pi o junto al PC. |
| Monitor portátil táctil de 15,6″ (120–170 $) | Sí | Un solo cable USB-C para imagen, táctil y alimentación en algunos (Arzopa A1T). |
| Sonoff NSPanel Pro (Android 8.1, 480×480, 90–120 $) | Con trabajo | Fully se instala por ADB. |

A tener en cuenta:

- **Baterías hinchadas.** Una tableta enchufada día y noche acaba con la
  batería hinchada, un riesgo de incendio. Lo habitual en las comunidades de
  domótica es cortar la carga con un enchufe inteligente; algunas tabletas
  traen un límite de carga. La guía del visor debería decirlo.
- **Pantallas AMOLED.** Un mosaico fijo las quema. El desplazamiento
  antiquemado (`pixelShift`) ayuda, pero mejor una LCD.
- **Encendida sin Wake Lock.** Sobre `http://` no hay Wake Lock; el visor ya
  usa un vídeo mudo (punto 60). Fully Kiosk lo resuelve mejor.

### 2.3 ESP32 con táctil

Lo que decide si una placa vale para Kiosko:

- **Controlador táctil con driver.** El registro de componentes de ESP-IDF
  tiene `esp_lcd_touch` para GT911, CST816S, FT5x06, XPT2046, CST820, CST328
  y FT6336U, entre otros; los de la C6 táctil (AXS5106L) y de su pantalla
  (JD9853) son de la comunidad. El firmware solo pide «dame un punto
  cuando hay un dedo», así que cualquiera de ellos sirve.
- **Capacitivo o resistivo.** Capacitivo (GT911, CST8xx, FT6336U): da
  píxeles, sin calibrar. Resistivo (XPT2046): hay que apretar, calibrar y
  filtrar el ruido. Para un toque basta, pero es el caso difícil.
- **Bus de la pantalla y PSRAM.**
  - En SPI o QSPI, el firmware escribe el JPEG decodificado por franjas,
    como hoy.
  - En RGB paralelo (las de 4,3–7″ a 800×480), el búfer de imagen vive en
    PSRAM, y la imagen tiembla si la PSRAM está ocupada (escrituras en
    flash, NVS, la OTA).
  - Decodificar JPEG en una S3 sin ayuda: unos 60 fps a 320×240, 32–36 a
    480×320 y 15–17 a 800×480. La ESP32-P4 trae decodificador por hardware.
- **Mismo chip que hoy o no.** El firmware compila hoy para la C6. Cada chip
  nuevo (ESP32 clásico, S3, P4) es otro objetivo de compilación y un binario
  más en cada release; cada placa nueva, otra cabecera en `boards/`.

| Placa | Precio | Pantalla | Táctil | Chip / bus / PSRAM | Para Kiosko |
|---|---|---|---|---|---|
| **Waveshare ESP32-C6-Touch-LCD-1.47** | 15–16 $ | 1,47″ 172×320 (JD9853) | AXS5106L, capacitivo, I2C | C6 (el de hoy) / SPI / sin PSRAM | El mismo chip y el mismo tamaño que la placa actual: solo cambian la pantalla, el táctil y los pines. |
| CYD ESP32-2432S028R | 8–15 $ | 2,8″ 320×240 (ILI9341; ST7789 en la Rv3) | XPT2046, **resistivo** | ESP32 clásico / SPI / sin PSRAM | El caso difícil: calibrar. Ya está en el punto 59 como siguiente placa. |
| CYD capacitivas (2432S032C, 3248S035C, Guition JC2432W328C) | 5–15 $ | 2,8–3,5″ | GT911 o CST820 | ESP32 clásico / SPI / sin PSRAM | Baratas, pero cambian de pines entre lotes y modelos. |
| **Guition JC3248W535** | 11–18 $ | 3,5″ 320×480 (AXS15231B) | Integrado en la pantalla | S3 / QSPI / 8 MB | Solo refresca la pantalla entera, que es lo que hace Kiosko. El componente oficial incluye el táctil. |
| Guition JC4827W543C | 10–28 $ | 4,3″ 480×272 (NV3041A) | GT911 | S3 / QSPI / 8 MB | Solo 4 MB de flash: caben las dos particiones de OTA de 1,5 MB de hoy y poco más. |
| Waveshare ESP32-S3-Touch-LCD 1.28 / 1.69 / 2.8 | 20–26 $ | 240×240 redonda / 240×280 / 240×320 | CST816S / CST816T / CST3530 | S3 / SPI / 2–8 MB | La redonda pide recortar el mosaico (punto 59). |
| LilyGO T-Display-S3 Touch | 25–40 $ | 1,9″ 170×320 | CST816 | S3 / paralelo 8 bits / 8 MB | Ya está en el punto 59. |
| M5Stack Core2 / CoreS3 | ~59 $ | 2″ 320×240 | FT6336U | ESP32 / S3, 8 MB | Con caja y batería; caras por píxel. |
| Sunton 8048S043C/070C, Waveshare S3 4.3″/7″, CrowPanel 5″/7″ | 21–43 $ | 4,3–7″ 800×480 | GT911 | S3 / RGB / 8 MB | Grandes y baratas, ~15 fps de JPEG y temblor con la PSRAM ocupada. |
| ESP32-P4 4,3″ (Waveshare, Guition JC4880P433) | 32–34 $ | 480×800 MIPI-DSI | GT911 | P4 (JPEG por hardware) + C6 para el Wi-Fi | La más rápida decodificando; el Wi-Fi va por otro chip (`esp_hosted`). |
| M5PaperS3 | 59 $ (fin de vida) | 4,7″ tinta, 960×540, 16 grises | GT911 | S3 / 8 MB | Tinta táctil: une este estudio con el punto 62. |

Descartadas: el NSPanel con ESP32 (su pantalla es una Nextion con
microcontrolador propio por UART: no recibe imágenes), el Inkplate 6PLUS
(retirado) y el Inkplate 6 MOTION (sin táctil). Los lectores de tinta
(Kindle, Kobo) quedan como posibilidad para un estudio aparte (§2.5).

### 2.4 Lista corta para el estudio

1. **Waveshare ESP32-C6-Touch-LCD-1.47 (~15 $).** El mismo chip que el
   firmware de hoy: solo cambian el driver de pantalla (JD9853), el táctil
   (AXS5106L) y los pines. Prueba el `INPUT` de punta a punta con la sesión
   cifrada sin portar el firmware a otro chip. Es pequeña: sirve para
   «página siguiente» y alertas, no para botones (§6.4).
2. **Un Android que ya haya en casa (5 o más), o una Fire HD 8 en oferta
   (~80 $), con Fully Kiosk.** Sin firmware: valida el visor, las
   coordenadas con el «contain», la marca local y el arranque y la pantalla
   encendida de una tableta de verdad. Es lo que más usuarios tendrán.
3. **Guition JC3248W535 (11–18 $).** 3,5″ capacitiva con S3 y PSRAM,
   refresco de pantalla entera: la primera ESP32 donde caben botones de
   verdad, y abre el firmware al S3.
4. **CYD ESP32-2432S028R (8–15 $).** El peor caso (resistiva, ESP32 clásico,
   sin PSRAM): valida la calibración. Ya estaba en el punto 59.
5. *Opcional*: **Waveshare 7″ HDMI LCD (C) (44 $)**, para probar el camino
   del monitor táctil en el PC y en una Pi con el mismo aparato.

Para la fase T1 bastan la 2 y un ratón; para la T3, la 1 y después la 3.

### 2.5 Lectores de tinta (Kindle, Kobo): posibles, para un estudio aparte

**Sin prioridad en esta iteración**: no entran en las fases T0–T4 ni en la
lista corta. Se apuntan porque mucha gente tiene un Kindle viejo en un cajón,
y la tinta es buena para un panel que cambia poco (agenda, tiempo, resumen):
sin brillo, legible con luz de día y casi sin consumo. Merecen un estudio
propio de opciones antes de decidir nada.

Lo que se sabe a 2026-12-01:

- **Táctil:** lo tienen el Kindle Touch, todos los Paperwhite, Voyage, Oasis
  y los Kindle básicos desde 2014; el Kindle 4 «NT» solo tiene botones.
- **Sin jailbreak, como navegador.** Desde el firmware 5.16.4 (octubre de
  2023) el Kindle trae un navegador basado en Chromium. No consta su versión
  ni si tiene WebSocket, que el visor necesita (§2.2). Aunque cargara, se
  duerme a los pocos minutos y cada fotograma sería un refresco completo con
  parpadeo. Se puede probar en cinco minutos con uno a mano, pero no es un
  camino en el que confiar.
- **Con jailbreak, como pantalla que pide su imagen.** Es lo que hacen
  proyectos como kindle-dash y la guía de TRMNL para Kindle: el Kindle
  despierta, descarga un PNG en grises, lo pinta (`eips` o FBInk) y vuelve a
  dormir.
  - Hay jailbreak para casi todos los firmwares: Véra (agosto de 2026, hasta
    5.19.6), Nosebleed, WinterBreak y AdBreak para otros rangos; no para los
    Kindle Scribe de 3.ª generación.
  - Para Kobo existe un cliente equivalente (trmnl-kobo), sin jailbreak.
- **Encaje en Kiosko:** el SDK ya tiene lo necesario para la imagen. Un
  dispositivo de plugin con `mode: "pull"`, `wakeAt` y `paintNow`, más la
  reducción a grises con tramado y el tema de tinta (`device.ts`, punto 68).
  O, más amplio, el endpoint compatible con TRMNL del punto 62: con los
  clientes que ya mantienen otros (el de TRMNL para Kindle, su plugin de
  KOReader, trmnl-kobo) valdrían Kindle, Kobo y TRMNL a la vez.
- **El táctil es lo difícil:**
  - dormido no siente el dedo: para tocarlo tiene que estar despierto y
    enchufado;
  - los clientes de TRMNL no mandan toques: haría falta uno propio. El
    candidato más claro es un plugin de KOReader, que ya resuelve el refresco
    de la tinta y el táctil en Kindle, Kobo y otros lectores, y que mandaría
    los toques a `ctx.input` (§4.4);
  - un cambio tarda 1–2 s en verse: vale para «página siguiente» o «ver la
    semana», no para botones rápidos, y la marca local (§3.7) es aquí
    imprescindible.
- **Riesgos:** el jailbreak depende de fallos que Amazon cierra; cada
  actualización puede romperlo, y hay que desactivarlas. Cada modelo tiene
  su resolución y sus límites (el Kindle 4 no tiene `rtcwake`).

Lo que tendría que responder ese estudio:

1. Qué camino: el navegador (probarlo), el endpoint compatible con TRMNL,
   un cliente propio (KOReader) o una combinación.
2. Qué modelos y qué lectores además del Kindle (Kobo, PocketBook,
   reMarkable).
3. Batería o enchufe: dormir entre imágenes o estar despierto para el
   táctil.
4. Cómo se instala sin ser desarrollador, y si Kiosko debe guiar un
   jailbreak o solo enlazar a quien lo mantiene.
5. Cómo encaja con el modo de pintar para tinta del punto 62.

---

## 3. Qué hace un toque

### 3.1 Orden de decisión

Un toque en la pantalla `S`, en el punto `(x, y)` del fotograma `n`:

1. **Filtro.** `S` no acepta toques (`touch.mode: "off"`, o el dispositivo
   no tiene táctil), está apagada a propósito (`setOff`, desde Home
   Assistant o la API), o el toque llega demasiado pronto tras otro (§3.2):
   se ignora. Una pantalla apagada a propósito no se enciende con el dedo:
   apagarla fue una decisión.
2. **Alerta a pantalla completa.** Si `S` enseña una alerta y es
   `dismissible`, el toque la descarta (lo mismo que el botón del editor:
   `ackAlert`). Una `critical` pide un segundo toque en 3 s: el primero
   pinta «Toca otra vez para descartar» sobre la alerta. Así no la quita un
   gato ni un trapo. Una alerta no descartable no hace nada.
3. **Despertar.** Si `S` está en negro por `sleepWhenIdle`, o con el brillo
   de noche, el toque la despierta: enseña la página `wakeMs` (30 s por
   defecto) y con el brillo normal. Este toque no hace nada más: nadie sabe
   qué está tocando en una pantalla negra.
4. **Interludio.** Si pasa un interludio (que no se está jugando desde la
   página Jugar), el toque lo corta y vuelve a la página.
5. **Tesela.** Se busca la tesela bajo el dedo en el fotograma `n` (§3.3) y
   el widget que enseñaba. Si el dedo cae en el título o el margen de la
   tarjeta (dentro de la tesela, fuera de la caja del widget), no se llama a
   su `tap`: va directo al paso 5.2 (§3.4).
   1. Si el widget tiene `tap` y la pantalla se lo permite (§6.2), se le
      llama (§4.2). Si devuelve `pass`, sigue al paso 5.2.
   2. Si la tesela tiene más de un widget visible, enseña el siguiente y se
      queda en él `holdMs`.
   3. Si no, sigue al paso 6.
6. **Página.** Pasa a la página siguiente de las que están en rotación (con
   la de contexto, si la hay) y se queda en ella `holdMs`. Con una sola
   página, nada.

En los pasos 2, 5 y 6, si lo que hay bajo el dedo cambió solo hace menos de
`settleMs` (0,7 s), manda §3.5: el toque no actúa sobre lo nuevo.

Tras cualquier toque atendido (pasos 2–6), la rotación de páginas de `S` se
detiene `holdMs` (60 s por defecto): alguien está mirando. Si la página
estaba fijada (`pinnedPage` o Home Assistant), el toque puede moverse a otra,
pero a los `holdMs` se vuelve a la fijada.

### 3.2 Qué es un toque

Lo detecta el dispositivo, que es quien ve el dedo:

- **Toque** = apoyar y levantar en menos de 500 ms (en el navegador, menos
  de los 700 ms que abren su menú) sin moverse más de ~3 % del lado corto
  de la pantalla (y al menos 12 px). Se manda al levantar, con el punto
  donde se **apoyó** (más fiable, sobre todo en resistivas), el fotograma
  que había al apoyarlo y cuánto hace de eso (§3.5).
- Lo que no es un toque (arrastrar, mantener) no se manda en esta
  iteración.
- **Antirrebote en Kiosko:** se descarta un toque a menos de 150 ms del
  anterior en la misma pantalla, y como mucho 4 toques por segundo. Mientras
  el `tap` de un widget está en curso, los toques sobre esa misma tesela se
  descartan: un dedo nervioso no enciende y apaga la luz dos veces.
- El ratón cuenta como dedo: un navegador de escritorio como pantalla
  (o el editor, §4.9) hace clic y llega un toque.

### 3.3 Coordenadas: del cristal a la tesela

- El dispositivo manda `x, y` en **píxeles del fotograma que estaba
  enseñando** (el `DeviceFrame` tal como lo recibió: su `width × height`) y
  el número `n` de ese fotograma: el que había al **apoyar** el dedo.
  - Una pantalla que gira la imagen ella misma (`rotates`, las ESP32) deshace
    su giro antes de mandar: conoce su rotación.
  - El visor del navegador deshace su escalado y su centrado; un toque en
    las bandas negras se descarta.
  - Un táctil cuyo controlador da otro sistema de coordenadas (resistivo,
    ejes cambiados) se calibra en el dispositivo (§2.3), nunca en Kiosko.
- Kiosko deshace lo suyo: el giro que aplicó para el panel (cuando el panel
  no gira solo) y el desplazamiento antiquemado (`pixelShift`, 2 px: se
  resta el que llevaba ese fotograma).
- Con el punto en coordenadas de la página, busca la tesela en
  `FrameInfo.tiles` **del fotograma `n`**: Kiosko guarda las teselas de los
  últimos fotogramas enviados a cada pantalla (unos 2 s). Si `n` ya no está
  (toque muy tardío), el toque se descarta: mejor no hacer nada que hacer
  algo que la persona no vio.
- Dentro de la tesela, `tileBoxes()` da la caja del widget y su zoom. El
  widget recibe el punto en las mismas coordenadas en que pinta (`ctx.box`),
  y también como fracción de su caja (§4.2).

### 3.4 Pantalla, tesela o parte de la tesela

El toque no llega «a la pantalla» sin más: llega con su punto, y cada nivel
se queda con lo suyo.

| Nivel | Quién decide | Qué hace | Ejemplo |
|---|---|---|---|
| Pantalla | Kiosko (§3.1, pasos 1–4 y 6) | Descartar la alerta, despertar, cortar el interludio, pasar de página | Una alerta se descarta toques donde toques. |
| Tesela | Kiosko (paso 5.2) | El siguiente widget de **esa** pila; las demás teselas siguen igual | Una pila tiempo / agenda / noticias en una esquina. |
| Parte de la tesela | El widget (`tap`, paso 5.1) | Lo que quiera, según el punto | Dos botones, tres días, una fila de una lista. |

**Dentro de la tesela, el widget ve el punto exacto**, de dos formas
(§4.1):

- `ctx.event.x`, `ctx.event.y`: en las mismas coordenadas en que pinta
  (las de `ctx.box`), con su zoom ya deshecho;
- `ctx.event.fx`, `ctx.event.fy`: la fracción de su caja, de 0 a 1.

Así puede repartir su caja en zonas como quiera. La forma recomendada es
**una sola función de maquetación** para `render` y para `tap`: lo que se
dibuja y lo que se toca no pueden separarse.

Dos botones en una tesela (una luz de Home Assistant):

```ts
const layout = (box: Box) => {
  const gap = box.w * 0.1, w = (box.w - gap) / 2;
  return { on: { ...box, w }, off: { ...box, x: box.x + w + gap, w } };
};
const inside = (r: Box, e: { x: number; y: number }) =>
  e.x >= r.x && e.x < r.x + r.w && e.y >= r.y && e.y < r.y + r.h;

defineWidget({
  id: 'light',
  tapActs: true,
  render(g, ctx) {
    const l = layout(ctx.box);
    drawButton(g, l.on, ctx.t({ en: 'On', es: 'Encender' }), ctx.data?.on === true);
    drawButton(g, l.off, ctx.t({ en: 'Off', es: 'Apagar' }), ctx.data?.on === false);
  },
  async tap(ctx) {
    const l = layout(ctx.box);
    if (inside(l.on, ctx.event)) await turn(ctx.options, 'on', ctx.signal);
    else if (inside(l.off, ctx.event)) await turn(ctx.options, 'off', ctx.signal);
    else return { pass: true }; // between the buttons: what the tile does
    return { refresh: true };
  },
});
```

Tres días de previsión, con fracciones:

```ts
tap: ({ event, view }) => {
  const day = Math.min(2, Math.floor(event.fx * 3));
  return { view: view === day ? null : day }; // the same day again: back to the summary
},
```

Una fila de una lista (noticias, agentes): `Math.floor((event.y - box.y) /
rowHeight)` con el mismo `rowHeight` que usa `render`, y la fila elegida como
vista.

Reglas que lo hacen previsible:

- **Fuera de la caja del widget no es del widget.** El título y el margen de
  la tarjeta son de Kiosko: un toque ahí es «la tesela» (siguiente widget de
  la pila). Así toda tarjeta tiene una zona que hace lo mismo en todas, aunque
  el widget llene su caja de botones, y `fx`, `fy` están siempre entre 0 y 1.
  En una tesela sin marco (`chrome: "bare"`) no hay título ni margen: toda la
  tesela es del widget.
- **`pass` devuelve el resto a la tesela.** Un widget puede responder solo en
  sus botones y dejar que el espacio entre ellos haga lo de la tesela.
- **Un widget sin `tap` es una sola zona**: la tesela entera (paso 5.2; sin
  pila, la página siguiente).

Hasta dónde se puede afinar no lo pone la interfaz sino el dedo: unos 9 mm
por zona (§6.4). En una pantalla de 1,47″ eso son unas 2 × 3 zonas en toda
la pantalla; desde 2,8″ caben botones dentro de una tesela. En una resistiva
mal calibrada, unos milímetros más. Con `screen.diagonalIn`, el editor puede
avisar cuando una zona queda por debajo, y `checkPlugin` (§4.10) puede tocar
cada zona en las medidas mínima y preferida del widget.

### 3.5 Si lo tocado acaba de cambiar

El número de fotograma (§3.3) arregla lo que tarda el toque en llegar a
Kiosko, pero no lo que tarda la persona. Decide tocar viendo A, el dedo va de
camino, y la tesela cambia sola a B unos cientos de milisegundos antes de
apoyarlo. En el cristal ya está B, y el toque caería en algo que no ha visto.

Pasa más de lo que parece:

- **Pilas.** Todas las pilas de una pantalla turnan a la vez, contra el reloj
  de pared, cada `rotateMs` (30 s por defecto). Si el margen peligroso es de
  ~0,7 s, un toque cualquiera en una tesela con pila cae en él ~2 % de las
  veces (0,7 / 30).
- **Páginas.** Cambian cada 10 min por defecto (~0,1 %), y las de contexto,
  cuando cambia su condición.
- **Alertas.** Lo peor: una alerta que sale justo cuando alguien iba a tocar
  se descartaría sin leerla.

**La regla (decidida el 2026-12-01): lo que cambió solo hace menos de
`settleMs` (0,7 s por defecto) antes de apoyar el dedo no se toca; se
recupera lo de antes.**

| Qué cambió solo en esa ventana | Qué hace el toque |
|---|---|
| Salió una alerta | Nada: no se descarta lo que no se ha leído. El toque siguiente ya sí. |
| Se fue una alerta, acabó un interludio o la pantalla despertó sola | Nada sobre lo que quedó a la vista. |
| La página pasó a otra (rotación, contexto) | Vuelve a la anterior y se queda `holdMs`: «espera, lo estaba mirando». |
| La pila de la tesela tocada turnó | Esa tesela vuelve al widget anterior y se queda `holdMs`; no se llama a ningún `tap`. |
| Los datos o la vista del widget tocado (una fila nueva arriba, el estado de una luz) | Lo decide el widget, salvo si actúa (abajo). |

«Solo» quiere decir sin que nadie tocara. Lo que cambió por un toque
anterior de la persona (la vista que eligió, la página a la que pasó) no
cuenta: lo ha visto cambiar y quiere seguir, como al pasar los días de la
previsión toque a toque.

**Dentro de un widget**, Kiosko no puede saber si un cambio de datos movió
sus zonas: un vatímetro cambia cada segundo y sus botones siguen en su sitio;
una lista que se reordena, no. Por eso:

- `tap` recibe los datos y la vista **con que se pintó el fotograma
  tocado**, no los últimos: la fila que vio es la fila que toca.
- `ctx.event.changedMs` dice cuánto llevaban esos datos y esa vista en el
  cristal al apoyar el dedo. Un widget de lista puede no hacer nada si es
  poco.
- **Los que actúan (`tapActs`) no lo deciden ellos:** si `changedMs` es
  menor que `settleMs`, Kiosko no llama a su `tap`. Encender una luz que
  alguien acaba de apagar no era lo que nadie quería. El toque siguiente ya
  vale.
- Consejo para los que actúan: **mandar la intención, no alternar.** Un
  `toggle` hace lo contrario de lo querido si el estado cambió por el camino.
  Con los datos del fotograma tocado, un botón único manda lo que se vio
  (apagar si se veía encendida), y mejor aún dos botones, encender y apagar
  (§3.4).

**Cómo sabe Kiosko cuándo se apoyó el dedo y cuándo apareció cada
fotograma**, en su propio reloj:

- El dispositivo manda `n`, el fotograma que había **al apoyar** el dedo (no
  al levantarlo), y `age`, los milisegundos desde que se apoyó hasta que
  manda el toque. El apoyo fue en «llegada − `age`», más unos milisegundos de
  red que no importan aquí.
- Cuándo apareció cada fotograma en el cristal: lo dice el `ACK` que ya
  devuelven las ESP32 y el visor después de pintarlo. En los dispositivos de
  plugins, que no tienen `ACK`, cuando terminó su `send`.
- Con eso, Kiosko va hacia atrás desde `n` hasta el primer fotograma en que
  lo que había bajo el dedo ya era como en `n` (alerta, página, widget de la
  tesela, sus datos y su vista) y mira cuánto llevaba en el cristal.

Lo que cuesta: un toque que la persona sí quería en lo nuevo (lo vio
cambiar y tocó en menos de 0,7 s) se pierde o vuelve atrás. Es el precio
correcto: un toque perdido se arregla tocando otra vez; una acción que no se
quería, no siempre. `touch.settleMs: 0` lo desactiva. Más adelante, mandar
también el momento de apoyar el dedo (`down`) permitiría congelar la
rotación en ese instante y evitar el problema en vez de corregirlo; queda
fuera de esta iteración, que es solo el toque.

### 3.6 Lo que hace un toque se deshace solo

Un panel siempre encendido lo mira mucha gente y lo toca poca. Por eso:

- Página o widget elegidos con un toque: duran `holdMs` (60 s) sin otro
  toque; luego, rotación normal.
- La **vista** de un widget (§4.2): dura `viewMs` del widget (60 s por
  defecto) sin otro toque en él; luego vuelve a la normal (`view`
  indefinido).
- Lo que no se deshace: descartar una alerta (es su propósito) y lo que un
  widget que actúa haga fuera del panel (encender una luz).

### 3.7 Respuesta inmediata

Entre el dedo y el fotograma nuevo pasan varios cientos de milisegundos en
una ESP32 (§2.3, §10): sin respuesta, la persona vuelve a tocar. Por eso el
dispositivo pinta **en el acto** una marca pequeña (un anillo de ~20 px que
se desvanece) donde se tocó, sin esperar a Kiosko; el fotograma siguiente la
borra. En el visor es un elemento sobre el `<canvas>`; en la ESP32, unos
píxeles escritos directamente en la pantalla. Se puede apagar
(`touch.feedback: false`).

Y Kiosko, al recibir un toque atendido, pinta **ya**: no espera al siguiente
latido de la pantalla (`TICK_MS`, 250 ms).

---

## 4. Interfaces

Convención: los nombres nuevos, en inglés y con el estilo del SDK; las
fechas de capacidad, con la versión que lo traiga (0.2.22 si va en la
siguiente).

### 4.1 SDK: el evento (fichero nuevo `packages/sdk/src/input.ts`)

Puro, sin Node, como `device.ts`: lo usan el editor, el visor y los plugins.

```ts
/**
 * Touch (docs/es/estudio-tactil.md). An engine that routes taps from
 * screens to widgets has the capability `touch`.
 */
export const TOUCH_CAPABILITY = 'touch' as const satisfies Capability;

/**
 * What a person did on a screen. Only `tap` for now; `press` (long),
 * `swipe` and others may come: a handler ignores kinds it doesn't know.
 */
export type InputKind = 'tap';
export const INPUT_KINDS: readonly InputKind[] = ['tap'];

/** A tap as a widget gets it (see `WidgetDefinition.tap`). */
export interface TapEvent {
  kind: 'tap';
  /**
   * Where, in the coordinates `render` paints in (those of `ctx.box`), the
   * widget's zoom undone. Always inside the box: a tap on the card's title
   * or padding goes to the tile, not to the widget.
   */
  x: number;
  y: number;
  /** The same, as fractions of the widget's box: 0 left/top … 1 right/bottom. */
  fx: number;
  fy: number;
  /** When it was touched (ms since the epoch). */
  at: number;
  /**
   * How long the widget's data and view had been on the glass when the
   * finger went down (ms). Little: what it shows had just changed (§3.5).
   */
  changedMs: number;
}

/**
 * A tap as a screen sends it to Kiosko (see `DeviceContext.input`), in
 * pixels of the frame it was showing, already undone of the device's own
 * turning, scaling or calibration.
 */
export interface DeviceInput {
  kind: 'tap';
  x: number;
  y: number;
  /** `DeviceFrame.seq` of the frame on the glass when the finger went down; missing: the latest. */
  seq?: number;
  /** Ms from the finger going down to this call; missing: 0. */
  age?: number;
}
```

`InputKind` es una unión que solo crecerá. Un plugin escrito hoy hace
`if (e.kind !== 'tap') return { pass: true }` y no se rompe cuando lleguen
otros.

### 4.2 SDK: widgets

Todo añadido y opcional en `WidgetDefinition`, `StateContext` y
`RenderContext` (`plugin.ts`):

```ts
export interface WidgetDefinition<OF, D, V = unknown> {
  // ...todo lo de hoy...

  /**
   * A tap on the widget, on a screen with touch. Return a new view (repaints
   * the tile), ask for fresh data, or pass the tap on to the tile's default
   * (the next widget of its stack, then the next page). Returning nothing
   * takes the tap and changes nothing. May be async (an action outside the
   * panel): `timeoutMs` 5 s, `ctx.signal` aborted then. Kiosko 0.2.22 and
   * later (capability `touch`); older ones ignore it.
   */
  tap?: (ctx: TapContext<Infer<OF>, D, V>) => TapResult<V> | void | Promise<TapResult<V> | void>;
  /**
   * How long a view set by a tap lasts without another tap on the widget;
   * then `ctx.view` is undefined again. Default 60 000; at most an hour.
   */
  viewMs?: number;
  /**
   * Its tap does something outside the panel (turns on a light, retries a
   * pipeline): screens only call it when their owner allows it
   * (`touch.mode: "all"`), never when what it shows changed by itself
   * less than `settleMs` before the tap (§3.5), and the store says so.
   */
  tapActs?: boolean;
}

/** `data` and `view` are those the touched frame was painted with, not the latest (§3.5). */
export interface TapContext<O, D, V> extends BaseContext, StateContext<O, D> {
  event: TapEvent;
  /** The box the widget had in the frame that was touched (as `RenderContext.box`). */
  box: Box;
  view: V | undefined;
  signal: AbortSignal;
}

export interface TapResult<V> {
  /** The widget's new view (small, JSON); null: back to the normal one. */
  view?: V | null;
  /** Fetch its data again now (as the editor's "Refresh"). */
  refresh?: boolean;
  /** Not for it: do what the tile would do without `tap`. */
  pass?: boolean;
}

// In StateContext (and so in RenderContext, visible, urgent, redraw...):
  /** What a tap chose to show (see `WidgetDefinition.tap`); undefined normally. */
  view?: unknown;

// In RenderContext:
  /** The screen takes taps: draw what can be tapped as such (a chevron, a hint). */
  touch?: boolean;
```

Decisiones:

- **La vista es estado pequeño y serializable** (JSON, ≤ 4 KB), por
  instancia de widget. Una instancia ya es de una sola pantalla (está en su
  página y su tesela), así que tocar la tableta del pasillo no cambia el
  panel del despacho. Vive en memoria: tras un reinicio se pierde, que es lo
  que haría igualmente al caducar.
- **`render` sigue siendo pura:** recibe `ctx.view` como recibe `ctx.data`.
  El widget pinta según la vista; no hay callbacks ni elementos de interfaz.
  Una «interfaz» de varios botones es un `render` que dibuja botones y un
  `tap` que mira en cuál cayó el punto, con la misma función de maquetación
  para los dos (ejemplo en §3.4).
- **La vista entra en la clave de la caché de teselas** (`compositor.ts`:
  hoy la forman opciones, datos, tamaño, tema…). Sin eso, el toque no se
  vería hasta el siguiente cambio de datos.
- **`ctx.touch`** permite pintar pistas («Toca para ver la semana», una
  flecha) solo donde se puede tocar: en un panel USB sin táctil no
  aparecen.
- **`tap` puede ser asíncrona** para que un widget actúe (llamar a Home
  Assistant); el resultado sigue siendo uno solo. Un `ctx.setView()` para
  ir enseñando progreso queda para más adelante.
- **El genérico `V` va al final y con valor por defecto:** los plugins en
  TypeScript que hoy escriben `WidgetDefinition<OF, D>` compilan igual.

Ejemplo (el tiempo: hoy ↔ la semana):

```ts
defineWidget({
  id: 'forecast',
  // ...
  viewMs: 30_000,
  tap: ({ view }) => ({ view: view === 'week' ? null : 'week' }),
  render(g, ctx) {
    if (ctx.view === 'week') return drawWeek(g, ctx);
    drawToday(g, ctx);
    if (ctx.touch) drawHint(g, ctx, ctx.t({ en: 'Tap for the week', es: 'Toca para ver la semana' }));
  },
});
```

Ejemplo (una luz de Home Assistant, que actúa):

```ts
defineWidget({
  id: 'switch',
  tapActs: true,
  async tap({ options, data, signal }) {
    // Lo que vio la persona, no 'toggle' (§3.5). network: ['user'] en sus permisos.
    await callService(options, data?.on ? 'turn_off' : 'turn_on', signal);
    return { refresh: true };
  },
  render(g, ctx) { /* encendida o apagada, según ctx.data */ },
});
```

### 4.3 SDK: interludios (fuera de esta iteración)

Los interludios jugables reciben hoy `PadEvent` (`ctx.input.on`). El táctil
encaja después con un método nuevo y opcional, `ctx.input.onTap?.(l)`, en
coordenadas del lienzo del interludio: los minijuegos del punto 40 («toca
para saltar») lo usarían. No entra ahora porque un interludio en marcha
ya se corta con un toque (§3.1, paso 4) y Doom necesita apretar y soltar.

### 4.4 SDK: dispositivos de plugins (`device.ts`)

```ts
export interface DeviceCapabilities {
  // ...todo lo de hoy...
  /**
   * What the screen sends back (see input.ts): `['tap']` for a touch
   * screen. Missing: nothing (a USB LCD). Kiosko 0.2.22 and later; older
   * ones ignore it.
   */
  input?: readonly InputKind[];
}

export interface DeviceContext<O> extends BaseContext {
  // ...todo lo de hoy...
  /**
   * A person touched the screen (with `capabilities.input`). Optional:
   * Kiosko older than 0.2.22 doesn't have it, so call it as
   * `ctx.input?.(e)`.
   */
  input?(e: DeviceInput): void;
}
```

Así, un plugin que traiga una pantalla con táctil (una placa de otro
fabricante, un marco con su app) entrega los toques sin tocar el núcleo. Las
coordenadas son las del `DeviceFrame` que recibió, y `seq` es el suyo.

### 4.5 Núcleo

- **`Device` interno** (`core/src/devices.ts`), el que implementan `usb`,
  `remote`, `browser` y el puente de los plugins:

  ```ts
  /** It sends what people do on it (touch screens): the kinds, and how to listen. */
  readonly input?: { kinds: readonly InputKind[]; on(l: (e: DeviceInput) => void): () => void };
  ```

  `remote` y `browser` lo tienen cuando la pantalla anuncia táctil (§4.6,
  §4.7); el puente de plugins, cuando la definición declara
  `capabilities.input`.

- **Runtime:** `openDevice` se suscribe y llama a un método nuevo
  `runtime.tap(screenId, e)`, que hace los pasos 1–4 de §3.1 en el hilo
  principal (sabe de alertas, apagado, sueño e interludios) y pasa el resto
  al `ScreenRunner`. Devuelve qué hizo (`'ignored' | 'alert' | 'wake' |
  'interlude' | 'widget' | 'stack' | 'page'`, con la tesela y la instancia)
  para el registro y el editor.

- **`ScreenRunner`:**
  - guarda las teselas de los fotogramas de ~2 s por número de envío, con
    cuándo llegó cada uno al cristal (`ACK`) y los datos y la vista de cada
    widget, y con eso aplica la ventana de cambio (§3.5);
  - localiza tesela y widget, y si el punto cae en la caja del widget o en
    el título o el margen (§3.3, §3.4);
  - llama a `tap` del widget, con su tiempo límite y descartando toques
    mientras hay uno en curso en esa tesela (§3.2);
  - guarda `view` por instancia con su caducidad y la pasa a `compose`;
  - guarda «tesela → widget forzado hasta T» (el `forceShown` que el
    compositor ya entiende) y «página elegida hasta T»;
  - y pinta en el acto.

- *Hecho así en T0 (2026-12-02)*: el hilo principal hace el filtro (paso
  1) y lo que solo él puede (descartar la alerta en todas las pantallas, el
  brillo de noche); los pasos 2–6 los decide el `ScreenRunner`, porque la
  ventana de cambio de cada uno necesita saber qué enseñaba cada fotograma
  y cuándo llegó al cristal, y eso lo guarda él. Sin `widget` en el
  resultado hasta T2.

- **Hilos** (`threads/protocol.ts`): `ToThread` gana `{ t: 'tap'; e }` y
  `FromThread` gana `{ t: 'tapped'; outcome }` y `{ t: 'refresh'; instance }`
  (el refresco lo hace el hilo principal, dueño de las fuentes).

- **Aislamiento** (`isolation/protocol.ts`): `WidgetDescriptor.hooks` gana
  `tap` (un descriptor de un proceso que no lo trae cuenta como `false`) y
  `Calls` gana `tap: { args: StateArgs & { event; box; view }; result:
  TapResult }`. `StateArgs` y `PaintArgs` llevan `view`.

### 4.6 Protocolo de las pantallas remotas (ESP32)

Cambios en `docs/remote-screen.md`, `ks_proto.h` y `remote/link.ts`, sin
subir `proto` (sigue en 1):

| type | name | dir | payload |
|---|---|---|---|
| 02/13 | INFO, STATE | S→K | **nuevo campo** `"input":["tap"]` si la placa tiene táctil |
| 12 | SET | K→S | **nuevas claves** `"input":true\|false` (mandar toques o no) y `"ring":true\|false` (la marca local, §3.7) |
| 1E | **INPUT** | S→K | `{"k":"tap","x","y","n","age"}`: punto en píxeles del fotograma `n` (el que había al apoyar el dedo), ya sin el giro de la pantalla; `age`, ms desde que se apoyó |

- La pantalla **no manda toques hasta que Kiosko le pone `input: true`**. Un
  Kiosko viejo nunca lo pone: no recibe nada. (Si los recibiera, los
  ignoraría igual: §1.)
- Un firmware viejo ignora las claves nuevas de `SET` (`on_set` solo lee las
  suyas) y nunca anuncia `input`: Kiosko lo trata como pantalla sin táctil.
- `INPUT` solo viaja **sellado**, dentro de la sesión: sin emparejar, una
  pantalla no puede tocar nada. Antes de la sesión, el táctil queda para
  usos locales de la placa (§9).
- Firmware: una capa de táctil en la capa de placa (`board.h`:
  controlador, bus, pines, cambio de ejes, calibración por defecto), una
  tarea que lee por interrupción o sondeo a ~50 Hz, detecta el toque
  (§3.2) y lo encola, y la marca local. Para resistivas, calibración de 3
  puntos guardada en NVS y lanzable desde la página de estado de la placa.
- El botón BOOT puede usar el mismo mensaje más adelante
  (`{"k":"button","id":"boot"}`) para «página siguiente», como pide el
  punto 59; hoy el BOOT largo es el reinicio de fábrica y no se toca.

### 4.7 Protocolo del visor del navegador

- `BT.INPUT = 0x1E` (el mismo número), visor → Kiosko, sellado:
  `{"k":"tap","x","y","n","age"}`, como en §4.6. El hub ya pasa al *sink* los tipos que no
  maneja; el `BrowserDevice` lo convierte en `DeviceInput`.
- `STATE` del visor gana `"input":["tap"]` (todo navegador lo manda: el
  ratón cuenta). *Hecho en T1 en el `INFO`*, como `patch`: es de la
  conexión. Y Kiosko le manda `SET {input, ring}` como a las ESP32 (§4.6),
  para apagar los toques o la marca.
- En el visor (`viewer.ts`):
  - el **primer** toque sin pantalla completa sigue siendo solo para
    ponerla (no se manda);
  - con el menú abierto o en la esquina, como hoy;
  - la pulsación de 700 ms sigue abriendo el menú;
  - el resto se convierte a píxeles del fotograma (deshaciendo el «contain»
    de `redraw`) y se manda con el número del fotograma pintado;
  - y se pinta la marca local. Hace falta `touch-action: none` para que el
    navegador no lo interprete como zoom o desplazamiento.
- El visor lo sirve el propio Kiosko: visor y Kiosko van siempre a la par.
  El único desfase es una página abierta durante una actualización de
  Kiosko, que no manda toques hasta recargarse.

### 4.8 Configuración

En la pantalla (`Screen`, `config/model.ts` y `normalize.ts`), todo
opcional:

```ts
touch?: {
  /** off: taps ignored. navigate (default): pages, stacks, alerts, views. all: also widgets with `tapActs`. */
  mode?: 'off' | 'navigate' | 'all';
  /** How long a page or widget chosen by a tap stays (ms). Default 60 000. */
  holdMs?: number;
  /** A tap this soon after what it lands on changed by itself doesn't act on it (§3.5). Default 700; 0: off. */
  settleMs?: number;
  /** How long a tap wakes a sleeping or night-dimmed screen (ms). Default 30 000. */
  wakeMs?: number;
  /** dismiss (default): a tap dismisses a dismissible alert (critical: two taps). none: alerts ignore taps. */
  alerts?: 'dismiss' | 'none';
  /** The device's mark where it was touched (§3.7). Default true. */
  feedback?: boolean;
}
```

Sin `touch`, una pantalla con táctil usa los valores por defecto. Una
pantalla sin táctil lo ignora. El editor lo enseña solo en pantallas que
anuncian `input` (o virtuales, para probar), en la tarjeta de la pantalla.

### 4.9 API y editor

- `POST /api/screens/<id>/tap` con `{ x, y, frame? }` en coordenadas de la
  **página** (la imagen sin girar que ya enseña el editor), con la cabecera
  `X-Kiosko` como toda petición que cambia algo. Devuelve el resultado de
  `runtime.tap`. Solo en `127.0.0.1`, como el resto del editor.
- En el editor, la imagen en vivo de cada pantalla (`frame.jpg`) acepta
  clics cuando se activa «Tocar»: manda el toque y enseña qué hizo
  («Tiempo → vista semana»). Sirve en pantallas virtuales y con el editor de
  un sandbox (`--sandbox`): se desarrolla y se prueba un `tap` sin hardware.
- `/api/state` dice por pantalla si tiene táctil (`input`) y el último toque
  (cuándo y qué hizo), para la tarjeta.
- Home Assistant: nada nuevo de momento (ya puede fijar páginas). Un evento
  «tocada» por pantalla podría venir después.

### 4.10 Pruebas de plugins (`packages/sdk/src/testing.ts`)

- `tapWidget(def, { x, y } | { fx, fy }, { options, data, view, size })`
  devuelve el `TapResult` (resolviendo la promesa).
- `renderWidget(def, { view, touch })` pinta una vista concreta.
- `checkPlugin()`:
  - comprueba que un widget con `tap` pinta sin `view` y con la vista que
    devuelve un toque en el centro;
  - que esa vista es JSON y cabe en 4 KB;
  - que el `tap` no lanza al tocar en las esquinas y en el centro de la
    caja, en las medidas mínima y preferida;
  - y avisa si `tapActs` está sin permisos de red ni de procesos (¿qué
    actúa, entonces?).

### 4.11 Tienda y editor de plugins

- La tienda marca los widgets con `tap` («Responde al toque») y los que
  tienen `tapActs` («Actúa al tocarlo», junto a los permisos).
- Al poner un widget con `tapActs` en una pantalla táctil en modo
  `navigate`, el inspector lo dice y ofrece cambiar esa pantalla a `all`.

---

## 5. Retrocompatibilidad

| Combinación | Qué pasa |
|---|---|
| Plugin de hoy, Kiosko nuevo | Sin cambios. Sus widgets no tienen `tap`: un toque en ellos pasa al siguiente de la pila o a la página siguiente (§3.1). Su `render` no mira `ctx.view` ni `ctx.touch`. |
| Plugin con `tap`, Kiosko viejo | El campo se ignora: el widget no responde al toque y pinta su vista normal (`view` indefinido). Si el widget solo tiene sentido con táctil, `requires: ['touch']` hace que un Kiosko sin la capacidad no lo cargue y lo diga (punto 65). |
| Plugin de dispositivo con `input`, Kiosko viejo | `capabilities.input` se ignora y `ctx.input` no existe: por eso se llama `ctx.input?.(e)`. La pantalla se ve; los toques se pierden. |
| Plugin aislado | El proceso del plugin lo lanza el propio Kiosko (`child.ts`), así que siempre va a la par con él. Un descriptor sin `hooks.tap` cuenta como sin `tap`. |
| TypeScript del plugin | `WidgetDefinition<OF, D>` sigue compilando (`V` tiene valor por defecto); todos los campos nuevos son opcionales. |
| Firmware ESP32 viejo, Kiosko nuevo | No anuncia `input`, ignora `SET input`: pantalla sin táctil, como hoy. |
| Firmware nuevo, Kiosko viejo | Kiosko no pone `SET input: true`: la pantalla no manda toques. Ignora el campo `input` de `STATE`. |
| Visor del navegador | Va a la par con Kiosko (lo sirve él). Una página abierta de antes no manda toques hasta recargar. |
| Configuración con `touch`, Kiosko viejo | `normalizeScreen` no copia claves que no conoce: la pantalla queda como hoy. Si ese Kiosko guarda, `touch` se pierde (al volver a uno nuevo, valores por defecto). La revisión de una configuración importada (`review.ts`, esquema con `additionalProperties: false`) la marcaría como clave desconocida en un Kiosko viejo. |
| API | Ruta nueva; ninguna cambia. |
| Paneles USB (Thermalright) | No tienen táctil (§2): nada cambia. |

---

## 6. Seguridad y convivencia

### 6.1 Quién puede tocar

- Solo **pantallas emparejadas**: `INPUT` va sellado en la sesión
  (ESP32 y visor), con las mismas claves que los fotogramas. Un equipo de la
  red que no esté emparejado no puede inyectar toques. Revocar la pantalla
  en su tarjeta corta también sus toques.
- La API `POST /api/screens/<id>/tap` vive en el servidor del editor (solo
  `127.0.0.1`, cabecera `X-Kiosko`). El servidor de pantallas por la red
  (7429) no gana ninguna ruta.
- Tamaños: `INPUT` es un JSON de decenas de bytes (el visor ya limita a
  4 KB; la ESP32, a su `max`); Kiosko valida tipos y rangos (`x`, `y` dentro
  del fotograma, `n` entero) y descarta el resto.
- Ritmo: antirrebote y tope de 4/s por pantalla (§3.2).

### 6.2 Qué puede hacer un toque

- Quien está delante de la pantalla puede tocarla. Por eso, por defecto
  (`touch.mode: "navigate"`), un toque **solo cambia lo que se ve**:
  páginas, pilas, vistas de widgets y alertas.
- Lo que actúa fuera (un widget con `tapActs`: luces, puertas, reintentar
  un despliegue) necesita `mode: "all"` en **esa** pantalla. La tableta del
  pasillo de una oficina se queda en `navigate`; la del salón de casa puede
  ir en `all`.
- `tapActs` lo declara el plugin, como sus permisos: es una promesa, no una
  valla (los plugins corren con los derechos del usuario). La auditoría
  (punto 70) puede avisar de un `tap` que hace peticiones de red sin
  `tapActs`.
- Descartar una alerta desde una pantalla la descarta en todas, como hoy
  desde el editor (`ackAlert` es global). Ver §9.

### 6.3 Convivencia con lo que ya usa el dedo

- **Visor:** primer toque para pantalla completa, menú con pulsación larga y
  botón de esquina siguen siendo suyos (§4.7).
- **Página Jugar:** los botones del jugador no cambian; un interludio
  jugado desde el editor no se corta con un toque del panel.
- **Antiquemado** (`pixelShift`): se resta su desplazamiento (§3.3).
- **Noche:** un toque despierta el brillo `wakeMs`; luego vuelve el de
  noche.

### 6.4 Tamaño del dedo

Las guías de Android y Apple piden objetivos de ~9 mm (48 dp) y 44 pt. Con
`screen.diagonalIn`, el editor sabe los milímetros de cada tesela y puede
avisar si un widget con `tap` queda por debajo. En una pantalla de 1,47″
como la de la ESP32 de hoy (unos 18 × 33 mm) caben 2 × 3 zonas de 9 mm:
ahí el comportamiento por defecto (página siguiente) es casi lo único que
tiene sentido. A partir de 2,8″ ya caben botones de verdad.

---

## 7. Qué widgets ganarían con el toque

Primeros candidatos, por utilidad y porque ya tienen los datos:

| Widget | Toque |
|---|---|
| `weather` (previsión) | Hoy ↔ la semana ↔ por horas. |
| `calendar` (agenda) | Siguiente evento ↔ el día entero. |
| `agents` / `cats` | Pasar de sesión en sesión; ver el detalle de la que espera permiso. |
| `news` | Siguiente titular (en vez de esperar al turno). |
| `homeassistant` | Interruptores y escenas (`tapActs`). |
| `gitlab` / `github` | Ver el detalle de la canalización roja. |
| `photos` / `art` | Siguiente foto u obra. |
| Alertas | Descartar (núcleo, §3.1). |

---

## 8. Plan

Cada fase se puede probar y publicar sola.

- **T0. Núcleo sin hardware.** *Hecha (2026-12-02).*
  - Tipos del SDK (§4.1, §4.2 sin `tap` aún).
  - `runtime.tap` con los pasos 1–6 de §3.1, el registro de teselas por
    fotograma y la vuelta sola (§3.6).
  - `screen.touch` y `POST /api/screens/<id>/tap`.
  - «Tocar» en la imagen en vivo del editor.
  - Pruebas del orden de decisión, del giro, de la ventana de cambio, de la
    caducidad y del
    antirrebote.

  Se prueba con pantallas virtuales.
- **T1. Visor del navegador.** *Hecha (2026-12-02), probada con Chrome sin
  pantalla (toque y ratón); falta probarla en un Android o una Fire de
  verdad y medir los 0,7 s.*
  - `INPUT` en el protocolo, la conversión de coordenadas, la marca local y
    `touch-action`.
  - Guía en `docs/browser-screens.md` (5 idiomas).

  Prueba en los dispositivos de §2.4 que sean navegador (un Android viejo,
  una Fire) y con ratón en un PC.
- **T2. Widgets que responden.** *Hecha en el núcleo (2026-12-03), con
  pantallas virtuales, en hilos y con plugins aislados; falta en los
  plugins oficiales y en la tienda.*
  - `tap`, `view`, `viewMs`, `tapActs` y `ctx.touch`, también en hilos y
    procesos aislados.
  - `testing.ts`, `checkPlugin`, la tienda y la capacidad `touch` en
    `CAPABILITY_SINCE`.
  - `docs/plugins.md` (5 idiomas).
  - Primeros widgets: `weather`, `calendar` y `homeassistant`.

  Cómo quedó, y en qué se aparta de lo de arriba:
  - **El paso 5.1 lo decide `decideTap`**, puro como el resto: el punto en
    la caja del widget (con su zoom deshecho, `widgetPoint`) y `changedMs`
    desde el primer fotograma que lo pintó igual (la misma pintura de la
    tesela en la caché y la misma vista). Lo hace el `ScreenRunner`: una
    respuesta puede tardar (5 s como mucho, `TAP_TIMEOUT_MS`) y mientras
    se descartan los toques en esa tesela (`tapping`). Un `pass` vuelve a
    decidir con lo que había en el cristal (5.2 y 6).
  - **La vista se guarda por pantalla e instancia** en su runner, con su
    caducidad; entra en la clave de la caché de teselas y en las respuestas
    de los procesos aislados. Tras responder un widget, la tesela se queda
    en él `holdMs` (una pila no se va mientras alguien lo usa).
  - **`refresh`** lo hace el hilo principal (el único que lee datos): un
    hilo de pantalla lo pide con un mensaje `refresh`. `ctx.touch` llega a
    los hilos con el modo del dispositivo (`DeviceMode.touch`).
  - **Aislados:** `tap` es una petición más a su proceso, con la caja en
    0,0 como sus pinturas.
  - **`checkPlugin` no toca:** es síncrona y la usan todos los plugins; las
    comprobaciones de §4.10 están en `checkTaps` (asíncrona, un `tap` puede
    serlo), que `kiosko plugins check` también ejecuta, una vez por widget
    y problema.
  - **Tipos:** `tap` es un método (así un widget con vistas tipadas sigue
    siendo un `WidgetDefinition`) y sus datos van con `NoInfer`: el orden
    de `tap` y `fetch` no cambia qué tipo de datos se infiere. `TapContext`
    trae también `canvas`.
  - **Primeros widgets: los de Kiosko**, no los de plugins oficiales (esos
    van en sus repos): **Lista** pasa de página al tocarla cuando no cabe
    (una vista) e **Imagen** trae la siguiente de su carpeta o la webcam de
    nuevo (`refresh`).
  - `docs/plugins.md` solo existe en inglés: la sección «Taps» va ahí.
  - Falta: la tienda («Responde al toque», «Actúa al tocarlo», §4.11), el
    aviso del inspector para pasar una pantalla a `all`, el aviso de zonas
    pequeñas con `diagonalIn` (§3.4) y adoptarlo en los plugins oficiales
    (el marco de fotos: «la siguiente al tocar»).
  - **Corregido en 0.2.30**, con lo que encontraron los plugins `timer` y
    `mirror`:
    - `changedMs` cuenta desde el primer fotograma con el mismo widget en
      el mismo sitio, los mismos datos y la misma vista (`sameWidget`), como
      dice §3.5, no con la misma pintura: la pintura cambia con el reloj, y
      un cronómetro en marcha perdía 14 de 20 toques. Un cambio solo de
      datos hasta 2 s después de atender un toque es la respuesta a ese
      toque (`TAP_ECHO_MS`), no un cambio por sí solo.
    - `ctx.touch` es por widget: falso en uno con `tapActs` si la pantalla
      no está en `all`, porque sus toques no le llegan.
    - `checkTaps` (§4.10) cuenta como efecto escribir en `dataDir` y
      cualquier permiso que actúe (red, procesos, ficheros, dispositivos);
      toca también sin datos y con la vista que eligió el primer toque.
    - El editor cambia el modo y `settleMs` en Pantallas → Tacto, y dice
      qué widgets de la pantalla actúan al tocarlos (en lugar del aviso del
      inspector).
- **T3. Firmware con táctil.**
  - Capa de táctil en la capa de placa, empezando por la placa elegida en
    §2.4.
  - `INPUT`, `SET input` y `ring`.
  - Calibración si es resistiva.
  - Binarios en la release y en el instalador web, como hoy.
- **T4. Dispositivos de plugins.** `capabilities.input` y `ctx.input`
  (§4.4), con un ejemplo en las pruebas (`device-example.test.ts`).
- **Después:** pulsación larga (menú de la pantalla: fijar página, apagar),
  deslizar (página anterior y siguiente), botones físicos (BOOT), toques en
  interludios jugables (§4.3), `ctx.setView()` para progreso, y un evento
  «tocada» para Home Assistant.

---

## 9. Preguntas para ti

Decididas el 2026-12-02 con las propuestas (las 1–5, 8 y 9 ya están en el
código de T0 y T1); quedan abiertas la 6 y la 7.

1. **Modo por defecto** de una pantalla táctil nueva: `navigate` (propuesto,
   lo seguro) o `all`. *Decidido: `navigate`.*
2. **Alertas críticas**: ¿dos toques para descartarlas (propuesto), uno, o
   ninguno (solo desde el editor)? *Decidido: dos toques en 3 s; el primero
   pinta «Toca otra vez para descartar» en el idioma de la pantalla.*
3. **Descartar en una pantalla**: ¿en todas (como hoy el editor, propuesto)
   o solo esconderla en esa? *Decidido: en todas (`ackAlert`).*
4. **Toque en un widget sin `tap` y sin pila**: ¿página siguiente
   (propuesto) o nada? *Decidido: página siguiente.*
5. **Página fijada**: ¿un toque puede moverla un rato (propuesto) o una
   página fijada no se mueve con el dedo? *Decidido: la mueve `holdMs` y
   luego vuelve la fijada.*
6. **Hardware para el estudio**: qué comprar de la lista corta de §2.4.
7. **Antes de emparejar**: ¿usamos el táctil de la placa para algo local
   (repetir el código, ver la IP, calibrar) o se queda para después?
8. **Título y margen de la tarjeta**: ¿son de la tesela (propuesto: siguiente
   widget de la pila, §3.4) o se le dan también al widget? *Decidido: de la
   tesela (cuenta desde T2, cuando los widgets tengan `tap`).*
9. **Ventana de cambio** (§3.5): ¿0,7 s, y recuperar lo anterior
   (propuesto), o solo ignorar el toque? *Decidido (2026-12-01): recuperar
   lo anterior. Los 0,7 s, a medir en T1.*

---

## 10. Lo que no se ha podido comprobar

- Ningún dispositivo de §2 se ha probado con Kiosko; las cifras de
  precio y de prestaciones son de las fichas y tiendas en la fecha de este
  estudio.
- Los 0,7 s de la ventana de cambio (§3.5) son una estimación: una persona
  tarda unos 200–300 ms en reaccionar a lo que ve, y un dedo que ya va
  hacia la pantalla no se para. Hay que medirlo en T1 con gente de verdad.
- La latencia de punta a punta es una estimación por piezas (decodificar el
  JPEG en la ESP32 C6 tarda 60–75 ms medidos, punto 59; el resto, sin medir).
- Que `normalizeScreen` sea el único camino de carga de la configuración en
  un Kiosko viejo (la conclusión de §5 sale de leerlo, no de probar una
  bajada de versión).
- El comportamiento de `touch-action` y de los eventos de puntero en los
  navegadores más viejos de §2 sale de MDN y caniuse, no de probarlos.
- Hardware, sin confirmar en sus fichas:
  - el controlador táctil de la Waveshare ESP32-S3-Touch-LCD-4.3 (se supone
    GT911: la página no lo nombra);
  - que la FT6336U funcione con el componente `esp_lcd_touch_ft5x06` (hay
    otro de la comunidad para ella);
  - que la API de pantalla completa funcione sin contexto seguro en todos
    los navegadores de §2.2 (el visor ya la usa: en los probados, sí);
  - la versión de Fully Kiosk para Fire OS (solo vista en foros);
  - los precios de AliExpress y de segunda mano entre particulares;
  - lectores de tinta (§2.5): la versión de Chromium y el WebSocket del
    navegador nuevo del Kindle, y los rangos de firmware de cada jailbreak
    (salen de webs de noticias y foros, no de Amazon).

---

## 11. Fuentes

Código (en `main`, 05671b1):

- `packages/sdk/src/plugin.ts` (`WidgetDefinition`, `PadEvent`,
  `InterludeInput`), `device.ts`, `capabilities.ts`, `testing.ts`.
- `packages/core/src/runtime.ts` (`pin`, `press`, `ackAlert`,
  `refreshWidget`), `screen-runner.ts` (`FrameInfo`, `TICK_MS`),
  `compositor.ts` (`TileResult`, `tileBoxes`, `forceShown`), `devices.ts`
  (`Device`), `config/normalize.ts`, `threads/protocol.ts`,
  `isolation/protocol.ts`, `remote/device.ts`, `remote/link.ts`,
  `browser/protocol.ts`, `browser/hub.ts`.
- `packages/web/src/viewer/viewer.ts`.
- `packages/server/src/server.ts` (rutas `/pin`, `/input`, `/api/alerts`).
- `firmware/esp32-screen/main/ks_proto.h`, `session.c` (`on_set`,
  `default:`), `boards/waveshare_esp32c6_lcd147.h`.
- `docs/remote-screen.md`.

Tamaño de los objetivos táctiles:

- Android: https://support.google.com/accessibility/android/answer/7101858
- Apple, Human Interface Guidelines (Accessibility):
  https://developer.apple.com/design/human-interface-guidelines/accessibility

Navegadores:

- Chrome sin retraso de 300 ms con `width=device-width`:
  https://developer.chrome.com/blog/300ms-tap-delay-gone-away
- Pointer Events (compatibilidad):
  https://github.com/mdn/browser-compat-data/blob/main/api/PointerEvent.json
  y https://caniuse.com/pointer
- WebSocket: https://caniuse.com/websockets ; pantalla completa:
  https://caniuse.com/fullscreen
- Wake Lock solo en contexto seguro:
  https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
- Últimas versiones de Chrome por versión de Android (avisos de
  chromium-dev): KitKat
  https://groups.google.com/a/chromium.org/g/chromium-dev/c/p1nOzmB2zig/m/aMb8SaRbAwAJ ,
  Lollipop https://groups.google.com/a/chromium.org/g/chromium-dev/c/2MwR9KqwY9I ,
  Android 6 https://groups.google.com/a/chromium.org/g/chromium-dev/c/z_RvoPoIeoM ,
  Android 7 https://groups.google.com/a/chromium.org/g/chromium-dev/c/B9AYI3WAvRo ,
  Android 8 y 9 https://groups.google.com/a/chromium.org/g/chromium-dev/c/vEZz0721rUY
- Fully Kiosk en Android antiguos:
  https://www.fully-kiosk.com/docs/en/faq/older
- Fire OS y Silk:
  https://developer.amazon.com/docs/fire-tablets/fire-os-8.html ,
  https://docs.aws.amazon.com/silk/latest/developerguide/what-is-silk.html
- Baterías hinchadas en tabletas de pared:
  https://community.hubitat.com/t/touch-screen-tablet-battery-swelling/82485 ,
  https://community.openhab.org/t/bloated-battery-in-tablet-fire-hazard/145821

Raspberry Pi y pantallas:

- Modo quiosco:
  https://www.raspberrypi.com/tutorials/how-to-use-a-raspberry-pi-in-kiosk-mode/
- Precios: https://www.raspberrypi.com/news/more-memory-driven-price-rises ,
  https://www.raspberrypi.com/products/raspberry-pi-zero-2-w/
- Touch Display 2: https://www.raspberrypi.com/products/touch-display-2/
- Waveshare 7″ HDMI (C): https://www.waveshare.com/7inch-hdmi-lcd-c.htm
- Ignorar un dispositivo en libinput:
  https://wayland.freedesktop.org/libinput/doc/latest/ignoring-devices.html
- `node-hid` y sus límites: https://github.com/node-hid/node-hid
- Pantallas de sensores sin táctil:
  https://github.com/mathoudebine/turing-smart-screen-python/wiki/Hardware-revisions ;
  Corsair Xeneon Edge:
  https://www.corsair.com/us/en/p/monitors/cc-9011306-ww/xeneon-edge-14-5-lcd-touchscreen-cc-9011306-ww
- Arzopa A1T: https://www.arzopa.com/products/arzopa-a1t-touch-portable-monitor

ESP32:

- Componentes táctiles de ESP-IDF:
  https://components.espressif.com/components?q=esp_lcd_touch
- Waveshare ESP32-C6-Touch-LCD-1.47:
  https://www.waveshare.com/esp32-c6-touch-lcd-1.47.htm y
  https://docs.waveshare.com/ESP32-C6-Touch-LCD-1.47
- CYD y variantes: https://github.com/rzeldent/platformio-espressif32-sunton ,
  https://github.com/witnessmenow/ESP32-Cheap-Yellow-Display/blob/main/PINS.md
- Guition: https://www.atomic14.com/esp32/boards/guition-jc3248w535/ ,
  https://www.atomic14.com/esp32/boards/guition-jc4827w543/ ,
  https://www.atomic14.com/esp32/boards/guition-jc2432w328/ ;
  componente de la AXS15231B:
  https://components.espressif.com/components/espressif/esp_lcd_axs15231b
- Waveshare ESP32-S3-Touch-LCD:
  https://www.waveshare.com/esp32-s3-touch-lcd-1.28.htm ,
  https://www.waveshare.com/esp32-s3-touch-lcd-1.69.htm ,
  https://www.waveshare.com/esp32-s3-touch-lcd-2.8.htm ,
  https://www.waveshare.com/esp32-s3-touch-lcd-4.3.htm ,
  https://www.waveshare.com/esp32-s3-touch-lcd-7.htm
- LilyGO T-Display-S3: https://github.com/Xinyuan-LilyGO/T-Display-S3
- M5Stack: https://docs.m5stack.com/en/core/core2 ,
  https://docs.m5stack.com/en/core/CoreS3 ,
  https://docs.m5stack.com/en/core/PaperS3
- Sunton 4,3″:
  https://www.tinytronics.nl/en/development-boards/microcontroller-boards/with-wi-fi/jingcai-esp32-8048s043c-i-4.3-inch-tft-display-800*480-pixels-with-capacitive-touchscreen-esp32-s3
- Elecrow CrowPanel:
  https://www.elecrow.com/esp32-display-series-hmi-touch-screen.html
- Velocidad del JPEG en la S3:
  https://components.espressif.com/components/espressif/esp_new_jpeg
- Pantallas RGB y PSRAM:
  https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/peripherals/lcd/rgb_lcd.html
- ESP32-P4 (JPEG por hardware):
  https://docs.espressif.com/projects/esp-idf/en/stable/esp32p4/api-reference/peripherals/jpeg.html ,
  https://www.waveshare.com/esp32-p4-wifi6-touch-lcd-4.3.htm
- Lectores de tinta (§2.5):
  - navegador nuevo del Kindle:
    https://liliputing.com/amazons-kindle-web-browser-is-actually-usable-now/ ,
    https://blog.the-ebook-reader.com/2023/11/07/new-improved-web-browser-now-available-on-some-kindles/
  - jailbreaks: https://kindlemodding.org/jailbreaking/WinterBreak/ ,
    https://blog.the-ebook-reader.com/2026/08/11/new-vera-jailbreak-released-for-latest-kindles-with-current-software/
  - Kindle como panel: https://github.com/pascalw/kindle-dash ,
    https://trmnl.com/guides/turn-your-amazon-kindle-into-a-trmnl ,
    https://trmnl.com/byod/kindle-10th-gen (plugin de KOReader)
  - Kobo: https://github.com/usetrmnl/trmnl-kobo
- Descartadas: NSPanel (Nextion por UART)
  https://esphome.io/components/display/nextion/ ; Inkplate 6 MOTION
  https://docs.soldered.com/inkplate/6motion/overview/
