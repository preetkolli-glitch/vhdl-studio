/**
 * Lightweight, comment- and string-safe VHDL code beautifier.
 * - Preserves string literals ("..."), char literals ('0'), bit-string literals (X"..."),
 *   line comments (-- ...), and block comments (/* ... *\/) verbatim.
 * - Applies deterministic 2-space indentation for entities, architectures, packages,
 *   ports/generics, processes, if/elsif/else, case/when, loops, generate, and subprograms.
 * - Aligns colons & directions inside port(...) / generic(...) blocks cleanly.
 * - Normalizes trailing whitespace and collapses 2+ consecutive blank lines to 1.
 */

interface CodeSegment {
  code: string;
  trailingComment: string;
}

function splitLineComment(line: string): CodeSegment {
  let inString = false;
  let inChar = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (inString) {
      if (ch === '"') {
        if (next === '"') i++;
        else inString = false;
      }
      continue;
    }
    if (inChar) {
      if (ch === "'") inChar = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "'" && i + 2 < line.length && line[i + 2] === "'") {
      // Character literal like '0', '1', 'Z'
      i += 2;
      continue;
    }
    if (ch === '-' && next === '-') {
      return {
        code: line.slice(0, i),
        trailingComment: line.slice(i).trimEnd(),
      };
    }
  }
  return { code: line, trailingComment: '' };
}

function stripBlockComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function countUnquotedParens(code: string): number {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];
    if (inString) {
      if (ch === '"') {
        if (next === '"') i++;
        else inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "'" && i + 2 < code.length && code[i + 2] === "'") {
      i += 2;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
  }
  return depth;
}

function normalizeInlineSpacing(code: string): string {
  // Collapse redundant spaces outside quotes & comments while keeping single spaces clean
  let out = '';
  let inString = false;
  let prevSpace = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inString) {
      out += ch;
      if (ch === '"') {
        if (next === '"') {
          out += next;
          i++;
        } else {
          inString = false;
        }
      }
      prevSpace = false;
      continue;
    }

    if (ch === '"') {
      out += ch;
      inString = true;
      prevSpace = false;
      continue;
    }

    if (ch === "'" && i + 2 < code.length && code[i + 2] === "'") {
      out += code.slice(i, i + 3);
      i += 2;
      prevSpace = false;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      if (!prevSpace && out.length > 0) {
        out += ' ';
        prevSpace = true;
      }
      continue;
    }

    // Strip space right before semicolon or comma
    if ((ch === ';' || ch === ',') && out.endsWith(' ')) {
      out = out.slice(0, -1);
    }

    out += ch;
    prevSpace = false;
  }

  return out.trim();
}

function alignPortGenericBlock(lines: string[]): string[] {
  // Align `name : mode  type;` rows inside a port(...) or generic(...) block
  const parsed = lines.map((raw) => {
    const m = raw.match(/^(\s*)([a-zA-Z_][a-zA-Z0-9_]*(?:\s*,\s*[a-zA-Z_][a-zA-Z0-9_]*)*)\s*:\s*(in|out|inout|buffer|linkage)?\s*(.+?)(\s*--.*)?$/i);
    if (!m) return null;
    return {
      indent: m[1],
      name: m[2].replace(/\s*,\s*/g, ', ').trim(),
      mode: m[3] ? m[3].toLowerCase() : '',
      rest: m[4].trim(),
      comment: m[5] ? ` ${m[5].trim()}` : '',
    };
  });

  const valid = parsed.filter((x): x is NonNullable<typeof x> => x !== null);
  if (valid.length < 2) return lines;

  const maxName = Math.max(...valid.map((v) => v.name.length));
  const hasModes = valid.some((v) => v.mode.length > 0);
  const maxMode = hasModes ? Math.max(...valid.map((v) => v.mode.length)) : 0;

  return lines.map((orig, i) => {
    const item = parsed[i];
    if (!item) return orig;
    const namePad = item.name.padEnd(maxName, ' ');
    if (hasModes && item.mode) {
      const modePad = item.mode.padEnd(maxMode, ' ');
      return `${item.indent}${namePad} : ${modePad} ${item.rest}${item.comment}`;
    }
    return `${item.indent}${namePad} : ${item.rest}${item.comment}`;
  });
}

