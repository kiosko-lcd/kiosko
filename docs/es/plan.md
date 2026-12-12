# Kiosko: plan de diseño

*De aimonitor (un tablero fijo para un Trofeo Vision) a un sistema de widgets
con editor visual que cualquiera pueda instalar en su panel.*

Documento de diseño del 2026-11-08. Recoge las decisiones tomadas, por qué, y
lo que queda pendiente. El código que lo implementa está en este mismo repo.

---

## 0. Resumen en diez líneas

1. **Proyecto nuevo** (`kiosko`, nombre provisional) en vez de seguir
   cargando aimonitor: aimonitor es un producto personal muy afinado; Kiosko
   es la plataforma. Se reaprovechan las cuatro librerías ya separadas
   (`agent-sessions`, `trcc-client`, `weather-astro`, `lcd-canvas-kit`).
2. **Una pantalla = una rejilla fija** (p. ej. 24×6 en 1920×462) donde cada
   widget ocupa un rectángulo de celdas (*tesela*). Es un mosaico, no un
   masonry de altura infinita: el panel no hace scroll.
3. **Cada tesela es una pila**: varios widgets que se turnan; uno *urgente* se
   queda la tesela. Es la generalización de las columnas compartidas de
   aimonitor y del turno horas/consumo del modo gatos.
4. **Varias páginas por pantalla** que rotan o se fijan (tablero ↔ gatos es
   eso) y **interludios** a pantalla completa (el guiño de cada cuarto de hora).
5. **Un widget es un objeto** `{ id, name, options, fetch?, render, redraw?,
   visible?, urgent?, idle?, demo }`. Las opciones se declaran con un esquema
   tipado que da a la vez el tipo TS, la validación y **el formulario del editor**.
6. **Las fuentes de datos se comparten** (`sessions`, `vitals`, `weather`,
   `ccusage`): diez widgets con la CPU no leen `/proc` diez veces.
7. **El editor es web**, servido por el propio daemon en `127.0.0.1:7420`:
   Linux, macOS y Windows con cualquier navegador, instalable como PWA. La
   vista previa la pinta **el servidor con el mismo código que el panel**, así
   que lo que ves es exactamente lo que sale.
8. **Las vistas actuales se traducen a plugins** con el mismo contrato que uno
   de terceros, y un adaptador ejecuta sin tocarlos los módulos propios de
   aimonitor (la pizarra).
9. `kiosko import-aimonitor` convierte la config actual entera.
10. Pendiente de decidir por ti: nombre definitivo, scope de npm, y si
    aimonitor pasa a ser «Kiosko + plugins de Loksly» o sigue aparte.

---

## 1. Por qué un proyecto nuevo

| | Seguir en aimonitor | Proyecto nuevo |
|---|---|---|
| Config | Un `Config` de 640 líneas con todo dentro | Pantallas → páginas → teselas → widgets |
| Vistas | Tres caminos de render (tablero, gatos, pantallas) | Un compositor |
| Añadir una vista | Tocar el daemon (1.400 líneas) | Un fichero de plugin |
| Público | Quien tenga *este* panel y *este* flujo | Cualquier panel USB, cualquier uso |
| Riesgo | Romper el panel que usas a diario | Ninguno: conviven |

aimonitor sigue funcionando tal cual mientras Kiosko madura. Cuando Kiosko
cubra lo que usas a diario, `kiosko import-aimonitor --write` hace el cambio.

---

## 2. El sistema de mosaico (masonry)

### 2.1 Modelo

```
Config
└─ screens[]                 un panel físico (o virtual)
   ├─ device                 virtual | trcc | file
   ├─ width × height, rotate (0/90/180/270), pixelShift, sleepWhenIdle
   ├─ pages[]                maquetas que se turnan o se fijan
   │  ├─ grid {cols, rows, gap, padding}
   │  ├─ gravity             none | up | left
   │  ├─ background {color, image}
   │  ├─ when                always | work | off
   │  └─ tiles[]             rectángulos de celdas
   │     ├─ x, y, w, h, locked
   │     ├─ chrome           auto | card | bare
   │     ├─ rotateMs         turno dentro de la pila
   │     └─ widgets[]        la pila: {type, title, options, when, intervalMs}
   └─ interludes[]           {type, everyMs, maxSeconds, options}
```

### 2.2 Por qué rejilla y no masonry «de verdad»

Un masonry tipo Pinterest reparte columnas de altura variable y crece hacia
abajo. Un panel LCD **no tiene «abajo»**: tiene 462 px y punto. Lo que sí se
toma del masonry es la idea de **empaquetar**: el botón *Ordenar solo* coloca
las teselas de mayor a menor en el primer hueco libre (`autoPack`), encogiendo
lo que no cabe.

### 2.3 Rejilla sugerida por resolución

Celdas aproximadamente cuadradas de ~80 px (`suggestGrid`):

| Panel | Rejilla | Celda |
|---|---|---|
| 1920×462 (Trofeo Vision 9.16″) | 24×6 | 79×75 |
| 1280×480 | 16×6 | 79×78 |
| 480×480 | 6×6 | 78×78 |
| 320×240 | 4×3 | 78×78 |

El usuario cambia la densidad con −/+; las teselas se reescalan en proporción
(`rescale`).

### 2.4 Gravedad y colisiones

- `none`: colocación libre; mover encima de otra la empuja si cabe.
- `up`: masonry clásico; todo sube a cerrar huecos.
- `left`: lo natural en tiras apaisadas (1920×462): todo se pega a la izquierda.

Mover o redimensionar llama a `place(items, id, rect, grid, gravity)`: empuja
en el eje de la gravedad y, si algo saldría de la rejilla o tocaría una tesela
fijada (`locked`), **rechaza** el movimiento (el editor lo pinta en rojo).
Nunca se pierde una tesela por salirse del panel.

### 2.5 Pilas, urgencia y reposo

`pickInStack(entries, now, rotateMs)`:

1. Si algún widget visible es `urgent()`, se queda la tesela.
2. Si no, los `visible()` se turnan contra el **reloj de pared** (dos paneles
   con el mismo turno cambian a la vez, y reiniciar no resetea el turno).
3. Si ninguno es visible, la tesela queda vacía (y en el panel no se ve).

`idle()`: si todos los widgets de la página están en reposo y la pantalla
tiene `sleepWhenIdle`, el panel se pone a negro (el `blankWhenIdle` de
aimonitor, ahora genérico).

### 2.6 Páginas e interludios

- Páginas: se turnan con su `durationMs` contra el reloj de pared, o se fija
  una (`pinnedPage`, también en caliente desde la API: el `~/.aimonitor/modo`
  de antes). `when: work|off` quita páginas fuera de su franja.
- Interludios: a pantalla completa cada `everyMs`, sólo en el primer minuto de
  su franja y una vez por franja; `skip()` los salta si algo reclama (permiso
  pendiente, reunión encima). Se preparan antes de reproducirse.

### 2.7 Repintado

Por eventos, no a fps fijos: se pinta cuando cambian los datos de algo visible,
cuando un widget lo pide (`redraw: 'second' | 'minute' | {everyMs}`), cuando
toca turno de pila o de página, o al editar. Un frame idéntico al anterior no
se envía (cada frame cuesta USB y, con `trcc serve`, una copia en disco).

---

## 3. El widget: interfaz de programación

### 3.1 Contrato

```ts
import { definePlugin, defineWidget, defineSource, t } from '@kiosko/sdk';

export const countdown = defineWidget({
  id: 'countdown',
  name: { en: 'Countdown', es: 'Cuenta atrás' },
  icon: 'hourglass',                       // cualquier icono de Lucide
  category: 'time',
  size: { min: { w: 200, h: 120 }, preferred: { w: 480, h: 300 } },  // px del panel
  options: t.object({
    events: t.list(t.object({ name: t.string(), date: t.string({ format: 'date' }) })),
    max: t.integer({ default: 4, min: 1, max: 10, slider: true }),
  }),
  redraw: 'minute',
  render(g, { box, options, now, theme, kit, t }) { /* canvas 2D */ },
  visible: ({ options, now }) => upcoming(options.events, now).length > 0,
  urgent: ({ options, now }) => upcoming(options.events, now)[0]?.days === 0,
  demo: () => ({ /* datos de muestra para la galería */ }),
});

export default definePlugin({ id: 'mirror', name: 'Mirror cards', version: '1.0.0', widgets: [countdown] });
```

### 3.2 Decisiones

- **Canvas 2D, no HTML.** El panel es una imagen; el contexto es el de
  `@napi-rs/canvas`, idéntico al `CanvasRenderingContext2D` del navegador, así
  que lo que sabe hacer cualquiera que haya pintado en un `<canvas>` vale.
- **`render` síncrono y rápido; `fetch` asíncrono y aparte.** El frame nunca
  espera a la red. Las imágenes se decodifican en `fetch` y se pintan en
  `render` (lección de aimonitor).
- **Opciones como esquema** (`t.string/number/integer/boolean/enum/color/
  list/object/map/duration`, con `label`, `help`, `secret`, `advanced`,
  `slider`, `unit`, textos en varios idiomas). De ahí salen: el tipo
  TypeScript, la validación con valores por defecto (`validate`, nunca lanza)
  y el formulario del inspector. También se exporta como JSON Schema estándar.
- **`demo` obligatorio en la práctica.** Sin él, la galería y la vista previa
  no enseñan nada hasta configurar tokens. Con él, el widget se ve al
  arrastrarlo.
- **Fuentes compartidas** (`defineSource` con `read` periódico o `watch` por
  eventos): el widget declara `sources: ['agents/sessions']` y recibe
  `ctx.sources['agents/sessions']`.
- **Tema, no colores**: `ctx.theme.colors` (`bg, surface, surfaceEdge, ink,
  inkDim, inkFaint, accent, alert, warn, info, ok`) y `ctx.theme.fonts`. El
  semáforo `alert/warn/info` es el de aimonitor: la normalidad es apagada.
- **Fuentes empaquetadas** (DejaVu vía `dejavu-fonts-ttf`): el mismo frame en
  Linux, macOS y Windows.
- **Errores aislados**: si un `render` lanza, su tesela lo dice en rojo y el
  resto del frame sale.

### 3.3 Distribución de plugins

- Incluidos: `plugins/*` del repo.
- Propios: una carpeta (o un `.js`) en `~/.config/kiosko/plugins/` (macOS:
  `~/Library/Application Support/Kiosko/plugins`, Windows:
  `%APPDATA%\Kiosko\plugins`). Un *hook* de resolución hace que
  `import … from '@kiosko/sdk'` funcione **sin `npm install`**.
- De npm: paquetes `kiosko-plugin-*`, instalables desde la página Plugins
  (con `--ignore-scripts` y aviso de que se ejecutan con tus permisos).
- Compatibilidad: `legacy/module` ejecuta un `defineModule` de aimonitor sin
  cambios (la pizarra con MathJax incluida).

---

## 4. La interfaz (editor)

### 4.1 Principios

1. **WYSIWYG real**: la imagen del escenario la pinta el servidor con el mismo
   compositor que el panel. Las teselas son cajas DOM encima.
2. **Nada que guardar**: cada cambio se guarda solo (500 ms), con
   deshacer/rehacer (Ctrl+Z / Ctrl+Shift+Z) de 100 pasos.
3. **Ver antes de configurar**: miniaturas con datos de muestra en la
   biblioteca, y vista previa con datos demo donde aún no hay reales.
4. **El panel manda en la estética**: oscuro por defecto, marco de bisel
   alrededor del panel, acento violeta→cian; tema claro opcional.
5. **Multiplataforma sin empaquetar un navegador**: web servida en local,
   instalable como PWA. (Un envoltorio Tauri queda en la hoja de ruta.)

### 4.2 Pantallas del editor

```
┌───────┬──────────────────────────────────────────────────────────────────┐
│ logo  │ [● Trofeo 1920×462] [● Noticias] [● Pantalla 3]     ☁ guardado    │
├───────┼──────────────┬─────────────────────────────────┬─────────────────┤
│Editor │  WIDGETS  12 │ ↶ ↷ │gravedad│ densidad │ordenar  │ TESELA · 6×5    │
│Pantal.│  [buscar…]   │                                 │ Widgets aquí:   │
│Plugins│  (chips cat.)│   ╔═════════════════════════╗   │  ▣ Sesiones  ✕  │
│Ajustes│  ┌────────┐  │   ║  ▣▣▣ panel a escala ▣▣  ║   │  ▣ Consumo   ✕  │
│Activ. │  │miniat. │  │   ║  rejilla + teselas      ║   │  + añadir aquí  │
│       │  │nombre  │  │   ╚═════════════════════════╝   │ Turno 30 s      │
│       │  └────────┘  │   Trofeo · 1920×462 · 24×6      │ Marco: tarjeta  │
│       │  ┌────────┐  │                                 │ OPCIONES        │
│       │  │…       │  │ Páginas: [●Tablero 4 📌][Gatos 2]│ (formulario     │
│       │              │                                 │  automático)    │
└───────┴──────────────┴─────────────────────────────────┴─────────────────┘
```

- **Biblioteca** (izquierda): búsqueda, categorías, miniatura real de cada
  widget, descripción y plugin. Se arrastra al panel o se hace clic (busca
  hueco). **Soltar sobre una tesela la apila allí.**
- **Escenario** (centro): el panel a escala dentro de un bisel; rejilla
  punteada; teselas con chip de nombre, contador de pila y aviso de error;
  8 tiradores de tamaño; flechas para mover (Shift+flechas para redimensionar),
  Supr para borrar, Ctrl+D para duplicar. Botón *Panel en vivo* para ver lo que
  está saliendo de verdad (incluidos interludios y el reposo).
- **Páginas** (abajo): pestañas con su número de teselas, el punto verde de la
  que está en el panel ahora y la chincheta para fijarla.
- **Inspector** (derecha): sin selección, la página (nombre, fondo, cuándo,
  duración); con una tesela, su pila (reordenar, quitar, añadir), el turno, el
  marco, y las opciones del widget elegido, su título, su franja y su refresco.
- **Pantallas**: cada panel con su modelo (preajustes), resolución, giro,
  conexión (virtual / trcc / fichero), detectar paneles por `trcc serve`,
  antiquemado, reposo, calidad, fps, interludios con *Reproducir ya*, y
  exportar la maqueta en JSON para compartirla.
- **Plugins**: tarjetas con lo que aporta cada uno y su interruptor; instalar
  de npm; «escribe el tuyo» con un ejemplo copiable.
- **Ajustes**: tema del panel (Midnight, Graphite, Aurora, Phosphor, Paper),
  aspecto del editor, idioma (es/en), ubicación (con «usar mi ubicación»),
  jornada, opciones de las fuentes de datos compartidas con su estado.
- **Actividad**: el log en vivo.
- **Responsive**: por debajo de 1020 px el escenario va arriba y la biblioteca
  pasa a carrusel; en móvil la navegación baja a una barra inferior.

### 4.3 API del servidor

| Método | Ruta | Para |
|---|---|---|
| GET | `/api/state` | config, catálogo (con esquemas), temas, preajustes, estado |
| PUT | `/api/config` | guardar (normaliza, escribe 0600 atómico, aplica en caliente) |
| POST | `/api/preview` | pintar una página sin guardar (PNG + teselas) |
| GET | `/api/thumbnail` | miniatura de un widget con datos demo |
| GET | `/api/screens/:id/frame.png` | el último frame real |
| GET | `/api/events` | SSE: frames, log, estado |
| POST | `/api/screens/:id/pin` · `/interlude` | fijar página · reproducir interludio |
| POST | `/api/plugins/install` · `/:id/enabled` | instalar · activar |

Seguridad: escucha en 127.0.0.1; las mutaciones exigen la cabecera
`X-Kiosko: 1` (otra web no puede mandarla sin un *preflight* CORS que nunca
se concede) y se comprueba `Host` contra DNS rebinding. Instalar plugins usa
`--ignore-scripts` y sólo acepta nombres de paquete.

---

## 5. Traducción de las vistas actuales a plugins

| aimonitor | Kiosko | Tipo |
|---|---|---|
| Tablero: casillas de sesiones (`render.ts`, `select.ts`) | `agents/sessions` + fuente `agents/sessions` | widget + fuente |
| Cabecera (RAM · consolas · te esperan · reloj) | `agents/summary` | widget |
| Columna de vitales (`drawSystem`) | `vitals/vitals` sobre `system/vitals` | widget |
| Carril de consumo y sparkline (`usage.ts`, `drawRail`) | `usage/rail`, `usage/blocks` + fuente `usage/ccusage` | widgets + fuente |
| Modo gatos (`scene/*`, ~10k líneas) | `cats/room` (a sangre) | widget de escena |
| Guiño plataformas (`platformer.ts`) | `agents/runner` | interludio |
| Duelo de espadas (`duel.ts`) | `cats/duel` | interludio |
| Noticias (`news/*`) | `news/headline`, `news/column` | widgets |
| Tiempo (`weather-astro`) | `weather/forecast` + fuente `weather/current` | widget + fuente |
| countdown, compliments, tasks, nowplaying, onthisday, airquality, earthquakes, rainmap | `mirror/*` | widgets |
| pipelines, reviews | `gitlab/*` | widgets |
| syshealth | `system/health` | widget |
| Módulos propios (pizarra) | `legacy/module` | adaptador |
| agenda, imputacion, horas, runner (gato) | **pendiente** (dependen de servicios propios: foco, calendario, timesheet) | — |
| `modo` tablero/gatos/alternar | páginas fijadas o turnándose | modelo |
| `screens[]` con `column`/`weight` | pantallas con teselas y pilas | modelo |
| `blankWhenIdle` | `idle()` + `sleepWhenIdle` | modelo |

