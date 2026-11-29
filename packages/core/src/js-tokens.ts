/**
 * A small JavaScript tokenizer, enough to read built plugin code without
 * running it (plugin-audit.ts): strings keep their value, comments and the
 * insides of strings, templates and regular expressions never look like
 * code. It does not parse: whether `/` starts a regular expression is told
 * by the token before it, as tokenizers do, which is right for what
 * compilers and bundlers write.
 */

export type TokenType = 'name' | 'punct' | 'string' | 'template' | 'regex' | 'number';

export interface Token {
  type: TokenType;
  /** The name, the punctuator, a string's value, a template's text (its substitutions left out). */
  value: string;
  /** 1-based. */
  line: number;
  /** Templates: whether it has `${…}` substitutions (it is not a plain literal then). */
  dynamic?: boolean;
}

/** A line comment at the start of a line, as bundlers mark where each file of the bundle starts (`// node_modules/ws/lib/websocket.js`). */
export interface Marker {
  line: number;
  path: string;
}

/** Words after which `/` begins a regular expression, not a division. */
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

const isIdStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 36 || c === 95 || c > 127;
const isIdPart = (c: number) => isIdStart(c) || (c >= 48 && c <= 57);
const PUNCT3 = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??='];
const PUNCT2 = ['=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];

export function tokenize(src: string): { tokens: Token[]; markers: Marker[] } {
  const tokens: Token[] = [];
  const markers: Marker[] = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  // What each open `{` is: a block or object (`{`) or a template substitution (`${`).
  const braces: ('{' | '${')[] = [];
  if (src.startsWith('#!')) while (i < n && src[i] !== '\n') i++;

  /** `tokens.length` when the last template closed: a `/` right after one divides it. */
  let templateEnd = -1;
  /** `tokens.length` when a `${` substitution opened: a `/` right there begins a regular expression. */
  let substitutionStart = -1;
  const regexAllowed = (): boolean => {
    if (templateEnd === tokens.length) return false;
    if (substitutionStart === tokens.length) return true;
    const t = tokens[tokens.length - 1];
    if (!t) return true;
    if (t.type === 'name') return BEFORE_REGEX.has(t.value);
    if (t.type === 'punct') return !(t.value === ')' || t.value === ']' || t.value === '}');
    return false;
  };

  /** Templates waiting for the end of a `${…}` substitution, innermost last. */
  const templates: Token[] = [];
  /** Reads template text into `t` from `i` (just after its backtick, or the `}` closing a substitution). */
  const readTemplate = (t: Token): void => {
    while (i < n) {
      const c = src[i]!;
      if (c === '\\') {
        t.value += src[i + 1] ?? '';
        if (src[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (c === '`') {
        i++;
        templateEnd = tokens.length;
        return;
      }
      if (c === '$' && src[i + 1] === '{') {
        i += 2;
        t.dynamic = true;
        substitutionStart = tokens.length;
        templateEnd = -1;
        templates.push(t);
        braces.push('${');
        return;
      }
      if (c === '\n') line++;
      t.value += c;
      i++;
    }
  };

  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 10) {
      line++;
      i++;
      continue;
    }
    if (c === 32 || c === 9 || c === 13 || c === 0xfeff || c === 0xa0 || c === 0x2028 || c === 0x2029) {
      i++;
      continue;
    }
    // Comments.
    if (c === 47 && src.charCodeAt(i + 1) === 47) {
      const start = i;
      while (i < n && src.charCodeAt(i) !== 10) i++;
      const atLineStart = start === 0 || src[start - 1] === '\n';
      if (atLineStart) {
        const m = /^\/\/ ([^\s]+\.(?:[cm]?[jt]sx?|json))$/.exec(src.slice(start, i));
        if (m) markers.push({ line, path: m[1]! });
      }
      continue;
    }
    if (c === 47 && src.charCodeAt(i + 1) === 42) {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      for (let k = i; k < stop; k++) if (src.charCodeAt(k) === 10) line++;
      i = stop;
      continue;
    }
    // Strings.
    if (c === 34 || c === 39) {
      const q = src[i]!;
      const startLine = line;
      let value = '';
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          const e = src[i + 1] ?? '';
          const hex = e === 'u' ? /^[0-9a-fA-F]{4}/.exec(src.slice(i + 2, i + 6))?.[0] : e === 'x' ? /^[0-9a-fA-F]{2}/.exec(src.slice(i + 2, i + 4))?.[0] : undefined;
          if (hex) {
            value += String.fromCharCode(parseInt(hex, 16));
            i += 2 + hex.length;
            continue;
          }
          value += e === 'n' ? '\n' : e === 't' ? '\t' : e === '\n' ? '' : e;
          if (e === '\n') line++;
          i += 2;
          continue;
        }
        if (src[i] === '\n') break; // unterminated: stop at the end of the line
        value += src[i];
        i++;
      }
      i++;
      tokens.push({ type: 'string', value, line: startLine });
      continue;
    }
    // Templates.
    if (c === 96) {
      i++;
      const t: Token = { type: 'template', value: '', line };
      tokens.push(t);
      readTemplate(t);
      continue;
    }
    // Names (and keywords).
    if (isIdStart(c) || c === 92) {
      const start = i;
      i++;
      while (i < n && (isIdPart(src.charCodeAt(i)) || src.charCodeAt(i) === 92)) i++;
      tokens.push({ type: 'name', value: src.slice(start, i), line });
      continue;
    }
    if (c === 35 && isIdStart(src.charCodeAt(i + 1))) {
      // A private name (#field).
      const start = i;
      i += 2;
      while (i < n && isIdPart(src.charCodeAt(i))) i++;
      tokens.push({ type: 'name', value: src.slice(start, i), line });
      continue;
    }
    // Numbers.
    if ((c >= 48 && c <= 57) || (c === 46 && src.charCodeAt(i + 1) >= 48 && src.charCodeAt(i + 1) <= 57)) {
      const start = i;
      i++;
      while (i < n && /[\w.]/.test(src[i]!)) {
        if ((src[i] === 'e' || src[i] === 'E') && (src[i + 1] === '+' || src[i + 1] === '-')) i++;
        i++;
      }
      tokens.push({ type: 'number', value: src.slice(start, i), line });
      continue;
    }
    // Regular expressions.
    if (c === 47 && regexAllowed()) {
      const startLine = line;
      let k = i + 1;
      let inClass = false;
      while (k < n) {
        const ch = src[k]!;
        if (ch === '\\') {
          k += 2;
          continue;
        }
        if (ch === '\n') break;
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) break;
        k++;
      }
      const body = src.slice(i + 1, k);
      k++;
      while (k < n && isIdPart(src.charCodeAt(k))) k++;
      i = k;
      tokens.push({ type: 'regex', value: body, line: startLine });
      continue;
    }
    // Punctuators, with the template substitutions' braces.
    if (c === 123) {
      braces.push('{');
      tokens.push({ type: 'punct', value: '{', line });
      i++;
      continue;
    }
    if (c === 125) {
      const open = braces.pop();
      i++;
      if (open === '${') {
        // Back into the template this substitution belongs to.
        const t = templates.pop();
        if (t) readTemplate(t);
        continue;
      }
      tokens.push({ type: 'punct', value: '}', line });
      continue;
    }
    const p3 = PUNCT3.find((p) => src.startsWith(p, i));
    const p = p3 ?? PUNCT2.find((q) => src.startsWith(q, i)) ?? src[i]!;
    // `?.` followed by a digit is a conditional and a number (`a?.5:b`).
    const punct = p === '?.' && /\d/.test(src[i + 2] ?? '') ? '?' : p;
    tokens.push({ type: 'punct', value: punct, line });
    i += punct.length;
  }
  return { tokens, markers };
}