export function formatVhdl(source: string): string {
  const INDENT = '  ';
  const rawLines = source.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const outLines: string[] = [];

  let indent = 0;
  let parenDepth = 0;
  let inCase = 0;
  let inWhenChoice = false;
  let inBlockComment = false;
  let inPortOrGenericHeader = false;
  let pendingBlockLines: string[] = [];
  let pendingBlockStartIdx = -1;
  let blankRun = 0;
  let hasOutput = false;

  const flushPortGenericBlock = () => {
    if (pendingBlockLines.length >= 2 && pendingBlockStartIdx >= 0) {
      const aligned = alignPortGenericBlock(pendingBlockLines);
      for (let i = 0; i < aligned.length; i++) {
        outLines[pendingBlockStartIdx + i] = aligned[i];
      }
    }
    pendingBlockLines = [];
    pendingBlockStartIdx = -1;
    inPortOrGenericHeader = false;
  };

  for (const rawLine of rawLines) {
    const trimmedRaw = rawLine.trim();

    if (inBlockComment) {
      outLines.push(`${INDENT.repeat(Math.max(0, indent))}${trimmedRaw}`);
      if (trimmedRaw.includes('*/')) inBlockComment = false;
      blankRun = 0;
      hasOutput = true;
      continue;
    }

    if (trimmedRaw.length === 0) {
      if (hasOutput && blankRun < 1) {
        outLines.push('');
        blankRun++;
      }
      if (inPortOrGenericHeader) flushPortGenericBlock();
      continue;
    }
    blankRun = 0;

    if (trimmedRaw.startsWith('/*')) {
      outLines.push(`${INDENT.repeat(Math.max(0, indent))}${trimmedRaw}`);
      if (!trimmedRaw.includes('*/')) inBlockComment = true;
      hasOutput = true;
      continue;
    }

    const { code, trailingComment } = splitLineComment(rawLine);
    const cleanedCode = normalizeInlineSpacing(code);
    const lower = stripBlockComments(cleanedCode).trim().toLowerCase();

    // Pure line comment
    if (!lower && trailingComment) {
      const effIndent = inCase > 0 && inWhenChoice ? indent + 1 : indent;
      outLines.push(`${INDENT.repeat(Math.max(0, effIndent))}${trailingComment}`);
      hasOutput = true;
      continue;
    }

    // Dedent rules applied BEFORE emitting the current line
    const isEndCase = /^end\s+case\b/.test(lower);
    const isEndStmt = /^end\b/.test(lower);
    const isBegin = /^begin\b/.test(lower);
    const isElse = /^(else|elsif)\b/.test(lower);
    const isWhenBranch = inCase > 0 && /^when\b/.test(lower) && lower.includes('=>');
    const isClosingParenLine = parenDepth > 0 && /^\)/.test(lower);

    if (isEndCase) {
      if (inWhenChoice) {
        inWhenChoice = false;
      }
      inCase = Math.max(0, inCase - 1);
      indent = Math.max(0, indent - 1);
    } else if (isEndStmt) {
      if (parenDepth === 0) {
        indent = Math.max(0, indent - 1);
      }
    } else if (isBegin) {
      indent = Math.max(0, indent - 1);
    } else if (isElse) {
      indent = Math.max(0, indent - 1);
    } else if (isWhenBranch) {
      inWhenChoice = false;
    }

    const prevParenDepth = parenDepth;
    if (isClosingParenLine && inPortOrGenericHeader) {
      flushPortGenericBlock();
    }

    const lineIndentLevel = isClosingParenLine
      ? Math.max(0, prevParenDepth - 1 + indent)
      : inWhenChoice && !isWhenBranch
      ? indent + 1 + prevParenDepth
      : indent + prevParenDepth;

    const linePrefix = INDENT.repeat(Math.max(0, lineIndentLevel));
    const rendered = trailingComment
      ? `${linePrefix}${cleanedCode}${cleanedCode ? ' ' : ''}${trailingComment}`
      : `${linePrefix}${cleanedCode}`;

    // Track port/generic alignment block entries (single declarations ending cleanly inside parenDepth === 1)
    if (
      inPortOrGenericHeader &&
      prevParenDepth === 1 &&
      !isClosingParenLine &&
      cleanedCode.includes(':') &&
      !cleanedCode.includes('(') || (inPortOrGenericHeader && prevParenDepth === 1 && !isClosingParenLine && /^[^:]+:\s*(in|out|inout|buffer|linkage)\b/i.test(cleanedCode))
    ) {
      if (pendingBlockStartIdx < 0) pendingBlockStartIdx = outLines.length;
      pendingBlockLines.push(rendered);
    }

    outLines.push(rendered);
    hasOutput = true;

    // Track paren depth across multi-line port/generic/port map blocks
    const deltaParen = countUnquotedParens(lower);
    parenDepth = Math.max(0, parenDepth + deltaParen);
    if (/\b(port|generic)\s*\($/.test(lower) && parenDepth > 0) {
      inPortOrGenericHeader = true;
      pendingBlockLines = [];
      pendingBlockStartIdx = -1;
    } else if (parenDepth === 0 && inPortOrGenericHeader) {
      flushPortGenericBlock();
    }

    // Indent rules applied AFTER emitting the current line
    const isSingleLineEnd = /\bend\s+[a-z0-9_]+\s*;|\bend\s*;/.test(lower);
    if (isWhenBranch) {
      inWhenChoice = true;
      continue;
    }

    if (
      !isSingleLineEnd &&
      (
        /^entity\s+\w+\s+is\b/.test(lower) ||
        /^architecture\s+\w+\s+of\s+\w+\s+is\b/.test(lower) ||
        /^package\s+(body\s+)?\w+\s+is\b/.test(lower) ||
        /^component\s+\w+(\s+is)?\b/.test(lower) ||
        isBegin ||
        isElse
      )
    ) {
      indent++;
      continue;
    }

    if (
      !isSingleLineEnd &&
      (
        (/\bthen$/.test(lower) && !/^elsif\b/.test(lower)) ||
        (/\bcase\b.*\bis$/.test(lower)) ||
        (/\bloop$/.test(lower)) ||
        (/\bgenerate$/.test(lower) && !/\bbegin\b/.test(lower)) ||
        (/\b(function|procedure)\b/.test(lower) && /\bis$/.test(lower)) ||
        (/\bprocess\b/.test(lower) && /\bis$/.test(lower))
      )
    ) {
      if (/\bcase\b.*\bis$/.test(lower)) {
        inCase++;
        inWhenChoice = false;
      }
      indent++;
      continue;
    }

    // Handle `process(...)` or `process` without `is` -> next line is `begin` (which dedents by 1!)
    if (/^(?:[a-z_][a-z0-9_]*\s*:\s*)?process(?:\s*\([^)]*\))?$/.test(lower)) {
      indent++;
      continue;
    }
    // Handle `elsif ... then` (dedented above, now re-indent its body!)
    if (/^elsif\b.*\bthen$/.test(lower)) {
      indent++;
      continue;
    }
    // Handle `else` alone -> re-indent body
    if (lower === 'else') {
      indent++;
    }
  }

  flushPortGenericBlock();

  // Trim trailing blank lines and guarantee a single final newline
  while (outLines.length > 0 && outLines[outLines.length - 1].trim() === '') {
    outLines.pop();
  }
  return outLines.length > 0 ? `${outLines.join('\n')}\n` : '';
}
