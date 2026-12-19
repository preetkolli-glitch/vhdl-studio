import { Diagnostic, SourceSpan } from './types';

export type TokenKind =
  | 'ident'
  | 'keyword'
  | 'int'
  | 'real'
  | 'char'
  | 'string'
  | 'bit_string'
  | 'tick'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'semi'
  | 'colon'
  | 'comma'
  | 'dot'
  | 'bar'
  | 'amp'
  | 'plus'
  | 'minus'
  | 'star'
  | 'slash'
  | 'pow'
  | 'eq'
  | 'neq'
  | 'lt'
  | 'lte'
  | 'gt'
  | 'gte'
  | 'assign_var'
  | 'arrow'
  | 'box'
  | 'cond_op'
  | 'eof';

export interface Token {
  kind: TokenKind;
  lexeme: string;
  lower: string;
  span: SourceSpan;
  intVal?: number;
  realVal?: number;
  bitBase?: 'B' | 'O' | 'X' | 'D';
  bitWidth?: number;
  bitSigned?: boolean;
  bitDigits?: string;
}

export const VHDL_KEYWORDS = new Set<string>([
  'abs', 'access', 'after', 'alias', 'all', 'and', 'architecture', 'array',
  'assert', 'attribute', 'begin', 'block', 'body', 'buffer', 'bus', 'case',
  'component', 'configuration', 'constant', 'context', 'disconnect', 'downto',
  'else', 'elsif', 'end', 'entity', 'exit', 'file', 'for', 'force',
  'function', 'generate', 'generic', 'group', 'guarded', 'if', 'impure',
  'in', 'inertial', 'inout', 'is', 'label', 'library', 'linkage', 'literal',
  'loop', 'map', 'mod', 'nand', 'new', 'next', 'nor', 'not', 'null', 'of',
  'on', 'open', 'or', 'others', 'out', 'package', 'parameter', 'port',
  'postponed', 'procedure', 'process', 'property', 'protected', 'pure',
  'range', 'record', 'register', 'reject', 'release', 'rem', 'report',
  'return', 'rol', 'ror', 'select', 'sequence', 'severity', 'shared',
  'signal', 'sla', 'sll', 'sra', 'srl', 'subtype', 'then', 'to',
  'transport', 'type', 'unaffected', 'units', 'until', 'use', 'variable',
  'wait', 'when', 'while', 'with', 'xnor', 'xor',
]);

