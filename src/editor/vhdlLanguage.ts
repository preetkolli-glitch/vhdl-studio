import { Completion, CompletionContext } from '@codemirror/autocomplete';
import { StreamLanguage } from '@codemirror/language';
import { Diagnostic as CmDiagnostic, linter } from '@codemirror/lint';
import { EditorView } from '@codemirror/view';
import { Diagnostic } from '../compiler/types';

// Libraries & import clause words -> light purple
const LIBRARY_TOKENS = new Set([
  'library', 'use', 'all',
  'ieee', 'std', 'work',
  'std_logic_1164', 'numeric_std', 'numeric_bit',
  'std_logic_unsigned', 'std_logic_signed', 'std_logic_arith',
  'std_logic_misc', 'standard', 'textio', 'math_real',
]);

// Core VHDL keywords -> bright blue
const CORE_KEYWORDS = new Set([
  'abs', 'access', 'after', 'alias', 'and', 'architecture', 'array',
  'assert', 'attribute', 'begin', 'block', 'body', 'buffer', 'bus', 'case',
  'component', 'configuration', 'constant', 'context', 'disconnect', 'downto',
  'else', 'elsif', 'end', 'entity', 'exit', 'file', 'for', 'force',
  'function', 'generate', 'generic', 'group', 'guarded', 'if', 'impure',
  'in', 'inertial', 'inout', 'is', 'label', 'linkage', 'literal',
  'loop', 'map', 'mod', 'nand', 'new', 'next', 'nor', 'not', 'null', 'of',
  'on', 'open', 'or', 'others', 'out', 'package', 'parameter', 'port',
  'postponed', 'procedure', 'process', 'property', 'protected', 'pure',
  'range', 'record', 'register', 'reject', 'release', 'rem', 'report',
  'return', 'rol', 'ror', 'select', 'sequence', 'severity', 'shared',
  'signal', 'sla', 'sll', 'sra', 'srl', 'subtype', 'then', 'to',
  'transport', 'type', 'unaffected', 'units', 'until', 'variable',
  'wait', 'when', 'while', 'with', 'xnor', 'xor',
]);

const IEEE_TYPES = new Set([
  'std_logic', 'std_ulogic', 'std_logic_vector', 'std_ulogic_vector',
  'unsigned', 'signed', 'bit', 'bit_vector', 'boolean', 'integer', 'natural',
  'positive', 'real', 'time', 'character', 'string', 'line', 'text',
  'rising_edge', 'falling_edge', 'to_integer', 'to_unsigned', 'to_signed',
  'resize', 'shift_left', 'shift_right', 'rotate_left', 'rotate_right',
  'std_match', 'conv_integer', 'conv_std_logic_vector', 'write', 'writeline',
]);

