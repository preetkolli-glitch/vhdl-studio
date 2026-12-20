import React from 'react';
import { BookOpen, CheckCircle2, Circle, ExternalLink, Lightbulb, PlusCircle } from 'lucide-react';
import { CodingGuidance } from '../compiler';
import { VHDL_SNIPPETS } from '../examples/presets';

interface GuidancePanelProps {
  guidance: CodingGuidance;
  isOnline: boolean;
  onInsertSnippet: (code: string) => void;
}

const BUILTIN_LIBS = [
  {
    pkg: 'ieee.std_logic_1164.all',
    desc: '9-value std_logic / std_logic_vector, logic gates, rising_edge(), falling_edge(), to_bit().',
    example: "library ieee;\nuse ieee.std_logic_1164.all;",
  },
  {
    pkg: 'ieee.numeric_std.all',
    desc: 'Official IEEE unsigned / signed vector types, +, -, *, resize(), to_integer(), to_unsigned().',
    example: "use ieee.numeric_std.all;\n-- sum <= std_logic_vector(unsigned(a) + unsigned(b));",
  },
  {
    pkg: 'std.standard (auto-loaded)',
    desc: 'Built-in bit, bit_vector, boolean, integer, natural, positive, real, time (ns, ps, us), string.',
    example: "signal count : integer range 0 to 15 := 0;",
  },
  {
    pkg: 'std.textio.all',
    desc: 'Console formatting for testbenches: line, write(l, val), writeline(output, l).',
    example: "use std.textio.all;\n-- write(l, string'(\"Done\")); writeline(output, l);",
  },
  {
    pkg: 'ieee.std_logic_unsigned / signed',
    desc: 'Legacy vector math allowing direct + / - / < on std_logic_vector and conv_integer().',
    example: "use ieee.std_logic_unsigned.all;",
  },
  {
    pkg: 'ieee.math_real.all',
    desc: 'Real math constants and functions such as MATH_PI, sqrt(), sin(), cos(), log2(), ceil(), floor().',
    example: "use ieee.math_real.all;\n-- constant pi : real := MATH_PI;",
  },
];

export const GuidancePanel: React.FC<GuidancePanelProps> = ({
  guidance,
  isOnline,
  onInsertSnippet,
}) => {
  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 14, background: '#1e1e1e' }}>
      <div
        style={{
          padding: 10,
          borderRadius: 4,
          background: '#252526',
          border: '1px solid #3c3c3c',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: '#9cdcfe' }}>
            VHDL Coding Coach
          </span>
          <span className="pill">{guidance.detectedStyle}</span>
        </div>
        <div style={{ fontSize: 12, color: '#cccccc', lineHeight: 1.45 }}>
          {guidance.stageSummary}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#858585', marginBottom: 6 }}>
          Circuit Checklist
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {guidance.checklist.map((item) => (
            <div
              key={item.id}
              style={{
                padding: '7px 9px',
                borderRadius: 4,
                background: '#252526',
                border: '1px solid #333333',
                display: 'flex',
                alignItems: 'flex-start',
                gap: 7,
              }}
            >
              {item.done ? (
                <CheckCircle2 size={14} color="#89d185" style={{ marginTop: 1, flexShrink: 0 }} />
              ) : (
                <Circle size={14} color="#858585" style={{ marginTop: 1, flexShrink: 0 }} />
              )}
              <div>
                <div style={{ fontSize: 12, fontWeight: 500, color: '#d4d4d4' }}>
                  {item.label}
                </div>
                {!item.done && (
                  <div style={{ fontSize: 11, color: '#9d9d9d', marginTop: 2 }}>{item.tip}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#858585', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
          <Lightbulb size={12} color="#dcdcaa" /> Tips for Current Code
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {guidance.contextualTips.map((tip, i) => (
            <div
              key={i}
              style={{
                padding: 9,
                borderRadius: 4,
                background: '#252526',
                border: '1px solid #333333',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 600, color: '#dcdcaa', marginBottom: 3 }}>
                {tip.title}
              </div>
              <div style={{ fontSize: 11.5, color: '#cccccc', lineHeight: 1.4 }}>{tip.body}</div>
              {tip.code && <pre className="code-card" style={{ marginTop: 6 }}>{tip.code}</pre>}
            </div>
          ))}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#858585', marginBottom: 6 }}>
          Insert Snippets at Cursor
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))', gap: 6 }}>
          {VHDL_SNIPPETS.map((sn) => (
            <button
              key={sn.id}
              className="btn"
              onClick={() => onInsertSnippet(sn.code)}
              style={{
                flexDirection: 'column',
                alignItems: 'flex-start',
                textAlign: 'left',
                padding: '7px 9px',
                background: '#252526',
                borderColor: '#3c3c3c',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#9cdcfe' }}>
                <PlusCircle size={12} /> {sn.title}
              </span>
              <span style={{ fontSize: 10.5, color: '#858585', fontWeight: 400 }}>{sn.desc}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#858585', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
          <BookOpen size={12} color="#4ec9b0" /> Built-In IEEE & Standard Libraries
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {BUILTIN_LIBS.map((lib) => (
            <div key={lib.pkg} style={{ padding: 9, borderRadius: 4, background: '#252526', border: '1px solid #333333' }}>
              <div className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: '#4ec9b0' }}>
                {lib.pkg}
              </div>
              <div style={{ fontSize: 11, color: '#cccccc', margin: '3px 0 5px' }}>{lib.desc}</div>
              <pre className="code-card">{lib.example}</pre>
            </div>
          ))}
        </div>
      </div>

      <div style={{ padding: 9, borderRadius: 4, background: '#252526', border: '1px solid #333333', fontSize: 11.5 }}>
        <span style={{ color: '#9d9d9d', marginRight: 10 }}>
          Online Docs ({isOnline ? 'Connected' : 'Offline'}):
        </span>
        {isOnline ? (
          <>
            <a
              href="https://nandland.com/learn-vhdl/"
              target="_blank"
              rel="noreferrer"
              style={{ color: '#569cd6', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', marginRight: 12 }}
            >
              Nandland <ExternalLink size={11} />
            </a>
            <a
              href="https://ghdl.github.io/ghdl/"
              target="_blank"
              rel="noreferrer"
              style={{ color: '#569cd6', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none' }}
            >
              GHDL Docs <ExternalLink size={11} />
            </a>
          </>
        ) : (
          <span style={{ color: '#6e7681' }} title="Reconnect to the internet to open external documentation">
            Nandland · GHDL Docs (unavailable offline)
          </span>
        )}
      </div>
    </div>
  );
};
