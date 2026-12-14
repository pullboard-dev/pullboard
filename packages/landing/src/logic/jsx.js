/** Erase JSX from a .js source so V8 can tell a JSX-only parse failure from any other [C7]. */
import { lex } from '../../../kernel/index.js';

/** A word before `<` or `/` that means an expression follows. */
const KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await', 'extends', 'default']);
const WORD = /[\p{ID_Continue}$‌‍]/u;
const TAG = /[\p{ID_Continue}$‌‍.:-]/u;
const TAG_START = /[\p{ID_Start}$_]/u;

/** True when a token before `<` or `/` leaves the parser expecting an expression. */
function expressionNext(previous) {
  if (!previous) return true;
  if (WORD.test(previous[0])) return KEYWORDS.has(previous);
  return !/^[)\]}'"`]$/u.test(previous);
}

/**
 * The source with each JSX element and fragment replaced by an array literal of its attribute and child expressions,
 * or null when a JSX construct cannot be scanned to its end. Everything outside JSX is kept as written, so any other
 * syntax error survives the erasure and V8 still reports it.
 * Why: a new .js file with JSX has no base source to show its parse failure is inherited; erasing only JSX lets the
 * landing guard admit exactly the failure JSX causes and still refuse a duplicate or invalid declaration [C7].
 *
 * @param {string} source
 * @returns {string | null}
 */
export function eraseJsx(source) {
  try {
    const scanned = code(source, 0, false);
    return scanned.at === source.length ? scanned.text : null;
  } catch (error) {
    if (error instanceof JsxScanError) return null;
    throw error;
  }
}

class JsxScanError extends Error {}
const fail = () => { throw new JsxScanError('unscannable JSX'); };

/** Skip whitespace and comments from `at`. */
function gap(source, at) {
  for (;;) {
    if (/\s/u.test(source[at] ?? '')) { at += 1; continue; }
    if (source.startsWith('//', at)) { const end = source.indexOf('\n', at); at = end < 0 ? source.length : end; continue; }
    if (source.startsWith('/*', at)) { const end = source.indexOf('*/', at + 2); if (end < 0) fail(); at = end + 2; continue; }
    return at;
  }
}

/**
 * Scan JavaScript from `at`, erasing JSX. With `closing`, stop before the `}` that closes the enclosing expression
 * container or template substitution.
 */
function code(source, at, closing) {
  let text = '';
  let previous = '';
  let depth = 0;
  while (at < source.length) {
    const char = source[at];
    if (char === '/' && (source[at + 1] === '/' || source[at + 1] === '*')) {
      const end = gap(source, at);
      text += source.slice(at, end);
      at = end;
      continue;
    }
    if (char === '\'' || char === '"') {
      let end = at + 1;
      while (end < source.length && source[end] !== char && source[end] !== '\n') end += source[end] === '\\' ? 2 : 1;
      text += source.slice(at, end + 1);
      at = end + 1;
      previous = char;
      continue;
    }
    if (char === '`') {
      const scanned = template(source, at);
      text += scanned.text;
      at = scanned.at;
      previous = '`';
      continue;
    }
    if (char === '/' && expressionNext(previous)) {
      let end = at + 1;
      let inClass = false;
      while (end < source.length && source[end] !== '\n') {
        if (source[end] === '\\') { end += 2; continue; }
        if (source[end] === '[') inClass = true;
        else if (source[end] === ']') inClass = false;
        else if (source[end] === '/' && !inClass) break;
        end += 1;
      }
      text += source.slice(at, end + 1);
      at = end + 1;
      previous = ')';
      continue;
    }
    if (char === '<' && expressionNext(previous) && (source[at + 1] === '>' || TAG_START.test(source[at + 1] ?? ''))) {
      const scanned = element(source, at);
      text += scanned.text;
      at = scanned.at;
      previous = ']';
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      if (depth === 0 && closing) return { text, at };
      depth -= 1;
    }
    if (WORD.test(char)) {
      let end = at;
      while (end < source.length && WORD.test(source[end])) end += 1;
      previous = source.slice(at, end);
      text += previous;
      at = end;
      continue;
    }
    if (char === '<') {
      let end = at;
      while (source[end] === '<' || source[end] === '=') end += 1;
      text += source.slice(at, end);
      previous = '<';
      at = end;
      continue;
    }
    if (!/\s/u.test(char)) previous = char;
    text += char;
    at += 1;
  }
  if (closing) fail();
  return { text, at };
}

