# Responder a tus agentes desde una pantalla: diseño y prototipo

Fecha: 2026-12-21. Estado: prototipo, solo con Claude Code.

**Objetivo:** cuando un agente pide permiso, contestarle con un toque en
cualquier pantalla táctil de Kiosko, sin ir a su terminal.

## Cómo funciona

1. Claude Code pide permiso y lanza el hook `PermissionRequest`:
   `agent-sessions-hook --ask`.
2. El hook deja la petición en `~/.aimonitor/asks/<id>.ask.json` y espera.
3. La fuente `core/asks` la ve y el widget `core/approvals` la enseña.
4. El toque escribe `<id>.answer.json`; el hook lo lee y se lo dice a Claude.

El hook solo espera si Kiosko dice que hay un widget puesto (el fichero
`listening-<pid>`, que se renueva cada 5 s y caduca a los 15).

## Lo que se comprobó con Claude Code 2.1.353

La documentación no lo dice, así que se midió:

- El diálogo del terminal sale **a la vez** que corre el hook. Esperar no
  bloquea a nadie.
- Al decir que sí en el terminal, el hook **sigue vivo**: por eso la petición
  se retira con el `PostToolUse` de ese comando, o al acabar el turno.
- Al cancelar en el terminal (Esc), Claude Code mata el hook con SIGTERM, y un
  «permitir» posterior no llega.
- Al denegar desde el panel, el agente recibe el motivo.
- Con el modo que usa la app de escritorio, su diálogo también sale a la vez.
- `claude -p` sí espera al hook antes de denegar, así que ahí no se pregunta al
  panel: un script se pararía varios minutos.

De punta a punta (Kiosko en sandbox, Chrome emulando un Pixel 7 como pantalla
y Claude Code real), el hook recoge la respuesta 0,1-0,2 s después del toque.

## Reglas de seguridad

- **Nunca se permite por defecto.** Sin respuesta, con un error o con Kiosko
  parado, decide el terminal.
- **Lo que se permite se ha podido leer entero.** Si el texto no cabe, está
  cortado o tiene un secreto tapado, no hay botón de Permitir.
- **Lo invisible se escribe** (`\u{202e}`), y un salto de línea real se ve (`↵`).
- **La descripción que da el modelo no se enseña:** no es lo que se ejecuta.
- **Permitir son dos toques** (se puede cambiar). Los toques a menos de 0,5 s
  de un cambio no cuentan, y el primero vale solo para esa petición.
- **Solo pantallas autorizadas:** hace falta `touch.mode: all`, apagado de
  serie. Quien pueda tocar esa pantalla puede aprobar comandos.
- **La carpeta es solo del usuario** (0700). Otro programa que corra con el
  mismo usuario sí podría contestar, igual que podría cambiar los hooks.

## Probarlo desde esta rama

1. `npm install && npm run web:build`, y arrancar Kiosko desde el clon.
2. Emparejar el móvil ([browser-screens.md](browser-screens.md)), poner el
   widget **Responde a tus agentes** y, en Pantallas → Táctil, dejar que los
   toques actúen.
3. En `~/.claude/settings.json`, con la ruta de tu clon. Los eventos que ya
   tengas con `agent-sessions-hook` deben apuntar también al clon:

```json
{
  "hooks": {
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "node --conditions=source /ruta/kiosko/packages/agent-sessions/src/cli.ts --ask", "timeout": 600 }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "node --conditions=source /ruta/kiosko/packages/agent-sessions/src/cli.ts", "timeout": 5 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node --conditions=source /ruta/kiosko/packages/agent-sessions/src/cli.ts", "timeout": 5 }] }]
  }
}
```

En el móvil, el primer toque solo pone la pantalla completa.

## Con un Stream Deck Mini

`kiosko streamdeck` (desde el clon: `node --conditions=source
packages/server/src/cli.ts streamdeck`) responde sin móvil ni widget, y ni
siquiera necesita Kiosko en marcha:

| | | |
|---|---|---|
| comando | comando | comando |
| **Denegar** | micrófono, proyecto y página | **Permitir** |

- El comando se lee seguido en las tres teclas de arriba. Si no cabe, se pasa
  de página pulsando cualquiera de ellas o «Sigue leyendo», que está donde
  Permitir hasta haberlas visto todas (ocho como mucho; más largo, al terminal).
- Permitir son dos pulsaciones, como en el widget.
- Sin peticiones se ven los agentes (más abajo); sin agentes, Kioskito.
- Mientras corre ocupa las seis teclas: no convive con otro programa que
  maneje el Stream Deck.
- Solo en Linux y con el Mini (0fd9:0063; la revisión 0fd9:0090 usa el mismo
  protocolo, sin probar). Lee y escribe `/dev/hidraw*`, así que tu usuario
  necesita permiso sobre él.
- **Con la sesión bloqueada** sale un candado y ninguna tecla hace nada. Lo dice
  `loginctl` (GNOME y KDE), que se mira cada 2 s. Si no se puede saber, avisa al
  arrancar y las teclas funcionan. El bloqueo real está sin probar.

