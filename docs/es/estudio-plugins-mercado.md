# Plugins que pide el mercado: estudio de productos parecidos a Kiosko

Fecha: 2026-12-07. Compara Kiosko con las pantallas del PC (sensores, AIO y
pantallas táctiles de escritorio), los paneles del hogar, del homelab y de
tinta, los relojes de píxeles, la cartelería digital y los paneles de KPI, y lo
que pide la comunidad. Sale una lista de 50 plugins candidatos, ordenada por
evidencia de mercado, encaje, fuente de datos y esfuerzo. El backlog que
resulta está en los puntos 81 a 84 del [plan](plan.md#pendiente).

## Resumen: el mercado ya pide estos cincuenta plugins

Los mejores candidatos para el backlog de Kiosko son contenidos que el panel muestra solo, sin pedir nada al usuario. Por un lado, contenido de ambiente: el cómic del día, una frase o un dato curioso, la cuenta atrás de la F1, el sol y la luna. Por otro, contenido útil: lo que suena en cualquier sistema operativo, las tareas de la nube, un temporizador con un toque, los cumpleaños y festivos, una hoja de cálculo y el SAI. Estos diez primeros sacan 17 o más puntos de 19 con el baremo de este informe, y ocho se hacen en días (esfuerzo S) con datos locales o sin clave.

Las cifras de popularidad vienen de seis fuentes:
- **TRMNL**: 1.333 recetas con 79.535 instalaciones ([TRMNL](https://usetrmnl.com/recipes.json?sort-by=popularity)).
- **Home Assistant**: 755.830 instalaciones activas ([analytics](https://analytics.home-assistant.io/)).
- **MagicMirror²**: 1.546 módulos ([MagicMirror²](https://modules.magicmirror.builders/data/modules.json)).
- **Tidbyt**, Tronbyt y LaMetric.
- **Catálogos** de cartelería y KPI.
- **Votos y vistas** en Homepage, Glance, el foro de MagicMirror y Hacker News.

Casi ningún fabricante publica instalaciones, así que el orden se apoya en señales indirectas y lo dice cuando no hay cifra.

De los 50 candidatos, 21 son plugins nuevos, 17 mejoras sustanciales de plugins publicados y 12 puntos del plan que ahora tienen evidencia de mercado. Las mejoras son la vía más barata porque reutilizan fuentes que ya existen.

Lo que más filtra la lista son las fuentes que cerraron o se encarecieron en 2024–2026: Instagram, X, Spotify, Strava, Garmin, Oura y Opsgenie. Por eso la lista favorece lo local y lo abierto, y ahí está la ventaja de Kiosko frente a productos de 8 a 86 dólares al mes o al año que dependen de su nube.

Kiosko ya va por delante en agentes, integración continua, impresoras 3D, transporte y aviones. Su hueco más claro es el lado Windows y macOS del propio PC: la música que suena, los sensores de HWiNFO y el micro silenciado.

## Cinco familias de productos enseñan dos cosas: ambiente y utilidad

Los productos parecidos a Kiosko se reparten en cinco familias. Cada una aporta un tipo de evidencia distinto, y todas señalan un patrón común. Lo que más se instala es contenido que se mira de reojo (tiempo, reloj, cómic, deporte, cielo) o que avisa sin que lo pidas (basura, SAI, servidores caídos, energía). Lo interactivo apenas aparece, y eso encaja con una pantalla de un solo toque.

| Familia | Productos de referencia | Mejor señal de popularidad | Lección para Kiosko |
|---|---|---|---|
| Pantallas del PC y su software | Corsair Xeneon Edge, NZXT Kraken, HYTE Nexus, ASUS Ryujin, Lian Li, AIDA64, Stream Deck, Rainmeter | Sin cifras de instalación; estrellas en GitHub y precios del Marketplace de Elgato | Falta el lado de escritorio de Windows y macOS (música, HWiNFO, micro) y los widgets que actúan con un toque |
| Hogar, homelab y tinta | MagicMirror², Home Assistant y HACS, TRMNL, Glance, Homepage, Dashy, Homarr, Skylight y Hearth, kindle-dash | Instalaciones de TRMNL y de Home Assistant | Hay dos públicos: el de ambiente (tinta, espejos) y el de utilidad (Home Assistant, homelab) |
| Relojes de píxeles y gadgets | Tidbyt y Tronbyt, LaMetric, Ulanzi, Divoom, AWTRIX | Ranking de Tidbyt de 2022; cifras de LaMetric sin etiqueta | Las cifras vivas funcionan; los contadores sociales solo cuando el fabricante resuelve la autenticación |
| Cartelería y KPI | Yodeck, ScreenCloud, OptiSigns, Fugo, displai, Screenly, Xibo, Rise, Geckoboard, Databox | Solo Screenly publica uso; el resto, recuento de catálogos | Web, hoja de cálculo y menús están en casi todos los catálogos; Kiosko no tiene ninguno |
| Demanda de la comunidad | Foro de MagicMirror, votos de Homepage y Glance, Hacker News | Vistas y votos | Piden el cielo (ISS), la familia (cumpleaños), el servidor y lo que oye o ve la casa (pájaros, cámaras) |

### Las pantallas del PC venden integración con el escritorio

El Xeneon Edge de Corsair es el ejemplo más completo de esta familia. Trae **unos veinte widgets de serie** ([Corsair](https://www.corsair.com/eu/en/explorer/diy-builder/accessories/xeneon-edge-widgets-explained/)):
- gráficas de sensores;
- notificaciones de Windows;
- multimedia, volumen y cronómetro;
- YouTube, y chat y directo de Twitch;
- URL web e iFrame;
- imagen y vídeo, y pase de fotos;
- lanzador de aplicaciones;
- SimHub.

Además ofrece un SDK de widgets HTML con su propia CLI ([Corsair](https://www.corsair.com/se/en/explorer/diy-builder/accessories/how-to-create-a-custom-widget-for-the-xeneon-edge/)).

El resto del mercado de pantallas para PC:
- **NZXT** apuesta por el GIF con búsqueda en GIPHY y por «Infographic + GIF» con una a tres lecturas. La canción que suena solo sale en el modelo Elite ([NZXT](https://nzxt.com/blogs/news/how-to-put-a-gif-on-your-aio-screen)).
- **HYTE Nexus 3** es gratis y de código abierto (AGPL-3.0) para Windows, macOS y Linux ([HYTE](https://hyte.com/nexus)). Es **el competidor abierto más cercano**, pero su repositorio es joven: 71 estrellas, creado el 2026-06-22 ([GitHub](https://github.com/hello-nexus/nexus)). La versión anterior gastaba unos 3,1 GB de RAM ([Windows Central](https://www.windowscentral.com/hardware/computers-desktops/hyte-y70-touch-review)).
- **ASUS** incluye un año de AIDA64 con el Ryujin III ([ASUS](https://rog.asus.com/cooling/cpu-liquid-coolers/rog-ryujin/rog-ryujin-iii-240-argb/)).
- **Lian Li** vende una pantalla de 8,8″ a 1920×480 por 84,99 $ ([Lian Li](https://lian-li.com/product/8-8inch-universal-screen/)).

En código abierto, turing-smart-screen-python tiene **2.389 estrellas** ([GitHub](https://github.com/mathoudebine/turing-smart-screen-python)), pero su issue con más reacciones, la del consumo en vatios, solo suma seis ([#254](https://github.com/mathoudebine/turing-smart-screen-python/issues/254)). La demanda de esta familia es real, pero está poco medida. AIDA64 admite más de 50 pantallas LCD ([AIDA64](https://www.aida64.com/products/features/external-display-support)). Su hilo de paneles compartidos supera las 552 páginas ([foro](https://forums.aida64.com/topic/13296-share-your-sensorpanels/page/552/)).

El Stream Deck no publica instalaciones. Su top 5 editorial es Volume Controller, Spotify, Weather, Window Mover y Zoom ([Elgato](https://www.elgato.com/eu/hu/explorer/products/stream-deck/top-5-stream-deck-plugins-to-get-started/)). En su Marketplace, HWiNFO Sensor Monitor se vende a 11,99 $ ([Elgato](https://marketplace.elgato.com/stream-deck/plugins)).

En Rainmeter, la skin más popular es un visualizador de audio: Monstercat Visualizer, con 969 estrellas ([GitHub](https://github.com/marcopixel/monstercat-visualizer)).

La lección es doble:
- Los fabricantes ganan con la integración del escritorio (multimedia, volumen, notificaciones, sensores de Windows) y con los botones que hacen algo. Ahí Kiosko está flojo fuera de Linux.
- Ninguno de ellos ofrece agentes, CI, impresoras 3D, transporte o aviones, que Kiosko ya tiene.

### Hogar, homelab y tinta: el tiempo es una de cada seis instalaciones

Estos son los ecosistemas más grandes y los mejor medidos:
- **MagicMirror²**: 1.546 módulos y 24.286 estrellas ([GitHub](https://github.com/MagicMirrorOrg/MagicMirror)).
- **HACS**: 1.368 tarjetas y 6.158 integraciones ([tarjetas](https://data-v2.hacs.xyz/plugin/data.json), [integraciones](https://data-v2.hacs.xyz/integration/data.json)).
- **Home Assistant**: 755.830 instalaciones activas, de las que 597.511 informan de sus integraciones ([analytics](https://analytics.home-assistant.io/)).

TRMNL es el competidor más parecido al Kindle de Kiosko y publica instalaciones por receta. Sus cifras son acumuladas, así que favorecen a las recetas antiguas:
- El tiempo suma **13.120 instalaciones, en torno al 16,5 % del total**.
- La etiqueta «life» suma 10.758, frente a 1.264 de KPI, 93 de comercio electrónico y 78 de marketing ([TRMNL](https://usetrmnl.com/recipes.json?sort-by=popularity)).
- Sus unos 140 plugins nativos no tienen cifras públicas ([TRMNL](https://trmnl.com/integrations)).

En homelab, los paneles autoalojados son enormes:
- Glance tiene 38.524 estrellas ([GitHub](https://github.com/glanceapp/glance)).
- Homepage tiene 33.980 y 165 widgets de servicios ([GitHub](https://github.com/gethomepage/homepage)).
- Dashy tiene 27.166 ([GitHub](https://github.com/Lissy93/dashy/blob/master/docs/widgets.md)).

Las pantallas familiares cobran justo por lo que Kiosko podría dar en local:
- Hearth Family Membership cuesta 86,40 $ al año ([DAKboard](https://dakboard.com/c/comparisons/dakboard-vs-hearth/)).
- Mango Pro cuesta 59,99 $ al año ([DAKboard](https://dakboard.com/c/comparisons/dakboard-vs-mango-display/)).
- Hearth dice que planificar las comidas es su función más pedida ([Hearth](https://hearthdisplay.com/blogs/hearth-at-home/introducing-meal-planning-a-new-way-to-approach-mealtime)).

En tinta, kindle-dash tiene 1.404 estrellas ([GitHub](https://github.com/pascalw/kindle-dash)) e Inkycal 1.481 ([GitHub](https://github.com/aceinnolab/Inkycal)). Su cesta mínima es agenda, tiempo, tareas, xkcd o chiste, cuenta atrás, QR y captura web. A Kiosko solo le faltan tres piezas: tareas de la nube, cómic y captura web.

Esto revela dos públicos con gustos distintos:
- **Ambiente**: el tiempo, el cómic, el arte, la frase, la F1 y el cielo dominan en tinta y espejos.
- **Utilidad**: la basura, la energía, la agenda y los servidores dominan en Home Assistant y homelab.

El homelab, además, gira en torno a unos 25 servicios que se agrupan en familias. Por eso conviene un plugin por familia, con adaptadores, y no uno por servicio.

### Los relojes de píxeles premian las cifras vivas

El ranking de Tidbyt de 2022 cuenta los aparatos con cada app instalada, aunque solo publica los puestos, no las cifras ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)):

| Puesto | App |
|---|---|
| 1 | Tiempo |
| 2 | Reloj |
| 3 | Bolsa |
| 4 | Salida y puesta del sol |
| 5 | Béisbol |
| 6 | Foto |
| 7 | Fase lunar |
| 8 | Spotify |
| 9 | Cripto |
| 10 | Arcade Classics |

Modal compró Tidbyt en 2024 y dejó de fabricar aparatos ([Modal](https://modal.com/blog/tidbyt-is-joining-modal)). La comunidad sigue con Tronbyt y sus 1.097 apps. Las categorías más grandes son utilidades (276), entretenimiento (158), transporte (124) y deportes (118) ([Tronbyt](https://github.com/tronbyt/apps)).

LaMetric enseña cifras sin decir si son instalaciones o valoraciones ([LaMetric](https://apps.lametric.com/)):
- radio, 2.274;
- contador de suscriptores de YouTube, 1.044;
- Instagram, 937;
- Netatmo, 703, la primera de Smart Home.

El Ulanzi TC001 trae de fábrica reloj, tiempo, pomodoro, cronómetro, marcador, cuenta atrás y contadores de YouTube, TikTok e Instagram ([Ulanzi](https://www.ulanzi.com/blogs/knowledges/ulanzi-tc001-vs-tc002-comparison)). AWTRIX pasó a AWTRIX NG con licencia PolyForm **no comercial**, así que su código no sirve como base ([GitHub](https://github.com/Blueforcer/awtrix-ng)).

El uso de IA en pantallas baratas confirma lo que Kiosko ya hace con `usage` y `agents`. Por ejemplo, token-tv tiene 200 estrellas ([GitHub](https://github.com/click6067-ship-it/token-tv)).

Esta familia deja dos lecciones:
- En un panel pequeño funcionan las cifras vivas: el marcador, el sol, un contador.
- Los contadores sociales solo triunfan donde la nube del fabricante resuelve la autenticación. Kiosko corre en local, así que cada usuario necesitaría su propia clave.

### La cartelería y los KPI cobran de 8 a 51 dólares al mes por sala

**Los catálogos de cartelería.** Yodeck tiene más de 147 apps ([Yodeck](https://www.yodeck.com/apps/)). Ordena el uso en oficinas así, sin porcentajes ([Yodeck](https://www.yodeck.com/use-cases/digital-signage-impact-no-1/)):
1. relojes;
2. tiempo;
3. redes sociales;
4. noticias;
5. Power BI y Tableau.

Screenly es el único que publica uso real. En 24 horas, su app de reloj tuvo **unos 1,22 millones de peticiones y 745.000 visitas**, y la del tiempo unos 1,68 millones de peticiones y más de 370.000 visitas ([Screenly](https://www.screenly.io/blog/2026/07/02/free-digital-signage-app-library/)).

He contado por categorías 10 catálogos: Yodeck, OptiSigns, ScreenCloud, Fugo, displai, Screenly, Xibo, TelemetryTV, Rise y TRMNL.

| Categoría | Catálogos que la tienen | ¿La tiene Kiosko? |
|---|---|---|
| Web o iframe | 8 de 10 | No |
| Panel de BI | 7 de 10 | Solo Grafana |
| Hoja de cálculo | 7 de 10 | No |
| Presentaciones | 6 de 10 | No |
| Redes sociales | 6 de 10 | No |
| Menús | 5 de 10 | No |

El dato más útil para Kiosko sale de 2017: en colegios, la hoja de Google era el **cuarto widget más usado** ([Rise Vision](https://www.risevision.com/blog/top_10_display_widgets_used_by_schools)). TelemetryTV retiró sus apps de Facebook e Instagram ([TelemetryTV](https://docs.telemetrytv.com/docs/troubleshooting-apps)).

**Los KPI.** Geckoboard destaca HubSpot, Salesforce, Zendesk, Aircall, Google Sheets, Shopify, Google Analytics, Excel, Jira e Intercom ([Geckoboard](https://www.geckoboard.com/integrations/)).

**Las salas de reuniones** son un negocio aparte:
- Microsoft documenta el check-in y la reserva por QR en los paneles de Teams ([Microsoft](https://learn.microsoft.com/microsoftteams/devices/reserving-rooms-with-a-qr-code)).
- Joan cuesta **desde 51 $ al mes** más cuotas por usuario y por pantalla, frente a **8 $ al mes por sala** de TRMNL Booking ([TRMNL](https://trmnl.com/booking/joan-alternative)).
- En ISE 2026 se presentaron paneles de tinta que gastan «100 veces menos» que un iPad ([UC Today](https://www.uctoday.com/devices-workspace-tech/ise-2026-meeting-room-booking-systems-now-use-100x-less-power-than-ipads-heres-why-that-changes-everything/)).

Lo que diferencia a Kiosko aquí es que corre en local, se maneja con un toque y no pide cuenta en ninguna nube.

### La demanda de la comunidad apunta al cielo, la familia y el servidor

El foro de MagicMirror tiene una sección de peticiones. Entre los hilos abiertos desde 2024, estos son los más vistos:

| Petición | Vistas |
|---|---|
| Seguir la ISS ([foro](https://forum.magicmirror.builders/topic/18485/iss-tracker)) | 36.213 |
| Lista de cumpleaños ([foro](https://forum.magicmirror.builders/topic/19382/birthdaylist-discontinued)) | 24.905 |
| Tiempo aeronáutico METAR/TAF ([foro](https://forum.magicmirror.builders/topic/18557/can-anyone-revive-aviationwx-pilotwx-or-taf)) | 15.059 |
| Datos JSON desde un archivo ([foro](https://forum.magicmirror.builders/topic/19690/module-to-display-json-data-from-a-file)) | 8.326 |
| Solar con SolisCloud ([foro](https://forum.magicmirror.builders/topic/18448/soliscloud-solar-pv)) | 6.720 |
| Estación meteorológica propia ([foro](https://forum.magicmirror.builders/topic/19982/use-local-data-from-weatherstation)) | 4.860 |
| Contador HomeWizard ([foro](https://forum.magicmirror.builders/topic/18342/homewizard-p1-meter)) | 4.796 |
| Pasos y salud ([foro](https://forum.magicmirror.builders/topic/19565/step-counter-or-health-data)) | 2.868 |
| The Far Side ([foro](https://forum.magicmirror.builders/topic/19325/daily-farside-comic)) | 2.797 |
| Mundial de fútbol ([foro](https://forum.magicmirror.builders/topic/20255/world-cup-page)) | 2.784 |
| Tiempo marino ([foro](https://forum.magicmirror.builders/topic/20000/mmm-marineweather)) | 2.719 |
| TickTick ([foro](https://forum.magicmirror.builders/topic/18661/ticktick-module)) | 2.712 |
| Calendario de la basura ([foro](https://forum.magicmirror.builders/topic/18706/trash-schedule-module)) | 2.418 |
| Cargador del coche con EVCC ([foro](https://forum.magicmirror.builders/topic/19049/evcc-dashboard-mm-module)) | 1.182 |

En Homepage, las peticiones de widgets más votadas son:
- your-spotify, **85 votos**, la petición más votada ([#5810](https://github.com/gethomepage/homepage/discussions/5810));
- Actual Budget, 66 ([#4302](https://github.com/gethomepage/homepage/discussions/4302));
- SparkyFitness, 62 ([#6344](https://github.com/gethomepage/homepage/discussions/6344));
- Ollama, 48 ([#3532](https://github.com/gethomepage/homepage/discussions/3532));
- tareas locales, 39 ([#1630](https://github.com/gethomepage/homepage/discussions/1630));
- Backrest, 30 ([#4767](https://github.com/gethomepage/homepage/discussions/4767));
- juegos gratis de Epic, 27 ([#4768](https://github.com/gethomepage/homepage/discussions/4768));
- horarios de oración, 24 ([#3924](https://github.com/gethomepage/homepage/discussions/3924));
- SAI de APC, 21 ([#4426](https://github.com/gethomepage/homepage/discussions/4426)).

En Glance, las issues con más reacciones son:
- CalDAV, 17 ([#902](https://github.com/glanceapp/glance/issues/902));
- tareas, 12 ([#67](https://github.com/glanceapp/glance/issues/67));
- Proxmox, 12 ([#349](https://github.com/glanceapp/glance/issues/349));
- contenedores, 12 ([#478](https://github.com/glanceapp/glance/issues/478)).

En Hacker News, los paneles caseros más votados fueron:
- un marco de tinta que oye pájaros, **2.391 puntos** ([HN](https://news.ycombinator.com/item?id=49711544));
- MomBoard, un panel familiar, 2.106 ([HN](https://news.ycombinator.com/item?id=42135520));
- un Kindle usado como monitor, 421 ([HN](https://news.ycombinator.com/item?id=41154410)).

No pude acceder ni a Reddit ni al foro de Home Assistant, así que esta foto se queda sin la comunidad más grande.

## Cuatro criterios puntúan cada candidato sobre 19

Cada candidato recibe cuatro notas, que la tabla de la sección siguiente muestra en este orden: D·A·F·E.

**Total = 2·D + A + F + E** (máximo 19). La demanda pesa el doble porque el encargo pide ordenar por evidencia de mercado.

Las cuatro notas son estas:

| Nota | Qué mide | Valores |
|---|---|---|
| **D** (demanda) | Fuerza de la evidencia de mercado | **5**: señal fuerte en tres o más ecosistemas con cifras grandes (más de 1.000 instalaciones en TRMNL, más de 10.000 en Home Assistant o más de 10.000 vistas), o de serie en productos comerciales.<br>**4**: señal fuerte en dos ecosistemas.<br>**3**: cifras moderadas, de cientos, o presencia en catálogos sin cifras.<br>**2**: una sola señal modesta.<br>**1**: anecdótica. |
| **A** (encaje) | Si cabe en Kiosko tal como es | **3**: funciona en la barra de 1920×462, en un panel de 320×240, en el Kindle y en el navegador, en Linux, Windows y macOS, sin sonido y con un toque como mucho.<br>**2**: tiene una restricción seria: un solo sistema operativo, muchos fotogramas por segundo, inútil en tinta, o problemas de privacidad o de seguridad.<br>**1**: choca con un principio del proyecto. |
| **F** (fuente) | Viabilidad de los datos hoy | **3**: local, o gratis sin clave y estable.<br>**2**: clave gratuita u OAuth, algo sin verificar o un endpoint no oficial.<br>**1**: frágil, de pago, contra los términos de uso o con licencia dudosa. |
| **E** (esfuerzo) | Coste de hacerlo | S = 3, S–M = 2,5, M = 2, M–L = 1,5, L = 1. |

Cuatro reglas se aplican a todos por igual:

1. **Alcance.** Una idea de un solo país pierde un punto de D, porque el alcance global cuenta más. Por eso los carburantes y el tráfico de la DGT bajan, y la luz europea sube frente a la sola PVPC que ya existe.
2. **Solo cuenta la evidencia de lo nuevo.** En las mejoras, la demanda que se puntúa es la de lo que añaden, no la de lo que ya existe. Por ejemplo, la cuenta atrás de `mirror` ya está; puntúan los «días desde» y el reinicio con un toque.
3. **No gastar en lo que no se ve.** Es parte de A. Un candidato que necesita trabajar aunque nadie lo mire baja a A2, como el visualizador, o a A1, como la captura web y el simulador de carreras. Todos los demás deben pedir datos solo mientras un widget los muestra y compartir la fuente entre widgets, como ya hace el núcleo.
4. **Desempate.** A igualdad de total, va antes el de más demanda y después el de menos esfuerzo.

**Qué no entra en la lista:** nada de lo que hace un plugin publicado. Por ejemplo:
- el polen ya está en `mirror`;
- el flujo de energía con Home Assistant, en `homeassistant`;
- los espectadores en directo, en `streaming`;
- Ollama local, en `llm`.

Las mejoras solo entran si añaden una función nueva para otro público u otro sistema operativo, y van marcadas como MEJORA.

## Los 50 candidatos: 21 nuevos, 17 mejoras y 12 puntos del plan

Las tablas siguen el orden del baremo. Cómo leer las columnas:
- **Estado**:
  - NUEVO: no está en Kiosko ni en su plan.
  - PLAN n: ya es un punto del plan de Kiosko, con su número.
  - MEJORA de \<plugin\>: amplía un plugin publicado.
- **Esf.**: el esfuerzo.
- **Punt.**: el total y su desglose D·A·F·E.
- **Cifras sin etiqueta**: las cifras de LaMetric no dicen si son instalaciones o valoraciones.
- **Estrellas**: «★» son estrellas en GitHub.

### Del 1 al 10: lo diario y lo doméstico, con 17 puntos o más

| # | Candidato | Qué muestra en el panel | Evidencia de mercado | Datos y condiciones | Esf. | Estado | Punt. |
|---|---|---|---|---|---|---|---|
| 1 | `kiosko-plugin-comics` | La tira del día a lo ancho de una barra o en el Kindle | **Popularidad:** en TRMNL, 36 recetas de cómics suman unas 6.408 instalaciones; Calvin and Hobbes 1.549 ([TRMNL](https://trmnl.com/recipes/calvin-and-hobbes-comics-27184)) y xkcd 1.028 + 677 ([TRMNL](https://trmnl.com/recipes/xkcd-18267)).<br>**Comunidad:** hilo de The Far Side en MagicMirror con 2.797 vistas ([foro](https://forum.magicmirror.builders/topic/19325/daily-farside-comic)).<br>**Productos:** xkcd viene en Inkycal ([GitHub](https://github.com/aceinnolab/Inkycal)) | **Fuente:** JSON de xkcd sin clave ([xkcd](https://xkcd.com/info.0.json)), y webcómics con RSS y permiso.<br>**Riesgo:** la licencia CC BY-NC de xkcd está sin verificar.<br>**Excluido:** GoComics, por su muro de pago (ver descartes) | S | NUEVO | 18 (5·3·2·3) |
| 2 | mejora de `mirror`: «nowplaying» en Windows y macOS (puede salir como `kiosko-plugin-media`) | Lo que suena con su carátula, la línea de letra actual, pausa con un toque, y escuchas de Last.fm o ListenBrainz | **Productos:** widget Media de serie en el Xeneon Edge ([Corsair](https://www.corsair.com/eu/en/explorer/diy-builder/accessories/xeneon-edge-widgets-explained/)) y canción actual en el Kraken Elite ([NZXT](https://nzxt.com/blogs/news/how-to-put-a-gif-on-your-aio-screen)).<br>**Comunidad:** your-spotify es la petición más votada de Homepage, con 85 votos ([#5810](https://github.com/gethomepage/homepage/discussions/5810)); turing #240 ([GitHub](https://github.com/mathoudebine/turing-smart-screen-python/issues/240)); MMM-NowPlayingOnSpotify 210★ ([GitHub](https://github.com/raywo/MMM-NowPlayingOnSpotify)).<br>**Ranking:** Spotify es la 8.ª app de Tidbyt ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)) | **Windows:** SMTC, sin verificar desde Node.<br>**macOS:** la 15.4 cortó MediaRemote; lo rodea `mediaremote-adapter` ([aviso](https://forum.keyboardmaestro.com/t/beware-upgrading-to-macos-15-4-if-you-need-now-playing-data/40285), [GitHub](https://github.com/ungive/mediaremote-adapter)).<br>**Letras:** LRCLIB tiene servidor MIT, pero cada letra tiene sus derechos; mostrar solo la línea actual ([GitHub](https://github.com/tranxuanthang/lrclib)).<br>**Escuchas:** Last.fm, con clave gratuita ([API](https://www.last.fm/api/show/user.getRecentTracks)).<br>**Excluido:** la Web API de Spotify (ver descartes) | M | MEJORA de mirror | 17 (5·3·2·2) |
| 3 | mejora de `mirror`: tareas de la nube (puede salir como `kiosko-plugin-tasks`) | Tareas de hoy y vencidas de Todoist, Microsoft To Do, Google Tasks, CalDAV o Vikunja; un toque la marca hecha | **Popularidad en Home Assistant:** tareas locales 48.533, CalDAV 14.829, Google Tasks 2.993 y Todoist 2.858 ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** hilo de TickTick con 2.712 vistas ([foro](https://forum.magicmirror.builders/topic/18661/ticktick-module)), 39 votos en Homepage ([#1630](https://github.com/gethomepage/homepage/discussions/1630)), 12 reacciones en Glance ([#67](https://github.com/glanceapp/glance/issues/67)) y MMM-Todoist 169★ ([GitHub](https://github.com/cbrooker/MMM-Todoist)).<br>**Productos:** TRMNL integra Todoist, To Do y Google Tasks de forma nativa ([TRMNL](https://trmnl.com/integrations)) | **Todoist:** API v1; la REST v2 y la Sync v9 cierran (aviso del 2025-12-03) ([Doist](https://groups.google.com/a/doist.com/g/todoist-api/c/brwENjfT_tk)).<br>**Microsoft y Google:** OAuth, sin verificar para una app de escritorio.<br>**Local:** CalDAV VTODO.<br>**Apple:** Recordatorios solo vía Atajos y push | M | MEJORA de mirror (y PLAN 49 para Todoist) | 17 (5·3·2·2) |
| 4 | `kiosko-plugin-daily` | Frase, chiste, dato curioso, palabra del día en el idioma que aprendes y una pregunta con la respuesta tras un toque | **Popularidad en TRMNL:** Dad Jokes 1.338 ([TRMNL](https://trmnl.com/recipes/dad-jokes-619)), Stoic Quotes 646 ([TRMNL](https://trmnl.com/recipes/stoic-quotes-19343)), Word of the Day 621 ([TRMNL](https://trmnl.com/recipes/word-of-the-day-eng-33259)), y Cat Facts y Useless Facts 548 y 530 ([TRMNL](https://usetrmnl.com/recipes.json?sort-by=popularity)).<br>**Ranking:** en Tidbyt, frases (They Said So) es la 33.ª y palabra del día la 48.ª ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)) | **Fuente:** feed destacado de Wikimedia, sin clave y probado en `es` ([API](https://api.wikimedia.org/feed/v1/wikipedia/es/featured/2026/12/07)); también Wikiquote y Wiktionary (CC BY-SA), Wikidata (CC0) y AnkiConnect en local.<br>**Excluido:** Pokémon (propiedad de Nintendo).<br>No repite `compliments` ni `onthisday` | S | NUEVO | 17 (4·3·3·3) |
| 5 | `kiosko-plugin-sports`, fase 1: Fórmula 1 | Cuenta atrás al próximo GP y a cada sesión, y la clasificación de pilotos y de equipos | **Popularidad:** en TRMNL, Formula 1 Races tiene 1.406 instalaciones ([TRMNL](https://trmnl.com/recipes/formula-1-races-11914)) y la F1 suma unas 2.750–2.800 en total.<br>**Comunidad:** f1_sensor 459★ ([GitHub](https://github.com/Nicxe/f1_sensor)) y MMM-Formula1 ([GitHub](https://github.com/ianperrin/MMM-Formula1)).<br>**Ranking:** 42.ª en Tidbyt ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)) | **Fuente:** Jolpica, sucesor de Ergast, sin clave; pide un User-Agent propio porque uno de navegador recibe 403 ([API](https://api.jolpi.ca/ergast/f1/current/next/), [GitHub](https://github.com/jolpica/jolpica-f1)).<br>**De pago:** OpenF1 en tiempo real ([OpenF1](https://openf1.org/docs)).<br>Texto y colores, sin logos | S | PLAN 17 | 17 (4·3·3·3) |
| 6 | mejora de `weather`: sol y luna | Salida y puesta, horas doradas, arco del sol, luz ganada desde el solsticio, salida de la luna y próximas fases | **Ranking:** en Tidbyt, salida y puesta es la 4.ª y fase lunar la 7.ª ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)).<br>**Popularidad:** LaMetric Sunrise 135, sin etiqueta ([LaMetric](https://apps.lametric.com/apps/sunrise___sunset/12120)); en TRMNL, unas 1.091 instalaciones en 9 recetas, Sunrise and Sunset 271 ([TRMNL](https://trmnl.com/recipes/sunrise-and-sunset-29557)).<br>**Comunidad:** horizon-card 694★ ([GitHub](https://github.com/rejuvenate/lovelace-horizon-card)) | **Fuente:** cálculo local con la librería astronómica que ya usa `world`; sin red | S | MEJORA de weather | 17 (4·3·3·3) |
| 7 | `kiosko-plugin-timer` | Pomodoro, temporizadores, cronómetro, marcador y recordatorios de agua o pausa; empieza con un toque y avisa a pantalla completa | **Productos:** cronómetro de serie en el Xeneon Edge ([Corsair](https://www.corsair.com/eu/en/explorer/diy-builder/accessories/xeneon-edge-widgets-explained/)); pomodoro y marcador de fábrica en Ulanzi ([Ulanzi](https://www.ulanzi.com/blogs/knowledges/ulanzi-tc001-vs-tc002-comparison)) y Divoom ([divoom-cli](https://docs.rs/crate/divoom-cli/0.1.38)).<br>**Popularidad:** LaMetric Pomodoro 155, sin etiqueta ([LaMetric](https://apps.lametric.com/apps/pomodoro_timer/8803)); Hydration Tracking de Garmin, más de 5 M de descargas ([the5krunner](https://the5krunner.com/2026/01/15/top-100-garmin-connect-iq-apps/)).<br>**Comunidad:** MyStreamTimer 104★ ([GitHub](https://github.com/jamesmontemagno/MyStreamTimer)) | **Fuente:** local, sin red | S | NUEVO | 17 (4·3·3·3) |
| 8 | mejora de `calendar`: cumpleaños y festivos | Próximos cumpleaños con la edad, festivos de tu región y puentes | **Comunidad:** el hilo «birthdaylist» tiene 24.905 vistas ([foro](https://forum.magicmirror.builders/topic/19382/birthdaylist-discontinued)); Anniversaries 196★ ([GitHub](https://github.com/pinkywafer/Anniversaries)).<br>**Popularidad en TRMNL:** Birthday Calendar 205 ([TRMNL](https://trmnl.com/recipes/birthday-calendar-225941)) y Upcoming Holidays 133 ([TRMNL](https://usetrmnl.com/recipes.json?sort-by=popularity)) | **Fuente:** Nager.Date, sin clave, probado con ES ([API](https://date.nager.at/api/v3/NextPublicHolidays/ES)), y vCard o CardDAV del usuario | S | MEJORA de calendar | 17 (4·3·3·3) |
| 9 | `kiosko-plugin-sheet` | Google Sheets (CSV publicado), Excel, CSV local o Airtable como cifra grande con objetivo, tabla corta o ranking | **Catálogos:** 7 de 10 de cartelería; Google Sheets y Excel en el top 10 de Geckoboard ([Geckoboard](https://www.geckoboard.com/integrations/)).<br>**Uso:** cuarto widget en colegios en 2017 ([Rise](https://www.risevision.com/blog/top_10_display_widgets_used_by_schools)).<br>**Comunidad:** hilo «JSON desde un archivo» con 8.326 vistas ([foro](https://forum.magicmirror.builders/topic/19690/module-to-display-json-data-from-a-file)) | **Fuentes:** CSV publicado sin clave, público por diseño; Graph para Excel; token de Airtable.<br>Amplía los widgets JSON del núcleo | S | NUEVO | 17 (4·3·3·3) |
| 10 | `kiosko-plugin-ups` | El SAI en batería, su carga y autonomía; a pantalla completa cuando se va la luz | **Popularidad:** NUT en 27.539 instalaciones de Home Assistant ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** PeaNUT 1.757★ ([GitHub](https://github.com/Brandawg93/PeaNUT)); 21 votos en Homepage ([#4426](https://github.com/gethomepage/homepage/discussions/4426)) | **Fuentes:** NUT por TCP 3493, en local ([protocolo](https://networkupstools.org/docs/developer-guide.chunked/net-protocol.html)), apcupsd y UPower | S | NUEVO | 17 (4·3·3·3) |

### Del 11 al 21: homelab, energía y cielo, con 15,5 a 16,5 puntos

| # | Candidato | Qué muestra en el panel | Evidencia de mercado | Datos y condiciones | Esf. | Estado | Punt. |
|---|---|---|---|---|---|---|---|
| 11 | `kiosko-plugin-servers` | Proxmox VE y PBS, TrueNAS, Unraid y Synology, más Glances, Beszel o Netdata: máquinas, VM y LXC, discos y alertas | **Popularidad en Home Assistant:** Synology DSM 54.002, Proxmox VE 10.725 y Glances 8.186 ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** LXC 26 y Unraid 23 votos en Homepage ([discusiones](https://github.com/gethomepage/homepage/discussions/1399)); Proxmox 12 reacciones en Glance ([#349](https://github.com/glanceapp/glance/issues/349)).<br>**Hardware:** proyectos para la LCD de 960×376 de los NAS AOOSTAR ([GitHub](https://github.com/phyrexia/aoostar-lcd-cards)) | **Fuentes:** token de Proxmox; API de Unraid desde la 7.2 ([Unraid](https://docs.unraid.net/API/)); TrueNAS y DSM con usuario.<br>**Pendiente:** TrueNAS y DSM, sin verificar | M–L | NUEVO | 16,5 (5·3·2·1,5) |
| 12 | `kiosko-plugin-home-energy` | Solar ahora y hoy, batería, vertido y contador con coste, sin Home Assistant (con él ya está `homeassistant`) | **Popularidad en Home Assistant:** panel de energía configurado en 253.828 instalaciones; Enphase 11.447, Fronius 10.997, SolarEdge 7.075 y HomeWizard 22.129 ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** SolisCloud 6.720 vistas ([foro](https://forum.magicmirror.builders/topic/18448/soliscloud-solar-pv)) y HomeWizard 4.796 ([foro](https://forum.magicmirror.builders/topic/18342/homewizard-p1-meter)); power-flow-card-plus 1.225★ ([GitHub](https://github.com/flixlix/power-flow-card-plus)) y OpenDTU 2.220★ ([GitHub](https://github.com/tbnobody/OpenDTU)) | **Locales:** Fronius ([HA](https://www.home-assistant.io/integrations/fronius/)) y HomeWizard ([HA](https://www.home-assistant.io/integrations/homewizard/)).<br>**Con token:** Enphase, con un token que caduca ([HA](https://www.home-assistant.io/integrations/enphase_envoy/)).<br>**España:** Datadis, con 2 días o más de retraso ([wwwhatsnew](https://wwwhatsnew.com/2026/11/10/datadis-consultar-consumo-horario-luz-contador-gratis-autorizar)).<br>**Frágiles:** las nubes de Huawei, Solis y Growatt | M–L | NUEVO | 16,5 (5·3·2·1,5) |
| 13 | `kiosko-plugin-docker` | Contenedores caídos, sin salud o reiniciándose, e imágenes y sistema con actualizaciones pendientes | **Productos:** widgets nativos de contenedores en Glance ([docs](https://github.com/glanceapp/glance/blob/main/docs/configuration.md)).<br>**Comunidad:** monitor_docker 418★ ([GitHub](https://github.com/ualex73/monitor_docker)); 12 y 6 reacciones en Glance ([#478](https://github.com/glanceapp/glance/issues/478), [#120](https://github.com/glanceapp/glance/issues/120)); Dockhand 26 y Komodo 22 votos en Homepage ([#6198](https://github.com/gethomepage/homepage/discussions/6198), [#5288](https://github.com/gethomepage/homepage/discussions/5288)) | **Fuente:** socket local de Docker o Podman, sin clave; leer solo lo necesario | S–M | NUEVO | 16,5 (4·3·3·2,5) |
| 14 | mejora de `fractals`: salvapantallas | Paisaje Shan Shui infinito, lluvia digital, logo que rebota y campo de estrellas, como interludio | **Popularidad:** Shan Shui tiene 1.290 instalaciones en TRMNL ([TRMNL](https://trmnl.com/recipes/shan-shui-chinese-landscape-14789)); shan-shui-inf 6.527★, MIT ([GitHub](https://github.com/LingDong-/shan-shui-inf)).<br>**Ranking en Tidbyt:** Arcade Classics 10.º, Nyan Cat 14.º, lluvia digital 19.º y logo de DVD 24.º ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)) | **Fuente:** dibujo local.<br>**Riesgo:** Nyan Cat y el logo de DVD son marcas; hacer versiones propias | S–M | MEJORA de fractals | 16,5 (4·3·3·2,5) |
| 15 | mejora de `weather`: el tiempo en contexto | «¿Es normal para hoy?», qué ponerse, lluvia en las próximas dos horas e índice UV | **Popularidad en TRMNL:** «Is this weather normal?» 647 ([TRMNL](https://trmnl.com/recipes/is-this-weather-normal-377387)) y «What to Wear» 521 ([TRMNL](https://trmnl.com/recipes/what-to-wear-weather-forecast-182853)); el tiempo es en torno al 16,5 % de sus instalaciones.<br>**Home Assistant:** OpenUV en 2.967 instalaciones ([analytics](https://analytics.home-assistant.io/)) | **Fuente:** Open-Meteo sin clave; el UV va en su API de calidad del aire ([Open-Meteo](https://open-meteo.com/en/docs/air-quality-api)).<br>**Pendiente:** la climatología y la lluvia cada 15 minutos, sin verificar.<br>El polen ya está en `mirror` | S | MEJORA de weather | 16 (4·3·2·3) |
| 16 | `kiosko-plugin-bins` | Qué contenedor sale hoy o mañana, con su color | **Comunidad:** waste_collection_schedule tiene 2.350★, puesto 11 de 6.158 integraciones de HACS, con 979 proveedores y ninguno español ([GitHub](https://github.com/mampfes/hacs_waste_collection_schedule), [HACS](https://data-v2.hacs.xyz/integration/data.json)); hilo de 2.418 vistas ([foro](https://forum.magicmirror.builders/topic/18706/trash-schedule-module)).<br>**Productos:** Bin Days nativo en TRMNL ([TRMNL](https://trmnl.com/integrations)) | **Fuente:** ICS municipal o reglas propias, sin scrapers.<br>**Mercados:** Reino Unido, Alemania, Países Bajos y Australia; poco uso en España | S | NUEVO | 16 (4·3·2·3) |
| 17 | `kiosko-plugin-space` | Próximo lanzamiento, la ISS y sus pasos visibles, índice Kp y aurora, y los planetas de esta noche | **Comunidad:** el hilo de la ISS tiene 36.213 vistas ([foro](https://forum.magicmirror.builders/topic/18485/iss-tracker)); un rastreador de la ISS con ESP32 sacó 75 puntos en HN ([HN](https://news.ycombinator.com/item?id=44399123)).<br>**Popularidad en TRMNL:** ISS Tracker Map 234 ([TRMNL](https://trmnl.com/recipes/iss-tracker-map-135652)), Next Rocket Launch 202 ([TRMNL](https://trmnl.com/recipes/next-rocket-launch-28575)) y Night Sky 200 ([TRMNL](https://trmnl.com/recipes/night-sky-290823)).<br>**Home Assistant:** ISS 1.874 y Launch Library 411 ([analytics](https://analytics.home-assistant.io/)) | **Fuentes:** Launch Library 2, con 15 peticiones por hora sin clave ([TheSpaceDevs](https://thespacedevs.com/llapi)); wheretheiss ([API](https://api.wheretheiss.at/v1/satellites/25544)); Kp de NOAA ([SWPC](https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json)); TLE de CelesTrak con SGP4 en local | M | PLAN 63 (ampliado más allá de APOD y EPIC) | 16 (4·3·3·2) |
| 18 | `kiosko-plugin-family` | Tareas de casa por persona, estrellas y premios con un toque, y la lista de la compra | **Productos:** es función de pago en Hearth y Mango, de 60 a 86 $ al año ([DAKboard](https://dakboard.com/c/comparisons/dakboard-vs-hearth/), [DAKboard](https://dakboard.com/c/comparisons/dakboard-vs-mango-display/)).<br>**Comunidad:** Donetick 2.810★ ([GitHub](https://github.com/donetick/donetick)) y Grocy 9.734★ ([GitHub](https://github.com/grocy/grocy)); MomBoard sacó 2.106 puntos en HN ([HN](https://news.ycombinator.com/item?id=42135520)) | **Fuentes:** datos propios editables desde el móvil, o las API de Donetick y Grocy.<br>**Riesgo:** Bring! no es oficial | M | PLAN 49 (añadir premios y rachas) | 16 (4·3·3·2) |
| 19 | mejora de `calendar`: mes y semana por persona, CalDAV | Mes o semana con una columna o un color por persona, desde ICS o CalDAV | **Comunidad:** calendar-card-pro 1.350★, puesto 10 de 1.368 tarjetas de HACS ([GitHub](https://github.com/alexpfau/calendar-card-pro)); MagInkCal 3.265★ ([GitHub](https://github.com/speedyg0nz/MagInkCal)); CalDAV 17 reacciones en Glance ([#902](https://github.com/glanceapp/glance/issues/902)).<br>**Popularidad en TRMNL:** Simple Calendar 2.247 ([TRMNL](https://trmnl.com/recipes/simple-calendar-11023)) | **Fuentes:** ICS, que ya funciona; CalDAV con usuario; Google y Microsoft con OAuth, sin verificar | S–M | MEJORA de calendar (junto al PLAN 42) | 15,5 (4·3·2·2,5) |
| 20 | `kiosko-plugin-cameras` (eventos de Frigate) | La última detección (persona, coche, paquete) con su recorte; la cámara solo sale cuando pasa algo | **Comunidad:** Frigate 38.287★ ([GitHub](https://github.com/blakeblackshear/frigate)); advanced-camera-card 1.238★ ([GitHub](https://github.com/dermotduffy/advanced-camera-card)).<br>**Home Assistant:** UniFi Protect en 26.874 instalaciones ([analytics](https://analytics.home-assistant.io/)) | **Fuente:** API local de Frigate; evita decodificar vídeo y encaja con no gastar.<br>**Privacidad:** nada sale de la máquina.<br>Para quien tiene Home Assistant ya está `homeassistant` | S–M | PLAN 23 | 15,5 (4·2·3·2,5) |
| 21 | mejora de `electricity`: Europa y CO₂ | Precio horario de otros mercados europeos, intensidad de CO₂ de la red y las horas más limpias | **Home Assistant:** Tibber 11.815 y Nord Pool 7.185 ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** HomeAssistant-OctopusEnergy 1.057★ ([GitHub](https://github.com/BottlecapDave/HomeAssistant-OctopusEnergy)).<br>**TRMNL:** EU Day Ahead 36 ([TRMNL](https://trmnl.com/recipes/eu-energy-day-ahead-prices-70055)) | **Fuentes probadas, sin clave:** energy-charts ([API](https://api.energy-charts.info/price?bzn=DE-LU)) e intensidad de carbono del Reino Unido ([API](https://api.carbonintensity.org.uk/intensity)).<br>**Con token gratuito:** ENTSO-E.<br>**Riesgo:** Nord Pool podría limitar la redistribución (sin verificar) | S–M | MEJORA de electricity | 15,5 (4·3·2·2,5) |

### Del 22 al 34: hogar, deportes y oficina, con 14,5 a 15 puntos

| # | Candidato | Qué muestra en el panel | Evidencia de mercado | Datos y condiciones | Esf. | Estado | Punt. |
|---|---|---|---|---|---|---|---|
| 22 | `kiosko-plugin-menu` | Menú de la semana en casa o en el comedor; en un local, la carta con alérgenos y «agotado» con un toque | **Productos:** planificar comidas es la función más pedida de Hearth ([Hearth](https://hearthdisplay.com/blogs/hearth-at-home/introducing-meal-planning-a-new-way-to-approach-mealtime)).<br>**Comunidad:** Mealie 14.097★ ([GitHub](https://github.com/mealie-recipes/mealie)).<br>**Catálogos:** menús en 5 de 10, como Menu Board y Meal Schedules de Screenly ([Screenly](https://www.screenly.io/apps/)) y DSMenu de Yodeck ([Yodeck](https://www.yodeck.com/apps/)); uso sin métrica | **Fuentes:** Mealie, Tandoor o Grocy con token, datos propios o `sheet` | M | NUEVO | 15 (4·3·2·2) |
| 23 | `kiosko-plugin-weather-station` | Lo que mide tu estación: viento y ráfagas, lluvia de hoy, presión y su tendencia, y sensores interiores | **Home Assistant:** Netatmo 24.767 y Ecowitt 16.468 ([analytics](https://analytics.home-assistant.io/)).<br>**LaMetric:** Netatmo 703, sin etiqueta ([LaMetric](https://apps.lametric.com/apps/display_for_netatmo_weather_station/2061)).<br>**Comunidad:** hilo de 4.860 vistas ([foro](https://forum.magicmirror.builders/topic/19982/use-local-data-from-weatherstation)).<br>**Productos:** Netatmo y Tempest nativos en TRMNL ([TRMNL](https://trmnl.com/integrations)) | **Fuentes:** Ecowitt en local, Netatmo con OAuth y Tempest con token.<br>**Pendiente:** Netatmo y Tempest, sin verificar | M | PLAN 41 | 15 (4·3·2·2) |
| 24 | mejora de `network`: VPN, router y Starlink | Nodos de Tailscale, Headscale, NetBird o WireGuard en línea; el router (UniFi, OPNsense, pfSense, Fritz!Box, MikroTik); Starlink | **Home Assistant:** UniFi 45.763, Tailscale 5.344 y Starlink 3.532 ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** en Homepage, Headscale 15 + 19 votos y Tailscale 12 + 12 + 9 ([#4265](https://github.com/gethomepage/homepage/discussions/4265), [#6531](https://github.com/gethomepage/homepage/discussions/6531)) | **Locales:** `tailscale status --json` y Fritz! por TR-064.<br>**Starlink:** por gRPC; quitó la ubicación en mayo de 2026 ([GitHub](https://github.com/sparky8512/starlink-grpc-tools)).<br>**Con clave:** UniFi y OPNsense | M | MEJORA de network | 15 (4·3·2·2) |
| 25 | `kiosko-plugin-birds` | Qué pájaros se oyeron hoy cerca, el último con su nombre e imagen | **Comunidad:** en HN, un marco de tinta que oye pájaros sacó 2.391 puntos ([HN](https://news.ycombinator.com/item?id=49711544)) y BirdNET-Go con cámaras 630 ([HN](https://news.ycombinator.com/item?id=49511856)); BirdNET-Go 2.511★ ([GitHub](https://github.com/tphakala/birdnet-go)) | **Fuentes:** BirdNET-Go en local o la API pública de BirdWeather, probada ([API](https://app.birdweather.com/api/v1/stations/1/detections?limit=1)).<br>**Riesgo:** el modelo BirdNET es CC BY-NC-SA según su proyecto (sin verificar) | M (L con audio propio) | NUEVO | 15 (4·3·2·2) |
| 26 | mejora de `video`: fondo animado con lecturas encima | Un GIF o vídeo propio de fondo y de una a tres lecturas encima (CPU, GPU, hora) | **Productos:** «Image or GIF» en los LCD de iCUE ([Corsair](https://www.corsair.com/ca/en/explorer/diy-builder/accessories/icue-link-aio-lcd-what-can-i-use-the-screen-for/)), «Infographic + GIF» en NZXT ([NZXT](https://nzxt.com/blogs/news/how-to-put-a-gif-on-your-aio-screen)) y GIF en el Ryujin III ([ASUS](https://rog.asus.com/cooling/cpu-liquid-coolers/rog-ryujin/rog-ryujin-iii-240-argb/)).<br>**Comunidad:** turing #267 ([GitHub](https://github.com/mathoudebine/turing-smart-screen-python/issues/267)) | **Fuente:** archivos locales.<br>**Pendiente:** GIPHY, con clave, sin verificar.<br>**Coste:** vigilar la memoria del compositor; no sirve en tinta | M | MEJORA de video | 15 (4·2·3·2) |
| 27 | mejora de `uptime`: estado de proveedores | Si GitHub, Claude, Cloudflare o npm tienen incidencias; en silencio cuando todo va bien | **Comunidad en HN:** el postmortem de Cloudflare sacó 1.465 puntos ([HN](https://news.ycombinator.com/item?id=45973709)) y una caída de servicios de IA, 404 ([HN](https://news.ycombinator.com/item?id=49551096)).<br>**Productos:** Status Pages nativo en TRMNL ([TRMNL](https://trmnl.com/integrations)) | **Fuente:** JSON público de Statuspage, probado ([GitHub Status](https://www.githubstatus.com/api/v2/summary.json), [Claude Status](https://status.claude.com/api/v2/status.json)) | S | MEJORA de uptime | 15 (3·3·3·3) |
| 28 | mejora de `flights`: METAR y TAF | El tiempo de tu aeropuerto decodificado: viento, visibilidad, techo y categoría de vuelo en color | **Comunidad:** el hilo de AviationWX/TAF tiene 15.059 vistas ([foro](https://forum.magicmirror.builders/topic/18557/can-anyone-revive-aviationwx-pilotwx-or-taf)).<br>**Popularidad:** METAR 81 en TRMNL ([TRMNL](https://usetrmnl.com/recipes.json?sort-by=popularity)); 101.ª en Tidbyt ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)) | **Fuente:** aviationweather.gov, sin clave, probado ([API](https://aviationweather.gov/api/data/metar?ids=LEMI,LEMD&format=json)) | S | MEJORA de flights | 15 (3·3·3·3) |
| 29 | mejora de `mirror`: cuentas atrás y «días desde» | Varias cuentas atrás, «días sin…» que se reinicia con un toque, su récord y mantenimientos pendientes | **Popularidad:** Countdown 234 en TRMNL ([TRMNL](https://trmnl.com/recipes/countdown-16789)).<br>**Productos:** «Days Since» nativo en TRMNL ([TRMNL](https://trmnl.com/integrations)); carteles de «días sin accidentes» de Rise ([Rise](https://www.risevision.com/solutions/days-since-last-accident)) y Screenly ([Screenly](https://www.screenly.io/manufacturing/safety-scoreboard-incident-countdown-boards/)) | **Fuente:** local | S | MEJORA de mirror | 15 (3·3·3·3) |
| 30 | `kiosko-plugin-sports`, fase 2: fútbol y ligas | Tu equipo: próximo partido con cuenta atrás, marcador en directo y clasificación | **Ranking en Tidbyt:** béisbol 5.º y fútbol 15.º ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)).<br>**Catálogos:** 118 apps de deporte en Tronbyt ([Tronbyt](https://github.com/tronbyt/apps)).<br>**Comunidad:** hilo del Mundial con 2.784 vistas ([foro](https://forum.magicmirror.builders/topic/20255/world-cup-page)); ha-teamtracker 397★ ([GitHub](https://github.com/vasqued2/ha-teamtracker)) | **Fuentes:** football-data.org gratis con clave, incluye LaLiga ([cobertura](https://www.football-data.org/coverage)); TheSportsDB con la clave pública 123 ([API](https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php?id=4335)); API-Football, 100 peticiones al día.<br>**Riesgo:** ESPN no es oficial (riesgo de términos de uso) y los escudos son marcas | M–L | PLAN 17 | 14,5 (4·3·2·1,5) |
| 31 | `kiosko-plugin-media-server` | Lo último añadido a Plex, Jellyfin, Emby o Navidrome, quién está viendo, lo próximo de Sonarr y Radarr, y las peticiones de Seerr | **Home Assistant:** Plex 20.124, Jellyfin 9.364, Sonarr 5.132 y Radarr 4.603 ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** 10 y 11 reacciones en Glance ([#475](https://github.com/glanceapp/glance/issues/475), [#90](https://github.com/glanceapp/glance/issues/90)); upcoming-media-card 448★ ([GitHub](https://github.com/custom-cards/upcoming-media-card)).<br>**Popularidad:** Trending Movies 366 en TRMNL ([TRMNL](https://trmnl.com/recipes/trending-movies-30888)) | **Fuentes:** claves locales de cada servidor, y TMDB con atribución.<br>**Riesgo:** mantenerlo neutral, sin indexadores | M–L | NUEVO | 14,5 (4·3·2·1,5) |
| 32 | `kiosko-plugin-rooms` | La sala libre u ocupada en color, «libre hasta las 11:30», la rejilla del pasillo y reserva por QR | **Productos:** reserva por QR en los paneles de Teams ([Microsoft](https://learn.microsoft.com/microsoftteams/devices/reserving-rooms-with-a-qr-code)); Joan desde 51 $ al mes y TRMNL Booking a 8 $ al mes por sala ([TRMNL](https://trmnl.com/booking/joan-alternative)); paneles de tinta en ISE 2026 ([UC Today](https://www.uctoday.com/devices-workspace-tech/ise-2026-meeting-room-booking-systems-now-use-100x-less-power-than-ipads-heres-why-that-changes-everything/)).<br>Uso sin métrica | **Para leer:** ICS en local.<br>**Para reservar:** CalDAV, Graph o Google | S–M para leer, L para reservar | NUEVO | 14,5 (3·3·3·2,5) |
| 33 | `kiosko-plugin-ev` (con evcc) | Batería y autonomía del coche, si carga y cuándo acaba, y el reparto solar del cargador | **Comunidad:** evcc 7.700★ ([GitHub](https://github.com/evcc-io/evcc)); hilo de EVCC con 1.182 vistas ([foro](https://forum.magicmirror.builders/topic/19049/evcc-dashboard-mm-module)).<br>**Home Assistant:** Tesla Wall Connector 7.433 y Wallbox 2.931 ([analytics](https://analytics.home-assistant.io/)) | **Fuentes:** REST local de evcc; Tesla Fleet API con registro.<br>**Riesgo:** para el resto de marcas solo hay librerías no oficiales | S (evcc) a M | PLAN 33 | 14,5 (3·3·3·2,5) |
| 34 | `kiosko-plugin-notices` | Avisos y bienvenidas de una oficina, tienda o comunidad, programados, con aviso urgente a pantalla completa | **Catálogos:** Noticeboard y Emergency Alerts en ScreenCloud ([ScreenCloud](https://screencloud.com/apps)), OptiSigns ([OptiSigns](https://discover.optisigns.com/app-store)) y Emergency Alert en Xibo ([Xibo](https://account.xibosignage.com/manual/en/layouts_editor_widgets)).<br>Uso sin métrica | **Fuente:** local, más el push que ya existe | S–M | NUEVO | 14,5 (3·3·3·2,5) |

### Del 35 al 50: PC, nichos y lo que choca con los principios, con 10 a 14 puntos

| # | Candidato | Qué muestra en el panel | Evidencia de mercado | Datos y condiciones | Esf. | Estado | Punt. |
|---|---|---|---|---|---|---|---|
| 35 | `kiosko-plugin-hwinfo` (HWiNFO y AIDA64) | Cualquier sensor de HWiNFO o AIDA64 en Windows: voltajes, VRM y consumos que lm-sensors no ve | **Comunidad:** hwinfo-streamdeck 262★ ([GitHub](https://github.com/moeilijk/hwinfo-streamdeck)); turing #254 ([GitHub](https://github.com/mathoudebine/turing-smart-screen-python/issues/254)).<br>**Productos:** HWiNFO Sensor Monitor, a 11,99 $ en el Marketplace de Elgato ([Elgato](https://marketplace.elgato.com/stream-deck/plugins)); hilo de paneles de AIDA64 de más de 552 páginas ([foro](https://forums.aida64.com/topic/13296-share-your-sensorpanels/page/552/)) | **Fuente:** memoria compartida de HWiNFO.<br>**Límites:** la versión gratuita la corta a las 12 horas ([foro HWiNFO](https://www.hwinfo.com/forum/threads/shared-memory-12-hour-limit-popup.8326/)); AIDA64 es de pago y su exportación está sin verificar; solo Windows | M | NUEVO | 14 (4·2·2·2) |
| 36 | mejora de `calls`: micro, volumen y reunión | Micro silenciado o abierto en rojo, el volumen de salida y el estado de la reunión; silencia con un toque | **Productos:** Volume Controller y Zoom en el top 5 de Elgato ([Elgato](https://www.elgato.com/eu/hu/explorer/products/stream-deck/top-5-stream-deck-plugins-to-get-started/)); MuteDeck en su Marketplace ([Elgato](https://marketplace.elgato.com/product/mutedeck-for-teams-a81ce5f4-b932-492b-b6d4-4fd22e30b5c8)).<br>**Comunidad:** streamdeck-googlemeet 396★ ([GitHub](https://github.com/ChrisRegado/streamdeck-googlemeet)) | **Fuentes:** pactl en Linux, Core Audio en Windows y macOS, y MuteDeck en `localhost:3491`.<br>**Riesgo:** la API de terceros de Teams puede retirarse (MC1266901) ([Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/5866166/retirement-of-legacy-third-party-meeting-and-call)) | M | MEJORA de calls | 14 (4·2·2·2) |
| 37 | `kiosko-plugin-social` (con la parte de creador) | Seguidores y suscriptores de tus canales, y quién de los que sigues está en directo | **Popularidad:** contador de suscriptores de YouTube 1.044 en LaMetric, el 4.º de su tienda, sin etiqueta ([LaMetric](https://apps.lametric.com/apps/subscriber_counter/4837)).<br>**Productos:** contadores de fábrica en Ulanzi ([Ulanzi](https://www.ulanzi.com/blogs/knowledges/ulanzi-tc001-vs-tc002-comparison)); redes sociales, 3.ª categoría en oficinas según Yodeck ([Yodeck](https://www.yodeck.com/use-cases/digital-signage-impact-no-1/)).<br>**Contraste:** YouTube solo tiene 50 instalaciones en TRMNL | **Fuentes:** YouTube Data API con clave, con la cuota compartida con `streaming`; total de seguidores de Twitch ([Twitch](https://discuss.dev.twitch.com/t/follows-endpoints-and-eventsub-subscription-type-are-now-available-in-open-beta/43322)); Bluesky y Mastodon abiertos (sin verificar).<br>**Excluidos:** Instagram y X | M | PLAN 15 y 51 | 14 (4·3·1·2) |
| 38 | `kiosko-plugin-deals` (con los juegos gratis de Epic) | Juegos de tu lista de deseos rebajados y los gratis de esta semana en Epic | **Popularidad:** Steam Deals 490 en TRMNL ([TRMNL](https://trmnl.com/recipes/steam-deals-of-the-day-18131)); Epic Games Store en 2.035 instalaciones de Home Assistant ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** 27 votos en Homepage ([#4768](https://github.com/gethomepage/homepage/discussions/4768)) | **Fuentes:** endpoint no oficial de Epic, probado ([Epic](https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=es-ES&country=ES)), e IsThereAnyDeal con clave gratuita | S | PLAN 55 | 14 (3·3·2·3) |
| 39 | mejora de `clocks`: progreso del año y reloj literario | Barra del día, del trimestre o del año, la vida en semanas, y la hora con una cita literaria | **Ranking:** Date Progress es la 25.ª en Tidbyt ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)).<br>**Popularidad en TRMNL:** Quarter Progress 236 ([TRMNL](https://trmnl.com/recipes/quarter-progress-212805)), Life in Weeks 191 ([TRMNL](https://trmnl.com/recipes/your-life-in-weeks-22415)) y Literature Clock 355 ([TRMNL](https://trmnl.com/recipes/literature-clock-11141)).<br>**Comunidad:** literature-clock 722★ ([GitHub](https://github.com/JohsEnevoldsen/literature-clock)) | **Fuente:** local.<br>**Riesgo:** la licencia del corpus de citas figura como NOASSERTION; verificarla antes | S | MEJORA de clocks | 14 (3·3·2·3) |
| 40 | `kiosko-plugin-backups` | Último respaldo bueno de cada trabajo, su antigüedad y lo que falló | **Comunidad:** en Homepage, Backrest 30 votos ([#4767](https://github.com/gethomepage/homepage/discussions/4767)) y Duplicati 26 ([#5133](https://github.com/gethomepage/homepage/discussions/5133)); Healthchecks 10.592★ ([GitHub](https://github.com/healthchecks/healthchecks)) | **Fuentes, todas locales:** `restic snapshots --json`, borg y Kopia; las API de Backrest y Duplicati; PBS; `tmutil` en macOS; Healthchecks | M | NUEVO | 14 (3·3·3·2) |
| 41 | mejora de `board`: Jira y el sprint | El tablero de Jira y el sprint actual: puntos hechos, días que quedan y lo bloqueado | **Catálogos:** Jira en el top 10 de Geckoboard ([Geckoboard](https://www.geckoboard.com/integrations/)); 10 widgets de Jira en Smashing ([Smashing](https://github-wiki-see.page/m/Smashing/smashing/wiki/Additional-Widgets)); también en Databox ([Databox](https://databox.com/integrations)) y Plecto ([Plecto](https://www.plecto.com/integrations/)).<br>Uso sin métrica | **Fuente:** REST de Jira con token o PAT | S–M | MEJORA de board | 13,5 (3·3·2·2,5) |
| 42 | `kiosko-plugin-incidents` (guardias y errores) | Quién está de guardia, los incidentes abiertos y los errores nuevos de Sentry | **Catálogos:** PagerDuty en Geckoboard ([Geckoboard](https://www.geckoboard.com/integrations/)) y Databox ([Databox](https://databox.com/integrations)); 5 widgets de errores en Smashing ([Smashing](https://github-wiki-see.page/m/Smashing/smashing/wiki/Additional-Widgets)).<br>**Productos:** Context Board vende Sentry en pantalla por 6 $ al mes ([Context Board](https://contextbolt.com/board/integrations/sentry-dashboard/)) | **Fuentes:** PagerDuty `/oncalls` con token ([go-pagerduty](https://pkg.go.dev/github.com/PagerDuty/go-pagerduty)), la API de Sentry ([Sentry](https://docs.sentry.io/api/events/list-an-organizations-issues)) y GlitchTip.<br>**Excluido:** Opsgenie, que cierra | S–M | NUEVO | 13,5 (3·3·2·2,5) |
| 43 | `kiosko-plugin-fuel` | Precio del combustible en tus gasolineras y la más barata cerca | **Home Assistant:** Tankerkönig en 6.968 instalaciones ([analytics](https://analytics.home-assistant.io/)).<br>**Comunidad:** MMM-Fuel ([GitHub](https://github.com/fewieden/MMM-Fuel)) y ha-gas-station-spain 62★ ([GitHub](https://github.com/miguelangellv/ha-gas-station-spain)).<br>Pierde un punto por ser de pocos países | **España:** REST del MITECO sin registro; dio 503 el 2026-12-07 y el ministerio reconoce cortes ([datos.gob.es](https://datos.gob.es/es/catalogo/e05068001-precio-de-carburantes-en-las-gasolineras-espanolas), [FAQ](https://www.miteco.gob.es/es/energia/hidrocarburos-nuevos-combustibles/risp/faq.html)).<br>**Alemania:** Tankerkönig con clave gratuita | S (España) a M | NUEVO | 13,5 (3·3·2·2,5) |
| 44 | `kiosko-plugin-webshot` | Captura de una web o un panel (Grafana, Home Assistant, cualquier URL) como imagen, sobre todo para el Kindle | **Catálogos:** web o iframe en 8 de 10.<br>**Productos:** Web URL e iFrame de serie en el Xeneon Edge ([Corsair](https://www.corsair.com/eu/en/explorer/diy-builder/accessories/xeneon-edge-widgets-explained/)); Screenshot nativo en TRMNL ([TRMNL](https://trmnl.com/integrations)).<br>**Comunidad:** hass-lovelace-kindle-screensaver 670★ ([GitHub](https://github.com/sibbl/hass-lovelace-kindle-screensaver)) y kindle-dash 1.404★ ([GitHub](https://github.com/pascalw/kindle-dash)) | **Fuente:** Chromium sin cabeza.<br>**Choca con no gastar:** capturar solo con la tesela a la vista y a intervalos largos.<br>**Fase 2:** puente para widgets HTML de NZXT e iCUE | L | NUEVO | 13 (4·1·3·1) |
| 45 | `kiosko-plugin-visualizer` | El espectro del audio que suena, como widget o interludio, con los colores del tema | **Comunidad:** Monstercat Visualizer 969★, la skin más popular de Rainmeter ([GitHub](https://github.com/marcopixel/monstercat-visualizer), [tema](https://github.com/topics/rainmeter-skin)); nzxt-esc 68★ ([GitHub](https://github.com/mrgogo7/nzxt-esc)).<br>**Productos:** canal de visualizador en Divoom ([Homey](https://community.homey.app/t/app-pro-divoom-pixoo64/151658)) | **Fuente:** captura local, con PipeWire o con WASAPI en modo loopback; macOS sin verificar.<br>**Coste:** CPU alta a muchos fps; nada en tinta | M | PLAN 34 | 13 (3·2·3·2) |
| 46 | `kiosko-plugin-actions` (botonera) | Botones que lanzan apps, atajos, escenas o macros con un toque | **Productos:** el Stream Deck como categoría entera; SuperMacro y Win Tools en el top 5 de BarRaider ([BarRaider](https://barraider.com/)); Launch App de serie en el Xeneon Edge ([Corsair](https://www.corsair.com/eu/en/explorer/diy-builder/accessories/xeneon-edge-widgets-explained/)).<br>**Comunidad:** Droptop Four 262★ ([GitHub](https://github.com/Droptop-Four/Droptop-Four)).<br>Instalaciones sin métrica | **Fuente:** local.<br>**Seguridad:** lista blanca, confirmación y nada de shell desde pantallas remotas | M | NUEVO | 13 (3·2·3·2) |
| 47 | mejora de `github` + `package-stats` | Calendario de contribuciones de 52×7 (cabe en una barra), estrellas y descargas de tus paquetes | **Ranking:** GitHub es la 88.ª en Tidbyt ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)).<br>**Catálogos:** 12 apps en Tronbyt ([Tronbyt](https://github.com/tronbyt/apps)).<br>**Productos:** Commit Graph nativo en TRMNL ([TRMNL](https://trmnl.com/integrations)) | **Fuentes:** API de GitHub; descargas de npm, PyPI y crates sin clave | S | MEJORA de github + PLAN 44 | 13 (2·3·3·3) |
| 48 | `kiosko-plugin-power` | Vatios del PC (CPU, GPU y total), kWh del día y su coste, y el conector 12V-2x6 de la GPU | **Comunidad:** «watts», la issue con más reacciones de turing-smart-screen, con 6 ([#254](https://github.com/mathoudebine/turing-smart-screen-python/issues/254)); RTXLens 51★ ([GitHub](https://github.com/Codeh4ck/RTXLens)); en HN, limitar el PC en horas caras sacó 98 puntos ([HN](https://news.ycombinator.com/item?id=43547835)) | **Fuentes:** RAPL en Linux, NVML en NVIDIA, y Shelly o Tasmota en local.<br>**Pendiente:** macOS y AMD, sin verificar | M | PLAN 46 | 12 (3·2·2·2) |
| 49 | `kiosko-plugin-ai-radar` | Modelos nuevos y en tendencia (Hugging Face, Ollama, OpenRouter), con su precio por token y si caben en tu GPU | **Popularidad en TRMNL:** LLM Benchmark Leaders 271 ([TRMNL](https://trmnl.com/recipes/llm-benchmark-leaders-101445)) y OpenRouter Drops, nueva ([TRMNL](https://trmnl.com/recipes?sort-by=popularity)).<br>**Comunidad:** Ollama 48 votos en Homepage, aunque lo local ya lo cubre `llm` ([#3532](https://github.com/gethomepage/homepage/discussions/3532)) | **Fuentes:** API públicas de Hugging Face, arXiv, Ollama y OpenRouter.<br>**Pendiente:** sus límites, sin verificar | M | PLAN 47 | 11 (2·3·2·2) |
| 50 | `kiosko-plugin-simracing` | Cuadro de mandos de simulador: marcha, revoluciones, deltas y banderas, a 20–30 fps | **Productos:** widget de SimHub de serie en el Xeneon Edge, en cuatro tamaños ([Corsair](https://www.corsair.com/us/sl/explorer/gamer/monitors/how-to-use-xeneon-edge-as-a-dashboard-for-sim-racing/)); «Nearly all DDUs run on SimHub» ([SimRacingCockpit](https://simracingcockpit.com/sim-racing-dashboard/)).<br>**Comunidad:** Simulator-Controller 467★ ([GitHub](https://github.com/SeriousOldMan/Simulator-Controller)) y StreamDeckSimHubPlugin 126★ ([GitHub](https://github.com/pre-martin/StreamDeckSimHubPlugin)) | **Fuente:** SimHub o la telemetría UDP de cada juego (sin verificar).<br>**Límites:** Windows y muchos fps | L | NUEVO | 10 (3·1·2·1) |

Tres patrones se ven en la lista:

1. **Las mejoras se concentran arriba.** Reutilizan fuentes que ya existen y solo añaden lo que falta. Doce de los 21 primeros puestos son mejoras de un plugin publicado o puntos del plan.
2. **Los nuevos de homelab puntúan alto por demanda y bajo por esfuerzo.** Servidores, energía, Docker y copias de seguridad están detrás de casi todo lo que piden Home Assistant y Homepage, pero cada uno exige varios adaptadores.
3. **Los últimos puestos no son malas ideas.** La captura web, el visualizador, la botonera y el simulador de carreras tienen demanda. Caen porque chocan con un principio de Kiosko: no gastar en lo que no se ve, un solo toque sin riesgos o funcionar en todos los sistemas operativos.

## Tres oleadas convierten la lista en backlog

**Oleada 1: victorias rápidas (12 candidatos).** Cumplen tres condiciones: esfuerzo S, datos locales o sin clave y 15 puntos o más. Son:
- 1, cómics;
- 4, `daily`;
- 5, F1;
- 6, sol y luna;
- 7, `timer`;
- 8, cumpleaños y festivos;
- 9, `sheet`;
- 10, `ups`;
- 15, el tiempo en contexto;
- 27, estado de proveedores;
- 28, METAR;
- 29, «días desde».

Seis de ellas son mejoras de `weather`, `calendar`, `uptime`, `flights` y `mirror`, así que no añaden dependencias. De las tres piezas que le faltan al Kindle frente a kindle-dash e Inkycal, esta oleada cubre el cómic. Las tareas llegan en la oleada 2 y la captura web queda en espera.

**Oleada 2: lo de esfuerzo M con demanda alta (12 candidatos).** Son:
- 2, la música en Windows y macOS;
- 3, tareas de la nube;
- 11, servidores;
- 12, energía solar sin Home Assistant;
- 13, Docker;
- 14, salvapantallas;
- 16, basura;
- 17, espacio;
- 18, familia;
- 19, vistas de calendario;
- 20, eventos de Frigate;
- 21, luz europea y CO₂.

Las dos primeras cierran el hueco frente a Corsair, NZXT y HYTE en el escritorio. Las de homelab conviene hacerlas como familias con adaptadores, empezando por el adaptador con más instalaciones:
- en servidores, Synology y Proxmox;
- en energía, Fronius y HomeWizard por ser locales;
- en tareas, Todoist y CalDAV.

**Oleada 3: el resto, por puesto (22 candidatos).** Son los puestos 22 a 26, 30 a 43 y 47 a 49. Merecen atención especial:
- **Fútbol (30):** sus fuentes con clave y los escudos como marcas piden cuidado.
- **Redes sociales (37):** su fuente es la peor puntuada.
- **Hardware de Windows (35 y 36):** son las únicas que necesitan un ayudante nativo.

**En espera de una decisión de principios (4 candidatos).** Son la captura web (44), el visualizador (45), la botonera (46) y el simulador de carreras (50). Cada uno necesita antes una regla del proyecto:
- cuánto puede gastar un Chromium sin cabeza;
- cuántos fotogramas por segundo admite el núcleo;
- qué acciones locales puede lanzar un toque y desde qué pantallas.

**Ángulo España y Europa.** Varios candidatos tienen un adaptador local que conviene anotar, aunque no puntúe más:
- Nager.Date con los festivos por comunidad (8);
- Datadis en la energía (12);
- la luz europea, que saca `electricity` de la sola PVPC (21);
- los carburantes del MITECO (43);
- el tráfico de la DGT, en la reserva.

### La reserva: diecisiete ideas justo por debajo del corte

Estas ideas tienen evidencia, pero menos que los 50, o encajan peor. Si un candidato se cae al diseñarlo, el siguiente sale de aquí, en este orden:

| Idea | Qué mostraría | Por qué queda fuera | Evidencia |
|---|---|---|---|
| `mqtt` | Cualquier tema de MQTT como cifra o lista | Lo cubren en parte los widgets JSON y el push | MMM-MQTT 63★ ([GitHub](https://github.com/ottopaulsen/MMM-MQTT)) |
| Notificaciones de escritorio | Las notificaciones de Windows y macOS en el panel | Las API de Windows y macOS están sin verificar; hay riesgo de privacidad | De serie en el Xeneon Edge ([Corsair](https://www.corsair.com/eu/en/explorer/diy-builder/accessories/xeneon-edge-widgets-explained/)) |
| `helpdesk` | Colas y tiempos de Zendesk o Freshdesk | Demanda de oficina, débil en el público de TRMNL | Guía de Zendesk en TV de Geckoboard ([Geckoboard](https://www.geckoboard.com/blog/how-to-create-a-tv-dashboard-for-zendesk/)) |
| `sea` | Olas, mareas y viento en la costa | Nicho costero | Hilo de 2.719 vistas ([foro](https://forum.magicmirror.builders/topic/20000/mmm-marineweather)); Open-Meteo Marine, probado ([API](https://open-meteo.com/en/docs/marine-weather-api)) |
| `schedule` | Timbres y horario escolar | Colegios; solapa con `calendar` | Cuenta atrás de entrada al colegio en Rise ([Rise](https://risevision.com/template-details/school-start-countdown)); horario en papel electrónico, 221 puntos en HN ([HN](https://news.ycombinator.com/item?id=42408546)) |
| Tiempo de pantalla | Horas por app o por categoría hoy | Privacidad; HYTE ya lo trae | ActivityWatch 19.960★ ([GitHub](https://github.com/ActivityWatch/activitywatch)) |
| `almanac` | Horarios de oración y calendario lunar chino | Encaja con el punto 57 (idiomas) | 24 votos en Homepage ([#3924](https://github.com/gethomepage/homepage/discussions/3924)); adhan-js, MIT ([GitHub](https://github.com/batoulapps/adhan-js)) |
| `venue` | Aforo, caritas de satisfacción y abierto o cerrado | Pequeño comercio; la parte de abierto o cerrado no tiene métrica | Screenly con Density ([Screenly](https://www.screenly.io/tutorials/density)) |
| Tráfico de tu ruta (PLAN 14), con adaptador de la DGT | Minutos a la oficina hoy frente a lo normal | `mirror` ya pinta el mapa; TomTom pide clave | MMM-Traffic 162★ ([GitHub](https://github.com/saml-dev/MMM-Traffic)); DATEX II de la DGT, probado ([DGT](https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml)) |
| Bicis compartidas (mejora de `transit`) | Bicis y anclajes libres en tu estación (GBFS) | Demanda baja | CitiBike es la 68.ª en Tidbyt ([Tidbyt](https://discuss.tidbyt.com/t/app-ranking/3333)) |
| Sensores BLE (PLAN 36) | Aranet4, Xiaomi y plantas | SwitchBot ya está hecho; el resto, por fabricante | Xiaomi BLE en 28.969 instalaciones de Home Assistant ([analytics](https://analytics.home-assistant.io/)) |
| Amigos de juego (PLAN 31) | Amigos conectados y a qué juegan | Las librerías de Xbox y PSN no son oficiales | Xbox en 22.455 y PSN en 11.359 instalaciones de Home Assistant ([analytics](https://analytics.home-assistant.io/)) |
| Estado de la partida | Vida, munición y ronda de CS2 o Dota | Nicho y por juego | CounterStrike2GSI 185★ ([GitHub](https://github.com/antonpup/CounterStrike2GSI)) |
| `budget` | Gasto del mes frente al presupuesto | Datos sensibles | 66 votos en Homepage ([#4302](https://github.com/gethomepage/homepage/discussions/4302)); Actual 30.748★ ([GitHub](https://github.com/actualbudget/actual)) |
| Analítica web (PLAN 43) | Visitantes ahora y páginas del día | Demanda de oficina; GA4 encabeza Databox | Integraciones de Databox ([Databox](https://databox.com/integrations)) |
| Ventas (PLAN 45) | Ventas e ingresos del día | Etiqueta de comercio electrónico con solo 93 instalaciones en TRMNL | Recetas de TRMNL ([TRMNL](https://usetrmnl.com/recipes.json?sort-by=popularity)) |
| Lectura (PLAN 54) | Libro actual, páginas y racha | Evidencia modesta | BookLore 42 votos en Homepage ([#5625](https://github.com/gethomepage/homepage/discussions/5625)); hilo de Goodreads de 1.595 vistas ([foro](https://forum.magicmirror.builders/topic/20224/is-there-a-goodreads-module-for-magic-mirror)) |

### Cuatro hallazgos que no son plugins

El estudio deja cuatro trabajos que no caben en un plugin. Conviene llevarlos a otra parte del backlog.

**1. Apagar el panel cuando el equipo se bloquea o queda inactivo.** Kiosko ya baja el brillo de noche (`night`) y apaga la pantalla cuando todos sus widgets están en reposo (`sleepWhenIdle`), pero no mira si la sesión está bloqueada ni si nadie toca el teclado. Es de lo más pedido en turing-smart-screen ([#687](https://github.com/mathoudebine/turing-smart-screen-python/issues/687), [#531](https://github.com/mathoudebine/turing-smart-screen-python/issues/531)) y aplica de lleno el principio de no gastar.

**2. Una galería de plantillas en la tienda (PLAN 8).** Imitaría lo que hacen nzxt-esc ([GitHub](https://github.com/mrgogo7/nzxt-esc)) y el hilo de paneles de AIDA64.

**3. Kiosko como servidor MCP.** Sería la respuesta al agente de IA de TRMNL ([TRMNL](https://help.trmnl.com/en/articles/14130438-ai-agent)).

**4. Aparatos y competidores que vigilar.** Entre los aparatos nuevos que soportar:
- **pantallas baratas con ESP32 tipo GeekMagic SmallTV:** smalltv-mod tiene 203★ ([GitHub](https://github.com/giovi321/smalltv-mod)), y token-tv les manda imágenes sin cambiar el firmware;
- **las LCD de los NAS AOOSTAR;**
- **la pantalla de tinta de la Steam Machine:** Valve la publicó con licencia MIT ([GamingOnLinux](https://www.gamingonlinux.com/2026/07/valve-open-source-the-steam-machine-e-ink-screen-so-you-can-make-your-own/)).

En competidores, conviene seguir el SDK de HYTE Nexus 3.

**El argumento local también vende.** En España, los bloqueos de Cloudflare ligados a LaLiga rompieron servicios en la nube ([HN](https://news.ycombinator.com/item?id=47738883)). Un panel que lee en local no depende de ellos.

## Lo que la evidencia descarta, aplaza o no sabe

### Descartes y aplazamientos

| Idea | Decisión | Motivo | Fuente |
|---|---|---|---|
| Instagram | Descartada | La Basic Display API cerró el 2024-12-04; solo quedan las cuentas Business y Creator. TelemetryTV retiró sus apps | [Meta](https://developers.facebook.com/blog/post/2024/09/04/update-on-instagram-basic-display-api), [TechCrunch](https://techcrunch.com/2024/12/06/instagram-locks-out-developers-of-third-party-consumer-apps) |
| X (Twitter) | Descartada | Pago por uso con créditos prepagados desde 2026 | [X](https://docs.x.com/x-api/getting-started/pricing) |
| Web API de Spotify | Aplazada | El modo desarrollo pide Premium y admite 5 usuarios por Client ID; se anunció el 2026-02-06 y se aplicó entre febrero y marzo, con cambios de cuota en julio. El nº 2 usa la sesión del sistema operativo en su lugar | [Spotify](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security), [TechCrunch](https://techcrunch.com/2026/02/06/spotify-changes-developer-mode-api-to-require-premium-accounts-limits-test-users/), [cuotas](https://developer.spotify.com/blog/2026-07-23-web-api-quota-updates) |
| Clasificación de un club de Strava | Descartada | Desde noviembre de 2024 una app no puede enseñar los datos de un usuario a otros. Un panel personal de Strava sí está permitido | [Strava](https://support.strava.com/hc/en-us/articles/31798729397773-API-Agreement-Update-How-Data-Appears-on-3rd-Party-Apps), [Cycling Weekly](https://www.cyclingweekly.com/news/strava-blocks-other-apps-from-using-leaderboard-and-segment-data), [términos](https://www.strava.com/legal/api) |
| League of Legends (Riot) | Descartada | Su política prohíbe dar ventaja competitiva con información que el cliente no muestra | [Riot](https://support-developer.riotgames.com/hc/en-us/articles/22698698001939) |
| GoComics, The Far Side, The New Yorker | Descartadas dentro de `comics` | Derechos de autor y scraping contra sus términos. GoComics da 14 días sin registro y Premium a 4,99 $ al mes desde el 2025-04-01 | [GoComics](https://assets.gocomics.com/blog/5067/big-changes-are-coming-to-gocomics), [Wikipedia](https://en.wikipedia.org/wiki/GoComics) |
| Opsgenie | Descartada dentro de `incidents` | Fin de soporte y cierre el 2027-04-05 | [Atlassian](https://www.atlassian.com/blog/announcements/evolution-of-it-operations) |
| Grafana OnCall OSS | Descartada dentro de `incidents` | Archivado el 2026-03-24 | [Grafana](https://grafana.com/docs/oncall/latest/set-up/open-source/) |
| Quién habla en Discord | Descartada | La RPC está obsoleta y solo existe en beta privada | [Discord](https://docs.discord.com/developers/topics/rpc) |
| Garmin y Oura (salud y pasos) | Aplazadas | El login de Garmin se rompió en marzo de 2026, con bloqueos 429 de 48 horas. Oura quitó los tokens personales en diciembre de 2025. Así que el hilo de pasos (2.868 vistas) se queda sin fuente | [python-garminconnect](https://github.com/cyberjunky/python-garminconnect), [foro Garmin](https://forums.garmin.com/developer/fit-sdk/f/discussion/435087/persistent-429-on-api-login-account-blocked-for-48-hours), [Oura](https://api.ouraring.com/docs/authentication) |
| Reddit | Aplazada | El widget de Glance recibe 403 | [Glance #1016](https://github.com/glanceapp/glance/issues/1016) |
| Reseñas (Yelp, Google, Tripadvisor) | Aplazadas | Yelp es de pago desde 2024. Places solo da 5 reseñas. Tripadvisor da 5.000 llamadas al mes gratis, pero con tarjeta | [TechCrunch](https://techcrunch.com/2024/08/02/yelps-lack-of-transparency-around-api-charges-angers-developers), [Featurable](https://featurable.com/blog/google-places-more-than-5-reviews), [Tripadvisor](https://tripadvisor-content-api.readme.io/reference/faq) |
| Canales de Slack | Aplazada | Una petición por minuto para apps fuera de su Marketplace | [Slack](https://docs.slack.dev/changelog/2025/05/29/rate-limit-changes-for-non-marketplace-apps) |
| Paquetes y envíos | Aplazada | Demanda baja (15 instalaciones en TRMNL) y 17TRACK es de pago | [17TRACK](https://www.17track.net/en/api) |
| Lotería de Navidad | Descartada | Solo España, y la API de El País no es oficial | [El País](https://api.elpais.com/ws/LoteriaNavidadPremiados?n=00000) |
| Código de AWTRIX NG | Descartado como base | Licencia PolyForm no comercial | [GitHub](https://github.com/Blueforcer/awtrix-ng) |
| Pokémon | Descartada | Propiedad intelectual de Nintendo | criterio propio |
| Portadas de periódicos | Descartada | Derechos de autor | criterio propio |
| Glucosa | Descartada | Datos de salud y API no oficiales | criterio propio |
| Salidas de aeropuerto | Descartada | Solo hay API comerciales | criterio propio |
| Carta de cervezas | Descartada | Untappd exige el plan Premium | [Untappd for Business](https://utfb.untappd.com/), [nota de 2023](https://www.aap.com.au/aapreleases/cision20230509ae88534/) |
| Tiempo de pantalla de los niños | Descartada | La integración de Family Link no es oficial | criterio propio |
| Capturar una ventana del escritorio | Descartada | Coste de CPU y privacidad | criterio propio |
| Importar temas de otros productos | Descartada | Licencias; además, no es un plugin | criterio propio |
| Calculadora o moneda al aire | Descartadas | Poco uso con un solo toque | criterio propio |
| Texto del chat de Twitch | Descartada | Va contra la decisión de privacidad de `streaming` | criterio propio |
| KPI de empresa (CRM, centralita, contabilidad) | Aplazados | Demanda débil en el público doméstico de TRMNL | criterio propio |
| Puntos del plan 38 (comfyui), 40 (arcade), 48 (radio), 50 (podcasts) y 52 (pulse) | Aplazados | No aparece evidencia nueva de mercado | criterio propio |

### Preguntas abiertas y huecos

**El mayor hueco es la falta de cifras de instalación.**
- Ni Elgato, ni Logitech, ni NZXT, ni Corsair, ni HYTE, ni Homepage, ni Glance, ni los plugins nativos de TRMNL publican cuántos usan cada widget.
- Las cifras que sí hay tienen defectos:
  - las de TRMNL son acumuladas y premian lo antiguo;
  - el ranking de Tidbyt es de 2022;
  - las de LaMetric no dicen qué cuentan.

Por eso el factor D es ordinal y no una medida. Dos candidatos con D4 pueden estar muy lejos en demanda real.

**Faltan las comunidades más grandes.** Reddit y el foro de Home Assistant no se pudieron consultar. Tampoco hay datos de qué piden los propios usuarios de Kiosko. La telemetría de la tienda o una encuesta en el editor darían el mejor criterio de todos.

**Hay mucho sin verificar a nivel técnico.** Cada punto es un riesgo de esfuerzo:
- **Escritorio:**
  - leer SMTC y las notificaciones de Windows desde Node;
  - el adaptador de MediaRemote en macOS;
  - el acceso a SimHub y su licencia;
  - la exportación de AIDA64.
- **Autenticación:** Microsoft Graph y Google OAuth en una app de escritorio.
- **Servicios:** las API de Tailscale, Proxmox, TrueNAS y TMDB, los límites de Datadis y la cuota de 17TRACK.
- **Redes sociales:** Bluesky, Mastodon, TikTok y Facebook.
- **Licencias:** las de ENTSO-E y Nord Pool, el corpus de literature-clock, BirdNET y xkcd.
- **Fechas:** cuándo se retira la API de terceros de Teams.
- **Exchange:** si los buzones de sala publican ICS. (La cuenta atrás de `mirror` no cuenta hacia arriba: las fechas pasadas se ocultan, así que el candidato 29 sigue en pie.)

**España tiene huecos propios:**
- no hay ICS de basura por municipio;
- falta confirmar si Renfe está en Transitous;
- Puertos del Estado no se ha explorado para el plugin del mar.

## Conclusión

El estudio cambia la pregunta de «qué servicio integrar» a «qué rutina acompañar». Lo que de verdad se instala responde a momentos del día:
- el café con el cómic y la frase;
- el trabajo con el temporizador, la música y el micro;
- la tarde con el SAI, los servidores y la energía;
- la casa con la basura, los cumpleaños y el menú.

Los contadores sociales y los KPI de empresa, en cambio, se apoyan en API que cierran o en un público que no es el de Kiosko. Eso sugiere un trabajo previo de diseño: agrupar los widgets en páginas por rutina con `showWhen` por franja horaria. Rinde más que cualquier plugin suelto y ya cabe en el núcleo.

La segunda implicación es estratégica. Las fuentes que sobreviven a 2024–2026 son locales o abiertas, y eso convierte el diseño local de Kiosko en una ventaja comercial frente a nubes de 8 a 86 dólares. La limitación pasa a estar en el escritorio de Windows y macOS: es justo donde Corsair, NZXT y HYTE compiten, y donde la oleada 2 debe llegar pronto.