export const vhdlLanguage = StreamLanguage.define({
  name: 'vhdl',
  token(stream) {
    if (stream.eatSpace()) return null;

    if (stream.match('--')) {
      stream.skipToEnd();
      return 'comment';
    }

    if (stream.match(/^(?:[0-9_]+)?[suSU]?[boxdBOXD]"[^"]*"/)) {
      return 'number';
    }

    if (stream.eat('"')) {
      while (!stream.eol()) {
        if (stream.eat('"')) {
          if (!stream.eat('"')) break;
        } else {
          stream.next();
        }
      }
      return 'string';
    }

    if (stream.match(/^'[^']'/)) {
      return 'string';
    }

    if (stream.eat("'")) {
      stream.match(/^[a-zA-Z_][a-zA-Z0-9_]*/);
      return 'attributeName';
    }

    if (stream.match(/^[0-9]+#[0-9a-fA-F_.]+#(?:[eE][+-]?[0-9]+)?/)) {
      return 'number';
    }
    if (stream.match(/^[0-9][0-9_]*(?:\.[0-9_]+)?(?:[eE][+-]?[0-9_]+)?/)) {
      return 'number';
    }

    if (stream.match(/^(?:<=|>=|\/=|:=|=>|\*\*|<>|\?\?)/)) {
      return 'operator';
    }

    if (stream.match(/^[+\-*\/=<>|&]/)) {
      return 'operator';
    }

    if (stream.match(/^[()[\],.;:]/)) {
      return 'punctuation';
    }

    if (stream.match(/^[a-zA-Z][a-zA-Z0-9_]*/)) {
      const lower = stream.current().toLowerCase();
      if (LIBRARY_TOKENS.has(lower)) return 'namespace';
      if (CORE_KEYWORDS.has(lower)) return 'keyword';
      if (IEEE_TYPES.has(lower)) return 'typeName';
      return 'variableName';
    }

    stream.next();
    return null;
  },
});

const STATIC_COMPLETIONS: Completion[] = [
  { label: 'library ieee;', type: 'keyword', detail: 'Import IEEE library', apply: 'library ieee;\nuse ieee.std_logic_1164.all;\n' },
  { label: 'use ieee.std_logic_1164.all;', type: 'namespace', detail: '9-valued std_logic & gates' },
  { label: 'use ieee.numeric_std.all;', type: 'namespace', detail: 'unsigned/signed arithmetic' },
  { label: 'use std.textio.all;', type: 'namespace', detail: 'Text console read/write' },
  { label: 'std_logic', type: 'type', detail: '1-bit IEEE resolved logic' },
  { label: 'std_logic_vector', type: 'type', detail: 'Multi-bit logic bus', apply: 'std_logic_vector(3 downto 0)' },
  { label: 'unsigned', type: 'type', detail: 'Unsigned math vector', apply: 'unsigned(3 downto 0)' },
  { label: 'signed', type: 'type', detail: 'Signed 2s-complement vector', apply: 'signed(3 downto 0)' },
  { label: 'integer', type: 'type', detail: '32-bit signed integer' },
  { label: 'rising_edge', type: 'function', detail: 'Detect 0 -> 1 clock edge', apply: 'rising_edge(clk)' },
  { label: 'falling_edge', type: 'function', detail: 'Detect 1 -> 0 clock edge', apply: 'falling_edge(clk)' },
  { label: 'to_unsigned', type: 'function', detail: 'Convert integer to unsigned', apply: 'to_unsigned(val, width)' },
  { label: 'to_integer', type: 'function', detail: 'Convert unsigned/signed to integer', apply: 'to_integer(vec)' },
  { label: 'resize', type: 'function', detail: 'Resize unsigned/signed vector', apply: 'resize(vec, width)' },
  { label: 'entity', type: 'keyword', detail: 'Entity + Architecture template', apply: 'entity my_block is\n  port (\n    a : in  std_logic;\n    b : in  std_logic;\n    y : out std_logic\n  );\nend entity my_block;\n\narchitecture rtl of my_block is\nbegin\n  y <= a and b;\nend architecture rtl;\n' },
  { label: 'process', type: 'keyword', detail: 'Combinational process', apply: 'process (all)\nbegin\n  \nend process;' },
  { label: 'with ... select', type: 'keyword', detail: 'Multiplexer select statement', apply: 'with sel select\n  y <= d0 when "00",\n       d1 when "01",\n       d2 when "10",\n       d3 when others;' },
  { label: 'when ... else', type: 'keyword', detail: 'Conditional assignment', apply: "d0 when sel = '0' else d1;" },
  { label: 'case ... is', type: 'keyword', detail: 'Sequential case statement', apply: 'case sel is\n  when "00" =>\n    y <= d0;\n  when others =>\n    y <= d1;\nend case;' },
  { label: 'downto', type: 'keyword', detail: 'Descending bit range (MSB downto LSB)' },
  { label: 'others =>', type: 'keyword', detail: 'Default aggregate/case choice', apply: "(others => '0')" },
];

function stripCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/"(?:""|[^"])*"/g, '""');
}

