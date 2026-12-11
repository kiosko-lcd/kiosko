# Estudio: un proceso por pantalla, con su tope de memoria

Estado: estudio, sin implementar (2026-12-11). Pregunta del usuario: pintar
cada pantalla en un proceso propio ¿ayuda también a poner un límite de
memoria por pantalla? Respuesta corta: **sí, y es la única forma de tener un
límite de verdad**; pero cuesta unos 60–100 MB más por pantalla y bastante
fontanería. Recomendación al final.

## 1. Qué limita hoy la memoria de una pantalla

Nada, en la práctica.

- Las pantallas pintan en hilos (`worker_threads`, `packages/core/src/threads/`,
  `threads`/`thread` en la config), todos dentro del proceso de Kiosko. Hoy
  `ThreadRunner` crea el `Worker` **sin `resourceLimits`**.
- Aunque se pusieran, `resourceLimits` (`maxOldGenerationSizeMb`…) solo acota
  el montón de V8 de ese hilo. La memoria que crece es la **nativa**: las
  superficies de Skia de `@napi-rs/canvas` (el canvas de la pantalla, los que
  se hace un widget para su escena, las imágenes decodificadas) y los
  `ArrayBuffer` grandes. Esa memoria no está en el montón y no tiene dueño por
  hilo: es del proceso.
- Tampoco se puede **medir** por hilo: `process.memoryUsage().rss` en un hilo
  es el del proceso entero (lo dice `worker-main.ts`). Sin medida no hay tope.
- Esa memoria nativa solo se devuelve cuando corren los finalizadores de los
  canvas, que esperan a que el bucle de eventos quede libre. Un widget que
  pinta mucho seguido (`cats/room` preparando una animación, 0,5–1 s) la
  acumula: es el mismo fallo que tenía `kiosko plugins check` (arreglado en
  `fix/check-memory`: cats 0.3.0 pasaba de 6 GB y ahora se queda en 0,6 GB).
- Resultado: si una pantalla se dispara, el OOM del sistema (o el `MemoryMax`
  del servicio, si lo hay) mata **Kiosko entero**, con todas sus pantallas.

Los plugins no oficiales sí tienen tope: van aislados en un proceso por plugin
(`packages/core/src/isolation`), con `--max-old-space-size` para el montón y
el RSS del proceso vigilado cada 2 s (`/proc/<pid>/status` en Linux, `ps` en
macOS): por encima de 256 MB + 2×`resources.memoryMb` se mata y se arranca de
nuevo con espera creciente (1, 2, 4… s, hasta un minuto). Lo que pinta un
widget aislado se pinta en su proceso y cuenta en su tope. Lo que no está
cubierto son los **plugins oficiales** (gatos, escenas 3D, mapas), que pintan
en el hilo de la pantalla.

## 2. Qué haría falta para un proceso por pantalla

La pieza ya está medio hecha: el `Runtime` maneja cada pantalla como un
`Runner`, y `ThreadRunner` + `worker-main.ts` ya separan «el panel, en el
principal» de «el pintado, en otro sitio» con un protocolo de mensajes
(`threads/protocol.ts`). Un `ProcessRunner` sería el mismo diseño con otro
transporte:

- **Arranque**: `child_process.fork(screen-main)` con
  `serialization: 'advanced'` (como `isolation/host.ts`), en vez de
  `new Worker`. `worker-main.ts` pasaría a hablar con una interfaz de
  transporte (MessagePort o canal IPC), sin cambiar la lógica de pintado.
- **Fotogramas**: hoy cruzan como `Uint8Array` transferidos, sin copia. Por
  IPC se copian por una tubería. Un fotograma entero sin comprimir de un
  1920×462 en RGB565 son ~1,7 MB; a 12 fps, ~21 MB/s: asumible (1–3 ms por
  fotograma, unos puntos de CPU). Los fotogramas por partes (PATCH) lo bajan
  mucho, y en JPEG es poco. Memoria compartida real no hay en Node sin un
  complemento nativo; no merece la pena al principio.
  El panel (manejador USB, conexión trcc, estado para el editor) **sigue en el
  principal**: un solo dueño por dispositivo, como ahora.
- **Datos**: igual que hoy (todo lo de la pantalla al arrancar y luego los
  cambios), por IPC en vez de puerto.
- **Plugins aislados**: hoy el hilo de una pantalla recibe `MessagePort`s
  directos a los procesos de los plugins aislados. Entre procesos no se pueden
  pasar puertos; o se reenvía por el principal (un salto más, <1 ms) o el
  principal crea un socket de dominio Unix / tubería con nombre por pareja
  pantalla–plugin y lo pasa con `child.send(msg, handle)`. Lo segundo es
  directo y escala mejor.
- **Fuentes y cachés**: cada proceso registra las fuentes (los ficheros los
  comparte la caché de páginas; lo analizado son pocos MB por proceso). Las
  anchuras de texto ya se guardan en disco (`textWidthsDir`) y se comparten.
  Las cachés de imágenes y teselas (`clone.ts`) se duplican por proceso.
