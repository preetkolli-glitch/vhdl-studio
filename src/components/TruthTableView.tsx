import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import { TruthTableResult, VhdlSimulator } from '../compiler/simulator';

interface TruthTableViewProps {
  truthTable: TruthTableResult;
  simulator: VhdlSimulator | null;
  simTick: number;
  entityName?: string;
  onApplyRowInputs: (inputs: Record<string, string>) => void;
}

function csvEscape(val: string): string {
  if (/[",\r\n]/.test(val)) return `"${val.replace(/"/g, '""')}"`;
  return val;
}

export const TruthTableView: React.FC<TruthTableViewProps> = ({
  truthTable,
  simulator,
  simTick,
  entityName,
  onApplyRowInputs,
}) => {
  // Memoize current input snapshot once per tick instead of querying per row * per column
  const currentInputs = useMemo(() => {
    const map: Record<string, string> = {};
    if (!simulator) return map;
    for (const h of truthTable.inputHeaders) {
      map[h.name] = simulator.getSignalString(h.name);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulator, simTick, truthTable.inputHeaders]);

  if (!truthTable.supported) {
    return (
      <div style={{ padding: 20, color: 'var(--ink-2)', fontSize: 12.5, lineHeight: 1.5, background: 'var(--oled-bg)', height: '100%' }}>
        <div style={{ fontWeight: 700, color: 'var(--ink-0)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: 11 }}>
          Truth Table Unavailable
        </div>
        {truthTable.reason}
      </div>
    );
  }

  const handleExportCsv = () => {
    const headers = [
      ...truthTable.inputHeaders.map((h) => h.name),
      ...truthTable.outputHeaders.map((h) => h.name),
    ];
    const lines = [
      headers.map(csvEscape).join(','),
      ...truthTable.rows.map((row) =>
        [
          ...truthTable.inputHeaders.map((h) => csvEscape(row.inputs[h.name] ?? '')),
          ...truthTable.outputHeaders.map((h) => csvEscape(row.outputs[h.name] ?? '')),
        ].join(',')
      ),
    ];
    const content = lines.join('\n');
    const filename = `${entityName || 'circuit'}_truth_table.csv`;
    if (window.vhdlAndroid?.saveFile) {
      window.vhdlAndroid.saveFile(filename, 'text/csv', content);
      return;
    }
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const outputColor = (raw: string): string | undefined => {
    const ov = raw.toUpperCase();
    if (ov.includes('X') || ov.includes('W')) return 'var(--logic-x)';
    if (ov.includes('U')) return 'var(--logic-u)';
    if (ov.length > 0 && [...ov].every((c) => c === 'Z')) return 'var(--logic-z)';
    if (ov === '1' || ov === 'H' || ov === 'TRUE') return 'var(--logic-1)';
    return undefined;
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--oled-bg)' }}>
      <div
        style={{
          padding: '5px 10px',
          background: 'var(--chassis-1)',
          borderBottom: '1px solid var(--seam)',
          fontSize: 10.5,
          fontFamily: 'var(--font-mono)',
          color: 'var(--ink-2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <span>TAP ROW TO DRIVE INPUTS</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span className="mono" style={{ whiteSpace: 'nowrap' }}>{truthTable.rows.length} ROWS</span>
          <button
            className="btn btn-xs"
            onClick={handleExportCsv}
            title="Export truth table as CSV"
          >
            <Download size={10} /> CSV
          </button>
        </div>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <table className="tt-table">
          <thead>
            <tr>
              {truthTable.inputHeaders.map((h) => (
                <th key={`in_${h.name}`} style={{ color: 'var(--syntax-kw)' }}>
                  {h.name} {h.width > 1 ? `(${h.width}b)` : ''}
                </th>
              ))}
              <th style={{ width: 2, padding: 0, background: 'var(--seam-hi)' }} />
              {truthTable.outputHeaders.map((h) => (
                <th key={`out_${h.name}`} style={{ color: 'var(--logic-1)' }}>
                  {h.name} {h.width > 1 ? `(${h.width}b)` : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {truthTable.rows.map((row, idx) => {
              const isCurrent =
                simulator !== null &&
                truthTable.inputHeaders.every((h) => currentInputs[h.name] === row.inputs[h.name]);
              return (
                <tr
                  key={idx}
                  tabIndex={0}
                  aria-current={isCurrent ? 'true' : undefined}
                  className={isCurrent ? 'active-row' : ''}
                  onClick={() => onApplyRowInputs(row.inputs)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onApplyRowInputs(row.inputs);
                    }
                  }}
                >
                  {truthTable.inputHeaders.map((h) => (
                    <td key={h.name}>{row.inputs[h.name]}</td>
                  ))}
                  <td style={{ width: 2, padding: 0, background: 'var(--seam)' }} />
                  {truthTable.outputHeaders.map((h) => (
                    <td
                      key={h.name}
                      style={{
                        color: outputColor(row.outputs[h.name] ?? ''),
                      }}
                    >
                      {row.outputs[h.name]}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
