import React from 'react';
import { BookOpen, CheckCircle2, Circle, ExternalLink, PlusCircle } from 'lucide-react';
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
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 16, background: 'var(--chassis-1)' }}>
      <div
        style={{
          paddingBottom: 10,
          borderBottom: '1px solid var(--seam)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
          <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-1)' }}>
            HDL Reference Manual
          </span>
          <span className="pill">{guidance.detectedStyle}</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-1)', lineHeight: 1.45 }}>
          {guidance.stageSummary}
        </div>
      </div>

      <div>
        <div className="mono" style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.09em', color: 'var(--ink-2)', marginBottom: 6 }}>
          01 / Design Checklist
        </div>
        <div style={{ borderTop: '1px solid var(--seam)' }}>
          {guidance.checklist.map((item) => (
            <div
              key={item.id}
              style={{
                padding: '7px 2px',
                borderBottom: '1px solid var(--seam)',
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              {item.done ? (
                <CheckCircle2 size={14} color="var(--logic-1)" style={{ marginTop: 1, flexShrink: 0 }} />
              ) : (
                <Circle size={14} color="var(--ink-2)" style={{ marginTop: 1, flexShrink: 0 }} />
              )}
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-0)' }}>
                  {item.label}
                </div>
                {!item.done && (
                  <div style={{ fontSize: 11, color: 'var(--ink-2)', marginTop: 2 }}>{item.tip}</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mono" style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.09em', color: 'var(--ink-2)', marginBottom: 6 }}>
          02 / Active Notes
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {guidance.contextualTips.map((tip, i) => (
            <div key={i} style={{ paddingBottom: 8, borderBottom: '1px solid var(--seam)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink-0)', marginBottom: 3 }}>
                {tip.title}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-1)', lineHeight: 1.4 }}>{tip.body}</div>
              {tip.code && <pre className="code-card" style={{ marginTop: 6 }}>{tip.code}</pre>}
            </div>
          ))}
        </div>
      </div>

      <div>
        <div className="mono" style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.09em', color: 'var(--ink-2)', marginBottom: 6 }}>
          03 / Quick Snippets
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 6 }}>
          {VHDL_SNIPPETS.map((sn) => (
            <button
              key={sn.id}
              className="btn"
              onClick={() => onInsertSnippet(sn.code)}
              style={{
                height: 'auto',
                flexDirection: 'column',
                alignItems: 'flex-start',
                textAlign: 'left',
                padding: '7px 9px',
                textTransform: 'none',
                letterSpacing: 'normal',
                whiteSpace: 'normal',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 700, color: 'var(--syntax-kw)' }}>
                <PlusCircle size={12} /> {sn.title}
              </span>
              <span style={{ fontSize: 10.5, color: 'var(--ink-2)', fontWeight: 400 }}>{sn.desc}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mono" style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.09em', color: 'var(--ink-2)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
          <BookOpen size={12} color="var(--syntax-lib)" /> 04 / Built-In Libraries
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {BUILTIN_LIBS.map((lib) => (
            <div key={lib.pkg} style={{ paddingBottom: 8, borderBottom: '1px solid var(--seam)' }}>
              <div className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--syntax-lib)' }}>
                {lib.pkg}
              </div>
              <div style={{ fontSize: 11, color: 'var(--ink-1)', margin: '3px 0 5px' }}>{lib.desc}</div>
              <pre className="code-card">{lib.example}</pre>
            </div>
          ))}
        </div>
      </div>

      <div style={{ paddingTop: 4, fontSize: 11.5, color: 'var(--ink-2)' }}>
        <span className="mono" style={{ fontSize: 10, marginRight: 10, textTransform: 'uppercase' }}>
          External ({isOnline ? 'Online' : 'Offline'}):
        </span>
        {isOnline ? (
          <>
            <a
              href="https://nandland.com/learn-vhdl/"
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--ink-0)', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'underline', marginRight: 12, fontWeight: 600 }}
            >
              Nandland <ExternalLink size={11} />
            </a>
            <a
              href="https://ghdl.github.io/ghdl/"
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--ink-0)', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'underline', fontWeight: 600 }}
            >
              GHDL Docs <ExternalLink size={11} />
            </a>
          </>
        ) : (
          <span>Unavailable offline</span>
        )}
      </div>
    </div>
  );
};