Estrategia de traducción: **copiar y adaptar, no reescribir**. El código de
pintado de aimonitor está muy afinado (medidas, pesos visuales, cachés), así
que se copia al plugin y se sustituye el `Config` global por las opciones del
widget. La escena de gatos se pinta en un canvas a la altura de diseño (462) y
se escala a la tesela.

Lo que cambia en el camino:

- Los textos fijos en castellano pasan a elegirse por `ctx.locale`.
- Las rutas `~/.aimonitor/...` pasan a ser opciones con ese valor por defecto
  (compatibles con el hook ya instalado).
- La columna de tarjetas dentro de la escena de gatos desaparece: en Kiosko
  es una tesela con su pila al lado de la escena, configurable en el editor.

### 5.1 Importador

`kiosko import-aimonitor [--from ~/.aimonitor/config.json] [--write]`:

- Pantalla principal con dos páginas, **Dashboard** (cabecera, sesiones,
  vitales, consumo) y **Cats** (habitación + pila con tus `modules`), fijadas o
  alternando según `scene.mode`.
- Cada `screens[]` → una pantalla con driver `file` a su `dir`, con sus
  `column` como pilas y `weight` como anchos sobre 24 columnas.
- `when: jornada|fuera` → `work|off`; `header` → título; `updateMs` → refresco.
- Módulos propios → `legacy/module`.
- **No copia** las URL de calendario ICS (son secretos) y avisa de lo que no
  tiene equivalente todavía.

---

## 6. Estado y hoja de ruta

### Hecho

- **SDK** (`@kiosko/sdk`): widgets, fuentes, interludios, esquema de opciones
  `t` → tipos + validación + formulario + JSON Schema, temas, i18n.
- **Motor de mosaico** con tests: rejilla sugerida por resolución (24×6 en
  1920×462), colocación con empuje y rechazo, gravedad, compactación,
  `autoPack` (masonry), reescalado de densidad, pilas con turno y urgencia,
  páginas por turnos o fijadas.
- **Runtime** por eventos, compositor único, drivers `virtual`, `trcc` y
  `file`, rotación de montaje, antiquemado, reposo, interludios.
- **Servidor** (API + SSE + estáticos, protegido contra CSRF/DNS rebinding) y
  **CLI**: `start [--demo]`, `render`, `import-aimonitor`, `doctor`,
  `service install|uninstall|print` (systemd, launchd, Programador de tareas).
- **Editor**: escenario a escala con bisel, rejilla, mover/redimensionar con
  teclado y ratón, arrastrar desde la biblioteca, apilar soltando encima,
  tira de páginas con miniaturas vivas, **plantillas de página** adaptadas a
  la forma del panel, inspector con formularios automáticos y **estado de los
  datos** de cada widget, pantallas (detección por trcc), plugins (activar,
  instalar de npm), ajustes (5 temas de panel, editor claro/oscuro, idioma,
  ubicación, jornada, fuentes de datos), actividad; responsive hasta móvil;
  autoguardado con deshacer/rehacer.
- **Plugins portados**: `agents` (fuente de sesiones, casillas, cabecera,
  interludio de plataformas), `cats` (habitación, duelo), `usage`, `system`,
  `vitals`, `weather`, `calendar` (próxima reunión y agenda desde ICS, con
  caché sin URLs en claro), `news`, `mirror` (8 tarjetas), `gitlab`, `core`,
  `legacy` (tus módulos de aimonitor, la pizarra incluida).
- **Modo demo** (`--demo`) y `examples/showcase.json` para probar sin nada
  configurado; capturas del README hechas así (sin datos personales).
- **Distribución**: un solo paquete npm (`kiosko`) generado con esbuild
  (`npm run dist`), probado instalado fuera del repo, con plugins externos de
  un solo fichero funcionando sin `npm install` gracias a un *hook* de
  resolución.
- **CI** en GitHub Actions: Linux, macOS y Windows × Node 22/24, con prueba del
  paquete.
- Documentación: README (en), guía de plugins (en), este plan (es),
  CONTRIBUTING, plantillas de issues y PR.
- **Presencia: sin panel, sin CPU** (2026-11-27). Una pantalla cuyo panel no
  está (desenchufado, remota desconectada) se pausa: no se compone, pinta ni
  codifica nada para ella, sus interludios, animaciones y alertas esperan, y
  las fuentes y consultas que solo ella usa se paran (la misma lógica de
  `retain`); también en las pantallas pintadas en su propio hilo. Se vuelve a
  mirar con espera creciente (2 s → 30 s) o al momento con un evento USB
  (inotify en `/dev/bus/usb`, hotplug de libusb) o el anuncio mDNS, y vuelve
  con un fotograma nuevo completo. `usb` y `remote` lo hacen solos; `file`
  acepta `device.presence` con `usb` (VID:PID y número de serie, solo lectura:
  sysfs en Linux, nunca se reclama), `heartbeat` (el emisor de
  `contrib/usb-sender` toca `.heartbeat` en la carpeta que enseña, también con
  la rueda) y `command`. Sin número de serie y con paneles gemelos, solo se
  pausa cuando no queda ninguno. El editor dice «Panel desconectado · en pausa
  (ahorrando CPU)» y su «Detectar números de serie» rellena el de cada
  pantalla; `kiosko doctor` dice la presencia. Medido con tres pantallas
  Fichero de frame y un solo panel enchufado: de ~18 % a ~6 % de un núcleo.
  Guía en docs/usb.md (y es, de, zh-Hans, zh-Hant).

### Pendiente

1. Horas e imputación (GitLab) y el gato del runner: dependen de servicios muy
   tuyos (foco, popup de imputar); propuesta: plugin aparte, no en el repo
   público.
2. Animaciones dentro de una tesela (gestos de los gatos, paseos): el SDK ya
   tiene `animation` (ver `docs/plugins.md`, «Animations»). Falta medirlas en un
   panel real (fps sostenibles con `trcc serve`), un interruptor por pantalla
   y portar los gestos del plugin de los gatos.
3. Vídeos propios como interludio (`easterEgg.source` con ffmpeg). *Hecho*
   en `kiosko-plugin-video`, plugin opcional: un vídeo o una carpeta (cada
   franja, uno distinto), decodificado con ffmpeg al tamaño del panel
   (recortado o con bandas), al ritmo del reloj; 15 fps estables en
   1920×462. Usa el ffmpeg del usuario o el del PATH, y si no hay (lo normal
   en Windows y Mac) descarga una vez uno de ffmpeg-static con su SHA-256
   fijado. Falta su repositorio, publicarlo y probar esas descargas en
   Windows y Mac.
4. Emisor USB propio por número de serie y PR aguas arriba a
   `thermalright-trcc-linux` para `--serial`.
5. Envoltorio de escritorio (Tauri) con icono en la bandeja.
6. Galería pública de maquetas exportadas (los plugins, en la tienda del
   punto 8).
7. **Actualizar plugins desde el editor.** *Hecho*: comprobación diaria en npm (solo versiones compatibles), Actualizar y Actualizar todos, vuelta atrás si la nueva no carga, aviso de permisos nuevos y de versiones nuevas de Kiosko. Lo que sigue era el plan. Hoy un plugin instalado desde npm
   se queda en su versión hasta que se reinstala a mano.
   - *Detectar*: el servidor pregunta al registro de npm por la última
     versión (`dist-tags.latest`) al arrancar y luego una vez al día, con
     caché en `cacheDir` y ETag, y sin quejarse si no hay red. Compara por
     semver con la instalada y con lo que la nueva pide de Kiosko
     (`peerDependencies` de `@kiosko/sdk`, `engines`): una versión que
     necesita un Kiosko más nuevo no se ofrece, se avisa («requiere Kiosko ≥
     x.y»).
   - *Interfaz*: insignia «Actualización disponible» en la tarjeta del plugin
     (vista Plugins) y un contador en la barra lateral; botón **Actualizar**
     (y «Actualizar todos») que reinstala con el mismo camino que «Instalar
     de npm» (`--ignore-scripts`), enseña las novedades (releases de GitHub
     si `repository` apunta allí) y recarga el plugin o pide reiniciar.
   - *Seguridad*: antes de aplicar, decir si la versión nueva trae opciones
     con `risk` nuevas (ejecutar, red, ficheros); guardar la versión anterior
     y volver a ella sola si la nueva no carga.
   - Por decidir: los plugins oficiales van como dependencias opcionales del
     producto y se actualizan con él; ¿se ofrecen también sueltos? Y el
     mismo aviso para el propio Kiosko.
8. **Tienda de plugins** (sustituye a la galería de plugins del punto 6).
   *Diseñada, sin código*: el plan completo, con modelo de datos, esquema del
   índice, maquetas, fases y fuentes, está en [tienda.md](tienda.md). En
   corto:
   - *Catálogo*: un índice estático (`kioskolcd.dev/store/v1/index.json`)
     que construye la Action de Pages desde npm (palabra clave
     `kiosko-plugin`), el `kiosko-manifest.json` de cada tarball (sin
     ejecutar código), las descargas de npm y GitHub; lo curado (listados,
     verificados, versiones revisadas por `integrity`, retiradas) en un repo
     de datos `kiosko-lcd/plugin-index`.
   - *Dos caras, un catálogo*: la tienda web (`/store/`, por idioma) y la
     vista Plugins del editor (con copia sin red, compatibilidad con *tus*
     pantallas, SO y API, y permisos revisados antes de instalar y antes de
     actualizar).
   - *Confianza*: Oficial, Verificado (ligado al `integrity` de una versión
     revisada), Listado (PR con comprobaciones automáticas) y Sin revisar.
   - *Popularidad sin telemetría*: mediana de descargas de npm, en escalones
     y etiquetas (Popular, En alza, Nuevo). Valoraciones en GitHub
     Discussions al principio.
   - *Pago, más adelante*: merchant of record y licencias firmadas que se
     comprueban sin red; nada de DRM que llame a casa.
   - Fase 1 (MVP, ~8–9 días): índice + tienda web + catálogo en el editor con
     instalación de un clic. Preguntas abiertas al final de tienda.md.
9. **Venta afiliada de hardware.** Recomendar paneles compatibles desde el
   portal de configuración y recibir parte del ingreso de las ventas que
   salgan de ahí. Hay que trabajarlo; lo pensado:
   - *Dónde*: la vista Pantallas ya detecta el panel del usuario; si no hay
     ninguno (o en la demo web), una sección «Paneles compatibles» con
     resolución, protocolo y estado de soporte por sistema operativo
     (verificado en un panel real o no). Nunca en el propio panel, solo en
     el editor y en la web.
   - *Cómo*: dos vías, no excluyentes. Programas de afiliados ya existentes
     (Amazon Afiliados, AliExpress Portals, tiendas de los fabricantes):
     rápido y sin negociar. Acuerdos directos con fabricantes (Thermalright
     y otros) con código de referido o descuento: más margen, pero hay que
     negociar y medir.
   - *Atribución sin telemetría*: Kiosko es local y no rastrea; el enlace
     lleva el identificador de afiliado y la atribución la hace la tienda.
     No se añade telemetría para esto.
   - *Transparencia*: marcar los enlaces como de afiliado (lo exigen la
     normativa de consumo de la UE, la FTC y las propias plataformas), decir
     que financian el proyecto y permitir ocultar la sección.
   - *Encaje con la tienda*: un sello «Compatible con Kiosko» para
     fabricantes, de la misma familia que las insignias del punto 8.
   - Pendiente: alta como afiliado, facturación e impuestos de las
     comisiones, y qué tiendas cubren los países de los usuarios.
10. **Más idiomas, empezando por el chino.** Estudio completo (mercado,
    fuentes, legibilidad, colores, plugins locales) y backlog por fases en
    [estudio-chino.md](estudio-chino.md); lo que sigue es el resumen
    original. Prioridad: el **chino
    tradicional de Taiwán (`zh-TW`)**, el del fabricante de los paneles
    (Thermalright), y el **chino simplificado (`zh-CN`)**, el de la China
    continental. Son dos traducciones distintas (caracteres y a veces
    vocabulario: 分鐘/分钟, 設定/设置), no una con dos nombres. Lo que hay hoy
    y lo que falta:
    - *Textos*: el editor (`packages/web/src/i18n.ts`, unas 450 claves) y
      los plugins (`Localized`, hoy `{ en, es }`) solo tienen inglés y
      español. Hay comprobaciones sueltas de `locale.startsWith('es')` en el
      editor y la demo que habría que llevar al sistema de traducciones.
    - *Variantes regionales*: `localize` ya busca primero la etiqueta
      completa (`zh-TW`) y luego el idioma (`zh`), pero `ctx.fmt` (horas,
      «hace 5 min», duraciones) elige sus palabras solo por idioma: hay que
      dejarle distinguir `zh-TW` de `zh-CN`. Fechas y números ya salen bien
      con `Intl`.
    - *Fuentes del panel*: DejaVu no tiene caracteres chinos, así que el
      panel pintaría cuadros vacíos. Hace falta una fuente CJK (Noto Sans
      CJK TC y SC, o Source Han Sans) que pesa megas: descargarla bajo
      demanda al elegir el idioma (en `cacheDir` no, en `dataDir`), o
      recortarla a los caracteres usados. Comprobar también las versalitas
      (`smallCaps`) y el `tracking` de las etiquetas, que no tienen sentido
      en chino, y los recortes de texto (`truncate` mide por caracteres).
    - *Editor web*: Inter tampoco tiene chino; basta con caer en la fuente
      del sistema (PingFang, Microsoft JhengHei/YaHei, Noto).
    - *Colores con significado cultural*. *Hecho* (2026-12-03): `up` y
      `down` en todos los temas (en los de una tinta, la tinta: manda la
      flecha), ajuste global `risesIn` («Las subidas, en»: según el idioma,
      verde o rojo; `auto` pone rojo en chino, japonés y coreano), Kiosko
      los entrega ya cambiados a los widgets (también en los procesos
      aislados y en los hilos), capacidad `trend-colors` (0.2.24), regla en
      `docs/plugins.md` y tonos «subida» y «bajada» en los widgets JSON. Lo
      que sigue era el plan. En China y Taiwán **el rojo es
      subir y el verde es bajar** (bolsa, precios, cualquier variación), al
      revés que en Occidente. Para errores y peligro el rojo sigue
      significando peligro (alarmas, semáforos, errores en sus propias
      aplicaciones), así que `alert`/`warn`/`ok` se quedan como están.
      Además el rojo tiene una carga positiva (suerte, celebración) que el
      verde no tiene, así que no conviene pintar de rojo lo bueno ni de
      verde lo que no lo es. Qué hacer:
      - separar en el tema el color de **subida y bajada** (`up`, `down`)
        del de **estado** (`alert`, `warn`, `ok`); hoy cualquier widget que
        marque una variación usa `ok`/`alert` y la invertiría mal;
      - un ajuste «Color de las subidas: verde (Occidente) / rojo (Asia
        oriental)» que tome por defecto el del idioma (`zh`, y también
        `ja` y `ko` en bolsa), igual que la hora de 12 o 24 h;
      - una regla en la guía de plugins (`docs/plugins.md`, «Option
        conventions»): variaciones con `up`/`down`, nunca con `ok`/`alert`;
        y en los temas, no fiarlo todo al color (flecha o signo junto al
        número), que además ayuda a los daltónicos;
      - revisar los widgets que ya muestran tendencias: la de Home Assistant
        va en gris neutro con flecha (sirve en ambas culturas), y la futura
        de bolsa y cripto de la lista de ideas tendría que nacer con esto.
    - *Traducción*: primera versión con IA y revisión por un hablante
      nativo (¿el propio fabricante?), un fichero por idioma para que la
      comunidad pueda aportar otros, y una prueba que avise de claves sin
      traducir. Los plugins oficiales, igual, con `zh-TW` y `zh-CN` en sus
      `Localized`.
    - Después: documentación (README, `docs/plugins.md`) y la web
      (kioskolcd.dev) en chino, y el resto de idiomas que pida la gente.