- **Coste base**: un plugin aislado ocupa ~140 MB de RSS (~38 MB propios); un
  hilo de pantalla ~50 MB (22–30 MB de montón). Un proceso de pantalla cargaría
  Node, Skia, el SDK, fuentes y los plugins de esa pantalla: **unos 60–100 MB
  más que un hilo** por pantalla (estimado, sin medir). Arrancar, ~0,6–1 s.

## 3. El tope, y qué pasa al pasarlo

- **Linux**: lanzar el proceso dentro de su cgroup con
  `systemd-run --user --scope -q -p MemoryMax=<N>M -p MemorySwapMax=0`
  (o, si Kiosko corre como servicio con `Delegate=yes`, crear un subgrupo
  por pantalla). El núcleo cuenta **toda** la memoria del proceso (nativa
  incluida) y, al pasarse, el OOM mata solo ese proceso, al instante. Sin
  systemd de usuario: la vigilancia de RSS de abajo.
- **macOS y Windows**: vigilar el RSS cada 2 s como hace `isolation/host.ts`
  (`ps` en macOS; en Windows, `process.memoryUsage` informado por el hijo o
  `tasklist`), más `--max-old-space-size` para el montón. Es reactivo: entre
  dos lecturas puede pasarse. Los *Job Objects* de Windows lo harían bien,
  pero piden un complemento nativo.
- **El tope**: por defecto, una base (≈200 MB) más la suma de
  `resources.memoryMb` de los widgets de la pantalla (ya están en el SDK y el
  manifiesto); configurable por pantalla (`memoryMb`).
- **Al pasarlo**: se mata y se arranca de nuevo **solo esa pantalla**, con la
  misma espera creciente que los plugins aislados. Mientras, el principal
  deja en el panel el último fotograma (o uno de «reiniciando», pintado por
  él) y avisa en el editor y en la banda de avisos: «La pantalla *Salón*
  pasó de su tope de 400 MB y se ha reiniciado», con el widget que más
  declara. Si se repite, la pantalla se queda parada con el aviso hasta que
  el usuario actúe. Las demás pantallas y Kiosko siguen.

**Encaje con el aislamiento por plugin**: son dos cosas distintas y se suman.
El aislamiento por plugin es **seguridad** (permisos, sin los tokens del
usuario) y acota lo de cada plugin no oficial; el proceso por pantalla acota
**lo que se pinta** en esa pantalla, plugins oficiales incluidos. Los plugins
no oficiales seguirían en su proceso (nunca dentro del de la pantalla), y la
pantalla les hablaría directamente (§2). De paso, el proceso de pantalla
podría arrancar con el modelo de permisos de Node, limitado a lo que piden
los oficiales que pinta.

## 4. Coste, beneficios, riesgos

| | Hilo (hoy) | Proceso por pantalla |
|---|---|---|
| RAM base por pantalla | ~50 MB | ~110–150 MB (estimado) |
| Tope de memoria | ninguno real | sí: cgroup (Linux) o RSS vigilado |
| Si una pantalla se dispara | cae Kiosko entero | se reinicia esa pantalla |
| Fotograma al panel | transferido, sin copia | copia por tubería, 1–3 ms |
| Arranque de una pantalla | menos (estimado) | ~0,6–1 s (como un plugin aislado) |
| Medir la memoria de cada pantalla | imposible | RSS por proceso, en el editor |

Beneficios: tope real y por pantalla, avería contenida, memoria medible por
pantalla (útil para decir cuánto cuesta cada una y comprobar el
`resources.memoryMb` declarado), y se devuelve toda la memoria al reiniciar.

Riesgos: más RAM total (con 3 pantallas, +200–300 MB sobre los ~900 MB de
hoy), en contra del principio de no gastar en lo que no se ve; más código
(transporte doble, sockets para los aislados, reinicios); diferencias por
plataforma (el tope fuerte solo en Linux con systemd); en equipos pequeños
(Raspberry Pi, 2 núcleos) puede no compensar.

## 5. Recomendación

1. **Primero, lo barato**: comprobar si los hilos de pantalla acumulan
   memoria nativa por el mismo motivo que el check (pintados largos sin ceder
   el bucle), y ceder el bucle o reutilizar canvas donde se vea. Puede quitar
   la mayor parte del problema sin cambiar de arquitectura.
2. **Después, el proceso por pantalla como opción, no por defecto**:
   `thread: 'process'` por pantalla (y `threads: 'process'` global), pensado
   para las pantallas con widgets pesados (escenas 3D, mapas). Empezar por
   Linux con cgroup vía `systemd-run`, y vigilancia de RSS en macOS; Windows
   después. Reutilizar `worker-main.ts` tras una interfaz de transporte y la
   política de reinicio de `isolation/host.ts`.
3. Antes de decidirlo, **medir** el coste base real de un proceso de pantalla
   con los plugins de producción (prototipo pequeño): si sale cerca de 60 MB
   más, ofrecerlo en `auto` para pantallas con widgets que declaren mucha
   memoria; si sale cerca de 100 MB o más, dejarlo solo a mano.