export function tokenize(source: string): { tokens: Token[]; diagnostics: Diagnostic[] } {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];

  let i = 0;
  let line = 1;
  let col = 1;
  const len = source.length;

  function makeSpan(
    startLine: number,
    startCol: number,
    startOffset: number,
    endLine: number,
    endCol: number,
    endOffset: number
  ): SourceSpan {
    return {
      line: startLine,
      col: startCol,
      endLine,
      endCol,
      offset: startOffset,
      length: endOffset - startOffset,
    };
  }

  function advance(count = 1): void {
    for (let k = 0; k < count && i < len; k++) {
      const ch = source[i];
      if (ch === '\n') {
        line++;
        col = 1;
      } else if (ch === '\r') {
        if (i + 1 >= len || source[i + 1] !== '\n') {
          line++;
          col = 1;
        }
      } else {
        col++;
      }
      i++;
    }
  }

  function isIdentStart(ch: string): boolean {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
  }

  function isIdentPart(ch: string): boolean {
    return isIdentStart(ch) || (ch >= '0' && ch <= '9') || ch === '_';
  }

  function isDigit(ch: string): boolean {
    return ch >= '0' && ch <= '9';
  }

  function isHexDigit(ch: string): boolean {
    return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
  }

  function prevAllowsTick(): boolean {
    if (tokens.length === 0) return false;
    const prev = tokens[tokens.length - 1];
    return (
      prev.kind === 'ident' ||
      prev.kind === 'rparen' ||
      prev.kind === 'rbracket' ||
      prev.kind === 'string' ||
      (prev.kind === 'keyword' && prev.lower === 'all')
    );
  }

  function scanBitString(
    startLine: number,
    startCol: number,
    startOffset: number,
    base: 'B' | 'O' | 'X' | 'D',
    width?: number,
    bitSigned?: boolean
  ): Token {
    let rawDigits = '';
    let closed = false;
    while (i < len && source[i] !== '\n' && source[i] !== '\r') {
      if (source[i] === '"') {
        advance();
        closed = true;
        break;
      }
      rawDigits += source[i];
      advance();
    }
    const span = makeSpan(startLine, startCol, startOffset, line, col, i);
    if (!closed) {
      diagnostics.push({
        severity: 'error',
        code: 'LEX004',
        message: 'Unterminated bit-string literal.',
        hint: 'Bit-string literals must end with a double quote ("), e.g., 8X"FF" or B"1010".',
        span,
      });
    } else if (rawDigits.length === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'LEX008',
        message: `Empty bit-string literal ${base}"".`,
        hint: 'Provide at least one digit inside the quotes, e.g., B"0" or X"0".',
        span,
      });
    } else if (rawDigits.startsWith('_') || rawDigits.endsWith('_') || rawDigits.includes('__')) {
      diagnostics.push({
        severity: 'error',
        code: 'LEX008',
        message: `Invalid underscore placement in bit-string literal ${source.slice(startOffset, i)}.`,
        hint: 'Underscores may only appear between digits, not at the start, end, or consecutively.',
        span,
      });
    }
    const digits = rawDigits.replace(/_/g, '');
    const validRe =
      base === 'B'
        ? /^[01uUxXzZwWlLhH\-]*$/
        : base === 'O'
        ? /^[0-7uUxXzZwWlLhH\-]*$/
        : base === 'X'
        ? /^[0-9a-fA-FuUxXzZwWlLhH\-]*$/
        : /^[0-9]*$/;
    if (digits.length > 0 && !validRe.test(digits)) {
      diagnostics.push({
        severity: 'error',
        code: 'LEX008',
        message: `Invalid digit in base-${base} bit-string literal "${digits}".`,
        hint:
          base === 'B'
            ? 'Binary bit-strings allow 0, 1, and IEEE 1164 values (U/X/Z/W/L/H/-).'
            : base === 'O'
            ? 'Octal bit-strings allow digits 0-7 and IEEE 1164 values.'
            : base === 'X'
            ? 'Hex bit-strings allow digits 0-9, A-F, and IEEE 1164 values.'
            : 'Decimal bit-strings allow digits 0-9 only.',
        span,
      });
    }
    return {
      kind: 'bit_string',
      lexeme: source.slice(startOffset, i),
      lower: source.slice(startOffset, i).toLowerCase(),
      bitBase: base,
      bitWidth: width,
      bitSigned,
      bitDigits: digits,
      span,
    };
  }

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // Comment --
    if (ch === '-' && i + 1 < len && source[i + 1] === '-') {
      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        advance();
      }
      continue;
    }

    // VHDL-2008 delimited comment /* ... */
    if (ch === '/' && i + 1 < len && source[i + 1] === '*') {
      const cLine = line;
      const cCol = col;
      const cOff = i;
      advance(2);
      let closed = false;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX009',
          message: 'Unterminated block comment (/* ... */).',
          hint: 'Close block comments with "*/".',
          span: makeSpan(cLine, cCol, cOff, line, col, i),
        });
      }
      continue;
    }

    const startLine = line;
    const startCol = col;
    const startOffset = i;

    // Extended identifier: \...\
    if (ch === '\\') {
      advance();
      let name = '';
      let closed = false;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        if (source[i] === '\\') {
          if (name.length > 0 && i + 1 < len && source[i + 1] === '\\') {
            name += '\\';
            advance(2);
            continue;
          }
          advance();
          closed = true;
          break;
        }
        name += source[i];
        advance();
      }
      const span = makeSpan(startLine, startCol, startOffset, line, col, i);
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX001',
          message: 'Unterminated extended identifier.',
          hint: 'Extended identifiers start and end with a backslash (\\name\\).',
          span,
        });
      } else if (name.length === 0) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX001',
          message: 'Empty extended identifier (\\\\) is not allowed.',
          hint: 'Place at least one character between backslashes, e.g., \\my_sig\\.',
          span,
        });
      }
      tokens.push({
        kind: 'ident',
        lexeme: source.slice(startOffset, i),
        lower: '\\' + name + '\\',
        span,
      });
      continue;
    }

    // String literal "..."
    if (ch === '"') {
      advance();
      let str = '';
      let closed = false;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        if (source[i] === '"') {
          if (i + 1 < len && source[i + 1] === '"') {
            str += '"';
            advance(2);
            continue;
          }
          advance();
          closed = true;
          break;
        }
        str += source[i];
        advance();
      }
      const span = makeSpan(startLine, startCol, startOffset, line, col, i);
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX002',
          message: 'Unterminated string literal.',
          hint: 'Make sure your vector or string literal ends with a closing double quote ("), e.g., "1010".',
          span,
        });
      }
      tokens.push({
        kind: 'string',
        lexeme: str,
        lower: str.toLowerCase(),
        span,
      });
      continue;
    }

    // Tick or Character literal
    if (ch === "'") {
      if (prevAllowsTick()) {
        advance();
        tokens.push({
          kind: 'tick',
          lexeme: "'",
          lower: "'",
          span: makeSpan(startLine, startCol, startOffset, line, col, i),
        });
        continue;
      }

      if (i + 2 < len && source[i + 1] !== '\n' && source[i + 1] !== '\r' && source[i + 2] === "'") {
        const val = source[i + 1];
        advance(3);
        tokens.push({
          kind: 'char',
          lexeme: val,
          lower: val,
          span: makeSpan(startLine, startCol, startOffset, line, col, i),
        });
        continue;
      }

      // Check for common beginner mistakes: '0101' (multi-bit in single quotes) or unclosed '0
      if (i + 1 < len && source[i + 1] !== '\n' && source[i + 1] !== '\r') {
        let closeIdx = i + 1;
        while (closeIdx < len && source[closeIdx] !== '\n' && source[closeIdx] !== '\r' && source[closeIdx] !== "'") {
          closeIdx++;
        }
        if (
          closeIdx < len &&
          source[closeIdx] === "'" &&
          closeIdx - (i + 1) >= 2 &&
          /^[01uUxXzZwWlLhH\-]+$/.test(source.slice(i + 1, closeIdx))
        ) {
          const inner = source.slice(i + 1, closeIdx);
          advance(closeIdx - i + 1);
          const span = makeSpan(startLine, startCol, startOffset, line, col, i);
          diagnostics.push({
            severity: 'error',
            code: 'LEX003',
            message: `Multi-bit literal '${inner}' must use double quotes.`,
            hint: `In VHDL, single quotes are for 1-bit values ('0', '1'). Use double quotes for vectors: "${inner}".`,
            span,
            fix: {
              title: `Change to "${inner}"`,
              replacement: `"${inner}"`,
              span,
            },
          });
          tokens.push({ kind: 'string', lexeme: inner, lower: inner.toLowerCase(), span });
          continue;
        }

        const nextCh = source[i + 1];
        if ('01uUxXzZwWlLhH-'.includes(nextCh)) {
          advance(2);
          const span = makeSpan(startLine, startCol, startOffset, line, col, i);
          diagnostics.push({
            severity: 'error',
            code: 'LEX003',
            message: `Missing closing single quote for character literal '${nextCh}.`,
            hint: `Single-bit std_logic/bit values require quotes on both sides: '${nextCh}'.`,
            span,
            fix: {
              title: `Add closing quote '${nextCh}'`,
              replacement: `'${nextCh}'`,
              span,
            },
          });
          tokens.push({ kind: 'char', lexeme: nextCh, lower: nextCh, span });
          continue;
        }
      }

      advance();
      tokens.push({
        kind: 'tick',
        lexeme: "'",
        lower: "'",
        span: makeSpan(startLine, startCol, startOffset, line, col, i),
      });
      continue;
    }

    // Numbers or sized bit-string literals (e.g., 4X"A", 8B"1010", 16#FF#, 1_000, 3.14)
    if (isDigit(ch)) {
      // Check for VHDL-2008 sized bit string literal like 8B"...", 4X"..."
      let look = i;
      while (look < len && (isDigit(source[look]) || source[look] === '_')) look++;
      let baseLook = look;
      let signedPrefix: boolean | undefined;
      if (baseLook < len && (source[baseLook] === 'u' || source[baseLook] === 'U' || source[baseLook] === 's' || source[baseLook] === 'S')) {
        signedPrefix = source[baseLook] === 's' || source[baseLook] === 'S';
        baseLook++;
      }
      if (
        baseLook + 1 < len &&
        'boxdBOXD'.includes(source[baseLook]) &&
        source[baseLook + 1] === '"'
      ) {
        const widthStr = source.slice(i, look);
        const widthRaw = widthStr.replace(/_/g, '');
        const width = parseInt(widthRaw, 10);
        const base = source[baseLook].toUpperCase() as 'B' | 'O' | 'X' | 'D';
        advance(baseLook - i + 2); // advance past width + optional s/u + base + "
        const tok = scanBitString(startLine, startCol, startOffset, base, width, signedPrefix);
        if (base === 'D' && signedPrefix !== undefined) {
          diagnostics.push({
            severity: 'error',
            code: 'LEX008',
            message: `Signed/unsigned prefix is not allowed on decimal bit-string literal ${tok.lexeme}.`,
            hint: 'Use D"..." without S/U prefix, or use SB/SO/SX/UB/UO/UX.',
            span: tok.span,
          });
        }
        if (width <= 0 || !Number.isFinite(width) || widthStr.endsWith('_') || widthStr.includes('__')) {
          diagnostics.push({
            severity: 'error',
            code: 'LEX008',
            message: `Invalid bit-string width '${widthStr}'.`,
            hint: 'Bit-string width must be a positive integer without trailing or doubled underscores.',
            span: tok.span,
          });
        }
        tokens.push(tok);
        continue;
      }

      // Standard integer, based, or real literal
      while (i < len && (isDigit(source[i]) || source[i] === '_')) {
        advance();
      }

      // Based literal: base#digits#
      if (i < len && source[i] === '#') {
        const base = parseInt(source.slice(startOffset, i).replace(/_/g, ''), 10);
        advance(); // skip #
        const digitsStart = i;
        let dotCount = 0;
        while (i < len && (isHexDigit(source[i]) || source[i] === '_' || source[i] === '.')) {
          if (source[i] === '.') dotCount++;
          advance();
        }
        const rawDigitsStr = source.slice(digitsStart, i);
        const digitsStr = rawDigitsStr.replace(/_/g, '');
        const isRealBased = dotCount > 0;
        if (i < len && source[i] === '#') {
          advance();
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'LEX005',
            message: 'Missing closing "#" in based literal.',
            hint: 'Based literals follow the form base#value#, e.g., 16#FF# or 2#1010#.',
            span: makeSpan(startLine, startCol, startOffset, line, col, i),
          });
        }
        let exp = 0;
        let expNegative = false;
        if (i < len && (source[i] === 'e' || source[i] === 'E')) {
          let eLook = i + 1;
          let eNeg = false;
          if (eLook < len && (source[eLook] === '+' || source[eLook] === '-')) {
            eNeg = source[eLook] === '-';
            eLook++;
          }
          if (eLook < len && isDigit(source[eLook])) {
            advance(); // e/E
            if (source[i] === '+' || source[i] === '-') advance();
            const expStart = i;
            while (i < len && (isDigit(source[i]) || source[i] === '_')) advance();
            expNegative = eNeg;
            exp = (eNeg ? -1 : 1) * (parseInt(source.slice(expStart, i).replace(/_/g, ''), 10) || 0);
          }
        }
        const span = makeSpan(startLine, startCol, startOffset, line, col, i);
        const validBase = Number.isInteger(base) && base >= 2 && base <= 16;
        if (!validBase) {
          diagnostics.push({
            severity: 'error',
            code: 'LEX006',
            message: `Invalid base ${base} in based literal.`,
            hint: 'VHDL based literals support bases from 2 through 16.',
            span,
          });
        } else {
          if (digitsStr.length === 0 || dotCount > 1) {
            diagnostics.push({
              severity: 'error',
              code: 'LEX006',
              message: `Malformed based literal '${source.slice(startOffset, i)}'.`,
              hint: 'Provide digits between "#" markers and at most one decimal point.',
              span,
            });
          } else {
            for (const dch of digitsStr) {
              if (dch === '.') continue;
              const dv = parseInt(dch, 16);
              if (Number.isNaN(dv) || dv >= base) {
                diagnostics.push({
                  severity: 'error',
                  code: 'LEX006',
                  message: `Digit '${dch}' is invalid for base ${base}.`,
                  hint: `Digits in base ${base} must be strictly less than ${base}.`,
                  span,
                });
                break;
              }
            }
          }
          if (!isRealBased && expNegative) {
            diagnostics.push({
              severity: 'error',
              code: 'LEX006',
              message: `Integer based literal '${source.slice(startOffset, i)}' cannot have a negative exponent.`,
              hint: 'Include a decimal point for real based literals (e.g., 16#1.0#E-1).',
              span,
            });
          }
        }
        if (!validBase) {
          tokens.push({ kind: isRealBased ? 'real' : 'int', lexeme: source.slice(startOffset, i), lower: source.slice(startOffset, i).toLowerCase(), ...(isRealBased ? { realVal: 0 } : { intVal: 0 }), span });
        } else if (isRealBased) {
          const [intPart, fracPart = ''] = digitsStr.split('.');
          let val = parseInt(intPart || '0', base) || 0;
          for (let f = 0; f < fracPart.length; f++) {
            const d = parseInt(fracPart[f], base);
            if (!Number.isNaN(d)) val += d * Math.pow(base, -(f + 1));
          }
          val *= Math.pow(base, exp);
          tokens.push({ kind: 'real', lexeme: source.slice(startOffset, i), lower: source.slice(startOffset, i).toLowerCase(), realVal: Number.isFinite(val) ? val : 0, span });
        } else {
          const rawVal = (parseInt(digitsStr || '0', base) || 0) * Math.pow(base, Math.max(0, exp));
          tokens.push({ kind: 'int', lexeme: source.slice(startOffset, i), lower: source.slice(startOffset, i).toLowerCase(), intVal: Number.isFinite(rawVal) ? rawVal : 0, span });
        }
        continue;
      }

      // Check decimal real literal
      let isReal = false;
      if (i + 1 < len && source[i] === '.' && isDigit(source[i + 1])) {
        isReal = true;
        advance(); // skip .
        while (i < len && (isDigit(source[i]) || source[i] === '_')) advance();
      }
      if (i < len && (source[i] === 'e' || source[i] === 'E')) {
        let eLook = i + 1;
        let eNeg = false;
        if (eLook < len && (source[eLook] === '+' || source[eLook] === '-')) {
          eNeg = source[eLook] === '-';
          eLook++;
        }
        // Only consume exponent when followed by at least one digit (avoids eating "1else"!)
        if (eLook < len && isDigit(source[eLook])) {
          if (eNeg) isReal = true;
          advance(); // e/E
          if (source[i] === '+' || source[i] === '-') advance();
          while (i < len && (isDigit(source[i]) || source[i] === '_')) advance();
        }
      }

      const raw = source.slice(startOffset, i);
      const clean = raw.replace(/_/g, '');
      const span = makeSpan(startLine, startCol, startOffset, line, col, i);
      if (isReal) {
        tokens.push({ kind: 'real', lexeme: raw, lower: raw.toLowerCase(), realVal: parseFloat(clean), span });
      } else {
        tokens.push({ kind: 'int', lexeme: raw, lower: raw.toLowerCase(), intVal: Number(clean), span });
      }
      continue;
    }

    // Identifiers, keywords, and unsized bit-string literals (B"...", O"...", X"...", SX"...", UX"...")
    if (isIdentStart(ch)) {
      while (i < len && isIdentPart(source[i])) {
        advance();
      }
      const raw = source.slice(startOffset, i);
      const lower = raw.toLowerCase();

      // Bit string literal check: b"...", o"...", x"...", d"...", sb"...", ub"...", etc.
      if (i < len && source[i] === '"' && /^(u|s)?[boxd]$/.test(lower)) {
        const hasSignedPrefix = lower.length === 2;
        const bitSigned = hasSignedPrefix ? lower[0] === 's' : undefined;
        const base = lower[lower.length - 1].toUpperCase() as 'B' | 'O' | 'X' | 'D';
        advance(); // skip "
        const tok = scanBitString(startLine, startCol, startOffset, base, undefined, bitSigned);
        if (base === 'D' && bitSigned !== undefined) {
          diagnostics.push({
            severity: 'error',
            code: 'LEX008',
            message: `Signed/unsigned prefix is not allowed on decimal bit-string literal ${tok.lexeme}.`,
            hint: 'Use D"..." without S/U prefix, or use SB/SO/SX/UB/UO/UX.',
            span: tok.span,
          });
        }
        tokens.push(tok);
        continue;
      }

      const span = makeSpan(startLine, startCol, startOffset, line, col, i);
      tokens.push({
        kind: VHDL_KEYWORDS.has(lower) ? 'keyword' : 'ident',
        lexeme: raw,
        lower,
        span,
      });
      continue;
    }

    // Two-character operators
    const two = source.slice(i, i + 2);
    if (
      two === '<=' ||
      two === '>=' ||
      two === '/=' ||
      two === ':=' ||
      two === '=>' ||
      two === '**' ||
      two === '<>' ||
      two === '??'
    ) {
      advance(2);
      const kindMap: Record<string, TokenKind> = {
        '<=': 'lte',
        '>=': 'gte',
        '/=': 'neq',
        ':=': 'assign_var',
        '=>': 'arrow',
        '**': 'pow',
        '<>': 'box',
        '??': 'cond_op',
      };
      tokens.push({
        kind: kindMap[two],
        lexeme: two,
        lower: two,
        span: makeSpan(startLine, startCol, startOffset, line, col, i),
      });
      continue;
    }

    // Single-character delimiters & operators
    const singleMap: Record<string, TokenKind> = {
      '(': 'lparen',
      ')': 'rparen',
      '[': 'lbracket',
      ']': 'rbracket',
      ';': 'semi',
      ':': 'colon',
      ',': 'comma',
      '.': 'dot',
      '|': 'bar',
      '&': 'amp',
      '+': 'plus',
      '-': 'minus',
      '*': 'star',
      '/': 'slash',
      '=': 'eq',
      '<': 'lt',
      '>': 'gt',
    };

    if (ch in singleMap) {
      advance();
      tokens.push({
        kind: singleMap[ch],
        lexeme: ch,
        lower: ch,
        span: makeSpan(startLine, startCol, startOffset, line, col, i),
      });
      continue;
    }

    // Unknown character
    advance();
    const span = makeSpan(startLine, startCol, startOffset, line, col, i);
    diagnostics.push({
      severity: 'error',
      code: 'LEX007',
      message: `Unexpected character '${ch}'.`,
      hint:
        ch === '{' || ch === '}'
          ? 'VHDL does not use curly braces { }. Use "begin ... end" or "( ... )" instead.'
          : ch === '!' || ch === '~'
          ? 'VHDL uses "not" for negation and "/=" for not-equal (and "--" for comments, not "//").'
          : 'Remove or replace this invalid character.',
      span,
    });
  }

  tokens.push({
    kind: 'eof',
    lexeme: '',
    lower: '',
    span: makeSpan(line, col, i, line, col, i),
  });

  return { tokens, diagnostics };
}