11. **Noticias por tesela, no globales.** *Hecho* (2026-11-26): perfiles de fuente en el SDK (`profiles: true` en la fuente; `sourceProfiles` en la configuración, `profile` en el widget), cada perfil leído por separado con sus datos, intervalo, estado y avisos; pestañas en Ajustes → Fuentes de datos y «Nuevo perfil…» en el inspector; sin migración (sin `sourceProfiles` todo sigue igual). `news` 0.3 los declara, agrupa por perfil, descarga una sola vez un feed que esté en dos perfiles y añade `topics` por tesela (con `!` para excluir, sin distinguir mayúsculas ni tildes). Guía en docs/data-sources.md. Lo que sigue era el plan. Que una pantalla muestre noticias
    de un tema (tecnología, deportes, tu ciudad) y otra de otro. Hoy los
    feeds RSS se configuran una vez, en la fuente compartida `news/deck`
    (Ajustes → Fuentes de datos), que los lee, agrupa la misma noticia entre
    cabeceras y ordena el mazo para todos; cada widget solo puede filtrar
    por cabecera (`outlets`). Sirve para «solo El País aquí», no para temas
    con feeds distintos (las secciones de cada periódico tienen su RSS).
    - *Propuesta, general para el SDK*: **perfiles de fuente**, varias
      configuraciones con nombre de una misma fuente (`news/deck` «General»,
      «Tecnología», «Deportes»), cada una con sus feeds y leída por separado;
      cada widget elige el suyo con una opción (`profile`), y el inspector
      permite crear uno nuevo desde la propia tesela. Valdría igual para
      otros plugins que hoy tienen una sola configuración: varias cuentas de
      GitHub o GitLab, dos Home Assistant, calendarios de trabajo y
      personales.
    - *Alternativa más corta, solo en noticias*: una opción `feeds` en el
      widget que, si se rellena, sustituye a los globales, y la fuente lee
      la unión agrupando por conjunto de feeds. Más rápido, pero cada plugin
      tendría que reinventarlo.
    - *Además*: un filtro por palabras clave por tesela (`topics`, con `!`
      para excluir) sobre titular y entradilla, que con los feeds generales
      ya da temas sin configurar nada más.
    - Cuidado con: el agrupado entre cabeceras («lo cuentan 4 medios»), que
      tiene sentido por perfil y no mezclado; no leer dos veces el mismo
      feed si lo usan dos perfiles (caché por URL); y la migración de las
      configuraciones actuales al perfil por defecto.
12. **Agenda: unión por defecto, separación clara.** La fuente
    `calendar/events` lee todos los ICS (hasta 10) y une sus reuniones; cada
    widget puede quedarse con algunos por el nombre del calendario
    (`calendars`, con `*` y `!`). La unión por defecto es lo correcto (el día
    es uno: la cuenta atrás tiene que ver también la reunión personal que
    pisa la de trabajo) y separar sirve para paneles compartidos o una
    tesela solo de festivos. Aquí no hacen falta los perfiles del punto 11:
    leer todo una vez y elegir por tesela es más simple y barato. Lo que
    falta:
    - un **nombre propio por dirección**, porque el que trae el ICS a veces
      es genérico o repetido (los publicados de Outlook), y entonces el
      filtro no los distingue;
    - un **color por calendario** y su marca en la agenda y en la próxima
      reunión, para saber de cuál es cada una al verlos unidos;
    - comprobar que una reunión invitada en dos calendarios sale una sola
      vez (mismo `UID` o mismo título y hora);
    - en el editor, elegir los calendarios de la tesela con casillas con sus
      nombres, no escribiendo patrones.
13. **Finanzas: bolsa, índices, divisas y cripto** (`kiosko-plugin-finance`).
    *Hecho en parte* (2026-12-03): `kiosko-plugin-finance` 0.1.0, plugin
    opcional. Divisas del BCE (vía Frankfurter) y cripto de CoinGecko sin
    clave; acciones e índices con clave gratuita de Twelve Data o Finnhub,
    o Yahoo si se elige (con sus pegas dichas). **Stooq ya no sirve** (su CSV
    da 404 y la descarga pide verificar el navegador). Cotización con la
    curva del día, lista, cinta, estado de las bolsas con horario y festivos
    (NYSE, LSE, Xetra, Euronext, BME) y cartera solo en local; subidas en
    rojo donde es costumbre (dentro del plugin hasta que el núcleo tenga
    `up`/`down`, punto 10). Falta: festivos de las bolsas asiáticas, y
    probar Twelve Data y Finnhub con una clave real.
    - *De dónde sacar los datos*, con un proveedor intercambiable porque
      ninguno es perfecto:
      - **Yahoo Finance**: el más completo y sin clave, pero su API no es
        oficial (cambia sin aviso, a veces pide cookie y «crumb», y sus
        términos no permiten usarla así). Bien como opción, no como única.
      - **Google Finance**: no tiene API desde 2012 (solo `GOOGLEFINANCE` en
        Hojas de cálculo); descartado salvo que aparezca algo.
      - Con clave gratuita: **Finnhub** (60 peticiones/min), **Twelve Data**
        (800/día), **Alpha Vantage** (25/día, poco). Sin clave: **Stooq**
        (CSV, con retraso).
      - Divisas: el **BCE** (oficial, gratis, una vez al día) vía Frankfurter;
        cripto: **CoinGecko** (sin clave).
    - *Widgets*: una cotización en grande con la curva del día (al estilo de
      la entidad de Home Assistant); una lista de valores; una cinta que
      pasa en una franja; el estado del mercado (abierto, cerrado, preapertura,
      con su horario y festivos por bolsa); y, opcional, el valor de una
      cartera con las posiciones guardadas solo en local.
    - *Avisos*: umbrales por valor (precio o % del día) que pintan y se
      quedan la tesela, como el resto de plugins; reposo con el mercado
      cerrado.
    - *Colores*: subidas y bajadas con `up`/`down` y flecha, nunca con
      `ok`/`alert`, y el ajuste verde/rojo del punto 10 (en China y Taiwán
      el rojo es subir). Este plugin es el primero que lo necesita.
    - *A tener en cuenta*: avisar del retraso de cada proveedor (15-20 min
      en muchos mercados), respetar sus límites con una sola fuente
      compartida y caché, y que los datos de bolsa tienen licencia: verlos
      en tu panel es uso personal, pero no redistribuirlos (ojo con la demo
      web y las capturas: datos de muestra, no reales).
14. **El tráfico de tu ruta.** Hoy `mirror/trafficmap` pinta el flujo de
    TomTom alrededor de tu ubicación: un mapa, que no sabe adónde vas. Lo que
    se busca es «a la oficina hoy: 34 min, 9 más de lo normal, sal ya».
    - *Rutas*: una o varias con nombre (casa → oficina, oficina → casa,
      colegio), origen y destino por dirección o coordenadas, guardadas solo
      en local.
    - *Proveedor*, intercambiable:
      - **TomTom Routing** con tráfico en vivo: la misma clave gratuita que
        el mapa (unas 2.500 peticiones/día), da duración con tráfico y sin
        él, y el retraso.
      - **HERE Routing** (capa gratuita) o **Mapbox Directions** con perfil
        `driving-traffic` como alternativas; **Google Routes** es de pago
        por uso.
      - **OSRM/Valhalla** no tienen tráfico en vivo: solo como respaldo.
      - En España, las incidencias de la **DGT** (datos abiertos DATEX II,
        gratis): obras, accidentes y cortes que tocan la ruta.
    - *Widgets*: el tiempo de la ruta en grande con el retraso frente a lo
      normal (verde, ámbar, rojo por umbrales) y la hora de llegada si sales
      ahora; la ruta alternativa si es más rápida; las incidencias en el
      camino; opcional, un mapa de la ruta con su tráfico (reusar las
      teselas de `trafficmap`).
    - *Cuándo*: solo en la franja en que importa, con la jornada de Ajustes
      (`ctx.workday`): la ida antes de la hora de entrada y la vuelta al
      acabar, nada en festivos ni fines de semana (y reposo el resto del
      tiempo). Que se quede la tesela si el retraso pasa de un umbral cerca
      de la hora de salir: «sal ya» o «sal 10 min antes».
    - *Con la agenda*: si la próxima reunión tiene lugar, el tiempo hasta
      allí y a qué hora salir (enlaza con el punto 12).
    - Cuidado con: el límite de peticiones (consultar cada 5 min solo dentro
      de la franja), que origen y destino son datos personales (en local,
      fuera de capturas y de la demo), y medir «lo normal» guardando un
      histórico propio por franja horaria si el proveedor no lo da.
15. **Redes sociales** (`kiosko-plugin-social`). Lo difícil son las APIs,
    cada vez más cerradas:
    - Abiertas y gratis: **Bluesky** (AT Protocol) y **Mastodon** (API de
      cada instancia). Por aquí se empieza.
    - Con clave: **YouTube Data API** (suscriptores, visitas, último vídeo),
      **Twitch** (en directo o no), **Reddit** (OAuth, con límites).
    - Cerradas o de pago: **X** (API de pago), **Instagram** y **Facebook**
      (solo cuentas profesionales vía Graph API; la Basic Display API se
      cerró en 2024), **LinkedIn** (sin API útil). No prometerlas.
    - *Widgets*: tus cifras (seguidores, «me gusta», suscriptores) con su
      tendencia; menciones y notificaciones sin leer, que pueden quedarse la
      tesela; el último post de una cuenta o una lista; «en directo» de los
      canales que sigues.
    - Cuidado con: los tokens (secretos, en local) y no mostrar contenido
      ajeno sin filtro en un panel siempre encendido (filtro de palabras,
      solo cuentas elegidas).
16. **Marco de fotos** (`kiosko-plugin-photos`). *Hecho en parte*
    (2026-12-02): `kiosko-plugin-photos` 0.1.0, plugin opcional. Carpeta
    local (EXIF propio: orientación, fecha, GPS) e **Immich** (álbumes,
    favoritas, aleatorio, «tal día como hoy»; probado con la 3.4.2);
    widgets `frame` (la misma foto en todas las pantallas a la vez, varias
    del mismo formato en barras y móviles, fundido corto) y `memories`,
    interludio `show` con Ken Burns. Falta: Nextcloud/WebDAV, Synology,
    iCloud, recorte por caras, HEIC (el lienzo no lo decodifica) y, aislado,
    caber en 256 MB. El widget **Imagen** de `core` ya muestra una carpeta
    por turnos; el marco va más allá:
    - *De dónde*: carpeta local o del NAS, **Immich**, **Nextcloud** y
      WebDAV, **Synology Photos**, álbumes compartidos de **iCloud** (enlace
      público). **Google Photos** ya no deja leer la biblioteca desde 2025
      (solo el selector o lo que suba la propia app): no prometerlo.
    - *Cómo se ve*: recorte inteligente para paneles muy apaisados (una
      franja de 1920×462 corta cabezas): centrar en caras o en lo
      importante; movimiento lento tipo Ken Burns con la API `animation`;
      transiciones; fecha y lugar de la foto (EXIF) en una esquina; «tal día
      como hoy, hace 3 años».
    - *Qué fotos*: álbumes elegidos, aleatorio sin repetir hasta agotar,
      favoritas, excluir capturas de pantalla y fotos privadas por etiqueta.
    - Cuidado con: decodificar en `fetch` y reducir al tamaño del panel
      (fotos de 20 MP), caché en `cacheDir`, y que es contenido personal
      (fuera de la demo y de capturas).
17. **Deportes: resultados y agenda** (`kiosko-plugin-sports`), un plugin
    con una fuente de **equipos y competiciones favoritos** compartida:
    - *Proveedores*: **football-data.org** (gratis con clave, ligas
      principales), **API-Football** (capa gratuita de 100 peticiones/día),
      **TheSportsDB** (muchos deportes), **Jolpica** (F1, sucesor de
      Ergast) y **OpenF1** (tiempos en vivo). Los de ESPN no son oficiales:
      como respaldo, no como base.
    - *Resultados*: marcador en directo de tus equipos (que se queda la
      tesela con un gol y lo celebra con una animación corta), resultados de
      la jornada, clasificación con tu equipo resaltado.
    - *Agenda*: próximos partidos con fecha, hora local, competición y
      **canal de TV** (no hay una API limpia de dónde se emite en España: a
      investigar); la cuenta atrás al siguiente; y exportarla como
      calendario o leer los ICS que publican muchos clubes con el plugin de
      calendario (punto 12).
    - *Cuándo*: consultar cada pocos segundos solo durante los partidos de
      tus equipos, y cada pocas horas el resto del tiempo, por los límites
      de las APIs gratuitas.
18. **Widget genérico REST/JSON y webhook de entrada.** *Hecho* (2026-11-24): en `core`, **Valor JSON** (número grande con unidad, colores por umbral y curva con histórico propio), **Lista JSON** y **Texto JSON**, que leen una URL (cabeceras, secreto en su cabecera o en `{secret}`, GET/POST, `timeoutMs` y tamaño máximo de respuesta) o un push, con rutas tipo JSONPath sin `eval` (`$.a.b`, `[0]`, `[-1]`, `['clave']`, `[*]`); y el widget **Push** con `POST /api/push/<nombre>` (`value`, `text`, `title`, `level`, `ttlMs`; `alert` se queda la tesela y `critical` lanza una alerta a pantalla completa), un token aleatorio por nombre (`Authorization: Bearer` o `?token=`), sin `X-Kiosko` (lleva su propio secreto), 64 KB por petición, 20 de ráfaga y 5/s por nombre, lo último y un histórico corto en memoria y en `push.json`; en Ajustes → Push se crean, se copian la URL y el `curl`, se cambia el token y se borran. Solo en `127.0.0.1`: desde otra máquina, un túnel o un script local. Guía en `docs/rest-webhook.md` (y es, de, zh-Hant, zh-Hans). Lo que sigue era el plan. Dos piezas en `core`
    que convierten en widget cualquier cosa sin escribir un plugin:
    - *REST/JSON*: una URL (con cabeceras y secreto opcionales), una ruta
      dentro de la respuesta (`$.data.temperature`, o una expresión
      sencilla para listas) y una presentación: número grande con unidad y
      umbrales, lista, curva con histórico propio, texto. Con `intervalMs`,
      `timeoutMs` y `risk: 'network'` como cualquier fuente.
    - *Webhook*: `POST /api/push/<nombre>` con un JSON (`{ "value": 42,
      "text": "Backup terminado", "level": "warn", "ttlMs": 3600000 }`) que
      pinta un widget **Push** con ese nombre; `level: alert` se queda la
      tesela y `ttlMs` lo apaga solo. Sirve para scripts, cron, CI, Home
      Assistant, n8n.
    - *Seguridad*: el servidor hoy solo escucha en local y se protege de
      CSRF y DNS rebinding; el push necesitaría un token por nombre (y
      decidir si se permite desde la red local), sin abrir el resto de la
      API.
    - Recetas en la documentación: «el último backup», «el despliegue»,
      «la temperatura del acuario» con `curl`.
19. **FPS del juego, ventiladores y refrigeración líquida.** *Hecho*
    (2026-11-21): `kiosko-plugin-gaming` 0.1.1, plugin opcional: fuentes
    `frames` y `cooling`, widgets de FPS y de refrigeración, y la plantilla
    de página «Juegos». Es lo primero que enseña el software del fabricante
    (TRCC) y lo que espera quien compra el panel para su PC.
    - *FPS y tiempos de fotograma*: MangoHud (Linux, registro a fichero o su
      socket), PresentMon (Windows, la base de las métricas de Intel y AMD);
      FPS medios, 1 % bajos y una curva de tiempos de fotograma que delata
      los tirones. Solo con un juego abierto.
    - *Ventiladores, bombas y líquido*: liquidctl (AIO y controladores de
      Corsair, NZXT…, en Linux, macOS y Windows), lm-sensors en Linux,
      LibreHardwareMonitor en Windows (por su servidor web o WMI): RPM,
      temperatura del líquido, curvas.
    - Encaja con el punto 21: al abrir un juego, la página de juego.
20. **Precio de la luz por horas** (España, PVPC). *Hecho* (2026-11-28): `kiosko-plugin-electricity` 0.1.1, plugin opcional, marcado en la tienda como «solo útil en España». Red Eléctrica publica el
    precio de cada hora del día y, hacia las 20:30, el de mañana: API de
    REData o ESIOS, gratis (ESIOS pide un token gratuito).
    - *Widgets*: el precio de ahora frente al del día (barato, normal, caro
      en verde, gris, ámbar), las 24 barras del día con la hora actual
      marcada, y «la hora más barata para la lavadora» (ventana de N horas
      seguidas más barata de lo que queda de día, y de mañana si ya está).
    - Opcional: el excedente solar o el consumo desde Home Assistant
      (`homeassistant/states`) para decir «ahora gastas con luz cara».
    - Plugin en la carpeta de oficiales con nombre neutral
      (`kiosko-plugin-electricity`) y el PVPC como primer proveedor, para
      que otros países añadan el suyo (Nord Pool, aWATTar, Octopus).