function isInsideLineComment(docText: string, pos: number): boolean {
  const lineStart = docText.lastIndexOf('\n', pos - 1) + 1;
  const lineBefore = docText.slice(lineStart, pos);
  let inString = false;
  for (let i = 0; i < lineBefore.length; i++) {
    const ch = lineBefore[i];
    if (ch === '"') {
      if (inString && lineBefore[i + 1] === '"') {
        i++;
      } else {
        inString = !inString;
      }
    } else if (!inString && ch === '-' && lineBefore[i + 1] === '-') {
      return true;
    }
  }
  return false;
}

export function vhdlCompletions(context: CompletionContext) {
  const fullText = context.state.doc.toString();
  if (!context.explicit && isInsideLineComment(fullText, context.pos)) return null;

  const word = context.matchBefore(/[a-zA-Z_][a-zA-Z0-9_]*/);
  if (!word && !context.explicit) return null;

  const cleaned = stripCommentsAndStrings(fullText);
  const identMatches = new Set<string>();
  const addIdentList = (rawList: string) => {
    for (const part of rawList.split(',')) {
      const name = part.trim();
      if (/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) {
        const lower = name.toLowerCase();
        if (!CORE_KEYWORDS.has(lower) && !LIBRARY_TOKENS.has(lower) && !IEEE_TYPES.has(lower)) {
          identMatches.add(name);
        }
      }
    }
  };

  // Capture comma-separated port/generic declarations (e.g. "a, b, c : in std_logic")
  const declListRegex = /\b([a-zA-Z][a-zA-Z0-9_]*(?:\s*,\s*[a-zA-Z][a-zA-Z0-9_]*)*)\s*:\s*(?:in|out|inout|buffer|linkage|std_logic|std_ulogic|integer|natural|positive|unsigned|signed|bit|boolean|real|time|character|string)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = declListRegex.exec(cleaned)) !== null) {
    addIdentList(m[1]);
  }
  // Capture comma-separated signal/constant/variable declarations
  const objRegex = /\b(?:signal|constant|variable)\s+([a-zA-Z][a-zA-Z0-9_]*(?:\s*,\s*[a-zA-Z][a-zA-Z0-9_]*)*)\s*:/gi;
  while ((m = objRegex.exec(cleaned)) !== null) {
    addIdentList(m[1]);
  }
  // Capture entity/component names
  const unitRegex = /\b(?:entity|component)\s+([a-zA-Z][a-zA-Z0-9_]*)\s+is\b/gi;
  while ((m = unitRegex.exec(cleaned)) !== null) {
    identMatches.add(m[1]);
  }

  const dynamicOpts: Completion[] = [...identMatches].map((id) => ({
    label: id,
    type: 'variable',
    detail: 'Declared identifier',
  }));

  return {
    from: word ? word.from : context.pos,
    validFor: /^[a-zA-Z_][a-zA-Z0-9_]*$/,
    options: [...dynamicOpts, ...STATIC_COMPLETIONS],
  };
}

export function createVhdlLinter(
  getDiagnostics: () => Diagnostic[],
  onApplyFix: (fix: NonNullable<Diagnostic['fix']>) => void
) {
  return linter((view: EditorView): CmDiagnostic[] => {
    const diags = getDiagnostics();
    const docLen = view.state.doc.length;
    return diags.map((d) => {
      const rawOffset = Number.isFinite(d.span?.offset) ? d.span.offset : 0;
      const rawLen = Number.isFinite(d.span?.length) ? d.span.length : 1;
      const from = Math.max(0, Math.min(docLen, rawOffset));
      const to = Math.max(from, Math.min(docLen, rawOffset + Math.max(1, rawLen)));
      const cmDiag: CmDiagnostic = {
        from,
        to: from === to && docLen > from ? from + 1 : to,
        severity: d.severity,
        message: d.hint ? `${d.message}\nTip: ${d.hint}` : d.message,
        source: d.code,
      };
      if (d.fix) {
        const fix = d.fix;
        cmDiag.actions = [
          {
            name: fix.title,
            apply: () => onApplyFix(fix),
          },
        ];
      }
      return cmDiag;
    });
  });
}
