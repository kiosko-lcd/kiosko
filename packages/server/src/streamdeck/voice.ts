/**
 * What is said while a key is held, as text. A program records (pw-record,
 * parec or arecord) and whisper.cpp's `whisper-cli` writes it down, both on
 * this computer and through pipes: the audio is never in a file and never
 * leaves. Nothing records but between `start` and `stop`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const RATE = 16_000;
const BYTES_PER_S = RATE * 2;
/** Whisper hears 30 s at a time. */
export const MAX_SPEECH_MS = 30_000;
/** The key comes up with the last syllable still on its way through the recorder. */
const TAIL_MS = 200;
const TRANSCRIBE_MS = 60_000;
/** Quieter than this, of 32768, in its loudest tenth of a second: nobody spoke, and whisper makes sentences up out of silence. */
const SILENCE = 100;

export interface Recording {
  /** The key came up: write down what was said. */
  stop(): void;
  /** Forget it. */
  cancel(): void;
}
export interface Voice {
  /** `done` comes once, unless cancelled: the text ('' when nothing was heard), or null if it failed. */
  start(done: (text: string | null) => void): Recording;
}
interface Command {
  cmd: string;
  args: string[];
}

export function onPath(cmd: string, path = process.env.PATH ?? ''): boolean {
  return (cmd.includes('/') ? [''] : path.split(delimiter)).some((dir) => {
    try {
      accessSync(dir ? join(dir, cmd) : cmd, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

/** The system's default microphone, as raw 16 kHz mono samples on the standard output. */
export function recorder(installed: (cmd: string) => boolean = onPath): Command | null {
  const all: Command[] = [
    { cmd: 'pw-record', args: ['--raw', '--rate', `${RATE}`, '--channels', '1', '--format', 's16', '--latency', '40ms', '-P', '{ node.name = "kiosko-streamdeck", node.description = "Kiosko Stream Deck" }', '-'] },
    { cmd: 'parec', args: ['--format=s16le', `--rate=${RATE}`, '--channels=1', '--latency-msec=40', '--client-name=Kiosko Stream Deck'] },
    { cmd: 'arecord', args: ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', `${RATE}`, '-c', '1'] },
  ];
  return all.find((c) => installed(c.cmd)) ?? null;
}

export function wav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(BYTES_PER_S, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function isSilence(pcm: Buffer): boolean {
  const step = BYTES_PER_S / 10;
  for (let at = 0; at + step <= pcm.length; at += step) {
    let sum = 0;
    for (let i = at; i < at + step; i += 2) sum += pcm.readInt16LE(i) ** 2;
    if (Math.sqrt(sum / (step / 2)) > SILENCE) return false;
  }
  return true;
}

/** Whisper's output in one line, without its notes on what isn't speech: `[BLANK_AUDIO]`, `(música)`, `*tose*`. */
export function cleanTranscript(out: string): string {
  return out.replace(/\[[^\]]*\]|\([^)]*\)|（[^）]*）|\*[^*]*\*|♪/g, ' ').replace(/\s+/g, ' ').trim();
}

export function whisperArgs(model: string, locale: string, seconds: number): string[] {
  // It always listens to 30 s, padded; a shorter window (50 steps a second) takes a third of the time.
  const window = Math.min(1500, Math.max(512, Math.ceil(seconds * 50) + 128));
  const threads = Math.min(8, Math.max(1, availableParallelism() >> 1));
  // From stdin it only prints the text when asked for `-otxt`.
  return ['-m', model, '-l', locale.slice(0, 2), '-nt', '-np', '-otxt', '-bs', '1', '-bo', '1', '-ac', `${window}`, '-t', `${threads}`, '-f', '-'];
}

export interface VoiceOptions {
  locale: string;
  whisper: string;
  model: string;
  record: Command;
  log: (line: string) => void;
}

/** The voice, or why there is none. */
export function findVoice(o: { locale: string; whisper?: string; model?: string; log: (line: string) => void }, installed: (cmd: string) => boolean = onPath): Voice | string {
  // Whole paths: it runs in another folder.
  const whisper = o.whisper?.includes('/') ? resolve(o.whisper) : (o.whisper ?? 'whisper-cli');
  if (!o.model) return 'no --voice-model given';
  if (!existsSync(o.model)) return `${o.model} not found`;
  if (!installed(whisper)) return `${whisper} (whisper.cpp) not found: give it with --whisper`;
  const record = recorder(installed);
  if (!record) return 'no pw-record, parec or arecord to record with';
  return localVoice({ ...o, whisper, model: resolve(o.model), record });
}

export function localVoice(o: VoiceOptions): Voice {
  return {
    start(done) {
      let over = false;
      let child: ChildProcess | null = null;
      let timer: NodeJS.Timeout | undefined;
      const finish = (text: string | null, why?: string) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        child?.kill('SIGKILL');
        if (why) o.log(`voice: ${why}`);
        done(text);
      };

      const chunks: Buffer[] = [];
      let size = 0;
      let stopping = false;
      const rec = (child = spawn(o.record.cmd, o.record.args, { stdio: ['ignore', 'pipe', 'pipe'] }));
      let complaint = '';
      rec.stderr!.on('data', (d: Buffer) => (complaint = (complaint + d).slice(-300)));
      rec.stdout!.on('data', (d: Buffer) => {
        if (size < (BYTES_PER_S * MAX_SPEECH_MS) / 1000) chunks.push(d);
        size += d.length;
      });
      rec.on('error', (e) => finish(null, `${o.record.cmd}: ${e.message}`));
      rec.on('close', () => {
        if (over) return;
        if (!stopping) return finish(null, `${o.record.cmd} stopped by itself: ${complaint.trim()}`);
        clearTimeout(timer);
        const all = Buffer.concat(chunks);
        const pcm = all.subarray(0, all.length & ~1);
        if (isSilence(pcm)) return finish('');
        transcribe(pcm);
      });

      const transcribe = (pcm: Buffer) => {
        // An empty folder of its own: a whisper.cpp that takes `-otxt` for a file writes it here, and it goes.
        const cwd = mkdtempSync(join(tmpdir(), 'kiosko-voice-'));
        const w = (child = spawn(o.whisper, whisperArgs(o.model, o.locale, pcm.length / BYTES_PER_S), { cwd, stdio: ['pipe', 'pipe', 'pipe'] }));
        let text = '';
        let err = '';
        w.stdout!.setEncoding('utf8').on('data', (d: string) => (text += d));
        w.stderr!.on('data', (d: Buffer) => (err = (err + d).slice(-300)));
        w.stdin!.on('error', () => {});
        w.stdin!.end(wav(pcm));
        w.on('error', (e) => {
          rmSync(cwd, { recursive: true, force: true });
          finish(null, `${o.whisper}: ${e.message}`);
        });
        w.on('close', (code) => {
          rmSync(cwd, { recursive: true, force: true });
          if (code === 0) finish(cleanTranscript(text));
          else finish(null, `${o.whisper} ended with ${code}: ${err.trim()}`);
        });
        timer = setTimeout(() => finish(null, `${o.whisper} took too long`), TRANSCRIBE_MS);
      };

      return {
        stop() {
          if (over || stopping) return;
          stopping = true;
          timer = setTimeout(() => {
            rec.kill('SIGTERM');
            // One that doesn't mind the signal must not go on recording.
            timer = setTimeout(() => rec.kill('SIGKILL'), 1000);
          }, TAIL_MS);
        },
        cancel() {
          over = true;
          clearTimeout(timer);
          child?.kill('SIGKILL');
        },
      };
    },
  };
}