21. **Páginas según el contexto.** *Hecho* (2026-11-26): `showWhen` por
    página (programa abierto con patrón, valor de una fuente con ruta y
    comparación, franja horaria con días, widget urgente de la propia
    página), con prioridad, turno entre iguales y antiparpadeo por pantalla
    (`context.minMs` 20 s, `holdMs` 10 s); las páginas con reglas salen de
    la rotación salvo `inRotation`; fijar y las alertas siguen mandando y
    los interludios programados esperan. Procesos por `/proc` en Linux,
    `ps` en macOS y `tasklist` en Windows, cada 3 s y solo si alguna regla
    los pide. El editor tiene «Mostrar esta página cuando…» y dice «fijada
    por: …»; guía en `docs/pages.md` (5 idiomas). Queda: una reunión que
    empieza, el webhook del punto 18 y empezar a emitir (punto 32) como
    señales propias, probar a mano en macOS y Windows, y la demo del
    navegador solo evalúa franjas horarias. Lo que sigue era el plan.
    Hoy una página puede mostrarse siempre,
    en horario laboral o fuera (`when`), y una pantalla puede fijar una
    (`pinnedPage`). Faltan condiciones que cambien de página solas:
    - *Señales*: una aplicación abierta (un juego, OBS, la herramienta de
      videollamadas), estar en una llamada (`calls/active` ya existe), la
      hora o el día, una reunión que empieza, un widget urgente de otra
      página, el valor de una fuente («si la luz está cara»), o un webhook
      del punto 18.
    - *Modelo*: reglas por página con prioridad (`showWhen: { app:
      'steam_app_*' }`, `{ source: 'calls/active', is: true }`), que mandan
      sobre el turno normal mientras se cumplen, y vuelta a la rotación al
      dejar de cumplirse.
    - *Cuidado con*: el parpadeo (un tiempo mínimo en cada página y un
      margen al salir), detectar aplicaciones en los tres sistemas sin
      permisos raros, y enseñar en el editor por qué está cada página en
      pantalla («fijada por: juego abierto»).
22. **Fractales** (`kiosko-plugin-fractals`): animaciones generativas para
    lucir el panel. Lo pesado va en interludios (se preparan antes de
    reproducirse, en `prepare`); lo ligero, como animación de tesela
    (`animation`, 600 fotogramas como mucho). Que algo se mueva además
    ayuda contra el quemado. Por orden de impacto:
    - **Llama fractal que se revela** (*fractal flame*, el algoritmo de
      Apophysis y Electric Sheep), como interludio: millones de puntos sobre
      transformaciones no lineales (espiral, remolino, esfera…) acumulados
      con densidad logarítmica, así que la imagen aparece como una foto en
      el revelador, de un polvo tenue a filamentos luminosos. Semilla por
      franja horaria: cada cuarto de hora, una obra distinta; paleta del
      tema. Unos 20 ms por millón de puntos en JS: cabe en `prepare`.
      **Recomendada**: es la que hace que alguien se pare a mirar.
    - **Árbol que crece**, como widget de tesela: ramas recursivas que
      brotan, se mecen y florecen; vectorial y barato, y en una franja
      ancha, un bosque. Ligado a datos: crece con la jornada (horas,
      commits, tokens) y florece al acabarla; la estación y el viento de
      `weather/current`. **Recomendado** como compañero diario.
    - **Julia que se transforma**: el parámetro recorre el borde del
      Mandelbrot y la figura se retuerce; bucle perfecto, color continuo,
      barato.
    - **Zoom en el Mandelbrot** (valle de los caballitos de mar): clásico
      pero caro a 1920×462 (media resolución y escalar) y sin zoom muy
      profundo (la precisión de `double` se acaba).
    - Más ligeros: el **helecho de Barnsley** o el juego del caos punto a
      punto, la **curva del dragón** desplegándose, y **coral o rayo**
      (agregación por difusión, figuras de Lichtenberg) creciendo desde un
      punto.
    - Cuidado con: el tiempo de `prepare` en máquinas modestas (calcular a
      menos resolución o menos puntos según lo que tarde el primer
      fotograma), la memoria de 300 fotogramas a pantalla completa, y que se
      vea bien en los cinco temas (incluido `paper`, claro).
23. **Cámaras de seguridad (RTSP)** (`kiosko-plugin-cameras`). Lo útil no
    es tenerlas siempre puestas, sino que salgan solas cuando pasa algo.
    - *Hace falta un modo de vídeo en vivo*: ni `animation` ni los
      interludios sirven (precalculan sus fotogramas). Un widget que recibe
      fotogramas continuamente y repinta solo su tesela, a 5-10 fps; con el
      compositor y el tope de ~500 KB por fotograma de los paneles LY es
      viable. Pieza del SDK que también valdría para el reproductor de
      vídeos propios (punto 3) y el visualizador de audio.
    - *Decodificar*: `ffmpeg` como proceso hijo (RTSP → reducido al tamaño
      de la tesela → JPEG por stdout a los fps pedidos), sin dependencias
      nativas, en los tres sistemas. Usar el **subflujo** de la cámara
      (640×360 o similar), no el principal, para que varias quepan en la
      CPU. Sin `ffmpeg`: **go2rtc**, **Frigate** o **Home Assistant**
      (`camera_proxy`) ya dan instantáneas o MJPEG por HTTP; y para una
      instantánea lenta ya basta el widget **Imagen** con la URL.
    - *Widgets*: una cámara, un mosaico de 2-4 o una que va rotando; hora y
      nombre sobreimpresos; aviso si deja de responder.
    - *Eventos*: con **Frigate** (personas, coches) o el timbre y los
      sensores de movimiento de Home Assistant (`homeassistant/states`), la
      cámara de la puerta se queda la tesela unos segundos (`urgent`), con
      el recuadro de lo detectado. Reposo el resto del tiempo, o solo de
      noche, o solo con movimiento.
    - Cuidado con: las credenciales van en la URL RTSP (secreto, y la
      opción con `risk: ['network', 'exec']` porque lanza `ffmpeg`); nunca
      imágenes de cámaras en capturas ni en la demo; la CPU y el ancho de
      banda USB con varios flujos; y el quemado de una imagen fija durante
      horas (desplazamiento de píxeles y reposo).
24. **Logs en vivo** (`kiosko-plugin-logs`). Los errores aparecen según
    ocurren y se quedan la tesela. Hoy lo más cercano es `system/health`,
    que lista las unidades de systemd caídas pero no lo que dicen.
    - *De dónde*, con una fuente de empuje (`watch`) por cada uno:
      **journald** (`journalctl -f -o json`, con unidad y prioridad),
      **un fichero** (seguir el final, sobrevivir a la rotación),
      **Docker** (por el socket, los contenedores elegidos), **macOS**
      (`log stream --style ndjson`), **Windows** (Visor de eventos con
      `Get-WinEvent`), **Kubernetes** (`kubectl logs -f`) y **Loki** (su
      API de *tail*). Más adelante, recibir **syslog** por UDP de la red
      (router, NAS).
    - *Filtrar*: por nivel (error, aviso…), por unidad o contenedor, y por
      patrones a incluir y excluir (`t.filter`, con expresiones regulares
      opcionales).
    - *Widgets*: el final del log en monoespaciada, con los errores en rojo
      y los avisos en ámbar, la hora relativa y las líneas repetidas
      agrupadas («×37»); una curva de errores por minuto; y «el último
      error», grande, para una tesela pequeña.
    - *Cuándo molesta*: un error se queda la tesela un rato (`urgent`, con
      su duración como opción); reposo cuando el log está tranquilo.
    - Cuidado con: los secretos y datos personales que acaban en los logs
      (enmascarar tokens, contraseñas en URLs y correos antes de pintar;
      nunca logs reales en capturas ni en la demo); los permisos (leer el
      journal del sistema exige el grupo `systemd-journal` o `adm`, y el
      socket de Docker equivale a root); un log desbocado (búfer circular y
      emitir como mucho una vez por segundo); y las opciones con
      `risk: ['exec', 'path']`.
25. **Cada pantalla en su propio hilo, configurable en la interfaz.** *Hecho*
    (`threads` en la configuración y `thread` por pantalla; ver abajo lo
    medido). Lo que sigue era el plan. Desde
    la 0.2.4 el JPEG se codifica fuera del hilo de Node y las pantallas ya
    no se turnan, pero siguen pintando todas en el mismo hilo: un widget
    lento en una (`news/column` ~300 ms, `timesheet/hours` ~240 ms, los
    gatos preparando su animación ~800 ms) frena a las demás. Medido el
    2026-11-18 con tres paneles de 1920×462 y el corredor de 8 bits a la
    vez: 8–11 fps en vez de 12.
    - *Qué*: un `worker_thread` por pantalla, con su `composePage`, su
      caché de teselas, sus animaciones y sus interludios. El hilo
      principal se queda con el servidor, las fuentes y los `fetch`, y
      reparte a cada hilo los datos que cambian (no el registro entero de
      cada vez).
    - *Configurable en la interfaz*: en Ajustes, «Pintar cada pantalla en
      su propio hilo»: **automático** (sí con dos o más pantallas activas
      y núcleos de sobra), **siempre** o **nunca** (todo en el hilo
      principal, como ahora: menos memoria, útil en una Raspberry). Y por
      pantalla, para dejar en el principal una sin animaciones. Mostrar el
      coste: memoria de cada hilo y fps reales de cada pantalla.
    - *Lo difícil*: los plugins se cargan una vez por hilo (más memoria y
      arranque más lento; su estado de módulo deja de ser compartido entre
      pantallas: cachés, el módulo `seen` de la cámara); los datos viajan
      por mensajes (clonado estructurado: nada de clases ni funciones en
      los datos de las fuentes, o se reconstruyen en el hilo; `History`
      del plugin de Home Assistant es una clase); las imágenes ya cargadas
      (`Image` de @napi-rs/canvas) no cruzan entre hilos y hay que
      pasarlas como bytes; `ctx.log` y los tiempos de pintado vuelven al
      principal; y el editor sigue pintando sus vistas previas en el
      principal, que debe dar lo mismo que el hilo.
    - *Antes de hacerlo*: medir cuánto del tiempo es pintar y cuánto
      codificar en una máquina modesta, y si basta con arreglar los widgets
      lentos (pintar en `fetch`, cachear lo que no cambia).
    - *Medido* el 2026-11-21 (16 núcleos, y con `taskset` a 4 y a 2; tres
      paneles de 1920×462 con el corredor en uno, un fractal en otro y los
      gatos en el tercero, en modo demo): pintar un fotograma son 5–45 ms
      en el hilo (el código del widget **y** el rasterizado de Skia, que
      @napi-rs/canvas hace de forma síncrona al llamar a `encode`: eso no
      salía del hilo) y codificarlo 25–50 ms en el *pool* de libuv. Con
      todo en el principal, el hilo principal va al 60–70 % y cada vez que
      `cats/room` prepara una animación (0,5–1 s de pintar) las otras dos
      bajan a 4–9 fps durante uno o dos segundos. Con un hilo por pantalla
      (4 núcleos o más) siguen a 12 fps, y el principal queda al 2–4 %;
      con 2 núcleos no mejora (por eso `auto` pide un núcleo por pantalla y
      uno más). Cuesta unos 50 MB de RSS por hilo (unos 22–30 MB de montón
      de JavaScript cada uno: los plugins se cargan otra vez). Arreglar
      `cats/room` quitaría esos baches concretos, pero no el rasterizado en
      el principal ni el siguiente widget lento.
26. **Lo que cuesta cada plugin, dicho antes de usarlo.** *Hecho*
    (2026-12-03): `resources: { memoryMb, cpu, note }` por plugin y por
    widget en el SDK, el manifiesto y el índice de la tienda, comprobado
    por `kiosko plugins check` (cifra positiva, `cpu` conocido, nota en sus
    idiomas; avisa si un widget declara más que su plugin). Se ve en la
    ficha del plugin (siempre), en la página de la tienda («Lo que cuesta»,
    y la memoria de cada widget), y al añadir un widget solo si la memoria
    libre es menos de 4 veces lo declarado (en macOS, la mitad de la total),
    en los cinco idiomas. `kiosko plugins check --resources [carpeta]` lo
    mide: cada widget y todos juntos en un proceso aparte con el malloc de
    `kiosko start`, media hora simulada con sus animaciones, mediana de
    tres, y dice qué declarar, si lo declarado se queda corto y si sigue
    creciendo en la segunda mitad. El tope de un plugin aislado sigue a lo
    declarado (256 MB + 2 × `memoryMb`, como mucho 2 GB o un cuarto de la
    RAM) y `loadImageScaled` funciona en su proceso (sin hilos, recogiendo
    la foto grande en el acto): el marco de fotos con doce fotos de
    12 MP, que se reiniciaba con los 256 MB fijos, se queda en ~200 MB con
    un tope de 376. Medidos los 41 oficiales con widgets (media hora
    simulada, mediana de tres, datos de ejemplo; doom, fractals y video solo
    traen interludios): 31 se quedan en 40 MB o menos; los que más, share
    157 MB, cats 150, world 142, homeassistant 108, disks 96, photos y
    mirror 82, finance 66. Declaran de menos 13 (share 10 MB para 157;
    disks, clocks, finance, world, chess, network, ntfy, switchbot,
    electricity, batteries y runners, entre 1,7 y 5 veces; photos 60 para
    82): toca subirlo en sus repos. captions declara 400 MB por su modelo de
    voz, que pintando no se ve. Ocho aún crecen en el último cuarto de hora
    lo bastante para el aviso (world +34 MB, photos +18, calendar +10…) y
    otros algo menos (share +21, mirror +16, cats +14); cinco minutos se
    quedaban cortos (cats 86 MB, disks 30). Pintar cuesta 0,1–4,5 ms de
    mediana; share, el más lento, 6,6 ms (p95 12,7). Guía en
    docs/plugins.md. Lo que sigue era el plan. Medido el
    2026-11-20: la habitación de los gatos se queda estable en 330–430 MB
    de proceso durante 25 horas simuladas (~3 800 fotogramas), unos
    200–250 MB más que Kiosko sin pintar (sus cachés de gatos dibujados,
    habitaciones y gestos, con tope). En un PC no importa; en una Raspberry
    de 1–2 GB, sí.
    - *Declararlo*: el manifiesto de cada plugin dice su consumo
      aproximado, p. ej. `resources: { memoryMb: 250, cpu: 'high', note:
      'animaciones con mucho detalle' }` (por widget si difieren mucho).
      Encaja con la ficha de la tienda (punto 8).
    - *Mostrarlo*: en la ficha del plugin, siempre; y un aviso al añadir el
      widget solo cuando la memoria libre del equipo sea escasa (p. ej.
      menos de 4 veces lo declarado), con la cifra y qué hacer (otra
      pantalla, menos animaciones). Nunca un aviso por defecto en máquinas
      sobradas.
    - *Medirlo, no suponerlo*: un `kiosko plugins check --resources` que
      pinte cada widget durante un rato simulado (animaciones incluidas) y
      dé la memoria estable y el tiempo de pintado, para que el autor ponga
      cifras reales y la tienda pueda comprobarlas. Medir así todos los
      oficiales (hoy, con todo puesto, el proceso está en ~900 MB).
    - Cuidado al medir: la librería de canvas libera los lienzos de forma
      asíncrona; un bucle que no cede al bucle de eventos parece una fuga
      de gigas que no existe. Medir como pinta Kiosko, cediendo entre
      fotogramas.