/** Scan a template literal at `at`, erasing JSX inside its substitutions. */
function template(source, at) {
  let text = '`';
  at += 1;
  while (at < source.length) {
    const char = source[at];
    if (char === '\\') { text += source.slice(at, at + 2); at += 2; continue; }
    if (char === '`') return { text: text + '`', at: at + 1 };
    if (char === '$' && source[at + 1] === '{') {
      const inner = code(source, at + 2, true);
      text += '${' + inner.text + '}';
      at = inner.at + 1;
      continue;
    }
    text += char;
    at += 1;
  }
  return { text, at };
}

/** One `{...}` container at `at`: its erased expression (null when it holds only comments) and the index past `}`. */
function container(source, at) {
  const inner = code(source, at + 1, true);
  const expression = inner.text.trim();
  return { expression: lex(expression).code.trim() ? expression : null, at: inner.at + 1 };
}

/** The parenthesized form of one container's expression; a spread becomes an object spread, which parses. */
function part(expression) { return expression.startsWith('...') ? `({${expression}})` : `(${expression})`; }

/** Scan one JSX element or fragment at `at` into an array literal of its expressions. */
function element(source, at) {
  const parts = [];
  at = gap(source, at + 1);
  const fragment = source[at] === '>';
  let name = '';
  while (!fragment && at < source.length && TAG.test(source[at])) name += source[at++];
  if (!fragment && !name) fail();
  for (;;) {
    if (fragment) { at += 1; break; }
    at = gap(source, at);
    if (source.startsWith('/>', at)) return { text: `[${parts.join(', ')}]`, at: at + 2 };
    if (source[at] === '>') { at += 1; break; }
    if (source[at] === '{') {
      const scanned = container(source, at);
      if (scanned.expression) parts.push(part(scanned.expression));
      at = scanned.at;
      continue;
    }
    if (!TAG_START.test(source[at] ?? '')) fail();
    while (at < source.length && TAG.test(source[at])) at += 1;
    at = gap(source, at);
    if (source[at] !== '=') continue;
    at = gap(source, at + 1);
    if (source[at] === '"' || source[at] === '\'') {
      const end = source.indexOf(source[at], at + 1);
      if (end < 0) fail();
      at = end + 1;
    } else if (source[at] === '{') {
      const scanned = container(source, at);
      if (!scanned.expression) fail();
      parts.push(part(scanned.expression));
      at = scanned.at;
    } else if (source[at] === '<') {
      const scanned = element(source, at);
      parts.push(scanned.text);
      at = scanned.at;
    } else fail();
  }
  while (at < source.length) {
    if (source[at] === '{') {
      const scanned = container(source, at);
      if (scanned.expression) parts.push(part(scanned.expression));
      at = scanned.at;
      continue;
    }
    if (source[at] === '<') {
      const after = gap(source, at + 1);
      if (source[after] === '/') {
        let end = gap(source, after + 1);
        let closed = '';
        while (end < source.length && TAG.test(source[end])) closed += source[end++];
        end = gap(source, end);
        if (closed !== name || source[end] !== '>') fail();
        return { text: `[${parts.join(', ')}]`, at: end + 1 };
      }
      const scanned = element(source, at);
      parts.push(scanned.text);
      at = scanned.at;
      continue;
    }
    at += 1;
  }
  return fail();
}