### Contestar otra cosa, de viva voz

La tercera respuesta: «no, mejor haz esto». Necesita
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) y un modelo; sin ellos no
hay tecla de micrófono y todo lo demás funciona igual.

```bash
kiosko streamdeck --voice-model ~/modelos/ggml-base-q5_1.bin --whisper /ruta/whisper-cli
```

1. **Mantén pulsado** el micrófono y habla. La tecla está roja mientras graba
   (30 s como mucho).
2. Al soltar, lo entendido sale en azul en las tres teclas de arriba.
3. **Enviar**, **Cancelar** (vuelves a Denegar y Permitir), o el micrófono para
   repetirlo.

- Es un Denegar con palabras: el comando no se ejecuta y Claude recibe lo que
  dijiste. **Nada de lo que digas permite nada**; lo que intente después pasa
  por los permisos de siempre.
- Si la petición cambia mientras hablas, se apaga el micrófono y se tira lo dicho.
- El audio no sale de este ordenador ni se escribe en disco: va por tuberías de
  `pw-record` (o `parec`, `arecord`) a `whisper-cli`. El texto pasa por
  `~/.aimonitor/asks` unas décimas, como cualquier respuesta, y no se anota en
  el registro.
- El idioma es el de `locale` en la configuración de Kiosko.
- Medido con una grabación sintética de 5 s y el modelo `base-q5_1`: 0,9 s
  desde que se suelta la tecla. `small` tardó el triple y no acertó más con esa
  frase.
- **La redacción importa.** Con «el usuario no lo permite y dice qué hacer en
  su lugar», Claude (Haiku) lo tomó por texto de una herramienta y no lo siguió
  en ninguna de 3 pruebas; con la frase que usa el propio Claude Code al
  rechazar escribiendo («the user said: …»), en las 3. Esa frase va siempre en
  inglés, aunque hables en español: traducida, le hizo caso en 1 de 4, y sin
  frase en ninguna (repitió el comando denegado). En inglés, en 4 de 4, y
  contestando en español.

### Tus agentes, y hablarles

Mientras nadie pide permiso, cada tecla es un agente, por orden alfabético:
inicial, proyecto, estado y desde hace cuánto. En relleno, los que te esperan.
Con más de seis, la última tecla pasa de página, y avisa si te espera alguno de
las otras.

Al pulsar uno se ve qué hace, y debajo **Volver**, el **micrófono** y su tecla.
Mantén el micrófono, habla, lee lo entendido y **Enviar**. Si entretanto llega un
permiso, el micrófono lo avisa con un «!» y las teclas cambian al terminar (o al
minuto, si dejas lo dicho sin enviar).

Los estados salen de `agent-sessions-hook`, como en los demás widgets. Para que
un agente reciba mensajes hace falta además este hook; sin él, sale «Sin
conexión»:

```json
{
  "hooks": {
    "SessionStart": [{ "hooks": [{ "type": "command", "command": "node --conditions=source /ruta/kiosko/packages/agent-sessions/src/cli.ts --wait", "asyncRewake": true, "timeout": 86400 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node --conditions=source /ruta/kiosko/packages/agent-sessions/src/cli.ts --wait", "asyncRewake": true, "timeout": 86400 }] }]
  }
}
```

- **Cómo llega:** el hook espera en segundo plano y, con un mensaje, termina con
  código 2, que en Claude Code despierta la sesión. Ni ventanas ni teclado.
- **Comprobado con Claude Code 2.1.354 en un terminal:** recién abierto, parado y a
  mitad de un turno (lo atiende al acabar lo que hacía). Al cerrar no queda nada.
- **«Enviado» es que lo ha recogido.** Si nadie lo recoge en 4 s, se retira y lo
  dicho sigue ahí.
- **Un mensaje pone a trabajar al agente, con sus permisos de siempre.** Puede
  escribirlo cualquier programa del mismo usuario; la carpeta (`messages/`) es
  solo suya.
- **No espera en `claude -p`:** no acaba mientras haya un hook en segundo plano, y
  colgaría cualquier script.
- **La app de escritorio y VS Code, con `--wait-apps`.** Su modo de hablar con
  Claude Code recibe el mensaje, pero las apps en sí están sin probar: si alguna
  lo cerrase sin señal, seguiría en marcha hasta un día.
- Cada agente que espera es un proceso de Node: unos 32 MB propios.

## Lo que falta

- Stream Deck: otros modelos, brillo, arrancarlo con la sesión, y saltar a la
  ventana del agente.
- Si permites en el terminal un comando largo, su petición sigue en el panel
  hasta que el comando termina.
- Contestar preguntas y planes, y «permitir siempre».
- Que la página salga sola cuando un agente pregunta: hoy el widget tiene que
  estar a la vista.
- Codex y los demás: falta comprobar cómo aceptan la respuesta.
- Probarlo en un móvil de verdad, en macOS y en Windows (allí no se comprueban
  los permisos de la carpeta).
- Decidir si el widget acaba en el plugin `agents`. Está en `core` para que el
  prototipo quepa en un solo repositorio.