27. **Alertas a pantalla completa.** El panel no tiene sonido, así que
    lo que de verdad importa tiene que verse desde el otro lado de la
    habitación: a toda pantalla y parpadeando. Hoy no hay forma: lo urgente
    (`urgent`) solo se queda su tesela, y los interludios son decorativos y
    con horario. Sirve para terremotos y tifones (CWA, ver
    [estudio-chino.md](estudio-chino.md), Z20), pero también para Home
    Assistant (humo, agua, timbre, alarma), una llamada entrante, la CI
    rota en `main` o cualquier cosa que entre por el webhook del punto 18.
    - *En el SDK*: un plugin (o una fuente) devuelve alertas con `id`,
      nivel (`info`, `warn`, `critical`), título, texto corto, icono,
      caducidad y si se puede descartar. Como `urgent`, lo decide el plugin
      con sus datos; el núcleo decide cómo se enseña.
    - *En el núcleo*: una alerta activa se pinta **por encima de todo**:
      páginas, interludios, animaciones y el reposo en negro (despierta el
      panel). Por defecto en todas las pantallas; por pantalla se elige
      desde qué nivel sale a toda pantalla (el resto, como hoy, en su
      tesela) y unas horas de silencio que respeten solo `critical`. Varias
      a la vez: la de más nivel, y las demás como contador.
    - *El parpadeo, con cuidado*: nunca más de 3 destellos por segundo
      (WCAG 2.3.1, epilepsia fotosensible; en la práctica 1–2 Hz), y no
      un rojo saturado que destella en toda la superficie (la misma norma
      lo trata aparte). Lo que parpadea es el marco o una franja; el texto
      se queda quieto y legible, enorme, con los mínimos del estudio de
      chino (§4). Parpadea los primeros segundos y luego pulsa despacio,
      para que no sea insoportable si dura horas. A 1–2 Hz bastan 2–4 fps,
      dentro de lo que aguantan los paneles por USB. Rojo aquí es peligro
      en todas las culturas, también en China.
    - *Descartarla*: el panel no es táctil. Desde el editor (una banda
      arriba con «Visto»), desde la API (`POST /api/alerts/<id>/ack`),
      desde Home Assistant (un botón por MQTT) o sola al caducar. Con
      «posponer» para las que vuelven.
    - *Más allá del panel, opcional*: Kiosko corre en el PC, que sí suena.
      Si el editor está abierto, una notificación del navegador; y un
      ajuste para una notificación del sistema. Sin esto por defecto.
    - *Probar*: un botón «Probar alerta» por pantalla, para ver cómo se ve
      y comprobar que se lee desde donde uno se sienta.
    - *Ser honestos con los terremotos*: los datos abiertos de la CWA son
      **informes** que llegan minutos después del temblor
      (顯著有感地震報告), no la alerta temprana (強震即時警報), que llega en
      segundos al móvil por difusión celular y para terceros exige acuerdo
      con la CWA. Sirve para «qué ha pasado y dónde»; los avisos de tifón y
      lluvias fuertes (颱風警報, 豪雨特報), que van con horas, son donde más
      luce. Ni en la web ni en el plugin se promete «alerta temprana», y la
      tesela dice que no es un sistema de avisos oficial.
    - *Avisos CAP, terremotos y tsunamis*: estudio y diseño en
      [estudio-cap.md](estudio-cap.md).
