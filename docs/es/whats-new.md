# Novedades de Kiosko

Las últimas versiones, de la más nueva a la más antigua: lo que vas a notar y
qué hacer para tenerlo. Actualiza con `npm install -g kiosko` (o con el
instalador de Windows de la
[página de versiones](https://github.com/kiosko-lcd/kiosko/releases)) y
reinicia Kiosko. Los plugins actualizados llegan desde **Plugins** en el
editor. La lista completa, con cada arreglo, está en
[CHANGELOG.md](../../CHANGELOG.md) (en inglés).

Las cifras salen de las mediciones que se hicieron para cada cambio. «En el
equipo del autor» quiere decir una instalación real en Linux con tres paneles
USB, una pantalla ESP32 y unos 30 plugins; las tuyas serán otras.

## 0.2.37: la cara de Kioskito e interludios más ligeros

- **El widget Kioskito** (Básicos): la cara de Kioskito, sorprendida
  mientras un agente de IA te espera, contenta diez minutos después de que
  uno acabe, dormida fuera de tu horario y sonriente el resto del tiempo. De
  vez en cuando parpadea o guiña. Hay también una figura para imprimir en
  3D que lleva en la cabeza la pantalla Wi-Fi de 1,47" (brand/mascot/desk);
  es un diseño, aún sin imprimir.
- **El editor avisa del quemado de pantalla** cuando las teselas de una
  pantalla siguen en el mismo sitio más de 10 minutos con un desplazamiento
  pequeño, y ofrece dos arreglos de un clic: una página en espejo que se
  turna con ella o un desplazamiento de 6 píxeles.
- **Los interludios gastan menos en un panel montado al revés o de lado**:
  un 19 % menos de CPU por fotograma en un panel de 1920×462 girado 180°. En
  el equipo del autor, los interludios de cada cinco minutos eran la mayor
  parte de la CPU de Kiosko.
- **Los widgets llenan las teselas grandes**: en un monitor entero, las
  tarjetas se pintan más grandes y las filas de las listas crecen con la
  tesela.
- **Cada versión pasa una auditoría de dependencias**, y la imagen de Docker
  se revisa en busca de vulnerabilidades conocidas antes de publicarse y
  cada semana.

## 0.2.36: el editor pregunta quién eres

- **Solo tú puedes usar el editor.** Hasta ahora cualquier programa del
  equipo podía leer la configuración de Kiosko (con sus tokens y
  contraseñas) o cambiarla. Ahora `kiosko editor`, `kiosko start --open` y la
  bandeja abren el editor con un enlace que inicia la sesión una vez; la
  sesión dura una semana desde el último uso. En otro navegador,
  `kiosko editor --code` da un código para escribirlo. `kiosko editor
  --sign-out` cierra todas las sesiones.
- **Si un script o Home Assistant pone alertas** (`/api/alerts`): crea un
  nombre de push con **Este token también puede publicar y quitar alertas**
  marcado y envía su token (`Authorization: Bearer <token>`), como en
  [Home Assistant](../homeassistant.md). Los pushes, como los de la sala de
  espera, funcionan igual que antes.
- **«Detectar paneles» ya no lee un archivo a petición de una página web**
  para enviarlo a otro sitio. Salió en una revisión de seguridad; no consta
  que se usara.

## 0.2.35: Kiosko en Docker y una botonera de atajos

- **Kiosko en un contenedor**, para un servidor de casa, un NAS o una
  Raspberry Pi: `ghcr.io/kiosko-lcd/kiosko`, para `amd64` y `arm64`. Todo lo
  que guarda va en un volumen; para actualizar, descarga la imagen nueva.
  Cómo darle tus pantallas USB, en [Docker](../docker.md).
- **shortcuts ya es un plugin oficial** (opcional): botones en una pantalla
  táctil que abren un enlace o un programa, ejecutan una orden, pausan la
  música, cambian el volumen, silencian el micrófono o bloquean el equipo.
  Está en **Plugins**.
- **Arreglos de una instalación desde cero en Windows y Linux**: un
  `config.json` guardado con BOM (como lo hace PowerShell de Windows) ya no
  impide arrancar Kiosko; la primera página solo muestra la barra de uso de
  Claude donde se usan agentes; instalar un plugin en Windows ya no saca un
  aviso de Node.

## 0.2.34: siete plugins oficiales más

- **comics, daily, sports, timer, sheet, ups y disks ya son oficiales**
  (opcionales, ninguno se instala por defecto): la tira cómica del día; una
  cita, un chiste, un dato, una palabra y una pregunta al día; la Fórmula 1;
  temporizadores y un marcador; una hoja de cálculo como cifra, tabla o
  clasificación; tu SAI, y la salud de tus discos. Están en **Plugins** y en
  la [tienda](https://kioskolcd.dev/store/).
- **Plugins actualizados**: weather 0.3.0 (sol y luna, si hoy es normal,
  lluvia pronto), calendar 0.5.0 (cumpleaños y festivos), uptime 0.2.0 (el
  estado de tus proveedores), flights 0.2.0 (el tiempo en los aeropuertos) y
  mirror 0.3.0 (días sin…, mantenimiento). Actualízalos desde **Plugins**.
- **npm ya no avisa de scripts de instalación.** La biblioteca USB viene
  dentro del paquete, así que `npm install -g kiosko` no te pide permitir
  nada.

## 0.2.33: Kioskito en la bandeja

- **Kioskito se queda junto al reloj**, en Linux, Windows y macOS. Un clic
  abre el editor; su cara te dice si Kiosko está en marcha y si hay algún
  aviso, y cada aviso llega como notificación. Ejecuta una vez
  `kiosko tray install`; en Windows lo hace el instalador (una casilla
  marcada). Windows esconde al principio los iconos nuevos tras la flecha
  junto al reloj: arrastra a Kioskito al lado del reloj. Más detalles en
  [la guía de la bandeja](../tray.md).
- **Un puerto ocupado ya no impide arrancar Kiosko.** Si otro programa usa
  el puerto 7420, Kiosko toma el siguiente libre y te lo dice; la bandeja y
  `kiosko editor` lo encuentran.
- **La pestaña del navegador muestra el icono naranja de Kiosko**, no el
  azul antiguo.
- **El editor ya no parpadea** antes de la bienvenida de Kioskito.

## 0.2.32: configuración y plugins más seguros

- **El icono de un plugin ya no puede ejecutar código en el editor.** Un
  plugin podía dar a su widget un icono en SVG con un script dentro, y el
  editor lo ejecutaba con acceso total a Kiosko. Ningún plugin oficial lo
  hacía. Ahora esos iconos se dibujan como imágenes, y el editor bloquea los
  scripts en la página de todos modos.
- **`kiosko config import --apply` manda tu configuración solo a tu propio
  Kiosko.** Antes la recibía, con sus contraseñas, cualquier programa que
  contestara en el puerto de Kiosko. Ahora el Kiosko en marcha tiene que
  demostrar que usa ese archivo.
- **Importar una configuración con otro broker MQTT ya no le manda tu
  contraseña.** La contraseña se vacía y la importación te pide que la
  vuelvas a escribir.
- **Volver a una versión anterior de Kiosko ya no pierde ajustes** que
  escribió una más nueva.
- **Las imágenes de la tienda salen desde el principio**, también sin
  conexión, en vez de 52 rotas hasta que se descargaba el catálogo.

## 0.2.31: Windows sin falsos avisos de troyano

- **Microsoft Defender ya no toma Kiosko por un troyano.** En Windows,
  Defender había empezado a marcar como `Trojan:Win32/Commando.C!ml` la
  forma en que Kiosko arranca con tu sesión, y Kiosko no volvía a arrancar
  tras reiniciar. Ahora arranca con `kioskow.exe`, una copia de su propio
  Node.js que no abre ventana, sin ningún script de por medio. Actualiza con
  el instalador de la página de versiones, que pasa tu instalación al
  sistema nuevo. Si instalaste con npm en Windows, después vuelve a ejecutar
  `kiosko service install`.
- **kitchen 0.1.1**: el camarero ya no atraviesa la pared. Actualízalo desde
  **Plugins**.

## 0.2.30: Kioskito enciende tus paneles

- **Te presentamos a Kioskito, la mascota de Kiosko**: un panel LCD
  pequeñito que anda. Al arrancar Kiosko, cada panel lo muestra entrando
  dormido con la clavija de su cable, enchufando el logo y despertando
  mientras el logo se enciende con los colores de tu tema. La primera vez
  señala la dirección del editor. Para arrancar sin él, pon
  `bootAnimation: false`.
- **Kiosko es naranja**, el color de Kioskito: el editor, la web y la
  tienda. El texto sobre naranja ahora es oscuro y los botones se leen
  bien. Los temas de tus paneles no cambian.
- **Siete plugins nuevos, opcionales**: **flights** (los aviones que pasan
  sobre tu casa), **kindle** (un Kindle con jailbreak como pantalla de
  tinta electrónica, en pruebas), **azure**, **office**, **flow**,
  **kitchen** y **aquarium**. Instálalos desde **Plugins → Tienda**.
- **Informar de un problema** (Ajustes → General, o Actividad) prepara un
  aviso con los datos técnicos, con nombres, carpetas y credenciales ya
  ocultos. Lo lees antes de que salga nada.
- **Pantallas → Tacto** elige el modo táctil de una pantalla desde el
  editor. Ya no se pierden los toques en teselas que no paran de moverse
  (un cronómetro en marcha).
- **El firmware de las pantallas es el 0.1.7**, con los colores nuevos:
  Kiosko se lo ofrece a tus pantallas ESP32 emparejadas.

## 0.2.29: Conciertos, precios y Telegram; nada de gasto en lo que no se ve

- **Tres plugins nuevos, opcionales**: **events** (conciertos, teatro y
  planes cerca de ti, y los artistas que sigues), **prices** (vigila
  productos de tiendas online y avisa cuando baja el precio) y **telegram**
  (canales públicos, como los de chollos, y los grupos de tu bot).
  Instálalos desde **Plugins → Tienda**.
- **Kiosko ya no pide datos para páginas que ningún panel puede enseñar**:
  una página que tapa otra fijada en una pantalla sin táctil, o una página o
  pantalla apagada. Lo que puede lanzar un aviso sigue recibiendo sus datos.
- **Un plugin de terceros que nadie usa se duerme**: su proceso se para a
  los dos minutos y no ocupa memoria, y arranca solo cuando lo necesita un
  widget, una fuente o un trabajo. La página Plugins lo dice: *dormido*.
- **La tienda de plugins de kioskolcd.dev se ve bien en el móvil.**

## 0.2.28: Ajustes en pestañas, pantallas en orden

- **Ajustes va en seis pestañas**, como Pantallas: **Paneles**,
  **Ubicación y jornada**, **Fuentes de datos**, **Integraciones**,
  **General** y **Avanzado**. Fuentes de datos tiene un filtro y su pestaña
  enseña «!» cuando falla una fuente. A 1440×900 la página eran unos
  6.100 px de scroll; ahora cada sección cabe en la ventana, salvo Fuentes
  de datos.
- **Las pantallas se pueden ordenar** (arrastrando la fila, con Alt+↑ /
  Alt+↓ o desde el menú **Más**) **y duplicar**: la copia queda virtual
  hasta que eliges su conexión. La vista Pantallas tiene **deshacer y
  rehacer** (Ctrl/⌘+Z).
- **Un cambio hecho justo antes de encender o apagar un plugin o un trabajo
  ya no se pierde.** Se perdía, y el editor decía que la configuración había
  cambiado en otra pestaña.
- **Una instalación nueva trae los plugins incluidos al día.** `npm install
  -g kiosko` instalaba agents, calendar, homeassistant y otros cinco una o
  dos versiones por detrás. Si instalaste antes, actualízalos desde
  **Plugins → Actualizaciones**.

## 0.2.27: la página Pantallas, una pantalla cada vez

- **Pantallas enseña una pantalla cada vez**: a la izquierda, la lista de
  tus pantallas con su estado, y a la derecha la elegida, con su imagen en
  vivo, un resumen y cinco pestañas (**Conexión**, **Imagen**,
  **Alertas**, **Interludios**, **Avanzado**). La pestaña se mantiene al
  elegir otra pantalla, así que el mismo ajuste queda a un clic en cada
  una. Con cinco pantallas, la página pasa de unos 11.500 px de scroll a
  caber en la ventana.
- **Cambiar la conexión de una pantalla Wi-Fi o de navegador emparejada
  pregunta antes**, porque olvida el emparejamiento. Al borrar una
  pantalla, dice cuál.

## 0.2.26: pantallas que llaman en voz alta y plugins que dicen lo que gastan

- **Una pantalla de navegador puede llamar en voz alta**: un aviso sonoro, o
  el aviso y la llamada leída («A 42, consulta 3»), cuando una alerta la
  ocupa o un widget lo pide, como las llamadas de una sala de espera. Activa
  **Sonido: avisos sonoros y llamadas habladas** en la tarjeta de la
  pantalla y toca la pantalla una vez: el navegador no suena antes de un
  toque.
- **Llama al siguiente turno desde otro ordenador**: con **Push desde la
  red** activado, la página de recepción (`/call/`) y los push de otros
  ordenadores de tu red llegan a Kiosko, cada uno con su token.
- **Los plugins dicen lo que gastan**: memoria y procesador en la tarjeta
  de cada plugin, y un aviso al añadir un widget, solo si a este equipo le
  falta. Un plugin aislado recibe un tope de memoria a su medida en vez de
  256 MB para todos: el Marco de fotos ya no se reinicia una y otra vez con
  fotos grandes.
- **Las Visitas de Home Assistant** ya no se quedan en «Leyendo su
  histórico…» después de reiniciar el equipo.

## 0.2.25: pantallas a salvo de los ordenadores cuánticos de mañana

- **Lo que mandas a tus pantallas ESP32 y de navegador queda en privado**
  incluso frente a un futuro ordenador cuántico: el emparejamiento y cada
  sesión añaden ML-KEM-768. Una pantalla ESP32 necesita el firmware 0.1.6:
  **Actualizar el firmware a 0.1.6** en su tarjeta. Después pulsa BOOT en la
  pantalla y **Volver a emparejar**, para que su clave también lo sea. Las
  pantallas de navegador abiertas se recargan solas.
- **El protocolo antiguo de las pantallas Wi-Fi desaparece en la primera
  versión después del 3 de febrero de 2027**: hasta entonces el registro de
  Kiosko nombra cada pantalla con un firmware anterior.

## 0.2.24: widgets que responden al toque, alertas que se van y siete plugins nuevos

- **Toca un widget**: en un móvil o una tableta, la Lista de Kiosko pasa de
  página y la Imagen enseña la siguiente; los plugins también pueden
  responder al toque. Pruébalo con **Tocar** en la imagen en vivo de una
  pantalla, en el editor.
- **Las alertas se quitan solas del panel** a los 15 minutos (las de Aviso
  y Atención; las críticas siguen hasta que las veas), y una
  que ya viste no vuelve, ni tras reiniciar. Se cambia en los ajustes de
  alertas de cada pantalla.
- **Las subidas en verde o en rojo**: Ajustes → Las subidas, en. En
  automático, rojo en chino y verde en los demás idiomas.
- **Pantallas de navegador por HTTPS**, con un certificado de Kiosko o el
  tuyo: «HTTPS» en [pantallas de navegador](browser-screens.md). Y una guía
  para una tele con un Fire TV Stick o un Chromecast.
- **Siete plugins nuevos** en **Plugins → Tienda**: impresora 3D, marco de
  fotos, directos (OBS, Twitch, YouTube), transporte público, mercados,
  llamador para salas de espera y el estado de tus servicios.

## 0.2.23: un móvil viejo que se puede tocar

- **Toca una pantalla de navegador**: un toque descarta el aviso, despierta
  una pantalla dormida, enseña el siguiente widget de una tesela o pasa a la
  página siguiente, que se queda un minuto. Pruébalo con el ratón:
  **Tocar** en la imagen en vivo de la pantalla, en el editor. Mira
  «Táctil» en [pantallas de navegador](browser-screens.md).
- **Un móvil o una tableta viejos como pantalla**: un visor más ligero (la
  sexta parte de memoria en una tableta lenta) que vuelve solo tras un corte
  de red o un reinicio, y una guía: «Un móvil o una tableta viejos como
  pantalla» en [pantallas de navegador](browser-screens.md).
- **Arreglado**: las animaciones dentro de una tesela se cortaban en las
  pantallas de navegador y Wi-Fi, sobre todo en un móvil en vertical.
- **Una vez, tras actualizar**, recarga las pantallas de navegador que
  tengas abiertas, para que usen el visor nuevo. A partir de ahora lo harán
  solas.

## 0.2.22: solo lo que cambia, y a su hora

- **Las pantallas de navegador y Wi-Fi reciben solo lo que cambió**: un
  reloj que avanza son unos pocos KB en vez de la imagen entera, y una ESP32
  lo pinta en 2–3 ms en vez de unos 80. Una tableta que se recarga vuelve a
  ver su imagen al instante. Las pantallas Wi-Fi necesitan el firmware
  0.1.5: *Actualizar el firmware a 0.1.5* en la tarjeta de la pantalla.
- **Las animaciones van a su ritmo**: cada fotograma sale por adelantado con
  el instante en que se muestra, según un reloj que comparten todas las
  pantallas.
- **cats 0.2.5**: la misma habitación en dos pantallas hace los gestos a la
  vez. Actualízalo desde **Plugins**.
- **Para quien escribe plugins**: `animationSync` reproduce las animaciones
  de un widget a la vez en todas las pantallas que lo muestran.

## 0.2.21: tus métricas en el panel

- **Plugin nuevo, metrics**: Prometheus, Alertmanager y Grafana. Una
  consulta PromQL como número grande, gráfica o semáforo; las alertas
  activas, las críticas a pantalla completa; y paneles de Grafana dibujados
  por la propia Grafana al tamaño exacto de su tesela, claros u oscuros
  según tu tema. Se instala con
  `kiosko plugins add metrics`.
- **Para quien escribe plugins**: `fetchSize` le dice al `fetch` de un
  widget el tamaño de su tesela y si el tema de su pantalla es oscuro,
  para imágenes que se hacen fuera y deben encajar.

## 0.2.20: probado en un Mac

- **Kiosko en macOS, probado de verdad** en un Mac con Apple Silicon y un
  panel USB. Arreglos que salieron: el servicio usa `launchctl bootstrap`,
  el registro va en hora local y los avisos de reinicio son los de cada
  sistema.
- **Una alerta descartada sigue descartada.** Las alertas de un plugin
  aislado (como «Se paró sin apagarse», del plugin disks) volvían cada
  minuto aunque las marcaras como Visto.
- **Plugins actualizados**: system 0.2.4 mide la memoria en macOS como el
  Monitor de Actividad; switchbot 0.2.0 también lee los sensores SwitchBot
  en macOS.

## 0.2.19: el tema sigue la hora del día

- **El tema puede cambiar con la hora del día**: en **Ajustes**, debajo de
  los temas, activa **Cambiar según la hora del día** y añade cambios a una
  hora o al amanecer o al anochecer (± minutos). Por ejemplo, Graphite al
  amanecer y Midnight al anochecer. Cada pantalla puede tener los suyos.
- **Plugins actualizados**: homeassistant 0.4.0 cuenta visitas (un arenero,
  una puerta) y avisa cuando un día sale de lo normal; el nuevo plugin
  **disks** muestra la salud de los discos, su temperatura y los días sin
  cuelgues, sin root (Linux).

## 0.2.18: arreglos y tres plugins oficiales más

- **ntfy, share y board ya son plugins oficiales**: aparecen en la página
  Plugins y en la tienda (nunca se instalan por defecto).
- **El widget de un plugin aislado ya no se queda en «Iniciando…»** cuando
  pedía datos en directo mientras el plugin arrancaba o se reiniciaba.
- **Los títulos de los avisos caben en pantallas pequeñas**: «In Progress
  5/3» ya no se corta en «In Prog…» en un panel de 480×320; los títulos
  largos ocupan dos o tres líneas.
- **Una pantalla `file` en `/proc` o `/sys` ya no cuelga Kiosko**: la
  pantalla dice que esa carpeta no se puede usar.
- **Plugin actualizado**: homeassistant 0.3.2 sabe cuándo se hizo la foto
  de una cámara (Blink lo dice) y puede mostrar su hora.

## 0.2.17: plugins con valla, trabajos en segundo plano

- **Los plugins de terceros van vallados.** Un plugin que no es de Kiosko
  se ejecuta ahora en un proceso propio, donde solo puede hacer lo que
  declara: leer sus carpetas, y usar la red o ejecutar programas solo si lo
  dice. Nunca ve tus tokens y su memoria tiene un tope de 256 MB. Los
  plugins de Kiosko siguen como antes. Si un plugin de terceros deja de
  funcionar, apaga su interruptor **Aislado** en la página Plugins. Cada
  plugin aislado ocupa unos 140 MB (unos 38 MB suyos). En Windows, todavía
  no. Mira
  [Isolation](../plugins.md#isolation) (en inglés).
- **Kiosko lee el código de un plugin y te dice qué hace**: la página
  Plugins muestra, en los de terceros, si su código usa la red, programas,
  archivos o variables de entorno que no declara, y la tienda marca esas
  versiones. `kiosko plugins audit` lo hace desde una terminal.
- **Trabajos en segundo plano**: los plugins ya pueden hacer trabajo
  programado aunque ningún widget lo muestre. Cada trabajo está apagado
  hasta que lo enciendes en la tarjeta de su plugin, en la página
  **Plugins**; la tarjeta enseña cuándo se ejecutó, cómo fue y cuándo
  toca el siguiente.
- **Siete plugins oficiales más**: art, chess, clocks, electricity,
  network, runners y world se ofrecen ya en la página Plugins como plugins
  oficiales opcionales, y la tienda que viene con Kiosko lista los 31
  plugins oficiales en los cinco idiomas. electricity lleva la nota «Solo
  útil en España».
- **Un diario del sistema más tranquilo**: las líneas de rutina, como cada
  animación, solo se ven en la página **Actividad** del editor;
  `KIOSKO_DEBUG=1` las imprime también.
- **Para quien escribe plugins**: capacidades (`requires`,
  `hasCapability`), fuentes que leen otras fuentes y pantallas que traen
  los plugins, con imágenes adaptadas a tinta electrónica. Mira
  [Writing Kiosko plugins](../plugins.md) (en inglés).
- **Plugins actualizados**: cats 0.2.4 pinta su primera imagen tras
  reiniciar en unos 60 ms en vez de 240 ms; mirror 0.2.4 (**Sonando**) y gitlab 0.3.1 lanzan muchos menos programas.

**Tres plugins nuevos en npm**, aún no en la tienda: instálalos desde
**Plugins → Instalar desde npm**.

- **kiosko-plugin-ntfy**: notificaciones de ntfy o Gotify, con un aviso a
  pantalla completa para las urgentes. Home Assistant, Uptime Kuma,
  Grafana, GitHub Actions y los scripts de cron ya saben mandárselas.
- **kiosko-plugin-share** («Pásalo al panel»): manda un enlace o un texto
  corto desde el móvil y el panel lo enseña en grande, con un código QR para
  escanearlo desde la otra punta de la habitación.
- **kiosko-plugin-board**: tu tablero kanban de GitHub Projects, GitLab,
  Trello o Linear: tarjetas por columna, límites de trabajo en curso, lo
  tuyo y lo que está atascado.

## 0.2.16: la mitad de memoria

- **Más o menos la mitad de memoria.** En Linux, Kiosko ajusta ahora para sí
  el gestor de memoria del sistema al arrancar. En el equipo del autor pasó de
  unos 1,1 GB a unos 0,55 GB, con el mismo uso de CPU. No hay nada que
  configurar; `KIOSKO_MALLOC=system` lo desactiva.
- **Las pantallas con hilo propio sueltan las imágenes viejas** que ya no
  muestra nada (un radar de lluvia manda una nueva cada 10 minutos).
- **News 0.3.2**: las fotos de las noticias aparecen por fin en las
  pantallas que pintan en su propio hilo, y el plugin guarda menos en
  memoria.

## 0.2.15: cualquier navegador como pantalla

- **Una tableta o un móvil viejo como pantalla.** Enciende **Pantallas por
  la red** en el editor, abre en la tableta la dirección que te da (o escanea
  su código QR) y escribe el código que enseña la tableta. La imagen se
  ajusta al aparato y gira con él, y vuelve sola tras recargar la página o
  perder la Wi-Fi. Mira [Pantallas en navegador](browser-screens.md).
  Experimental.
- **Las teselas se saltan los widgets que no tienen nada que mostrar.**
  Cuando varios widgets se turnan en una tesela, el que está vacío, cargando
  o fallando cede su turno, así que ya no ves «cargando» ni un error mientras
  otro widget tiene algo que enseñar. Cada widget tiene una opción nueva,
  **Cuando no tenga nada que mostrar**: «Ceder el turno» (por defecto),
  «Ocultar» o «Mostrar siempre».
- **Menos CPU.** Las pantallas reutilizan sus lienzos, se arrancan muchos
  menos programas auxiliares (de unos 30 por minuto a 9) y el texto se pinta
  antes tras un reinicio. Una pantalla cuyo panel lleva un minuto sin estar
  libera además su hilo (unos 45 MB). De la 0.2.12 a la 0.2.15, Kiosko en el
  equipo del autor pasó de **un 23 % de un núcleo a un 2 %**, más o menos.
- **Las reglas de contexto pueden leer un perfil concreto de una fuente**,
  que se elige en el editor bajo **Fuente**.
- **Las teselas de tarjeta bajas vuelven a mostrar su widget**: en una
  tarjeta de unos 50 px de alto o menos, el título se quita cuando no dejaría
  sitio al widget.
- **Modo sandbox, para desarrolladores.** `kiosko start --sandbox` arranca un
  Kiosko de usar y tirar que nunca toca el tuyo de verdad y que se para solo
  a las 2 horas. Mira [Modo sandbox](../sandbox.md) (en inglés).
- **Plugins actualizados**: casi todos los plugins oficiales avisan ahora a
  Kiosko cuando no tienen nada que mostrar (agents, art, calendar, chess,
  electricity, gaming, github, gpu, homeassistant, logs, network, runners,
  usage, world); system y switchbot gastan menos CPU.

## 0.2.14: nada de trabajo para imágenes que nadie ve

- Una imagen igual a la que ya está en el panel ya no se codifica ni se
  envía; un reloj sin segundos se repinta una vez por minuto; dos copias del
  mismo widget comparten una sola consulta. En una prueba con la
  configuración del autor, la CPU bajó de un 16,9 % a cerca de un 10 % de un
  núcleo, con las mismas imágenes en los paneles.
- El emisor USB de `contrib/usb-sender` duerme hasta que hay una imagen
  nueva: de un 1,7 % a un 0,1 % de un núcleo en un panel de prueba. Vuelve a
  instalarlo como dice su README para tenerlo.

## 0.2.13: las pantallas se pausan cuando falta su panel

- Una pantalla cuyo panel está desenchufado, desconectado o apagado ya no se
  pinta, y los datos que solo ella necesita dejan de pedirse. Vuelve sola,
  con una imagen completa, cuando regresa el panel.
- Los paneles USB y las pantallas ESP32 lo hacen solos. En una pantalla
  «Fichero de frame», enciende **Pausar cuando su panel esté desenchufado** y
  elige cómo lo sabe Kiosko: el número de serie USB del panel (**Detectar
  números de serie** los lista), un archivo de latido del emisor o un
  comando.
- Con tres pantallas y un solo panel enchufado: cerca de un 22 % de un
  núcleo antes, cerca de un 7 % después.

## 0.2.12: páginas según el contexto, perfiles de fuentes, widgets JSON

- **Páginas que salen solas** mientras corre un programa, cuando un valor
  pasa de un umbral, en una franja horaria o cuando un widget es urgente. El
  editor dice por qué está una página en pantalla. Mira [Páginas](pages.md).
- **Perfiles de fuentes**: dos mazos de noticias, calendarios separados,
  varias cuentas de GitHub, GitLab o Home Assistant, y cada tesela muestra el
  que elijas. Mira [Fuentes de datos](data-sources.md).
- **Widgets JSON y push**: muestra un valor, una lista o una línea de texto
  de cualquier dirección JSON, o manda datos desde tus propios scripts con un
  token de **Ajustes → Push**. Mira [Widgets JSON y push](rest-webhook.md).
- **Pantallas ESP32**: un modo noche que baja la retroiluminación en las
  horas que elijas (firmware 0.1.4), el editor ofrece las actualizaciones de
  firmware (nunca automáticas) y un instalador web en
  [kioskolcd.dev/flash](https://kioskolcd.dev/flash/) graba una placa nueva
  desde Chrome o Edge.

**Siete plugins nuevos**, en la tienda: **Plugins → Tienda**.

- **art**: una obra de arte de dominio público cada día, de cuatro grandes
  museos.
- **chess**: el problema diario de Lichess, para resolver con un mando o el
  teclado.
- **clocks**: la hora en palabras, en binario, con tubos Nixie, un reloj de
  arena para tu jornada y el Juego de la vida dibujando la hora.
- **electricity**: el precio de la luz por horas y las horas más baratas
  (de momento, la tarifa PVPC de España).
- **network**: latencia, pérdida de paquetes, Wi-Fi, IP pública, Pi-hole o
  AdGuard Home, y un aviso cuando se cae la conexión.
- **runners**: tus runners de CI, sus trabajos y cuánto disco ocupan sus
  cachés.
- **world**: el día y la noche en un mapa del mundo, las ciudades de tu
  equipo y la Tierra vista desde los satélites meteorológicos.

**Plugins actualizados**: calendar 0.4.0 trae **Tu semana en reuniones**;
news, calendar, github, gitlab y homeassistant admiten perfiles de fuentes;
news añade un filtro de temas por tesela.
