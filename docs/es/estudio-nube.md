# La configuración en la nube: copia, edición remota y despliegue (estudio)

Fecha: 2026-12-05. Abre el punto 79 del [plan](plan.md#pendiente). Es un
estudio: no hay código todavía, y nada de lo que propone exige contratar un
servidor hasta la fase F4 (§15).

**Objetivo:** que quien quiera pueda guardar la configuración de su Kiosko en
la nube, verla y cambiarla desde cualquier sitio con su cuenta (OpenID
Connect), y desplegarla: el Kiosko de casa recibe el cambio solo, en
segundos. De paso, la nube guarda un historial de la configuración (una copia
de seguridad que se puede restaurar). Es una forma de despliegue **opcional**:
el Kiosko autónomo de hoy sigue igual, sin cuenta y sin conexión, y es lo que
se instala por defecto.

**Lo que no es:** la nube no pinta nada, no pide datos a ninguna fuente, no
ejecuta plugins y no ve lo que enseñan los paneles. Pintar, consultar y
guardar los secretos sigue siendo cosa del equipo. La nube solo guarda y
edita la configuración.

**Por qué:** es el primer paso de un servicio en la nube. Con él llegan tres
cosas que hoy no hay: copia de seguridad fuera del equipo (hoy solo existe
`config.json.bak`, un paso atrás en el mismo disco), edición desde el móvil o
desde otra red, y la base para gestionar varios Kiosko a la vez (una
clínica con salas de espera en varias sedes, una oficina con pantallas en
cada planta).

**Cómo se hizo:** lectura en `main` (cc5fa8c) del modelo y el esquema de la
configuración (`packages/core/src/config/model.ts`, `schema.ts`, `store.ts`),
de la revisión de configuraciones escritas fuera (`review.ts`, `diff.ts`,
`check.ts` y `kiosko config import` en `packages/server/src/config-cli.ts`),
de la API del servidor y sus revisiones (`packages/server/src/server.ts`), del
editor y de su transporte de la demo (`packages/web/src/api.ts`,
`src/demo/transport.ts`, `demo/renderer.ts`, `build.mjs`), de la
criptografía del protocolo 2 (`core/src/remote/crypto.ts`,
`core/src/browser/portable.ts`) y del Worker de idioma de la portada
(`packages/web/landing/worker`, `.github/workflows/worker.yml`). Se contaron
los campos secretos y con riesgo de los 47 repositorios de plugins de
`kiosko-plugins` y se midió el Kiosko de producción (sin leer ningún
secreto). Precios y límites de los proveedores, leídos en sus páginas el
2026-12-05 (§12 y §19). Se probó con un script que un `broker` de MQTT
cambiado se lleva la contraseña (§4.5).

---

## 0. Resumen

1. **Tres piezas:** el Kiosko de siempre con un *enlace con la nube*
   opcional; un servicio en la nube que guarda revisiones de la
   configuración; y el **mismo editor de Kiosko** servido desde la nube con
   otro transporte (como ya hace la demo, que guarda la configuración en el
   navegador).
2. **El equipo llama, la nube no entra.** Kiosko abre una conexión saliente
   (WebSocket, y sondeo cada pocos minutos si no se puede). No se abre ningún
   puerto nuevo en casa y el editor local sigue en `127.0.0.1`, sin cambios.
3. **Los secretos no salen de casa en claro.** Tokens, contraseñas y URLs
   con credenciales (`x-secret` en el esquema) nunca suben; la nube solo
   sabe «hay uno guardado en el equipo». Desde la web se puede *escribir* un
   secreto nuevo, cifrado en el navegador para ese equipo (la nube no puede
   leerlo). Una copia de los secretos, si se quiere, va cifrada con una clave
   de recuperación que solo tiene el usuario.
4. **Lo peligroso no se cambia desde la nube.** Lo que ejecuta programas o
   lee rutas (`x-risk: exec | path`) y lo que ata la configuración a la
   máquina (drivers de los paneles, puertos, TLS, aislamiento de plugins) se
   queda en el equipo. El equipo es quien hace cumplir esto, no la nube: una
   nube comprometida no puede ejecutar nada en casa.
5. **Casi todo ya existe:** `kiosko config import` ya sabe aplicar una
   configuración escrita fuera, conservar los secretos sin moverlos a otro
   servidor y listar lo que ejecuta o lee rutas. La nube es «un `config
   import` que llega solo», con las mismas reglas.
6. **Personas con OpenID Connect**, con el patrón *backend for frontend*:
   los tokens no tocan el JavaScript del navegador; una cookie de sesión
   `HttpOnly`. Cualquier proveedor que cumpla el estándar; la identidad es
   `(iss, sub)`.
7. **Equipos vinculados con un código** (concesión de dispositivo,
   RFC 8628): el editor local enseña un código y un QR, el usuario lo aprueba
   en la web con su cuenta. El equipo se identifica con una clave propia
   (Ed25519); la nube solo guarda la pública. Cada equipo solo ve su propia
   instalación.
8. **Revisiones inmutables** con un borrador en la nube y un botón
   «Desplegar». El equipo informa de qué revisión aplicó y cómo fue. Los
   conflictos (cambios a la vez en casa y en la nube) se detectan y se
   eligen; la fusión automática por ids llega después.
9. **Una versión del editor por versión de Kiosko**, para que el editor de
   la nube nunca escriba campos que el Kiosko de casa no conoce. La vista
   previa la pinta el navegador con datos de ejemplo (el motor de la demo),
   no la nube.
10. **Servicio recomendado: Cloudflare** (ya lleva el dominio, el correo y el
    Worker de idioma): un Worker, un *Durable Object* por instalación (con su
    SQLite y el WebSocket del equipo en hibernación, que no cobra mientras
    no pasa nada) y D1 para el índice de cuentas, en jurisdicción UE. Coste
    de arranque: de 0 a 5 $/mes; con 10.000 instalaciones, unos 6–11 $/mes.
    La identidad, gratis en esos números (Auth0 con datos en la UE: los
    equipos no cuentan como usuarios). Lo caro es el tiempo: 21–34 jornadas
    hasta abrirlo, y la operación (§12).
11. **Sin atarse:** el servidor se escribe contra una interfaz de
    almacenamiento con dos adaptadores, Cloudflare y Node + SQLite. El de
    Node sirve para desarrollar y probar en local, en la CI sin secretos y
    para quien quiera alojar su propia nube (empresas que no pueden usar una
    ajena).
12. **Plan:** F0 cimientos, F1 copia de seguridad, F2 edición remota y
    despliegue, F3 secretos, todo en local con un servidor de desarrollo y
    un OIDC de pruebas en Docker. **Solo F4 contrata algo** (Cloudflare y el
    proveedor de identidad). F5 es el servicio: organizaciones, flotas,
    despliegues firmados.
13. **Sin secretos en GitHub:** el despliegue de la nube se hace desde el
    equipo del desarrollador; la CI usa simuladores; los secretos viven en el
    almacén del proveedor (`wrangler secret`).

---

## 1. Qué hay ya en Kiosko

Lo que la nube reaprovecha, y lo que cambia su diseño:

- **La configuración es un JSON** (`~/.config/kiosko/config.json`) escrito
  de forma atómica, con permisos solo del dueño (0600; ACL en Windows) y una
  copia del paso anterior (`config.json.bak`). Normalizada y validada con un
  JSON Schema generado a partir de los plugins instalados
  (`config/schema.ts`, `check.ts`). En producción: **30,7 KB** en disco
  (13,9 KB sin espacios, **4,8 KB comprimida**), 4 pantallas, 7 páginas y 64
  widgets.
- **Revisiones y conflictos ya existen en pequeño.** El servidor sube un
  número de revisión en cada guardado y `PUT /api/config` acepta `baseRev`:
  si otra pestaña guardó antes, responde 409 con la configuración nueva. El
  evento `config` del SSE dice quién guardó (`by`). El editor local
  autoguarda con deshacer y rehacer.
- **El esquema ya marca lo delicado:**
  - `x-secret`: tokens, contraseñas, URLs con credenciales, claves de
    emparejamiento de pantallas remotas y del navegador, tokens de los
    *push*, la contraseña de MQTT, la frase de paso del TLS.
  - `x-risk`: `exec` (ejecuta un programa: la presencia por comando,
    opciones de plugins como el `gh` o el `glab`), `path` (lee o escribe una
    ruta: carpeta del driver `file`, fichero del token de `trcc`,
    certificados), `network` (contacta un servidor).
  - En los 47 repositorios de plugins (`kiosko-plugins`): 25 tienen campos secretos; 10 tienen 15
    campos `exec`; 13 tienen 21 campos `path`; hay 38 campos `network`.
- **`kiosko config import`** (`review.ts`) aplica una configuración escrita
  fuera (a mano, por una IA) con estas reglas: los secretos que vienen
  vacíos o como marcador (`<token>`, `${GITLAB_TOKEN}`) conservan el valor
  actual, emparejados por el id del widget, la pantalla o el interludio; un
  secreto **no sigue a una URL cambiada** (si cambia el servidor de al lado,
  se vacía y se pide de nuevo); se listan los valores `exec`, `path` y
  `network` y lo que cambia (`diffConfigs`, sin imprimir valores). La
  aplicación desde la nube es este mismo camino, automático y con reglas más
  estrictas.
- **El editor tiene un transporte intercambiable.** La demo de la web
  (`src/demo/transport.ts`) exporta la misma API que `api.ts` sin servidor
  detrás: la configuración vive en `localStorage` con su número de revisión y
  un motor que pinta en un Web Worker (`demo/renderer.ts`) con los plugins
  de serie (los de Kiosko y los 16 oficiales que trae una instalación
  normal, `demo/plugins.ts`) compilados para el navegador y sus datos de
  ejemplo. El editor de la nube es un tercer transporte.
- **La API del editor** tiene unos 45 métodos. Algunos solo tienen sentido
  en la misma red o en la misma máquina (buscar paneles USB, emparejar una
  ESP32, actualizaciones por OTA, registros, instalar plugins de terceros,
  «Tocar»): el editor de la nube los esconde (§7.4).
- **Criptografía portátil.** `core/src/browser/portable.ts` hace SHA-256,
  HKDF, ChaCha20-Poly1305 y ML-KEM-768 en el navegador sin `crypto.subtle`
  (el visor de pantallas lo necesita). Sirve para sellar secretos en el
  navegador para un equipo concreto (§8.2) con la misma protección frente a
  un ordenador cuántico futuro que ya tiene el protocolo 2.
- **La tienda instala con integridad**: `installFromStore` comprueba el
  `integrity` de cada versión del índice. Base para que la nube pueda pedir
  un plugin oficial (§7.5).
- **Ya hay un Worker de Cloudflare** en `kioskolcd.dev` (el que elige el
  idioma de la portada), desplegado a mano con un token temporal. El dominio
  y el correo entrante ya están en Cloudflare.
- **El editor local no tiene usuario ni contraseña**: escucha en
  `127.0.0.1:7420` y se protege de CSRF (cabecera `X-Kiosko: 1`) y de *DNS
  rebinding* (lista de `Host`). Por eso esta propuesta no expone el editor
  local: la nube habla con el equipo por un canal propio y saliente.
- **Lo que gasta el catálogo:** el estado del editor en producción ocupa
  1,16 MB, de los que **1,12 MB son el catálogo** de 48 plugins (esquemas de
  opciones y textos). Subirlo en cada conexión sería caro; se sube cuando
  cambia, por su hash (§6.2).

---

## 2. Qué se quiere y qué no

**Requisitos:**

- R1. Kiosko autónomo sigue siendo lo normal. Sin enlace, no se carga nada
  de la nube ni se abre ninguna conexión (el principio de no gastar en lo
  que no se usa).
- R2. Vincular un Kiosko a una cuenta en menos de un minuto, sin copiar
  tokens a mano.
- R3. Cada guardado en casa sube a la nube (copia), con historial y
  restauración.
- R4. Editar en la web y desplegar: el equipo aplica en segundos si está
  conectado, y en cuanto vuelva si no.
- R5. Si la nube se cae o desaparece, los paneles no lo notan.
- R6. Una nube comprometida no puede ejecutar código en casa, ni llevarse
  los secretos, ni instalar plugins.
- R7. Varias instalaciones por cuenta (casa, oficina) y, más adelante,
  varias personas por instalación.
- R8. Lo que se guarda en la nube, en la UE, exportable y borrable.

**Fuera de este estudio:** pintar en la nube; fuentes de datos en la nube
(que la nube consulte el calendario o el tiempo); ver los paneles en vivo
desde la nube (queda como opción cifrada de extremo a extremo en F5);
acceso remoto al editor local por un túnel (§3.2); facturación.

**Modos de una instalación** (son del equipo, no de la configuración):

| Modo | Qué hace | Quién lo decide |
|---|---|---|
| Autónomo | Lo de hoy. Nada sale del equipo. | Por defecto |
| Copia | Cada guardado sube a la nube. En la web se ve el historial y se prepara una restauración, pero la nube no cambia nada en casa sin que el equipo lo traiga. | Vincular |
| Edición remota | Además, lo que se despliega desde la web se aplica solo. | Un interruptor en el editor local: «Aceptar cambios desde la nube» |
| Gestionado (F5) | La nube manda; el editor local queda en solo lectura. Para flotas. | El equipo, al vincularse a una organización |

El interruptor de la edición remota vive en el equipo a propósito: quien
tiene el equipo decide si acepta órdenes de fuera.

---

## 3. Arquitectura

### 3.1 Piezas

```
 Navegador (cualquier sitio)        Nube de Kiosko                       Casa / oficina
┌──────────────────────────┐ HTTPS ┌───────────────────────────────┐    ┌─────────────────────────┐
│ editor de Kiosko         │──────▶│ estáticos: el editor de cada  │    │ Kiosko                  │
│ (transporte «nube»)      │cookie │   versión de Kiosko           │    │  enlace con la nube ────┼──┐
│ vista previa en el       │       │ /auth: OIDC (BFF)             │    │  config.json (secretos) │  │ WSS saliente,
│ navegador, con datos de  │       │ /api/v1: personas             │    │  plan de aplicación     │  │ firmado con la
│ ejemplo                  │       │ /device/v1: equipos           │◀───┼──────────────────────────┼──┘ clave del equipo
└────────────┬─────────────┘       │ un objeto por instalación:    │    │  pinta los paneles      │
             │ inicio de sesión    │   revisiones, punteros, canal │    └─────────────────────────┘
             ▼                     │ índice: cuentas, sesiones     │
   Proveedor de identidad (OIDC)   └───────────────────────────────┘
```

- **Enlace con la nube** (en Kiosko, nuevo): vincula, sube revisiones,
  escucha despliegues, aplica con las reglas de §6.6 e informa. Un módulo del
  servidor que solo se carga si hay vínculo.
- **Servicio de la nube** (nuevo): API para personas y para equipos,
  almacenamiento de revisiones, canal con cada equipo, inicio de sesión.
- **Editor de la nube**: el editor de Kiosko compilado con un transporte que
  habla con la API de la nube, servido en la versión del equipo (§7.2).
- **Proveedor de identidad**: cualquiera compatible con OpenID Connect
  (§5.1, §12.3).

### 3.2 Por qué así y no de otra forma

- **Un túnel al editor local** (lo que hace la nube de Home Assistant con su
  acceso remoto): da en remoto el editor completo, con la vista previa real,
  sin escribir un editor nuevo. Pero no hace copia (si el equipo muere, no
  hay nada), solo funciona con el equipo encendido, y expone un editor que se
  diseñó sin usuario ni contraseña: toda su API (instalar plugins, rutas,
  comandos) quedaría a una sesión de distancia. Puede llegar después por el
  mismo canal saliente, con permisos acotados, pero no sustituye a guardar
  la configuración.
- **Una carpeta sincronizada** (Syncthing, Drive, Dropbox con el
  `config.json`): cero servidores propios, pero los secretos acaban en claro
  en un tercero, no hay editor web y dos cambios a la vez se pisan.
- **Un repositorio Git privado** (GitOps): historial gratis, pero exige
  saber Git, los secretos acaban en el repositorio y no hay despliegue
  inmediato sin otro servicio que avise.
- **La nube como única fuente** (el equipo solo descarga): rompe R5 y el
  modo autónomo; el equipo tiene que poder seguir editando sin conexión.
- **Todo cifrado de extremo a extremo** (la nube guarda un blob que no
  entiende): la máxima privacidad, pero la nube no podría validar, ni
  enseñar diferencias, ni ofrecer el editor sin que el navegador tenga la
  clave, y perder la clave es perder la copia. Se aplica solo a lo que lo
  merece: los secretos (§8).

---

## 4. Qué sube y qué no

### 4.1 Cuatro clases de valores

| Clase | Ejemplos | Sube a la nube | Se cambia desde la nube |
|---|---|---|---|
| **Compartido** | pantallas (nombre, tamaño, giro), páginas, teselas, widgets y sus opciones normales, temas y horarios, interludios, alertas, táctil, sonido, idioma, jornada, ubicación, fuentes y perfiles, plugins desactivados, trabajos | Sí | Sí |
| **Secreto** (`x-secret`) | tokens, contraseñas, URLs de calendarios, claves de emparejamiento, tokens de *push* | Solo «hay uno guardado» o «vacío» | Solo sellado para el equipo (§8.2) |
| **Peligroso** (`x-risk: exec` o `path`) | comandos de presencia, rutas de programas, carpetas, ficheros de certificados | Solo «hay uno en el equipo» | No |
| **Del equipo** (`x-scope: device`, nuevo) | `screens[].device` entero (driver, número de serie, `uid`, host), `server`, `networkScreens`, `plugins.isolate`, `homeassistant`, `push` | Sí, en solo lectura | No |

Los valores `network` (URLs de fuentes, servidores de Home Assistant o de
GitLab) son compartidos: cambiarlos desde la nube es lo normal (añadir un
feed). Lo que los protege es la regla que ya existe: un secreto no sigue a
una URL cambiada (§4.5 tiene la excepción que falta cubrir).

**Por qué las rutas y los comandos no suben** ni siquiera para leerlos: dicen
cosas de la máquina (nombres de usuario en las rutas, programas instalados),
casi nunca valen en otra máquina y no aportan a la copia. La nube solo sabe
que existen, para enseñarlos como «se configura en el equipo».

**Por qué lo del equipo sí sube, en solo lectura:** para que el editor de
la nube enseñe qué pantalla es qué («la ESP32 de la cocina, conectada») y
para que una restauración en otra máquina sepa qué había. Al restaurar, el
equipo lo enseña para revisarlo, como hace `config import` con los valores
con riesgo.

### 4.2 Cómo se decide: el esquema

Sin listas a mano que se queden viejas: la clase sale del esquema que ya
existe más una marca nueva.

- `x-secret` y `x-risk` ya están en el núcleo y en el SDK (`secret: true`,
  `risk: 'exec' | 'path' | 'network'`).
- Nueva: `x-scope: 'device'` en el JSON Schema y `scope: 'device'` en los
  campos del SDK, para lo que ata a la máquina sin ser secreto ni peligroso.
  En el núcleo, sobre `server`, `networkScreens`, `plugins.isolate`,
  `homeassistant`, `push` y `screens[].device`. Las opciones de los
  dispositivos que aportan plugins (`PluginDeviceConfig`) son del equipo
  enteras. Un plugin puede marcar las suyas.
- Una prueba recorre el esquema y falla si un campo nuevo del núcleo no se
  ha pensado (como `languages.test.ts` hace con los idiomas).
- `kiosko plugins check` avisa de un secreto sin un campo `network` al lado
  ni declaración de que no lo necesita (§4.5).

### 4.3 La vista de la nube y la vuelta

Dos funciones puras en el núcleo (sin Node, para que corran igual en Kiosko,
en el Worker y en el navegador):

- `cloudView(config, schema)` → la configuración que sube: secretos y
  valores peligrosos vaciados, más una lista `held` con los punteros JSON
  que tienen valor en el equipo (para que el editor diga «guardado en el
  equipo» sin saber nada del valor: ni su longitud ni su hash, porque el
  hash de un PIN se adivina).
- `fromCloud(incoming, current, history, schema)` → lo que se aplicaría:
  devuelve a su sitio los valores del equipo, los peligrosos y los secretos
  (con `mergeSecrets`, buscando también en el historial local, §6.6), y
  descarta y lista cualquier cambio a algo que la nube no puede tocar.
  Encima, el `planImport` de siempre.

### 4.4 Lo que se sabe de casa aunque no haya secretos

Aunque no suba ningún secreto, la configuración dice cosas de quien la usa:
la ubicación (latitud y longitud, para el tiempo y el sol), la jornada
laboral, los nombres de las pantallas y de las entidades de Home Assistant,
los canales de Telegram, las ciudades del reloj mundial. Es un dato
personal a efectos del RGPD (§11). Se acepta porque es lo que hace útil
editar en remoto, pero se dice claro al vincular.

### 4.5 Hallazgo: el `broker` de MQTT se lleva la contraseña

`homeassistant.broker` no está marcado como `network` y su nombre no encaja
con los que `mergeSecrets` reconoce como «servidor» (`host`, `url`,
`server`, `endpoint`…). Comprobado con un script contra `main`: una
configuración importada con otro `broker` y la contraseña vacía **conserva
la contraseña actual y la manda al broker nuevo**. Pasa ya hoy con `kiosko
config import`; con la nube sería peor. Arreglo: `'x-risk': 'network'` en
`broker` (con eso ya se vacía y se pide), y el aviso de `plugins check` de
§4.2 para que no se repita en los plugins. Va en F0.

---

## 5. Identidad y vinculación

### 5.1 Personas: OpenID Connect con *backend for frontend*

- Inicio de sesión con el flujo de código con PKCE contra el proveedor de
  identidad. Lo hace el servidor de la nube (patrón BFF que recomienda la
  IETF para aplicaciones de navegador): los tokens del proveedor no llegan al
  JavaScript; el navegador solo tiene una cookie `__Host-` `HttpOnly`,
  `Secure`, `SameSite=Lax`.
- Contra CSRF, lo mismo que el editor local: las peticiones que cambian algo
  llevan `X-Kiosko: 1` (una cabecera propia obliga a una petición
  *preflight* que otro origen no pasa) y la cookie es `SameSite`.
- La cuenta es el par `(iss, sub)` del token de identidad. Nada de SDK
  propietario del proveedor: OIDC estándar con `oauth4webapi`
  (sin dependencias, corre en Workers y en Node). Cambiar de proveedor
  después es cambiar la configuración, no el código (salvo migrar cuentas).
- Volver a pedir la identidad (con `max_age` o `prompt=login`) antes de lo
  delicado: desvincular, borrar, restaurar encima de otra instalación,
  escribir secretos.
- Doble factor y llaves de acceso (*passkeys*): del proveedor.
- Avisos por correo de lo importante (equipo vinculado, despliegue de otra
  persona): F4, con el proveedor de correo de §12.

### 5.2 Equipos: vincular con un código

El flujo de la concesión de dispositivo (RFC 8628), adaptado:

1. En el editor local, *Ajustes → Nube → Conectar* (o `kiosko cloud link`).
   Kiosko crea sus claves en `<home>/cloud/` (0600): una Ed25519 para
   firmar y una de cifrado híbrida X25519 + ML-KEM-768 para recibir
   secretos (§8.2).
2. Kiosko pide un código a la nube y manda las claves públicas, su nombre,
   versión y plataforma. Recibe `user_code` (`WDJB-MJHT`), la URL
   (`https://app.kioskolcd.dev/vincular`) y la URL con el código dentro.
3. El editor local enseña el código y un QR de esa URL (el núcleo no pinta
   QR en los paneles; más adelante, el asistente de la primera vez podría
   enseñarlo también en el panel).
4. En el móvil o el ordenador: inicio de sesión, y la nube enseña qué pide
   vincularse («Kiosko de casa · Linux · 0.3.0 · hace 20 s, desde
   Sevilla, aprox.»), el código para compararlo, y si es una instalación
   nueva o sustituye a una que ya existe (equipo nuevo, reinstalación).
5. Kiosko pregunta a la nube cada 5 s (lo que diga `interval`); al aprobarse
   recibe el id de su instalación. Caduca a los 10 minutos.

**Sin tokens de larga duración:** el equipo se presenta firmando con su
clave privada un JWT corto (5 minutos, con `jti` para que no se reutilice,
como `private_key_jwt` de RFC 7523) al abrir el WebSocket y en cada
petición HTTP. La nube solo guarda la clave pública: no hay ningún secreto
del equipo que robarle a la nube, y desvincular es borrar esa clave. El
reloj del equipo puede ir mal: se corrige con la cabecera `Date` de la
nube.

**El vínculo es de la máquina, no de la configuración:** vive en
`<home>/cloud/`, nunca en `config.json`. Exportar, importar o restaurar una
configuración no lleva el vínculo consigo.

### 5.3 Quién puede qué

- La clave de un equipo solo abre **su** instalación: leer su
  configuración saneada, subir revisiones, informar de su estado, recoger
  sus secretos sellados. Un equipo vinculado con engaño (el *phishing* del
  código de dispositivo: alguien consigue que el usuario apruebe el código
  de *su* equipo) solo ve una instalación nueva y vacía, salvo que se
  apruebe como sustituta de otra: por eso sustituir pide volver a
  identificarse y avisa en grande.
- Una persona, en F1–F4: dueña de sus instalaciones. En F5: organizaciones
  con papeles (administración, edición, lectura) y grupos de
  instalaciones.

---

## 6. Sincronización

### 6.1 Modelo: revisiones y punteros

Una **revisión** es inmutable:

```json
{
  "format": 1,
  "installation": "ins_7Qk…",
  "n": 42,
  "parent": "sha256:9f1c…",
  "author": { "kind": "user", "account": "acc_…" },
  "origin": "cloud-editor",
  "kiosko": "0.3.0",
  "at": "2026-12-05T10:31:07Z",
  "message": "Página de verano",
  "config": { "…": "la vista de la nube (§4.3)" },
  "held": ["/sources/calendar~1ics/urls", "/screens/0/device/key"]
}
```

- Su id es el SHA-256 del JSON canónico (RFC 8785): el equipo comprueba lo
  que recibe y dos revisiones iguales son la misma.
- `n` crece siempre (también al restaurar: restaurar la 30 crea la 43 con
  el contenido de la 30). El equipo rechaza una revisión con un `n` menor
  que la última que aplicó: una nube comprometida no puede devolverle una
  configuración vieja haciéndola pasar por nueva.
- `author` y `origin` dicen quién y desde dónde (editor de la nube, editor
  local, CLI, restauración).

Por instalación, tres **punteros**:

- `head`: la última revisión de la historia.
- `desired`: la que el equipo debe tener. En modo copia es siempre la que
  subió el equipo; en edición remota, la última desplegada.
- `applied`: la que el equipo dice que aplicó, con el resultado (bien,
  con avisos, rechazada y por qué).

Y un **borrador** por persona e instalación: el editor de la nube
autoguarda en él (como el local, con deshacer y rehacer) y «Desplegar» lo
convierte en revisión y la pone en `desired`. Quien prefiera lo de casa
(cada cambio se aplica al momento) activa «Desplegar al guardar».

### 6.2 Del equipo a la nube (la copia)

- Tras cada guardado en casa (editor, CLI, emparejar una pantalla), el
  enlace calcula `cloudView`; si su hash no cambia (solo cambió algo del
  equipo o un secreto), no sube nada.
- Espera a que haya 10 s sin cambios, o 60 s como mucho: el editor local
  guarda en cada gesto y no tiene sentido una revisión por cada uno. La
  nube, además, junta las revisiones seguidas del mismo autor y origen en 5
  minutos al enseñar el historial.
- Sube con `parent` = la última revisión en la que el equipo y la nube
  están de acuerdo. Si la nube no tiene nada más nuevo, es el nuevo `head`
  (y `desired`, porque es lo que está funcionando).
- El catálogo (plugins instalados con sus versiones, esquemas de opciones,
  textos, temas) sube aparte y solo cuando cambia, por su hash: 1,1 MB en
  producción, unos 150 KB comprimido (estimado, §18).

### 6.3 De la nube al equipo (el despliegue)

- «Desplegar» en la web: revisión nueva, `desired` apunta a ella, y la nube
  avisa al equipo por su WebSocket (`{"type":"desired","n":43,"id":"…"}`).
- El equipo descarga la revisión, la comprueba y la aplica (§6.6), e
  informa. En la web, el botón pasa de «Desplegando…» a «Aplicado a las
  10:32» o a lo que haya pasado («2 secretos por rellenar en el equipo»,
  «falta el plugin Tiempo», «rechazado: …»).
- Con el equipo apagado, el despliegue espera; al conectarse, el equipo
  pregunta por `desired` antes de nada.
- En modo copia la nube no avisa: la web prepara la restauración y el
  editor local enseña «Hay una versión de la nube: ver diferencias ·
  traer».

### 6.4 Conflictos

Hay conflicto cuando se edita en casa y en la nube sobre la misma revisión
antes de que una llegue a la otra. Con el WebSocket un despliegue tarda
segundos en llegar, así que es raro, pero pasa (equipo sin conexión una
tarde mientras alguien edita en la web).

La nube ordena: tanto subir desde el equipo como desplegar exigen partir
del `head` actual. Quien llega segundo recibe un 409, como hoy entre dos
pestañas del editor local.

- **Llega segundo el equipo** (subía un cambio local): sigue con lo suyo
  funcionando, sube su versión igualmente como revisión aparte («del
  equipo, en conflicto») y no aplica el despliegue. Los dos editores
  enseñan las dos versiones con sus diferencias (`diffConfigs`) y se elige
  una.
- **Llega segundo el editor de la nube** (el equipo subió algo mientras se
  editaba el borrador): «El equipo cambió mientras editabas», con las
  diferencias; se elige o se sigue editando sobre lo nuevo.
- **F3: fusión a tres bandas** por ids. Todo lo que importa tiene id
  (pantallas, páginas, teselas, widgets, interludios, fuentes por tipo,
  perfiles): con el antepasado común se juntan solos los cambios a objetos
  distintos, y solo queda conflicto si los dos cambiaron el mismo campo del
  mismo objeto.

### 6.5 El canal: WebSocket que duerme, sondeo de reserva

- El equipo mantiene un WebSocket saliente (Node 22 ya trae el cliente,
  sin dependencias). Cuando no pasa nada, un *ping* cada 1–5 minutos para
  que el router no cierre la conexión (el intervalo, el más largo que
  aguanten las redes reales). Al caerse, vuelve con espera creciente con
  azar (2 s → 5 min), como la presencia de pantallas.
- En Cloudflare el *ping* lo contesta la plataforma sin despertar al objeto
  de la instalación (hibernación con respuesta automática): una conexión
  quieta no cobra tiempo de ejecución, solo el *ping* como mensaje entrante
  (§12.1).
- Si el WebSocket no pasa (un proxy de empresa), sondeo: `GET
  /device/v1/desired` con `If-None-Match` cada 5 minutos. La edición remota
  tarda entonces hasta 5 minutos en llegar; la web lo dice.
- Sin vínculo no hay ni conexión ni temporizador.

### 6.6 Aplicar en el equipo

Todo esto lo hace el equipo, aunque la nube haga las mismas comprobaciones
para avisar antes en la web: el equipo es la frontera de seguridad.

1. Descargar la revisión. Comprobar el hash y que `n` es mayor que el de la
   última aplicada.
2. `fromCloud`: devolver a su sitio los valores del equipo y los
   peligrosos; descartar y anotar cualquier intento de cambiarlos.
3. Secretos con `mergeSecrets`, buscando el valor en la configuración
   actual y, si no está, en el historial local (si en la nube se borró una
   pantalla con su ESP32 emparejada y luego se restaura, la clave vuelve
   sola). Un secreto no sigue a una URL cambiada.
4. Secretos sellados que la nube tenga para esta revisión: abrirlos con la
   clave del equipo (§8.2).
5. Normalizar y validar como `config import`. Con errores, no se aplica:
   se informa con la lista (la web la enseña con las rutas JSON).
6. Plugins que faltan: se aplica igual (el widget dice «falta el plugin»,
   como hoy) y se informa (§7.5).
7. Copia local: además de `config.json.bak`, un historial de las últimas 20
   configuraciones aplicadas o subidas en `<home>/cloud/history/` (0600,
   con secretos: no sale del equipo). Sirve para deshacer sin conexión.
8. Guardar y aplicar por el camino de siempre (`saveConfig` +
   `runtime.apply`); el SSE avisa con `by: "cloud"` y las pestañas abiertas
   del editor local se recargan con un aviso («Cambio desplegado desde la
   nube por Ana, 10:31»).
9. Informar: revisión aplicada, valores descartados, secretos por rellenar,
   avisos.
10. Si Kiosko no llega a arrancar bien tras aplicar (se detecta en el
    arranque siguiente), vuelve solo a la configuración anterior del
    historial y lo informa.

### 6.7 Sin conexión

El equipo sigue funcionando y editándose igual; lo que se guarda espera y
sube al volver (solo la última versión, con su `parent`). La nube caída no
para nada en casa (R5). Lo único que no hay sin conexión es la edición
desde la web.

---

## 7. El editor en la nube

### 7.1 El mismo editor, otro transporte

Un tercer modo de compilación del editor, `--cloud`, como el `--demo` de
hoy: `src/cloud/transport.ts` exporta la misma API que `api.ts` y habla con
`/api/v1`. Lo que da la nube:

- El estado (`AppState`) se arma con la revisión (o el borrador), el
  catálogo que subió el equipo y su último estado (pantallas presentes,
  versión, plugins con error, última conexión).
- Guardar escribe en el borrador con `baseRev` (el 409 de siempre).
- Los eventos (`config`, `status`) llegan por un WebSocket con la nube: si
  el equipo aplica algo o sube un cambio, la pestaña lo ve al momento.

### 7.2 Una versión del editor por versión de Kiosko

Un Kiosko 0.3.0 no entiende los campos que añada la 0.3.4. Si el editor de
la nube fuera siempre el último, escribiría cosas que el equipo descarta o,
peor, interpreta de otra forma. Por eso la nube sirve el editor de la
**versión que tiene el equipo**: cada versión de Kiosko compila también su
editor de la nube y lo publica en `/v/<versión>/` (inmutable, con
integridad de subrecursos). Al actualizar Kiosko, la web pasa sola al
editor nuevo.

La versión mínima es la primera que traiga el enlace: no hay editor de la
nube para versiones anteriores.

### 7.3 Vista previa sin pintar en la nube

- **Por defecto, en el navegador con datos de ejemplo:** el motor de la demo
  (un Web Worker con los plugins de serie compilados para el navegador y
  sus `demo`) pinta las miniaturas y la vista previa de la página que se
  edita. No usa datos reales ni secretos, y la nube no pinta. Los widgets de
  los plugins que no están en ese motor (los oficiales opcionales, como
  Telegram o Arte, y los de terceros) salen como una tarjeta «vista previa
  en el equipo»; en F2 se puede ampliar el motor con los oficiales
  opcionales, cargados solo cuando la página los usa. Los plugins del motor
  son los de la versión de Kiosko, no exactamente los instalados: para una
  vista previa con datos de ejemplo basta.
- **F5, opcional: vista previa real.** El navegador pide al equipo, por el
  canal, que pinte la página del borrador con sus datos (el
  `POST /api/preview` de hoy) y la imagen vuelve cifrada para ese
  navegador (una clave efímera que el navegador manda con la petición): la
  nube la pasa sin poder verla. La imagen puede llevar el calendario o los
  mensajes, por eso cifrada y opcional.

### 7.4 Lo que el editor de la nube no hace

Se esconde, con un «Se hace en el equipo» donde haga falta:

- Buscar y emparejar paneles (USB, ESP32, navegadores), OTA, números de
  serie, presencia.
- Rutas y comandos (los campos `exec`/`path`, en solo lectura y sin valor).
- Instalar, quitar o aislar plugins de terceros; actualizar Kiosko.
- Registros, informes de fallo, «Tocar», probar sonidos y alertas.
- Lo que es del equipo (§4.1), en solo lectura.

Acciones inofensivas que sí tienen sentido en remoto (fijar una página,
reconocer una alerta, refrescar un widget, lanzar un interludio) pueden ir
por el canal en F5, como órdenes que el equipo acepta o no.

### 7.5 Plugins que el equipo no tiene

La biblioteca del editor de la nube enseña los widgets de los plugins
instalados en el equipo (su catálogo) y, en otra sección, los de los plugins
oficiales de la tienda (el índice público). Si se añade uno de un plugin
que falta:

- F2: el despliegue se aplica, el widget dice «falta el plugin» y el
  editor local enseña «La nube ha pedido el plugin Tiempo: Instalar ·
  Ignorar». Un clic en casa.
- F5, opcional y desactivado por defecto: «Instalar solos los plugins
  oficiales que pida la nube», con la versión y el `integrity` del índice
  que el equipo ya tenía (no los que mande la nube). Plugins de terceros,
  nunca desde la nube.

---

## 8. Secretos

### 8.1 Nunca en claro

Ningún valor `x-secret` sube en claro, en ningún modo. La nube los conoce
solo por su puntero («hay uno guardado») y el editor de la nube los enseña
como «•••• guardado en el equipo» o «vacío».

Una nube que guardara los tokens (aunque cifrados con una clave suya) sería
un blanco con las llaves de muchas casas: el token de Home Assistant abre
la casa entera, el de GitLab el código de una empresa. No compensa.

### 8.2 Escribir un secreto desde la web: sellado para el equipo

Para configurar en remoto algo que necesita un token (un calendario nuevo,
un bot de Telegram), el editor de la nube deja **escribir** el secreto,
nunca leerlo:

- El navegador cifra el valor con la clave pública de cifrado del equipo
  (X25519 + ML-KEM-768, combinados con HKDF; ChaCha20-Poly1305), con las
  primitivas que ya corren en el navegador para el protocolo 2.
- Datos asociados al cifrado: la instalación, el puntero del campo, el
  valor de sus campos `network` vecinos en ese momento (el secreto solo
  vale para ese servidor) y una caducidad. El equipo comprueba todo eso al
  abrirlo.
- La nube guarda el sobre hasta que el equipo lo recoge, y lo borra.

Límite honrado: el JavaScript del editor lo sirve la nube. Una nube
comprometida podría servir un editor que mande el secreto a otro sitio
antes de cifrarlo. Por eso: estáticos inmutables por versión con
integridad de subrecursos, la huella de la clave del equipo visible en los
dos editores para quien quiera compararla, y una recomendación clara en la
interfaz: los secretos que abren mucho (el token de Home Assistant), mejor
en el editor local.

### 8.3 Copia de los secretos con clave de recuperación (opcional)

Sin esto, restaurar en una máquina nueva trae todo menos los secretos, que
se vuelven a escribir. Para quien quiera la copia completa:

- Al activarla, el equipo genera una **clave de recuperación** (128 bits,
  enseñada como 12 palabras y un QR para el gestor de contraseñas). El
  equipo cifra con ella el mapa de secretos y sube el sobre en cada cambio.
- Al restaurar en otra máquina, la clave se escribe **en el editor local**
  de la máquina nueva, nunca en la web. La nube no la ve nunca.
- Perder la clave es perder esa copia de los secretos (no la del resto).
- Es lo que hace Home Assistant con las copias que guarda en su nube desde
  la 2025.1: cifradas en casa con una clave que solo tiene el usuario.

---

## 9. Copia de seguridad y restauración

- **Qué se guarda:** todas las revisiones de los últimos 30 días; después,
  una por día durante un año; y para siempre las marcadas como «punto de
  restauración». Con ~5 KB comprimida por revisión y 50 al mes, una
  instalación ocupa unos 3 MB al año (sin deltas).
- **Deshacer un cambio:** en el historial (web o editor local), «Volver a
  esta», que crea un borrador con ese contenido; se despliega como
  cualquier otro.
- **Máquina nueva o reinstalación:** el asistente de la primera vez
  pregunta «¿Tienes una copia en la nube?». Vincular eligiendo «sustituye a
  Kiosko de casa» y el equipo trae la última revisión con el plan de
  `config import`: se restaura todo lo compartido; lo del equipo se enseña
  para revisarlo (las rutas y los puertos pueden ser otros); los secretos,
  de la copia cifrada (§8.3) o por rellenar; y la lista de plugins que
  faltan, con «Instalar los oficiales».
- **Exportar:** cualquier revisión se descarga como JSON (sin secretos) que
  `kiosko config import` entiende. Exportar todo lo de la cuenta, para la
  portabilidad del RGPD.
- **La copia de la copia:** el almacenamiento de la nube tiene recuperación
  a un momento dado (30 días en Cloudflare); además, una exportación
  nocturna a un almacén de objetos.

---

## 10. Seguridad

| Amenaza | Qué se puede hacer | Defensas |
|---|---|---|
| Robo de la base de datos de la nube | Leer configuraciones saneadas | Sin secretos ni rutas; los sellados solo los abre el equipo; datos en la UE |
| Nube comprometida que despliega a los equipos | Cambiar lo compartido de los paneles | El equipo no acepta `exec`, `path`, lo del equipo ni plugins; los secretos no siguen a una URL cambiada; `n` creciente; cada despliegue queda en la actividad local; «Aceptar cambios desde la nube» se apaga en casa. F5: despliegues firmados por la persona (§10.1) |
| Nube comprometida que apunta una opción `network` a la red de casa | Que el equipo pida algo a otra máquina de la LAN | Lo que trae va al panel, no vuelve a la nube (no se suben imágenes); los secretos no viajan a ese destino |
| Cuenta robada | Lo mismo que la nube comprometida, para esa cuenta | Doble factor y llaves de acceso del proveedor; volver a identificarse para lo delicado; aviso de vínculos y despliegues; lista de sesiones y equipos para cortarlos |
| Clave del equipo robada | Hacerse pasar por el equipo: leer su configuración saneada, subir revisiones | 0600 en `<home>/cloud/`, fuera de `config.json` y de las copias; desvincular desde la web; las revisiones del equipo se marcan como tales |
| *Phishing* del código de vinculación | Vincular un equipo ajeno a la cuenta | Cada equipo solo ve su instalación; la aprobación enseña de qué equipo y desde dónde; caduca en 10 minutos; sustituir una instalación pide volver a identificarse |
| Repetición o reversión | Volver a mandar una revisión vieja o un JWT | Hash, `n` creciente, JWT de 5 minutos con `jti` |
| Editor de la nube con versión distinta | Escribir campos que el equipo no conoce | Editor por versión (§7.2); validación en el equipo; vuelta atrás automática (§6.6) |
| Editor de la nube manipulado | Robar un secreto mientras se escribe | §8.2: estáticos inmutables con integridad, huella visible, secretos fuertes en el editor local |
| Abuso o coste | Llenar la nube, agotar cuotas | Límites por cuenta (tamaño de configuración ≤ 1 MB, catálogo ≤ 5 MB, revisiones por hora); limitación de peticiones del proveedor |
| Editor local | — | Sin cambios: ningún puerto nuevo; el enlace es saliente |

### 10.1 F5: despliegues firmados por la persona

Para quien no quiera fiarse ni de la nube (empresas, sanidad): al vincular,
el equipo registra la llave de acceso (WebAuthn) de las personas que pueden
desplegar; cada despliegue lleva la firma de esa llave sobre el hash de la
revisión, y el equipo no aplica nada sin una firma válida. La nube guarda y
avisa, pero no puede desplegar por su cuenta.

---

## 11. Privacidad y RGPD

- **Quién es responsable:** quien opere el servicio (persona física o
  empresa) es responsable del tratamiento. Hace falta política de
  privacidad, condiciones del servicio, registro de actividades de
  tratamiento y contratos de encargado (DPA) con cada proveedor
  (Cloudflare, el de identidad, el de correo).
- **Mínimos:** solo la configuración saneada, el catálogo, el estado
  básico del equipo (versión, pantallas presentes, última conexión) y la
  identidad (`iss`, `sub`, correo). Nada de lo que pintan los paneles,
  ningún dato de las fuentes, ningún secreto en claro.
- **Dónde:** jurisdicción UE en el almacenamiento (§12.1) y un proveedor de
  identidad con datos en la UE.
- **Derechos:** exportar todo (JSON) y borrar la cuenta desde la web;
  desvincular un equipo borra sus datos si se pide.
- **Cookies:** solo la de sesión, técnica: no hace falta banner de
  consentimiento mientras no se añada analítica.
- **Registros:** sin cuerpos de petición; IPs truncadas; 30 días.

---

## 12. Servicios y costes

Precios sin IVA, leídos en las páginas oficiales el 2026-12-05 (§19).

### 12.1 Opción recomendada: Cloudflare

**Por qué:** ya está (dominio, DNS, correo entrante y el Worker de idioma);
escala a cero; y un Durable Object por instalación encaja con el modelo: un
solo escritor por instalación (ordena subidas y despliegues sin carreras),
su propia SQLite para revisiones y punteros, y el WebSocket del equipo en
hibernación. Jurisdicción UE en Durable Objects, D1 y R2, sin recargo.
Recuperación a un momento dado de 30 días en la SQLite de los objetos y en
D1.

**Piezas:**

- Un Worker en `app.kioskolcd.dev`: estáticos (el editor de cada versión;
  los estáticos de Workers no se cobran), `/auth`, `/api/v1`,
  `/device/v1`.
- Durable Object `Installation` en jurisdicción `eu`: revisiones, punteros,
  borradores, sobres sellados, el WebSocket del equipo y los de las pestañas
  del editor abiertas.
- D1 en `eu`: cuentas, sesiones, índice de instalaciones por cuenta,
  vinculaciones pendientes.
- R2 en `eu` (opcional): historial antiguo y exportaciones nocturnas.

| Producto | Gratis | Plan de pago (5 $/mes por cuenta) |
|---|---|---|
| Workers | 100.000 peticiones/día, 10 ms de CPU por petición | 10 M peticiones y 30 M ms de CPU incluidos; luego 0,30 $/M y 0,02 $/M ms |
| Estáticos | Sin coste ni límite de peticiones | Igual |
| Durable Objects | 100.000 peticiones/día, 13.000 GB-s/día, 5 GB en SQLite | 1 M peticiones y 400.000 GB-s incluidos; luego 0,15 $/M y 12,50 $/M GB-s; SQLite: 5 GB-mes incluidos, luego 0,20 $/GB-mes |
| WebSocket de un objeto | Abrir = 1 petición; los mensajes entrantes cuentan 20 por petición; los salientes y los *ping* del protocolo, gratis; en hibernación no se cobra la duración, tampoco la respuesta automática | Igual |
| D1 | 5 M filas leídas y 100.000 escritas al día, 5 GB | 5 GB incluidos, luego 0,75 $/GB-mes |
| R2 | 10 GB-mes, 1 M operaciones A, 10 M B | 0,015 $/GB-mes; 4,50 $/M A; 0,36 $/M B; **salida gratis** |

**Matices:**

- El id de cada objeto se registra fuera de la UE para facturar; los datos
  y la ejecución, dentro.
- Dónde se descifra el TLS no se elige salvo con el plan Enterprise (Data
  Localization Suite). Para quien está en la UE, el punto de presencia
  cercano está en la UE, pero no hay garantía. Cloudflare ofrece contrato de
  encargado (DPA) con cláusulas tipo.
- El plan gratuito tiene topes diarios duros (al pasarlos, falla). Para
  producción, el de 5 $ evita cortes.
- Para el *ping* del equipo: los mensajes entrantes se cobran (20 por
  petición) y el WebSocket de Node no deja mandar *ping* del protocolo, así
  que es un mensaje de aplicación que la plataforma contesta sola. Cada 5
  minutos son 432 peticiones al mes por equipo; cada minuto, unos 3 $ más al
  mes con 10.000 equipos. Se ajusta midiendo cuánto aguantan las redes.

### 12.2 Alternativa: un VPS

Node con el adaptador `node` (el mismo del desarrollo), `node:sqlite`, Caddy
para el TLS y copias a un almacén de objetos.

| Proveedor | Máquina | Precio/mes |
|---|---|---|
| Hetzner CX23 | 2 vCPU, 4 GB | 5,99 € (sin existencias al consultar) |
| Hetzner CPX12 | 1 vCPU, 2 GB | 9,99 € (Helsinki) – 11,99 € (Alemania) |
| Hetzner CPX22 | 2 vCPU, 4 GB | 16,99 € (Helsinki) – 19,99 € (Núremberg) |
| OVHcloud VPS-1 | 2 vCores, 4 GB | desde 3,81 € (condiciones sin comprobar) |

Hetzner subió precios dos veces en 2026 (abril y junio) y la IPv4 cuesta
0,50 €/mes (no está claro si va incluida). 10.000 WebSockets quietos en Node
ocupan 0,2–0,5 GB; un Keycloak propio pediría ≥ 1,3 GB más.

**A favor:** el mismo código que en desarrollo; precio fijo; sin depender de
nadie. **En contra:** parches, copias, vigilancia, caídas y ataques a cargo
propio; una sola región; sin recuperación a un momento dado salvo
montarla. Queda como plan B y como receta del autoalojamiento.

Otras opciones que valdrían pero añaden un proveedor sin ventaja clara:
Fly.io (Fráncfort; Postgres desde 4 $/mes), Railway (Ámsterdam), Render (su
Postgres gratis caduca a los 30 días), Supabase (el gratis se pausa tras una
semana sin uso) y Neon (Postgres que escala a cero, Fráncfort).

### 12.3 Identidad

**Los equipos no cuentan:** se presentan con su propia clave (§5.2) y nunca
hablan con el proveedor de identidad. Los «usuarios activos» son personas
que inician sesión, y con sesiones propias de 30 días son pocas. Esto
importa con proveedores que cuentan también cada renovación de token (Zitadel
cuenta usuarios activos al día, incluidas las renovaciones): si los equipos
guardaran tokens del proveedor, cada instalación contaría cada día.

| Proveedor | Gratis | Siguiente escalón | Datos en la UE |
|---|---|---|---|
| Auth0 | 25.000 MAU; redes sociales y llaves de acceso; sin MFA | B2C Essentials desde 35 $/mes (500 MAU) | Región UE al crear el *tenant* (según su documentación y foros; confirmar al crearlo) |
| Amazon Cognito Essentials | 10.000 MAU con llaves de acceso y MFA | 0,015 $/MAU | Regiones de AWS en la UE |
| Logto Cloud | 50.000 MAU; sin llaves de acceso ni MFA | Pro desde 24 $/mes; MFA +48 $ | UE (Países Bajos) |
| Microsoft Entra External ID | 50.000 MAU | Precio por MAU sin publicar | UE si se elige al crear el *tenant* |
| Zitadel Cloud | 100 usuarios activos diarios | Pro 100 $/mes | UE, Suiza, EE. UU. o Australia |
| Supabase Auth | 50.000 MAU (proyecto en pausa tras una semana sin uso) | Pro 25 $/mes | Fráncfort, París, Estocolmo, Irlanda |
| Clerk, WorkOS, Firebase | Generosos (WorkOS: 1 M MAU) | — | **No** (EE. UU.) |
| Keycloak, Authentik, Zitadel autoalojados | Gratis | El servidor | Donde se aloje; Keycloak ≥ 1,25 GB de RAM, Authentik ≥ 2 GB, Zitadel ~512 MB |

**Propuesta:**

- F4: **Auth0 gratis con *tenant* en la UE**: el escalón gratuito más
  amplio con datos en la UE, redes sociales (Google, Microsoft, Apple,
  GitHub) y llaves de acceso, que resisten el *phishing* mejor que un
  segundo factor. El salto al de pago es caro, pero 25.000 personas activas
  al mes quedan lejos.
- Alternativa si se quiere MFA clásico gratis: Cognito Essentials en
  Fráncfort o Irlanda.
- F5 (organizaciones, inicio de sesión de empresa, autoalojado): **Zitadel**,
  de código abierto, en su nube europea o junto al servidor `node`.
- En desarrollo y en la CI: `mock-oauth2-server` en Docker, y una prueba
  contra Keycloak en contenedor para no depender de las rarezas de un solo
  proveedor.

**Correo:** el de inicio de sesión lo manda el proveedor de identidad. Los
avisos propios (equipo vinculado, despliegue de otra persona) pueden
esperar a F5 y verse mientras tanto en el editor y en la actividad del
equipo. Cuando hagan falta: Resend (3.000 al mes gratis, envío desde
Irlanda) o Amazon SES (0,10 $ por 1.000).

**Vigilancia:** Sentry Developer (gratis, datos en Fráncfort) y los
registros de Workers.

### 12.4 Cuánto cuesta

Supuestos por instalación y mes: 30 reconexiones, un *ping* cada 5
minutos, 50 revisiones, unas 200 llamadas del editor; ~400 peticiones al
Worker, ~600 a los objetos, ~10 GB-s; 100 revisiones guardadas de 30 KB (3
MB).

| Instalaciones | Cloudflare | Identidad | Correo y vigilancia | Total al mes |
|---|---|---|---|---|
| 100 | 0 $ (gratis) o 5 $ (de pago, sin topes) | 0 $ | 0 $ | **0–5 $** |
| 1.000 | 5 $ (todo incluido) | 0 $ | 0 $ | **5 $** |
| 10.000 | 5 $ + 0,75 $ de peticiones + 5 $ de SQLite ≈ 10,75 $; con el historial en R2, ≈ 6 $ | 0 $ (Auth0) | 0 $ | **6–11 $** |

Con 10.000 instalaciones son ~0,1 céntimos por instalación y mes. El mismo
servicio en un VPS de Hetzner: 10,5–12,5 € al mes hasta 1.000 instalaciones
y 17,5–20,5 € con 10.000 (o 6,5 € si vuelve a haber CX23), sin alta
disponibilidad, copias ni horas de administración.

**Lo que no conviene:** el sondeo en vez del WebSocket. Con 10.000 equipos
preguntando cada 5 minutos son 86,4 M peticiones: +23 $ al mes, y +38 $ si
cada consulta lee KV (servirlas desde la caché lo evita). Por eso el sondeo
es solo la reserva.

### 12.5 Lo que cuesta de verdad

La infraestructura es lo de menos. Lo que cuesta:

- **Desarrollo:** F0–F4, 21–34 jornadas (§15).
- **Operación:** dependencias al día, vigilancia, incidencias, soporte.
  Pocas horas al mes al principio; crece con las personas, no con las
  instalaciones.
- **Legal:** política de privacidad, condiciones, registro de tratamientos,
  DPA con Cloudflare y el proveedor de identidad (ambos los tienen
  estándar), y una revisión de un abogado antes de abrirlo al público.
- **Cobrar (F5):** el IVA europeo por país; un *merchant of record* lo
  lleva a cambio de una comisión.
- **Riesgo de proveedor:** Cloudflare cambia precios (empezó a cobrar el
  almacenamiento SQLite de los objetos en 2026); la salida es el adaptador
  `node`.

### 12.6 Precios de referencia

Para situar un precio, no para copiarlo:

| Servicio | Precio |
|---|---|
| Home Assistant Cloud (Nabu Casa) | 7,50 €/mes o 75 €/año |
| Yodeck (cartelería) | Gratis 1 pantalla; 8–15 € por pantalla y mes (anual) |
| OptiSigns | Gratis hasta 3 pantallas; 7,50–12,50 € por pantalla y mes |
| Xibo Cloud | 4,89–12,59 $ por pantalla y mes (anual); su CMS autoalojado es abierto |
| ScreenCloud | Sin gratis; 20–30 $ por pantalla y mes (anual) |

---

## 13. Sin secretos en GitHub

- **El servicio de la nube no necesita secretos en la CI.** Las pruebas
  corren contra el servidor de desarrollo en Node, el entorno local de
  Workers (`wrangler dev`, sin cuenta) y un proveedor OIDC de pruebas en
  Docker. Nada real.
- **Se despliega desde el equipo del desarrollador**, no desde GitHub
  Actions: `wrangler deploy` con un token de Cloudflare de alcance mínimo
  (solo Workers y el almacenamiento de esa cuenta) guardado fuera del
  repositorio (el llavero del sistema o `wrangler login`). El Worker de
  idioma usa hoy un secreto de repositorio temporal: para la nube, ni eso.
- **Secretos del servicio** (el secreto de cliente del proveedor de
  identidad o su clave privada, la clave que firma las sesiones, el token
  del proveedor de correo): en el almacén de secretos de Cloudflare
  (`wrangler secret put`), y en local en `.dev.vars`, que está en
  `.gitignore`; en el repositorio solo `.dev.vars.example` con nombres y sin
  valores.
- **Defensas que ya hay:** escaneo de secretos y *push protection* en la
  organización. Se añade un `gitleaks` en el *pre-commit* del repositorio
  de la nube.
- **El equipo no tiene secretos que puedan acabar en GitHub:** su clave
  vive en `<home>/cloud/`, fuera del árbol de cualquier repositorio y fuera
  de `config.json`.

---

## 14. Interfaces

### 14.1 En el equipo

**Ficheros** (en `<home>/cloud/`, 0600; nada en `config.json`):

- `link.json`: URL de la nube, id de la instalación, modo, última revisión
  acordada, fecha de la última sincronización.
- `device.key` (Ed25519) y `seal.key` (X25519 + ML-KEM-768).
- `history/`: las 20 últimas configuraciones, con secretos.

**La URL de la nube se puede cambiar** (`--cloud-url`, `KIOSKO_CLOUD_URL`):
para el servidor de desarrollo, para pruebas y para quien aloje la suya. Por
defecto, `https://app.kioskolcd.dev`.

**CLI:**

```
kiosko cloud link [--name "Kiosko de casa"] [--url …]   vincular (código y QR en la terminal)
kiosko cloud status                                      modo, instalación, revisión, conexión
kiosko cloud push                                        subir ya
kiosko cloud pull [--rev n] [--apply]                    traer una revisión (plan como config import)
kiosko cloud history                                     revisiones recientes
kiosko cloud remote-edits on|off                         aceptar cambios desde la nube
kiosko cloud unlink [--delete]                           desvincular (y borrar los datos de la nube)
```

`kiosko doctor` añade una línea con el estado del enlace.

**API local** (la del editor, con las protecciones de siempre): `GET
/api/cloud`, `POST /api/cloud/link` (empieza y devuelve el código),
`POST /api/cloud/link/cancel`, `PUT /api/cloud` (modo), `POST
/api/cloud/unlink`, `POST /api/cloud/resolve` (`{ keep: "local" | "cloud"
}` en un conflicto). Evento SSE `cloud` con el estado; el `config` de siempre
con `by: "cloud"`.

**Editor local:** *Ajustes → Nube* (estado, conectar, modo, desvincular, qué
no sube); el aviso de los cambios desplegados; el conflicto con sus
diferencias; «Traer de la nube» en modo copia; la petición de plugins.

### 14.2 En la nube

**Equipos** (`/device/v1`, JWT firmado por el equipo):

| Método | Ruta | Para |
|---|---|---|
| POST | `/link` | Pedir código (manda las claves públicas) |
| POST | `/link/token` | Preguntar si ya se aprobó |
| GET | `/ws` | El canal |
| GET | `/desired` | Sondeo (con `ETag`) |
| GET | `/revisions/:id` | Descargar una revisión |
| POST | `/revisions` | Subir (`parent`, cuerpo) → 201 o 409 con el `head` |
| PUT | `/state` | Aplicada, resultado, versión, hash del catálogo, pantallas |
| HEAD/PUT | `/catalog/:hash` | Subir el catálogo si la nube no lo tiene |
| GET/DELETE | `/sealed[/:id]` | Recoger y confirmar los secretos sellados |
| DELETE | `/link` | Desvincularse |

**Personas** (`/api/v1`, cookie de sesión y `X-Kiosko: 1`):

| Método | Ruta | Para |
|---|---|---|
| GET | `/me`, `/installations` | Cuenta e instalaciones |
| GET/PATCH/DELETE | `/installations/:id` | Ver, renombrar, borrar |
| GET | `/installations/:id/revisions[/:rid]` | Historial |
| PUT | `/installations/:id/draft` | Autoguardado con `baseRev` |
| POST | `/installations/:id/deploy` | Desplegar el borrador |
| POST | `/installations/:id/restore` | Borrador desde una revisión |
| GET | `/installations/:id/catalog` | Catálogo del equipo |
| POST | `/installations/:id/sealed` | Sobre con un secreto |
| GET/POST | `/link/:code`, `/link/:code/approve` | Aprobar una vinculación |
| GET/DELETE | `/me/export`, `/me` | Exportar, borrar la cuenta |

El protocolo se documenta en `docs/cloud-protocol.md` (en inglés, como el
de las pantallas remotas), para que se pueda implementar otro servidor.

### 14.3 Paquetes

- `@kiosko/core`, `config/cloud.ts`: `cloudView`, `fromCloud`, el formato
  de revisión y el JSON canónico. Puro, sin Node.
- `packages/server/src/cloud-link.ts`: el enlace del equipo (vincular,
  canal, aplicar, informar) y `cloud-cli.ts`.
- `packages/web/src/cloud/`: el transporte y las vistas propias (lista de
  instalaciones, historial, aprobar vínculos); `build.mjs --cloud`.
- `kiosko-cloud` (repositorio aparte, §17): la API sobre una interfaz de
  almacenamiento, con dos adaptadores: `node` (`node:sqlite`, sin
  dependencias; desarrollo, pruebas, autoalojamiento) y `cloudflare` (un
  Durable Object por instalación, D1 para el índice).

---

## 15. Plan por fases

Las jornadas son de una persona con ayuda de agentes, por orden de
magnitud; lo que sí es firme es el orden.

**F0 · Cimientos** (3–5 jornadas; sin nube):
- `x-scope: device` en el SDK y el esquema del núcleo; la prueba que obliga
  a clasificar cada campo; `broker` como `network` (§4.5) y el aviso de
  `plugins check`.
- `cloudView` y `fromCloud` con pruebas (incluidas las de seguridad:
  intentar cambiar `exec`, `path`, lo del equipo, mover un secreto a otro
  servidor, revisión vieja).
- Formato de revisión y `docs/cloud-protocol.md`.
- Servidor de desarrollo (adaptador `node`) y OIDC de pruebas en Docker.

**F1 · Copia de seguridad** (4–6 jornadas):
- Vincular por código (CLI y editor local), claves del equipo, JWT
  firmado.
- Subida tras cada guardado, catálogo por hash, historial, restaurar desde
  el equipo, «¿Tienes una copia en la nube?» en el asistente.
- Web mínima: inicio de sesión, aprobar el vínculo, lista de instalaciones
  e historial.

**F2 · Edición remota y despliegue** (6–10 jornadas):
- `build.mjs --cloud` y el transporte; editor por versión; vista previa con
  el motor de la demo.
- Borrador, «Desplegar», WebSocket y sondeo, aplicar con §6.6, informar,
  vuelta atrás automática.
- Conflictos: detectar y elegir. Petición de plugins con un clic en casa.

**F3 · Secretos y fusión** (5–8 jornadas):
- Secretos sellados desde la web; copia de secretos con clave de
  recuperación; fusión a tres bandas.

**F4 · Puesta en marcha** (3–5 jornadas, más los papeles):
- Cuenta de Cloudflare en jurisdicción UE, Worker, Durable Objects, D1;
  proveedor de identidad; `app.kioskolcd.dev`.
- Límites, registros, alertas, exportación nocturna, política de
  privacidad y condiciones, DPA.
- Pruebas con pocas personas antes de anunciarlo.

**F5 · Servicio** (abierto):
- Organizaciones, papeles, grupos de instalaciones, desplegar a un grupo,
  modo gestionado, auditoría.
- Despliegues firmados (§10.1), vista previa real cifrada (§7.3), acciones
  remotas (§7.4), plugins oficiales instalados solos (§7.5).
- Facturación (un *merchant of record* que lleve el IVA europeo).

**De F0 a F3 no se contrata nada**: todo corre en local y en la CI con el
servidor de desarrollo y el OIDC de pruebas. Es lo que permite empezar la
implementación ya.

---

## 16. El primer paso de un servicio

Hipótesis para validar, no decisiones:

- **Gratis:** copia y edición remota para pocas instalaciones por cuenta.
  Cuesta céntimos por instalación (§12.4) y es lo que da a conocer el
  servicio.
- **De pago, para flotas:** organizaciones con varias personas, grupos de
  instalaciones, despliegue a un grupo, modo gestionado, despliegues
  firmados, auditoría, inicio de sesión de empresa (SSO), soporte. Es donde
  está quien paga: salas de espera de clínicas, recepciones, oficinas con
  pantallas en cada planta.
- **Autoalojado:** el servidor `node` abierto, para quien no pueda usar una
  nube ajena; soporte de pago.
- El sector cobra por pantalla y mes: de 5 a 30 € en la cartelería
  digital, a menudo con una o tres pantallas gratis; la nube de Home
  Assistant, 7,50 € al mes por casa (§12.6). El coste de la infraestructura
  (§12.4) no pone suelo al precio: lo ponen el soporte y el tiempo.

---

## 17. Preguntas para ti

1. **¿Código abierto el servidor?** Propuesta: el protocolo, el núcleo de
   la API y el adaptador `node` abiertos (MIT, autoalojables); el adaptador
   de Cloudflare, la operación y la facturación, en un repositorio privado
   `kiosko-cloud`.
2. **¿Cloudflare o un VPS?** Propuesta: Cloudflare (§12).
3. **¿Qué proveedor de identidad?** Propuesta en §12.3.
4. **¿Borrador con «Desplegar» o cada cambio al momento?** Propuesta:
   borrador y «Desplegar», con «Desplegar al guardar» para quien lo
   quiera.
5. **¿Rutas y comandos, ni siquiera en solo lectura?** Propuesta: no suben
   (§4.1). La alternativa es subirlos en solo lectura para una copia más
   completa.
6. **¿Instalar solos los plugins oficiales que pida la nube?** Propuesta:
   no hasta F5, y entonces desactivado por defecto.
7. **¿Dominio?** Propuesta: `app.kioskolcd.dev` (editor, API y equipos en
   el mismo origen; la cookie no sale de ahí).
8. **¿Quién es el responsable del tratamiento** (tú, una empresa)? Cambia
   los textos legales y los contratos con los proveedores.
9. **¿Se anuncia antes de F4** (en el plan público o en el README), o
   queda en el plan hasta que haya algo que probar?

---

## 18. Lo que no se ha podido comprobar

- Precios y límites: leídos en las páginas de los proveedores el
  2026-12-05, sin abrir cuentas ni medir facturas reales. En concreto, sin
  confirmar: que el cobro del almacenamiento SQLite de los Durable Objects
  empezó el 2026-01-07 como anunció Cloudflare; la región UE de Auth0 (no
  está en su página de precios); el precio por usuario de Entra External ID
  por encima de 50.000; las existencias de Hetzner (CX y CPX salían «no
  disponible»); las condiciones del VPS de OVH; los precios de Scaleway
  (subieron en junio de 2026).
- Cada cuánto hay que mandar el *ping* para que los routers domésticos y
  de empresa no corten un WebSocket quieto: se mide en F2.
- El catálogo comprimido (~150 KB) está estimado, no medido.
- El sondeo con proxies de empresa: Node no siempre usa `HTTPS_PROXY` solo;
  hay que probarlo.
- La vista previa con el motor de la demo dentro del editor de la nube (que
  los dos modos convivan en una compilación) no se ha probado.
- X25519 en `crypto.subtle` de los navegadores que usa la gente: si falta,
  se usa la versión portátil.

---

## 19. Fuentes

- RFC 8628, *OAuth 2.0 Device Authorization Grant*.
- RFC 7523, *JWT Profile for OAuth 2.0 Client Authentication* (la idea de
  `private_key_jwt`).
- RFC 9700, *Best Current Practice for OAuth 2.0 Security*; IETF, *OAuth
  2.0 for Browser-Based Applications* (patrón BFF).
- RFC 8785, *JSON Canonicalization Scheme*.
- FIPS 203, *ML-KEM*.
- OpenID Connect Core 1.0.
- `oauth4webapi` (panva/oauth4webapi).
- Home Assistant 2025.1, copias cifradas en su nube.

Precios y límites, leídos el 2026-12-05:

- Cloudflare: developers.cloudflare.com/workers/platform/pricing/,
  /workers/static-assets/billing-and-limitations/,
  /durable-objects/platform/pricing/,
  /durable-objects/reference/data-location/, /d1/platform/pricing/,
  /d1/configuration/data-location/, /r2/pricing/,
  /r2/reference/data-location/, /kv/platform/pricing/;
  cloudflare.com/data-localization/.
- Identidad: auth0.com/pricing; aws.amazon.com/cognito/pricing/;
  logto.io/pricing; learn.microsoft.com (precios de External ID);
  zitadel.com/pricing y help.zitadel.com (cómo cuenta los usuarios
  activos); supabase.com/pricing; clerk.com/pricing; workos.com/pricing;
  firebase.google.com/pricing; keycloak.org (dimensionado de memoria y CPU);
  docs.goauthentik.io; zitadel.com/docs/self-hosting.
- Servidores: hetzner.com/cloud y su nota de prensa del ajuste de precios
  de 2026; docs.hetzner.com (precio de la IPv4); ovhcloud.com/en-ie/vps/;
  docs.fly.io/about/pricing; railway.com/pricing; render.com/pricing;
  neon.com/pricing.
- Correo y vigilancia: resend.com/pricing; postmarkapp.com/pricing;
  aws.amazon.com/ses/pricing/; sentry.io/pricing/; grafana.com/pricing/.
- Referencias: nabucasa.com/pricing/; yodeck.com/pricing/;
  optisigns.com/pricing; screencloud.com/pricing; xibosignage.com/pricing.