28. **Doom en el panel** («¿pero corre Doom?»). *Hecho* el juego de verdad
    en modo demo: [`kiosko-plugin-doom`](https://github.com/kiosko-lcd/kiosko-plugin-doom),
    plugin **opcional** (no viene con Kiosko; la página de Plugins lo ofrece),
    GPL, con doomgeneric en WebAssembly en un proceso hijo, Freedoom
    descargado una vez (o el IWAD del usuario), a 15 fps con ~5 % de un
    núcleo; en un panel ancho, los datos de la partida a los lados (0.2.0).
    La portada lo enseña con un vídeo grabado del plugin («Y sí, ejecuta
    Doom.»). También reparte una partida entre dos o tres paneles apilados
    (1920×1386 ≈ 4:3), con un solo motor y un reloj para todas las
    pantallas. Y se juega de verdad desde la página **Jugar** del editor
    (Kiosko 0.2.7): interludios con `input`, que reciben los botones del
    teclado, un mando o el móvil y duran mientras se juega.
    El plan original:
    - *Vídeo*: un interludio o widget que reproduce un vídeo del propio
      usuario (una partida grabada), sobre el punto 3 (vídeos propios con
      ffmpeg). Lo más barato; el vídeo lo pone el usuario.
    - *El juego de verdad*: un plugin `kiosko-plugin-doom` con un motor
      libre (doomgeneric o similar, GPL) compilado a WebAssembly, que
      pinta cada fotograma en el lienzo de la tesela. En modo demo
      (*attract mode*) reproduce las demos grabadas del propio WAD, sin
      teclado; jugar de verdad necesitaría entrada (el teclado del PC, un
      mando o el móvil) y queda para después.
    - *Datos del juego*: **Freedoom** (licencia BSD) por defecto, que se
      puede distribuir; los WAD originales de id Software (incluido el
      shareware) solo si el usuario apunta a su propia copia. Ni la web ni
      las capturas usan arte original de Doom.
    - *Licencias*: el motor GPL va en su propio plugin y repositorio, no en
      Kiosko (MIT); el plugin lo dice en su ficha.
    - *Rendimiento*: a 320×200 escalado, 15–20 fps caben en el límite de
      los paneles por USB (punto 2, animaciones); medirlo en el Trofeo, y
      que el interludio respete el `maxFps` de la pantalla.
    - *Para presumir*: un clip para la portada y el README, grabado con
      `panel3d-film.mjs` sobre el panel en 3D. Con Freedoom, claro.

29. **Los gatos y los agentes con proveedores disponibles en China.** *Hecho* (2026-11-22): `agents` 0.3 lee Qwen Code, Codex CLI y Kimi CLI sin configurar nada, y OpenCode, iFlow o cualquier otro con ficheros de estado; los gatos llevan collar por agente; `usage` 0.3 lee el saldo de DeepSeek y Kimi y el gasto de los agentes; el chino simplificado ya los ofrece. Lo que sigue era el plan. Claude
    y Gemini no se ofrecen en China continental. La web en chino
    simplificado, la demo y el ejemplo dejan fuera `agents`, `cats` y `usage`
    y ponen en su lugar modelos locales (`llm`, `gpu`); lo decide
    `plugins.without/first/instead` en `packages/sdk/src/languages.ts`. La
    sala de los gatos es de lo más vistoso de Kiosko, y allí hay agentes de
    programación propios que la pueden llenar:
    - *Candidatos* (comprobar uno a uno qué dejan leer y cómo):
      **Qwen Code** (Alibaba, derivado de Gemini CLI: puede que lea casi
      igual que Gemini), **iFlow CLI** (también de la familia de Gemini
      CLI), **Kimi CLI** (Moonshot), **CodeBuddy** (Tencent), **TRAE**
      (ByteDance, IDE con agente) y **Comate** (Baidu). Empezar por los de
      línea de órdenes, que son los que hoy lee `agents`.
    - *Cómo*: `agents` ya separa proveedores (`provider: 'gemini'`). Cada
      uno nuevo es un lector de sus sesiones (estado, a la espera, permiso,
      proyecto, cambios en git) con su icono y su nombre, y entra en las
      mismas teselas y en la sala de los gatos sin tocarlas.
    - *Uso y coste*: `usage` lee hoy ccusage (Claude). Con estos agentes,
      sus cuotas y su gasto (DashScope, Moonshot…), que enlaza con Z26 del
      [estudio](estudio-chino.md#8-backlog) (DeepSeek y Qwen en
      `usage`/`llm`).
    - *Cuando esté*: quitar `agents` y `cats` de `plugins.without` de
      `zh-Hans` (no `usage` hasta que lea alguno de ellos), devolver los
      gatos a la portada y al recorrido del editor en simplificado, y que la
      demo enseñe sesiones de estos agentes en chino.
    - *Fuera*: usar Claude Code desde China contra modelos de allí (con una
      API compatible) no se anuncia ni se documenta: en la web se ofrece lo
      que está disponible donde se lee.

30. **Tu conexión** (`kiosko-plugin-network`). *Hecho* (2026-11-28): `kiosko-plugin-network` 0.1.1, plugin opcional. La red es lo primero que se
    culpa y lo último que se mira:
    - *Qué*: latencia y jitter a varios destinos (el router, un DNS público,
      tus servidores) en una gráfica de minutos, pérdida de paquetes, un
      test de velocidad de vez en cuando (nunca seguido: gasta datos), señal
      y canal de la Wi-Fi, IP pública y si ha cambiado, y las consultas
      bloqueadas de **Pi-hole** o **AdGuard Home**.
    - *De dónde*: `ping` propio (ICMP sin privilegios donde el sistema lo
      deja; si no, conexión TCP), **librespeed** o **Speedtest CLI** para la
      velocidad, `iw`/`nmcli`/`netsh`/`airport` para la Wi-Fi, y las API de
      Pi-hole y AdGuard.
    - *Alertas*: sin conexión o pérdida alta durante un rato, a pantalla
      completa (punto 27); la latencia en ámbar/rojo con umbrales.
    - *A tener en cuenta*: Windows y macOS miden distinto; el test de
      velocidad, desactivado por defecto y con un intervalo largo.
31. **Amigos y servidores de juego** (`kiosko-plugin-game-servers`). Junto a
    los FPS de `gaming` (punto 19), lo que pasa fuera de tu partida:
    - *Qué*: qué amigos de **Steam** están conectados y a qué juegan, y los
      jugadores de tus servidores (**Minecraft**, Valheim, CS2, ARK… y en
      general los que responden al protocolo de consulta de Valve), con el
      mapa, la latencia y los huecos libres.
    - *De dónde*: la API web de Steam (clave gratuita; perfil público), el
      Server List Ping de Minecraft y el protocolo A2S de Valve, que no
      piden clave.
    - *Momentos*: avisar (sin pantalla completa) cuando un amigo entra en un
      juego o el servidor se llena o se cae.
    - *A tener en cuenta*: la API de Steam limita peticiones por día; los
      amigos con el perfil privado no se ven.

32. **En directo: OBS, Twitch y YouTube** (`kiosko-plugin-streaming`).
    *Hecho* (2026-12-03): `kiosko-plugin-streaming` 0.1.0, plugin opcional.
    OBS por obs-websocket 5 (probado con OBS 30 real), Twitch con un token
    de aplicación y el chat contado de forma anónima, YouTube por su feed y
    la Data API (~1.550 unidades al día); piloto EN DIRECTO / GRABANDO y
    cifras, nunca texto del chat; `onAir` para una página de contexto
    (punto 21). Falta: seguidores y suscripciones (necesitan el token de una
    persona) y el chat de YouTube (OAuth y cuota). Para
    quien emite o graba, lo que no se ve desde la cámara:
    - *Qué*: si estás en directo o grabando y desde cuándo, la escena
      activa, espectadores, ritmo del chat, seguidores y suscripciones
      nuevas, y un piloto «EN DIRECTO» rojo que se ve desde lejos.
    - *De dónde*: **obs-websocket** (en OBS 28 y posteriores, local, con
      contraseña), la API de **Twitch** (EventSub) y la de **YouTube Live**.
    - *Con el punto 21*: empezar a emitir es una señal para cambiar de
      página sola a la de directo.
    - *A tener en cuenta*: nada del chat en pantalla por defecto (puede
      salir algo que no quieres en cámara); solo cifras.
33. **Tu coche eléctrico** (`kiosko-plugin-ev`):
    - *Qué*: batería y autonomía, si está cargando, a qué potencia y cuándo
      termina, si está cerrado, y la temperatura del habitáculo.
    - *De dónde*: **Tesla Fleet API** (oficial, con registro), y para el
      resto (Kia/Hyundai, BMW, Renault, VW…) las librerías no oficiales que
      usa Home Assistant, que cambian a menudo; o leerlo de **Home
      Assistant** cuando ya lo tiene (el camino más estable).
    - *Alertas*: carga terminada, o el coche sin cerrar por la noche.
    - *A tener en cuenta*: sin despertar el coche para preguntar (gasta
      batería): solo lo que la API da sin despertarlo, y con poca frecuencia.
34. **La música en el panel** (`kiosko-plugin-visualizer`): el espectro del
    audio que suena en el equipo, como interludio o como widget, con los
    colores del tema; en una barra de 1920×462 es de lo más vistoso.
    - *De dónde*: captura local del audio que sale: PipeWire o PulseAudio
      (monitor) en Linux, WASAPI en modo loopback en Windows y
      ScreenCaptureKit en macOS (pide permiso de grabación).
    - *Cómo*: FFT en un proceso hijo (como el vídeo y Doom), barras,
      onda u osciloscopio, con caída suave; en silencio, se apaga.
    - *A tener en cuenta*: solo se analiza en memoria, nunca se graba ni
      se envía; el CPU que cuesta, dicho antes de usarlo (punto 26).
35. **Relojes con gracia** (`kiosko-plugin-clocks`). *Hecho* (2026-11-28): `kiosko-plugin-clocks` 0.1.0, plugin opcional. Es para paneles pequeños o
    cuadrados y para los ratos sin nada que mirar. Reloj de palabras (en
    cada idioma: «son las tres y cuarto», 三點十五分), binario, tubos Nixie,
    reloj de arena que se vacía con la jornada laboral y el Juego de la Vida
    que dibuja la hora. Nada externo: solo dibujo, así que vale en
    cualquier país.

36. **El aire de tu habitación** (`kiosko-plugin-air`). *Hecho para SwitchBot* (2026-11-23): `kiosko-plugin-switchbot` 0.1.0 lee termómetros, puertas y presencia por Bluetooth, sin hub ni cuenta (Linux). Queda lo demás (Aranet4, Xiaomi, ESPHome). El tiempo dice cómo
    está fuera; esto, cómo está donde trabajas:
    - *Qué*: CO₂ con aviso de ventilar (ámbar desde 1000 ppm, rojo desde
      1400), temperatura y humedad de la habitación, y su historia del día.
    - *De dónde*: sensores Bluetooth de bajo consumo leídos por sus anuncios,
      sin emparejar: **Aranet4**, **Xiaomi LYWSD03MMC** con firmware ATC o
      PVVX, **SwitchBot** Meter; o un sensor **ESPHome** por la red; o el que
      ya tenga **Home Assistant**.
    - *Alertas*: ventilar como momento (no a pantalla completa); a pantalla
      completa solo con niveles altos de verdad.
    - *A tener en cuenta*: el Bluetooth en Windows y macOS pide permisos y
      va distinto que en Linux (BlueZ); empezar por Linux y ESPHome.
37. **El planeta ahora** (`kiosko-plugin-world`). *Hecho* (2026-11-28): `kiosko-plugin-world` 0.1.1, plugin opcional (también Meteosat, de EUMETSAT):
    - *Qué*: un mapa del mundo con la línea del día y la noche moviéndose,
      las ciudades de tu equipo con su hora y si están en horario laboral,
      y la Tierra entera vista por satélite, renovada cada 10 minutos.
    - *De dónde*: la línea día/noche y las horas, calculadas en local (sin
      red); las imágenes de disco completo de **Himawari-9** (JMA, Asia y
      Oceanía) y **GOES** (NOAA, América), públicas.
    - *Encaje*: como widget en paneles largos y como interludio (la Tierra
      girando durante un día en unos segundos); sin claves, vale en
      cualquier país.
    - *A tener en cuenta*: las imágenes pesan; bajarlas a la resolución del
      panel, guardarlas en caché y no pedirlas más de cada 10 minutos.

38. **Tu generación de imágenes** (`kiosko-plugin-comfyui`). Junto a `llm` y
    `gpu`, la otra mitad de una máquina de IA local:
    - *Qué*: el progreso de la imagen en curso (paso N de M, nodo que se
      ejecuta, vista previa a medio hacer si la da), la cola de trabajos, y
      la última imagen terminada en el panel, encajada a su forma.
    - *De dónde*: la API local de **ComfyUI** (HTTP y WebSocket: `/queue`,
      `/history`, eventos `progress`/`executing`, vistas previas); también
      **Automatic1111** y **Forge** (`/sdapi/v1/progress`).
    - *Encaje*: como interludio, las últimas imágenes en pase de diapositivas;
      un momento (no a pantalla completa) al terminar un trabajo largo.
    - *A tener en cuenta*: las imágenes son tuyas y se quedan en el equipo;
      una opción para no mostrar nada que no quieras en pantalla (solo
      progreso, sin imagen).

39. **El problema de ajedrez del día** (`kiosko-plugin-chess`). *Hecho* (2026-11-28): `kiosko-plugin-chess` 0.1.1, plugin opcional. Un interludio
    que se juega (`input: true`, como Doom) desde la página Jugar:
    - *Qué*: el problema del día de **Lichess** en el tablero, que resuelves
      con el mando o el teclado (cursor y casilla); al acertar, la jugada
      siguiente y la solución; también tu puntuación de problemas y las
      partidas por correspondencia que esperan tu jugada.
    - *De dónde*: la API abierta de Lichess (`/api/puzzle/daily`, sin
      clave; con token, tu cuenta). Las piezas, un juego propio y libre.
    - *Encaje*: en paneles largos, tablero a un lado y la explicación al
      otro; en reposo, el problema queda como widget.
40. **Minijuegos propios** (`kiosko-plugin-arcade`). Juegos cortos y
    originales para la página Jugar, pensados para la forma de los paneles
    (una barra de 1920×462 no es una pantalla de consola):
    - *Ideas*: un esquivador lateral que recorre la barra, una serpiente con
      reglas propias, bloques que caen de lado, un juego de reflejos para
      dos con el mando dividido.
    - *Condición*: diseño, nombres, arte y sonido propios; nada que imite un
      juego concreto existente (ni su aspecto ni sus niveles).
    - *Con*: récords locales por juego, el modo mosaico (2–3 paneles
      apilados, como Doom) y el «1 % bajo» de `gaming` para medirse.
41. **Tu estación meteorológica** (`kiosko-plugin-weather-station`). El
    plugin `weather` da la previsión; esto, lo que mide tu estación ahora:
    - *Qué*: viento con ráfagas y dirección, lluvia caída hoy y su
      intensidad, presión y su tendencia (para anticipar cambios), UV y
      radiación solar, y los sensores interiores que tenga.
    - *De dónde*: **Ecowitt** (API local del gateway o el «custom server»
      que envía por HTTP), **Netatmo**, **Davis** a través de **WeeWX**, y
      **Ambient Weather**.
    - *A tener en cuenta*: la fuente se comparte con los widgets de
      `weather` donde tenga sentido (la temperatura «ahora» de tu estación
      en vez de la del modelo).
42. **Tu semana en reuniones** (`calendar`, sin plugin nuevo). Sobre la fuente
    `calendar/events` que ya existe:
    - *Qué*: horas de reunión frente a libres por día de la semana, el
      próximo hueco de 2 horas seguidas (para trabajo profundo), y los días
      más cargados en ámbar/rojo.
    - *Cómo*: un widget nuevo en `kiosko-plugin-calendar`; sin nada nuevo
      que configurar, con la jornada de `workday` para saber qué es «libre».

43. **Visitas de tu web** (`kiosko-plugin-analytics`):
    - *Qué*: visitantes ahora mismo, páginas más vistas hoy, de dónde llegan y el pico del día.
    - *De dónde*: **Plausible**, **Umami**, **Matomo**, **GA4** (API de datos) y **Cloudflare Web Analytics** (GraphQL), todos con clave de solo lectura.
    - *A tener en cuenta*: sin datos personales en pantalla: solo cifras y rutas.
44. **Tus paquetes** (`kiosko-plugin-package-stats`):
    - *Qué*: descargas por semana de tus paquetes y su tendencia, estrellas e issues nuevas de tus repositorios, y cuántos dependen de ti.
    - *De dónde*: API de descargas de **npm**, **pypistats**, **crates.io** y **GitHub** (sin clave para lo público).
    - *A tener en cuenta*: npm da las descargas con un día de retraso: decirlo.
45. **Lo que vendes** (`kiosko-plugin-sales`):
    - *Qué*: ventas e ingresos de hoy, ingreso recurrente mensual (MRR), bajas, y las reseñas nuevas de tu app con su nota.
    - *De dónde*: **Stripe**, **Lemon Squeezy**, **Paddle**, **Shopify**; **App Store Connect** y **Google Play Console** para las reseñas.
    - *A tener en cuenta*: claves restringidas de solo lectura; importes en la moneda de cada cuenta, sin convertir.
46. **Lo que consume tu equipo** (`kiosko-plugin-power`):
    - *Qué*: vatios del PC ahora (CPU, GPU y total), kWh del día y su coste: cuánto cuesta una tarde de juego o una noche entrenando un modelo.
    - *De dónde*: **RAPL** (CPU, Linux), **NVML** (GPU NVIDIA) y un enchufe inteligente (**Shelly**, **Tasmota**) para el total real; el precio, a mano o del punto 20.
    - *A tener en cuenta*: RAPL y NVML miden solo partes; el total fiable es el del enchufe.
47. **Lo nuevo en IA** (`kiosko-plugin-ai-radar`):
    - *Qué*: modelos en tendencia en Hugging Face con su tamaño y si caben en tu GPU (con `gpu`), artículos nuevos de arXiv de tus temas y modelos nuevos en Ollama.
    - *De dónde*: API de **Hugging Face**, **arXiv** y la biblioteca de **Ollama**; en China, **ModelScope**.
    - *A tener en cuenta*: «cabe en tu GPU» es una estimación por tamaño y cuantización: decirlo.
48. **Radioaficionados** (`kiosko-plugin-radio`):
    - *Qué*: condiciones de propagación por banda, flujo solar e índice K, estaciones DX anunciadas y los mensajes APRS cerca de ti.
    - *De dónde*: **hamqsl** (N0NBH), un **DX cluster** (telnet), **APRS-IS** (con tu indicativo) y tu receptor **SDR**.
    - *A tener en cuenta*: público pequeño pero fiel, y muy de pantallas siempre encendidas.
49. **La casa** (`kiosko-plugin-family`):
    - *Qué*: a quién le toca cada tarea esta semana, el horario de los niños y las extraescolares de hoy, y la lista de la compra compartida; para un panel en la cocina o la entrada.
    - *De dónde*: propio, editable desde el móvil (como la página Jugar); o **Grocy** o **Todoist**.
    - *A tener en cuenta*: nombres de menores en pantalla: solo lo que el usuario escriba.
50. **Episodios nuevos** (`kiosko-plugin-podcasts`):
    - *Qué*: los episodios nuevos de tus podcasts con su duración, y lo que dejaste a medias.
    - *De dónde*: feeds **RSS** de podcast (OPML para importar), o **Pocket Casts** o **Audiobookshelf**.
    - *A tener en cuenta*: solo títulos y portadas, nada que descargar.
51. **Tus cifras de creador** (`kiosko-plugin-creator`):
    - *Qué*: suscriptores y visualizaciones de tu canal de YouTube, suscriptores de tu boletín y aperturas del último envío, y seguidores en las plataformas que uses.
    - *De dónde*: **YouTube Data API**, **Buttondown**, **Substack** (lo que deja leer), **Ghost** y **Beehiiv**.
    - *A tener en cuenta*: encaja con `streaming` (punto 32): lo de directo allí, lo acumulado aquí.
52. **El mundo en vivo** (`kiosko-plugin-pulse`):
    - *Qué*: un interludio que dibuja el pulso de internet en tiempo real: cada edición de Wikipedia, cada evento público de GitHub, como luces que aparecen y se apagan con su idioma o su lenguaje.
    - *De dónde*: **EventStreams** de Wikimedia (flujo público) y los eventos públicos de **GitHub**.
    - *A tener en cuenta*: solo dibujo de lo que llega, sin guardar nada; con un límite de eventos por segundo.

53. **Una obra del día** (`kiosko-plugin-art`). *Hecho* (2026-11-28): `kiosko-plugin-art` 0.1.2, plugin opcional:
    - *Qué*: un cuadro o una fotografía de dominio público de un gran museo, con autor, año y museo, encajada a la forma del panel (recorte inteligente en barras largas, completa en cuadradas); también como interludio.
    - *De dónde*: Open Access del **Met**, **Art Institute of Chicago** (IIIF), **Rijksmuseum**; en Taiwán, los datos abiertos del **Museo del Palacio Nacional**. Sin clave salvo Rijksmuseum.
    - *A tener en cuenta*: solo obras de dominio público o CC0, y el crédito siempre en pantalla.
54. **Lo que lees** (`kiosko-plugin-reading`):
    - *Qué*: el libro actual con su progreso, páginas leídas hoy, la racha y el objetivo del año.
    - *De dónde*: estadísticas de **KOReader** (su base SQLite o el servidor de sincronización), **Calibre-Web**, **Hardcover** (API GraphQL) y **Kavita**.
    - *A tener en cuenta*: sin títulos en pantalla si no quieres (solo cifras).
55. **Ofertas de tu lista de deseos** (`kiosko-plugin-deals`):
    - *Qué*: los juegos de tu lista de deseos rebajados, con el descuento, la tienda y si es su precio más bajo; encaja con `gaming`.
    - *De dónde*: **IsThereAnyDeal** (API con clave gratuita) y la lista de deseos pública de **Steam**.
    - *A tener en cuenta*: precios en la moneda y la región de la cuenta; avisar solo de las bajadas, no de todo.
56. **Baterías de tus cacharros** (`kiosko-plugin-batteries`):
    - *Qué*: batería de auriculares, ratón, teclado, mando, portátil y móvil, cargando o no, con aviso por debajo del 15 %. *Hecho* (2026-11-22): `kiosko-plugin-batteries` 0.1.0, plugin opcional.
    - *De dónde*: **UPower** y **BlueZ** (Linux), PowerShell y `Win32_Battery` (Windows), `ioreg` y `pmset` (macOS); el móvil, con **KDE Connect**.
    - *A tener en cuenta*: cada sistema da distintos dispositivos; lo que no se pueda leer, se omite sin pedir nada.

57. **Más idiomas, por alcance.** Con inglés, chino (simplificado y
    tradicional), español y alemán, Kiosko llega a ~71 % de los usuarios de
    Steam (encuesta de octubre de 2026, el mejor indicador público de quién
    monta PCs). Estimación rápida del siguiente paso (cuota en Steam × cuánto
    necesita su idioma, a ojo, por nivel de inglés; puede fallar por mucho):
    | Idioma | Steam | Necesita su idioma | Índice | Coste |
    |---|---|---|---|---|
    | Ruso | 10,1 % | ~0,8 | 8,1 | bajo (cirílico ya soportado) |
    | Portugués (Brasil) | 4,5 % (+0,4 % Portugal) | ~0,8 | 3,8 | muy bajo |
    | Japonés | 2,5 % | ~0,9 (EF: 96.º de 123) | 2,2 | medio (fuentes japonesas en el panel) |
    | Francés | 2,4 % | ~0,65 | 1,6 | muy bajo |
    | Turco | 1,4 % | ~0,8 | 1,1 | bajo |
    | Coreano | 1,4 % | ~0,75 | 1,0 | medio (hangul) |
    | Polaco | 1,7 % | ~0,5 | 0,9 | muy bajo |
    - *Orden*: ruso y portugués de Brasil a la vez (~+15 %, a ~86 %); luego
      japonés y francés (~+5 %); luego turco, coreano y polaco (~+4 %).
    - *Cómo*: el mismo camino que el chino ([estudio](estudio-chino.md)):
      glosario, web, tienda, editor, los plugins oficiales, guías e
      instalador (Inno Setup trae ruso, portugués de Brasil, japonés,
      francés, coreano y polaco).
    - *Fuera por ahora*: árabe, hebreo y persa (el panel aún no dibuja bien
      de derecha a izquierda); hindi (los entusiastas del PC en India leen
      inglés).
    - *A tener en cuenta*: con una tienda de pago, cobrar en Rusia hoy es
      complicado; mientras los plugins sean gratis, no afecta.
    - *Decisión (2026-11-22)*: por ahora basta el 71 %.

58. **Firmar el instalador de Windows (y, si llega, la app de Mac).** Sin
    firma, Windows avisa de «editor desconocido» al instalar y el
    actualizador (#63) solo puede comprobar el `.sha256` de la misma release.
    Opciones (precios de noviembre de 2026, orientativos):
    | Opción | Precio | Notas |
    |---|---|---|
    | **SignPath Foundation** | gratis (código abierto) | certificado a nombre de SignPath Foundation; exige licencia OSI (MIT vale), compilación automática desde el repo (ya en Actions), 2FA de todo el equipo, nada propietario, y la línea «Free code signing provided by SignPath.io» en las versiones |
    | Microsoft Artifact Signing | ~10 $/mes (último precio conocido) | en la nube; particulares solo en EE. UU. y Canadá, empresas también en la UE con ~3 años de historia |
    | Certificado OV (Sectigo, SSL.com…) | ~200–400 $/año | clave en token o nube; desde 2026 dura ~15 meses |
    | Certificado EV | ~250–700 $/año | desde 2024 ya no quita de golpe el aviso de SmartScreen |
    - *Propuesta*: solicitar SignPath Foundation y firmar en el workflow del
      instalador; el actualizador comprobaría entonces también la firma.
    - *Antes*: resolver la licencia de `packages/usb-ly` (deriva de
      thermalright-trcc-linux, GPLv3; ver `temas.md`), porque SignPath exige
      que no haya nada propietario ni dudoso.
    - *Mac*: el Apple Developer Program (99 $/año, Developer ID y
      notarización) solo hace falta con una app de escritorio para Mac; hoy
      Kiosko se instala con npm y no lo necesita.
    - *Fuentes*: signpath.org, about.signpath.io/product/open-source, la
      página de precios de Azure Artifact Signing, sectigo.com y ssl.com.
59. **Pantallas remotas ESP32: lo que falta tras la primera versión.** La base
    (firmware de referencia en `firmware/esp32-screen/` para la Waveshare
    ESP32-C6-LCD-1.47, protocolo con descubrimiento mDNS, emparejamiento con
    código en pantalla, sesión autenticada, resincronización y rotación, y el
    controlador `remote` de Kiosko) está hecha (2026-11-22, #70) y probada
    en la placa real: anuncio por mDNS, emparejamiento con el código de la
    pantalla, fotogramas a ~8–10 fps (decodificar ~60–75 ms), giro 0/90 desde
    Kiosko, resincronización tras un reinicio en ~1 s y OTA autenticada con
    vuelta atrás. También hecho: la **guía de uso** en los 5 idiomas
    (`docs/remote-screens.md`, publicada en kioskolcd.dev y enlazada desde el
    editor), una tarjeta en la portada, *Actualizar firmware…* en la tarjeta
    de cada pantalla (se elige el `.bin` a mano) y los **binarios compilados
    en cada release** (`.github/workflows/firmware.yml`: la aplicación para la
    OTA y la imagen completa para USB, con su SHA-256). Hecho después
    (2026-11-24, `feat/esp32-night`, firmware 0.1.4):
    - *Brillo y modo noche*: ventana de noche por pantalla
      (`device.night`, como las horas tranquilas de las alertas) con su
      brillo (0 = luz apagada), y la luz se apaga mientras Kiosko muestra la
      pantalla en negro (apagada desde Home Assistant o la API, dormida,
      desactivada); las alertas la encienden. `SET dim` temporal que no se
      guarda y acaba con la sesión; el firmware viejo lo ignora.
    - *Actualizar el firmware sin buscar el fichero*: Kiosko sabe qué
      firmware trae (`SCREEN_FIRMWARE`, igual a `version.txt` por un test) y la
      tarjeta ofrece *Actualizar el firmware a X*; al pulsar, lo descarga de
      la release de su versión en GitHub, comprueba el SHA-256 y lo manda por
      la OTA autenticada. Sin GitHub lo dice y no envía nada.
    - *Instalar sin ser desarrollador*: instalador web en kioskolcd.dev/flash/
      (5 idiomas) con ESP Web Tools 10.5.2 (Apache-2.0) servido desde el
      propio sitio; la imagen completa de la última release se copia al sitio
      al desplegar (GitHub no da CORS en las descargas), y la release de
      firmware relanza el despliegue. Enlazado desde la guía.
    Pendiente:
    - *Más placas*: Cheap Yellow Display (320×240, táctil), LilyGO T-Display
      S3, M5Stack, pantallas redondas de 240×240 (GC9A01); hoy solo queda
      preparada la capa de placa.
    - *Entrada desde el dispositivo*: el botón (BOOT u otros) para cambiar de
      página o descartar una alerta; el táctil donde lo haya. El protocolo
      hoy solo va de Kiosko a la pantalla. El táctil está diseñado en el
      punto 71.
    - *Imágenes más rápidas*: enviar solo la región que cambió (Kiosko sabe
      qué tesela cambia) o imagen en bruto con compresión ligera en pantallas
      pequeñas, en vez de JPEG (decodificar cuesta ~95 ms y limita a ~6–8
      fps). *Hecho en Kiosko* (2026-12-01, `feat/partial-frames`): mensaje
      `PATCH` con los trozos que cambiaron (celdas de 16 px comparando
      píxeles), en pasos que se muestran enteros y en orden, cada uno en su
      instante; reloj compartido (`TIME`, el mejor de varios intercambios:
      todas las pantallas en el reloj de Kiosko) y animaciones enviadas por
      adelantado con su marca de tiempo; al reconectar, la imagen se
      reconstruye con lo guardado. Ya lo usan las pantallas de navegador (un
      reloj con segundos pasa de ~29 KB a ~2 KB por segundo). *Hecho en el
      firmware* (2026-12-01, `feat/fw-parts`, firmware 0.1.5): anuncia
      `patch`, contesta `TIME` con su reloj (ms desde el arranque) y
      decodifica cada trozo directamente en su sitio del cristal, girado con
      el resto. Sin PSRAM no cabe un segundo mensaje: los pasos esperan su
      hora en el búfer de recepción y el ACK sale cuando se ha mostrado el
      último; mientras, contesta `TIME`, `PING`, `SET` y `LED`. Con una
      página propia en pantalla (el código de emparejamiento, el aviso de
      BOOT) toma los fotogramas sin pintarlos y, al quitarla, pide la imagen
      otra vez; Kiosko ahora la reconstruye también en trozos. Falta probarlo
      en la placa real: lo que tarda en decodificar un trozo y si dos
      pantallas muestran una animación a la vez.
      Después: pintar por adelantado los cambios que se saben (el minuto, el
      turno de una pila) para mostrarlos a la vez en todas las pantallas.
      Animaciones de tesela a la vez: *hecho* (2026-12-01,
      `feat/anim-sync`): con `animationSync`, todas las pantallas que
      muestran el widget con las mismas opciones le preguntan en los mismos
      instantes (salen del tipo, las opciones y el reloj), con el mismo
      `rnd`, y empiezan juntas; también Kiosko distintos con NTP. Las de
      `data` (un paseo) solo caen en la misma rejilla de medio segundo. Los
      gatos lo usan desde 0.2.5.
    - *Modo cable*: el mismo protocolo por USB serie, sin Wi-Fi, para redes
      sin mDNS (VLAN, redes de invitados) o sin red.
    - *Dos Kiosko para una placa*: decidir quién la tiene (propiedad,
      bloqueo) para que no se peleen.
    - *Endurecer el hardware*: cifrado de la flash y arranque seguro del
      ESP32 protegen la clave si alguien se lleva la placa; son
      **irreversibles**: decisión del dueño.
    - *Probar en Windows y macOS*: el descubrimiento por la red (cortafuegos,
      sin Bonjour en Windows).
60. **Cualquier navegador como pantalla.** *Hecho* (2026-11-23), a falta de
    probarlo en tabletas reales: driver `browser` y un segundo servidor
    aparte, «Pantallas por la red» (apagado por defecto, puerto 7429, se
    elige dónde escucha), que solo sirve la página del visor, el
    emparejamiento y los fotogramas de los navegadores emparejados (el resto,
    404; el editor sigue solo en 127.0.0.1). El navegador muestra el código
    y se teclea en el editor (Pantallas → Añadir pantalla → Navegador, con la
    dirección y su QR): el mismo SPAKE2 y la misma sesión ChaCha20-Poly1305
    que las ESP32, en JS puro en el visor (http://192.168.x.x no es contexto
    seguro: sin `crypto.subtle` ni Wake Lock), con espera creciente tras un
    código erróneo. Último fotograma gana con ACK, resincroniza al volver,
    la pantalla sigue el tamaño y la orientación del navegador, revocar desde
    la tarjeta. Mantener encendida: Wake Lock si hay contexto seguro (modo
    cable con `adb reverse`), si no un vídeo mudo propio. Guía en
    docs/browser-screens.md (5 idiomas).
    *Preparado para un móvil o una tableta viejos como pantalla fija*
    (2026-12-02), sin aparato: medido en emulación (Chrome sin cabeza por
    CDP; móvil 720×1280 y tableta 1200×1920, CPU ×4 y ×6, Wi-Fi de
    8 Mbit/s; reloj, página cargada, animación en tesela, interludio).
    Arreglado: las animaciones enviadas por adelantado ya no se cortan (el
    driver pedía un fotograma entero contando lo que aún no tocaba: 0,6 fps
    en vez de 12); el visor pinta directo en la pantalla y solo lo que
    cambia; Poly1305 en enteros; pasos descodificados con un tope de 8 Mpx
    (185 MB → 26 MB con una tesela animada grande en la tableta); reintento
    si la conexión no abre en 10 s, con algo de azar; suelta la conexión si
    está oculta 10 s; recarga una vez cuando Kiosko se actualiza (HELLO
    lleva `viewer`, el hash de la página). Guía «Un móvil o una tableta
    viejos como pantalla»: aparatos, Chrome o Fully Kiosk, ajustes de
    Android, batería (límite de carga o enchufe con Home Assistant entre 30
    y 80 %), AMOLED, montaje. *Falta*, con el aparato real: que el vídeo
    mudo lo mantenga encendido días, Fully Kiosk, la GPU y el decodificador
    de verdad (la emulación solo frena el hilo principal), la batería.
    Lo que sigue era el plan.
    Una tableta o un móvil viejo que
    muestra una pantalla de Kiosko a pantalla completa por la red local, con
    el mismo emparejamiento que las ESP32 (código en pantalla, sesión
    autenticada) y sin abrir el editor a la red: una página de solo
    visualización que pide el fotograma o lo recibe por WebSocket, ajusta la
    orientación y evita que se apague la pantalla (Wake Lock). Sin hardware
    ni firmware: probablemente la pantalla con más usuarios potenciales.
61. **Otras pantallas USB populares.**
    - **Turing Smart Screen** y sus clones (3,5″ y más; muy habituales en
      cajas de PC, el mayor mercado tras Thermalright), serie USB.
    - Marcos de fotos **AX206** (libusb).
    - La pantalla de las bombas **NZXT Kraken**, a través de liquidctl (que
      ya usa `gaming`).
    - *Ojo a las licencias*: las implementaciones de referencia suelen ser
      GPL (como pasó con `usb-ly`, ver `temas.md`): escribirlas desde una
      especificación propia del protocolo (sala limpia), con capturas USB.

62. **Pantallas de tinta electrónica (e-ink) por Wi-Fi.** Ideales para
    paneles que cambian despacio (agenda, tiempo, resumen de agentes,
    GitLab): sin brillo, legibles con luz de día, y las de batería aguantan
    semanas. Pero piden otro modelo que los LCD. *Pendiente de hablar cómo
    darles soporte (2026-11-22).*
    - *Diferencias*:
      - **La pantalla pide, Kiosko no empuja.** Las de batería despiertan,
        piden una imagen, refrescan y duermen minutos; el protocolo de las
        ESP32 (conexión permanente) no les sirve: necesitan algo que
        consultar.
      - **Refresco lento** (1–3 s, con parpadeo y fantasmas): sin
        animaciones ni interludios; un reloj solo puede mostrar la hora del
        último refresco.
      - **Pocos colores**: 1 bit, 4 grises o 6–7 colores (Spectra 6,
        ACeP). Hace falta un modo de pintar para tinta: tema de alto
        contraste, cuantización a la paleta y tramado (Floyd–Steinberg o
        Atkinson), letra más grande.
      - **Política de refresco** por página (cada 15 min, cada hora, nada de
        noche): es el presupuesto de batería del dispositivo.
    - *Vía más rápida*: un servidor compatible con **TRMNL** (7,5″ 800×480,
      firmware abierto y modo «trae tu propio servidor»: el dispositivo llama
      a un endpoint con su token y recibe la URL de la imagen y cuánto
      dormir). Daría soporte inmediato a TRMNL y a las placas que corren su
      firmware (comprobar la lista actual).
    - *Otro hardware*: **Inkplate** (Soldered, ESP32), **LilyGO T5** y
      placas e-paper de Waveshare con ESP32, **Pimoroni Inky Impression**
      (Raspberry Pi, color), Kindle antiguos con jailbreak (salvapantallas en
      línea). Más adelante, una variante e-ink del firmware propio (punto
      59): modo «pedir», sueño profundo, mismo emparejamiento.
    - *Seguridad*: lo que piden las pantallas escucha en la red local: no el
      editor (solo `127.0.0.1`), sino un servidor pequeño, de solo lectura,
      en su propio puerto, con un token por dispositivo y nada más que la
      imagen de cada uno.
    - *Orden propuesto*: (1) modo de pintar para tinta (paletas, tramado,
      tema, política de refresco, tamaños comunes como 800×480); (2)
      endpoint compatible con TRMNL; (3) Inkplate y la variante e-ink del
      firmware propio.

63. **El espacio, hoy** (`kiosko-plugin-cosmos`):
    - *Qué*: la foto astronómica del día de la NASA (**APOD**) y la Tierra
      entera vista desde el satélite DSCOVR (**EPIC**), con su explicación
      (resumida, en el idioma del panel cuando se pueda); como widget
      tranquilo o como interludio a pantalla completa. El primo científico
      de `art` (punto 53), con el que puede compartir el encaje de imágenes
      (recorte inteligente en barras largas, completa en cuadradas).
    - *De dónde*: `api.nasa.gov` (APOD y EPIC; la clave `DEMO_KEY` basta
      para un panel, o una propia gratuita) y las imágenes de
      `epic.gsfc.nasa.gov`.
    - *A tener en cuenta*: algunos APOD son vídeos (mostrar su miniatura o
      el del día anterior) y algunos tienen copyright de su autor (crédito
      siempre en pantalla, y solo mostrarlos donde la licencia lo permita).

64. **Tus métricas** (`kiosko-plugin-metrics`). *Hecho* (2026-12-01):
    `kiosko-plugin-metrics` 0.1.0, plugin opcional: fuentes de Prometheus
    (y compatibles), Alertmanager y Grafana con perfiles; número, gráfica,
    semáforo, lista de alertas (las críticas a pantalla completa) y panel
    de Grafana al tamaño de la tesela (`fetchSize`, Kiosko 0.2.21).
    Prometheus y Grafana en el panel, para quien ya mide su infraestructura:
    - *Qué*: cualquier consulta **PromQL** como número grande, gráfica de
      la última hora o semáforo con umbrales (CPU de un clúster, latencia
      p99, errores por minuto, cola de mensajes); las **alertas activas**
      de Alertmanager (a pantalla completa las críticas, punto 27); y, si
      se quiere, un **panel de Grafana** renderizado tal cual (su API de
      render) ajustado a la forma de la tesela.
    - *De dónde*: la API HTTP de Prometheus (o compatibles: VictoriaMetrics,
      Thanos, Mimir), la de Alertmanager y la de Grafana con un token de
      solo lectura.
    - *A tener en cuenta*: varias instancias (perfiles de fuente, punto 11);
      consultas caras con intervalo largo; y reutilizar el formateo y los
      umbrales del widget JSON (punto 18).

65. **Capacidades del SDK negociadas** (hallazgo de la revisión con `agy`,
    2026-11-29). Hoy, para usar algo nuevo sin romper con Kiosko viejos, los
    plugins recurren a trucos (`...({ profiles: true } as {})`).
    - *Qué*: una lista formal de capacidades del motor (`profiles`, `alerts`,
      `animation`, `jobs`, `devices`, `source-deps`…), una función
      `hasCapability()` en el SDK y un campo `requires` en el plugin: si el
      Kiosko instalado no tiene lo que pide, la tienda lo dice y el plugin no
      se carga a medias. Lo nuevo se pregunta, no se adivina por versión.
    - *Retrocompatibilidad*: los plugins sin `requires` cargan como hoy.
    - *Prioridad*: alta; simplifica todo plugin futuro.
66. **Fuentes que dependen de otras fuentes** (hallazgo de `agy`). Una fuente
    declara `sources: ['calendar/events', 'mirror/traffic']` y recibe sus datos
    en `ctx.sources`; el motor las mantiene vivas y la despierta cuando cambian.
    - *Para qué*: plugins combinados sin duplicar lecturas («sal ya para llegar
      a la reunión», «la luz está barata y la lavadora ha terminado»), y
      puente natural para los perfiles de fuente.
    - *Cuidado con*: ciclos (detectarlos y rechazarlos), perfiles (la
      dependencia lee el mismo perfil), permisos (leer datos de otro plugin
      debe declararse y verse en la tienda).
67. **Trabajos en segundo plano** (`jobs`, hallazgo de `agy`): tareas de un
    plugin que corren aunque ningún widget lo muestre (sincronizar, podar una
    caché, mantener un historial), con su horario, su límite de tiempo y su
    estado en el editor. Hoy se apaña con fuentes `background`.
    - *Cuidado con*: el gasto (son lo contrario de «no hacer nada si nadie
      mira», punto de la auditoría de CPU): siempre opt-in del usuario y
      visibles en Ajustes.
68. **Plugins que aportan tipos de pantalla** (hallazgo de `agy`). Hoy los
    controladores (`file`, `usb`, `remote`, `browser`…) viven en el núcleo.
    - *Qué*: una interfaz pública de dispositivo con sus capacidades
      (formatos aceptados, tamaño máximo, fps, si gira solo, modos de color
      `rgb`/`grises`/`1 bit`/`paleta`, y si es de **tirar**: una pantalla de
      tinta a batería que despierta, pide su imagen y duerme), para que un
      plugin traiga el soporte de una pantalla nueva.
    - *Para qué*: la base del punto 62 (tinta electrónica), del 61 (otras
      pantallas USB) y de pantallas como la Waveshare ESP32-S3-RLCD-4.2
      (blanco y negro reflectivo), sin tocar el núcleo por cada modelo.
69. **Plugins aislados en su propio proceso** (hallazgo de `agy`): ejecutar
    un plugin de terceros en un proceso Node aparte con el modelo de permisos
    de Node (`--permission`, `--allow-fs-read/write` solo a su carpeta y su
    caché, red y procesos según lo que declara). Lo que el plugin dice que
    necesita pasa a ser lo único que puede hacer.
    - *Cuidado con*: el coste (un proceso por plugin; empezar solo por los
      no oficiales), el paso de datos e imágenes entre procesos (reutilizar el
      transporte de los hilos), y la madurez del modelo de permisos de Node.
70. **Auditoría estática de plugins** (hallazgo de `agy`): revisar el código
    publicado de un plugin (sin ejecutarlo) y avisar si usa red, procesos,
    `eval` o variables de entorno que no declara en sus permisos. En el CI de
    la tienda y como `kiosko plugins audit`. Complementa al 69: lo que el
    aislamiento impide, la auditoría lo avisa antes de instalar.
71. **Pantallas táctiles: un toque.** Estudio y diseño en
    [estudio-tactil.md](estudio-tactil.md) (2026-12-01). *Hechas T0 y T1*
    (2026-12-02, `feat/touch-tap`) *y T2* (2026-12-03, `feat/touch-widgets`):
    - `runtime.tap` con el orden de §3.1 (alerta, despertar, interludio,
      pila, página), la ventana de cambio de 0,7 s que recupera lo de antes,
      el antirrebote, la crítica con dos toques y la vuelta sola a los
      `holdMs`; el runner guarda qué enseñaba cada fotograma (por su número
      en el dispositivo) y cuándo llegó al cristal (ACK), también en hilos.
    - `screen.touch` en la configuración y su esquema;
      `POST /api/screens/<id>/tap` y «Tocar» en la imagen en vivo de cada
      pantalla del editor.
    - Visor del navegador: `INPUT` (0x1E) y `SET` (0x12), el toque
      detectado en la página, sus coordenadas sin el ajuste, el anillo y
      `touch-action: none`. Las ESP32 ya aceptan `INPUT` (sin firmware que
      lo mande).
    - T2: el widget bajo el dedo responde (`tap`, `viewMs`, `tapActs`,
      `ctx.view`, `ctx.touch`, capacidad `touch`): otra vista, datos nuevos
      o pasar el toque a la tesela; los que actúan, solo con `touch.mode:
      all` y nunca sobre lo que acaba de cambiar solo. En hilos y aislados;
      `tapWidget` y `checkTaps` en `@kiosko/sdk/testing` y en `kiosko
      plugins check`; «Tocar» del editor dice qué respondió. Lista e Imagen
      de Kiosko, los primeros.
    - Falta: la tienda y los plugins oficiales (T2), firmware (T3),
      dispositivos de plugins (T4).
    - *Qué*: una pantalla táctil manda «me han tocado aquí» y Kiosko
      descarta la alerta, despierta la pantalla, corta el interludio, deja
      responder al widget tocado o pasa al siguiente widget de la pila o a la
      página siguiente. Solo el toque simple en esta iteración; lo que hace
      un toque se deshace solo al minuto.
    - *Hardware*: el visor del navegador (punto 60) en un móvil o tableta
      viejos, una Raspberry Pi o un monitor táctil, y ESP32 con táctil con
      el firmware propio (punto 59).
    - *Interfaces*: `tap`, `view`, `viewMs` y `tapActs` en los widgets;
      `capabilities.input` y `ctx.input` en los dispositivos de plugins;
      mensaje `INPUT` (0x1E) en los protocolos de las ESP32 y del visor;
      `screen.touch`; `POST /api/screens/<id>/tap` y «Tocar» en el editor;
      capacidad `touch` (punto 65). Todo opcional: los plugins y firmwares de
      hoy siguen igual.
    - *Orden*: núcleo y editor sin hardware (T0), visor (T1), widgets (T2),
      firmware (T3), dispositivos de plugins (T4).
    - *Lectores de tinta* (Kindle, Kobo): posibles, sin prioridad; merecen un
      estudio aparte de opciones (§2.5 del estudio).
72. **Tu impresora 3D** (`kiosko-plugin-3d-printer`). *Hecho*
    (2026-12-02): `kiosko-plugin-3d-printer` 0.1.0, plugin opcional. Una
    fuente con un perfil por impresora: **Klipper/Moonraker** y
    **OctoPrint** (probados contra los programas reales en Docker) y
    **Bambu Lab** en modo LAN por su MQTT (sin probar con una impresora
    real; solo el estado). Widgets `job` (miniatura del modelo, progreso,
    tiempo que falta y hora de fin, capa, temperaturas) y `camera`; alertas
    a pantalla completa al fallar y al terminar. Falta: PrusaLink, la
    cámara y la miniatura de Bambu.
73. **Tus servicios** (`kiosko-plugin-uptime`). *Hecho* (2026-12-03):
    `kiosko-plugin-uptime` 0.1.0, plugin opcional. Comprobaciones HTTP, TCP
    y TLS desde esta máquina (estado, tiempo de respuesta, texto esperado y
    días que le quedan a cada certificado, juzgado como un navegador) o las
    páginas de estado de Uptime Kuma y Gatus; caído solo tras varios fallos
    seguidos, alertas al caer y con el certificado a punto de caducar,
    `anyDown` para una página de contexto. Falta: ping ICMP y métodos HTTP
    distintos de GET.
74. **Transporte público** (`kiosko-plugin-transit`). *Hecho* (2026-12-03):
    `kiosko-plugin-transit` 0.1.0, plugin opcional. Próximas salidas de una
    a tres paradas por Transitous (sin clave, mundial; tiempo real donde el
    operador lo publica), con color de línea, retrasos, cancelaciones y
    avisos, y «sal en 4 min» según lo que tardas andando. Probado con datos
    reales de Madrid, Ámsterdam, Taipéi y Berlín. Falta: otros proveedores
    (GTFS-Realtime propio, APIs de ciudad) y lo que Transitous no cubre (en
    Madrid, Metro y EMT). Su política pide uso no comercial y crédito.
75. **Sala de espera** (`kiosko-plugin-waiting-room`). *Hecho* (2026-12-03):
    `kiosko-plugin-waiting-room` 0.1.0, plugin opcional. Llamador de turnos:
    el código llamado y adónde ir, en grande, y las últimas llamadas;
    repetir y anular; filtro por zona o servicio por pantalla, rótulos en
    dos idiomas; solo códigos (nunca nombres sin activarlo), enmascarables,
    y las llamadas caducan. Llegan por la API de push de Kiosko, MQTT o la
    lista JSON de un sistema de turnos. Lo del núcleo, hecho (2026-12-03,
    para 0.2.26): push desde otro equipo de la red (en el servidor de
    pantallas, con interruptor propio, solo POST/PUT, HTTPS recomendado),
    sonido en las pantallas de navegador (aviso generado en la página y voz
    del navegador; alertas con `sound`, widgets con `cues`, capacidad
    `sound`; volumen y horas de silencio por pantalla) y una página de
    recepción para llamar (`/call/`, en el editor y, con el interruptor, en
    la red). Falta: que el plugin pida el sonido (`cues` en su widget,
    0.2.0, que requiera `sound`), probarlo con una tele y una tableta reales
    (desbloqueo del audio, voces de cada idioma) y elegir si la página de
    recepción lleva varias colas a la vez.
76. **Agenda: conciertos, teatro y planes** (`kiosko-plugin-events`).
    *Hecho* (2026-12-04): `kiosko-plugin-events` 0.1.0, plugin opcional. Lo
    de los próximos días y el fin de semana cerca de tu lugar de Ajustes,
    filtrado por tipo, sala, precio y palabras, y las próximas fechas de los
    artistas que sigues con cuenta atrás; alerta cuando uno anuncia fecha
    cerca o salen sus entradas. Kulturklik y la agenda turística de Euskadi
    sin clave (probadas en real; Euskadi y Navarra), Ticketmaster con clave
    gratuita (sin probar en real). Falta: otras ciudades (Madrid y Barcelona
    tienen agendas abiertas), Last.fm o Spotify para los artistas, y probar
    Ticketmaster con una clave.
77. **Vigilante de precios** (`kiosko-plugin-prices`). *Hecho*
    (2026-12-04): `kiosko-plugin-prices` 0.1.0, plugin opcional. Pegas el
    enlace de un producto y guarda su precio, el mínimo de 30 y 90 días y
    su historial, con alertas al llegar al objetivo, al bajar y al volver a
    haber existencias. Lee el precio que la tienda publica para programas
    (schema.org en JSON-LD, microdatos, OpenGraph), unas pocas veces al día
    y nunca en la red local. Probado con nueve tiendas españolas: van
    MediaMarkt, IKEA, Leroy Merlin y Zalando; PcComponentes, Decathlon, El
    Corte Inglés y Fnac bloquean (Cloudflare, Akamai) y Amazon no publica
    el precio. Nunca se esquivan los bloqueos. Falta: Amazon (Keepa es de
    pago) y la foto del producto.
78. **Telegram** (`kiosko-plugin-telegram`). *Hecho* (2026-12-04):
    `kiosko-plugin-telegram` 0.1.0, plugin opcional. Los últimos mensajes de
    canales públicos por su página web (sin cuenta; probado con el de
    Chollometro) y, con un bot del usuario, los de sus grupos y chats;
    filtrados por palabras, con el precio sacado del texto y un QR para
    abrirlo en el móvil, y alerta con las palabras vigiladas. Falta: probar
    el bot en real, y la cuenta de usuario (MTProto), fuera a propósito: su
    sesión da acceso a toda la cuenta.
79. **Aviones sobre tu casa** (`kiosko-plugin-flights`). *Hecho*
    (2026-12-06): `kiosko-plugin-flights` 0.1.1, plugin opcional. Radar con
    los aviones orientados por su rumbo y movidos entre lecturas, el más
    cercano en grande (aerolínea, modelo, altura, origen y destino, hacia
    dónde mirar) y una lista; la ventana de casa (hacia dónde da y cuánto
    cielo abarca) destaca los que se ven por ella, y un aviso para mirar
    cuando pasa uno bajo y cerca (y emergencias 7700/7600/7500). Red ADS-B
    abierta de adsb.lol sin clave (probada en real sobre Molina de Segura),
    receptor propio opcional. Falta: probarlo con un receptor real.
80. **Kindle como pantalla de tinta** (`kiosko-plugin-kindle`). *Lado de
    Kiosko hecho* (2026-12-07): `kiosko-plugin-kindle` 0.1.0, plugin opcional.
    Pantalla de tirar (`kindle/screen`): pinta cada página en los grises y la
    resolución del modelo (29 perfiles, del Kindle 2 al Scribe y el
    Colorsoft, detectado por el código del Kindle), una vez por minuto
    alineada al reloj, y dice al Kindle si no pintar nada, refresco parcial o
    completo; contrato HTTP v1 con un token por pantalla. Batería del Kindle
    con aviso. Falta: el cliente del Kindle (con jailbreak) y probarlo en un
    Kindle 4 real; en el núcleo, `frame.changed` en las pantallas de tirar, la
    página de cada fotograma y que un dispositivo guarde su token.

81. **Plugins que pide el mercado.** Estudio del 2026-12-07 en
    [estudio-plugins-mercado.md](estudio-plugins-mercado.md): 50 candidatos
    sacados de lo que ofrecen y usan las pantallas del PC, los paneles del
    hogar, del homelab y de tinta (MagicMirror², TRMNL, Home Assistant,
    Homepage), los relojes de píxeles (Tidbyt, LaMetric, AWTRIX), la
    cartelería y los paneles de KPI, y de lo que pide la comunidad. Puntuados
    por demanda (que cuenta doble), encaje, fuente de datos y esfuerzo. Entre
    paréntesis va su puesto en el estudio. Todos serían opcionales y ninguno
    pediría datos mientras nadie lo ve.
    - *Oleada 1, victorias rápidas* (esfuerzo S, datos locales o sin clave):
      `comics` (1; xkcd y tiras con licencia libre, nada de GoComics), `daily`
      (4; frase, chiste, dato y palabra del día), F1 como primera fase de
      `sports` (5, punto 17), sol y luna en `weather` (6), `timer` (7;
      pomodoro, temporizadores y marcador, que arrancan con un toque),
      cumpleaños y festivos en `calendar` (8), `sheet` (9; Google Sheets
      publicado como CSV, Excel o CSV local), `ups` (10; el SAI por NUT, a
      pantalla completa cuando se va la luz), el tiempo en contexto en
      `weather` (15), el estado de los proveedores (Statuspage) en `uptime`
      (27), METAR y TAF en `flights` (28) y «días desde» en `mirror` (29).
    - *Oleada 2, esfuerzo M con mucha demanda*: la música en Windows y macOS
      (2; hoy `mirror/nowplaying` solo funciona en Linux), tareas de la nube
      (3; Todoist, Microsoft To Do, Google Tasks y CalDAV), `servers` (11;
      Proxmox, TrueNAS, Unraid, Synology y Glances), `home-energy` (12;
      inversores solares y contador sin Home Assistant), `docker` (13),
      salvapantallas en `fractals` (14), `bins` (16; qué cubo sale hoy),
      `space` (17, amplía el punto 63), `family` (18, punto 49), vistas de
      mes y semana por persona en `calendar` (19), eventos de Frigate (20,
      punto 23) y la luz europea con su CO₂ en `electricity` (21). Los de
      homelab y energía, como familias con adaptadores, empezando por el
      adaptador más usado.
    - *Oleada 3, el resto por puesto*: `menu` (22), estación meteorológica
      (23, punto 41), VPN, router y Starlink en `network` (24), `birds` (25),
      fondo animado con lecturas encima en `video` (26), fútbol en `sports`
      (30, punto 17), `media-server` (31), `rooms` (32), `ev` con evcc (33,
      punto 33), `notices` (34), `hwinfo` (35), micro y volumen en `calls`
      (36), `social` (37, puntos 15 y 51), `deals` con los juegos gratis de
      Epic (38, punto 55), progreso del año y reloj literario en `clocks`
      (39), `backups` (40), Jira en `board` (41), `incidents` (42), `fuel`
      (43), contribuciones y descargas en `github` (47, punto 44), `power`
      (48, punto 46) y `ai-radar` (49, punto 47).
    - *En espera de una regla del proyecto*: `webshot` (44; cuánto puede
      gastar un Chromium sin cabeza), `visualizer` (45, punto 34; cuántos
      fotogramas por segundo admite el núcleo), `actions` (46; qué puede
      lanzar un toque y desde qué pantallas) y `simracing` (50).
    - *Descartados por la fuente*: Instagram, X, la API web de Spotify (modo
      de desarrollo), las clasificaciones de Strava, Riot, GoComics, Opsgenie
      y Grafana OnCall, entre otros; motivos en el estudio.
    - *Antes de construir cada uno*: comprobar su fuente (el estudio marca lo
      que no se verificó) y, cuando la tienda dé cifras, medir la demanda
      propia en vez de la ajena.

82. **Apagar el panel al bloquear la sesión.** Kiosko ya baja el brillo de
    noche (`night`) y apaga la pantalla cuando todos sus widgets están en
    reposo (`sleepWhenIdle`), pero no mira si la sesión está bloqueada ni si
    nadie toca el teclado. Es de lo más pedido en turing-smart-screen
    ([#687](https://github.com/mathoudebine/turing-smart-screen-python/issues/687),
    [#531](https://github.com/mathoudebine/turing-smart-screen-python/issues/531))
    y aplica de lleno el principio de no gastar en lo que no se ve.
    - *Qué*: una opción por pantalla para dormir con la sesión bloqueada o
      tras N minutos sin teclado ni ratón; las alertas la despiertan, como
      ya hacen con `sleepWhenIdle`.
    - *Por verificar*: cómo saberlo sin permisos especiales en cada sistema
      (logind en Linux, notificaciones de sesión en Windows, el bloqueo de
      pantalla en macOS).

83. **Kiosko como servidor MCP.** TRMNL ya ofrece un agente que crea
    plugins a partir de una frase y un servidor MCP para que asistentes como
    Claude los construyan
    ([TRMNL](https://help.trmnl.com/en/articles/14130438-ai-agent)). Kiosko
    ya separó el esquema y la revisión de la configuración pensando en ello
    (`packages/core/src/config/jsonschema.ts` y `review.ts`). Falta el
    servidor MCP local: leer la configuración, proponer páginas y teselas y
    verlas en la vista previa, con los cambios pasando por el editor como
    cualquier otro.

84. **Aparatos nuevos con pantalla que vigilar** (complementa los puntos 61
    y 62):
    - Pantallas Wi-Fi baratas con ESP8266/ESP32 tipo **GeekMagic SmallTV**
      (5–15 €): smalltv-mod y token-tv les mandan imágenes por su álbum de
      fotos de serie, sin cambiar el firmware (sin comprobar el protocolo).
    - Las **LCD de los NAS y mini PC** (AOOSTAR WTR MAX), donde ya se
      escriben pantallas de Proxmox.
    - La **pantalla de tinta de la Steam Machine**: Valve publicó el diseño
      (ESP32 y panel de 5,83″) con licencia MIT
      ([GamingOnLinux](https://www.gamingonlinux.com/2026/07/valve-open-source-the-steam-machine-e-ink-screen-so-you-can-make-your-own/)).
    - Competencia: **HYTE Nexus 3** es de código abierto (AGPL-3.0) y
      multiplataforma; conviene seguir su SDK, sin reutilizar su código.

85. **¿Está todo bien en Azure?** (`kiosko-plugin-azure`). *Hecho*
    (2026-12-10): `kiosko-plugin-azure` 0.1.0, plugin opcional. Un
    semáforo por entorno (producción, preproducción…) con lo que falla:
    container apps (en marcha, réplicas, 5xx y reinicios), gateways,
    Redis, Resource Health, alertas de Azure Monitor y URL propias. Solo
    lectura, con el token de la sesión de Azure CLI (en memoria), y un aviso
    en todas las pantallas cuando cae producción. Probado en real con dos
    suscripciones. Falta: ver en vivo una caída, un 429 y la sesión
    caducando.

86. **La oficina de tus agentes** (`kiosko-plugin-office`). *Hecho*
    (2026-12-09): `kiosko-plugin-office` 0.1.1, plugin opcional. Cada
    sesión de agente es un oficinista en pixel art (arte generado con
    Gemini): teclea, piensa, toma café o hace cola en tu puerta cuando te
    necesita. Una oficina por día de la semana, luz según el sol, el tiempo
    en las ventanas, rangos por modelo, becarios para los subagentes,
    papeles y tazas por tokens y coste, decoración por fechas y un
    intermedio de un minuto. *Hecho* en 0.2 (2026-12-12): tú en tu
    despacho, el rack con los pipelines, la cafetera con el cupo de IA y
    celebraciones.

87. **Tus agentes vistos para la productividad** (`kiosko-plugin-flow`).
    *Hecho* (2026-12-10): `kiosko-plugin-flow` 0.1.0, plugin opcional. La
    cola de lo que te reclama (primero lo bloqueado por ti), un carril por
    sesión en las últimas horas (trabajando, bloqueada, terminada, parada)
    y las cifras del día: tiempo de agente esperándote, horas trabajando,
    tu tiempo de respuesta, sesiones a la vez y coste. Historial en RAM.
    *Hecho* en 0.2 (2026-12-12): mapa de calor semanal de cuándo eres tú
    el cuello de botella, con un resumen por hora en disco.

88. **La cocina: tus agentes como brigada** (`kiosko-plugin-kitchen`).
    *Hecho* (2026-12-12): `kiosko-plugin-kitchen` 0.1.0, plugin opcional.
    Cocina de restaurante en pixel art: lo que te necesita sale al pase y
    toca la campanilla con su comanda en el riel; widget `kitchen/kitchen`
    e intermedio `kitchen/rush` («¡Hora punta!») con el resumen del día.

89. **La pecera: tus agentes como peces** (`kiosko-plugin-aquarium`).
    *Hecho* (2026-12-12): `kiosko-plugin-aquarium` 0.1.0, plugin opcional,
    todo dibujado por código. Lo que te necesita se pega al cristal; widget
    `aquarium/tank` e intermedio `aquarium/feeding` («¡Hora de comer!»).

### Decisiones abiertas para ti

- **Nombre**: `Kiosko` es provisional (el paquete npm está como
  `kiosko`; `kiosko` a secas está cogido). Los paquetes internos usan
  `@kiosko/*`, que no se publican por separado en esta versión.
- **Publicar**: no he creado el repositorio en GitHub ni publicado en npm;
  el README ya asume `kiosko-lcd/kiosko` y `npm install -g kiosko`.
- **Plugins personales** (gitlab con tus alias, horas, imputación): en el
  repo público van genéricos; tu configuración se queda en tu
  `config.json`.
- **Licencia**: MIT, como aimonitor.
- **Arte del interludio**: el corredor de aimonitor reproducía de cerca el
  nivel 1-1 de Super Mario Bros. (marcador «WORLD 1-1», bloques «?», tubería
  verde, mástil y castillo). Para publicarlo lo he hecho original y a juego
  con el producto: marcador «RELEASE vX.Y», bloques de código `</>`,
  conductos de cable, antena con baliza y un centro de datos al final. En el
  duelo de los gatos, «lightsaber» (marca de Lucasfilm) pasa a «espadas
  láser». Tu aimonitor sigue como estaba.
- **Firma de commits**: tu git firma con GPG y aquí no había pinentry; los
  commits de este repo van sin firmar (`git rebase --exec 'git commit --amend
  --no-edit -S' --root` los firma todos si quieres).
