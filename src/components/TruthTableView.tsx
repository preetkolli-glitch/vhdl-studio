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
      <div style={{ padding: 20, color: '#9d9d9d', fontSize: 12.5, lineHeight: 1.5 }}>
        <div style={{ fontWeight: 600, color: '#d4d4d4', marginBottom: 6 }}>
          Truth Table Not Available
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
    if (ov.includes('X') || ov.includes('W')) return '#f48771';
    if (ov.includes('U')) return '#dcdcaa';
    if (ov.length > 0 && [...ov].every((c) => c === 'Z')) return '#c586c0';
    if (ov === '1' || ov === 'H' || ov === 'TRUE') return '#89d185';
    return undefined;
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: '#1e1e1e' }}>
      <div
        style={{
          padding: '5px 10px',
          background: '#252526',
          borderBottom: '1px solid #333333',
          fontSize: 11,
          color: '#9d9d9d',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <span>Tap any row to apply inputs.</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span className="mono" style={{ whiteSpace: 'nowrap' }}>{truthTable.rows.length} rows</span>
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
                <th key={`in_${h.name}`} style={{ color: '#9cdcfe' }}>
                  {h.name} {h.width > 1 ? `(${h.width}b)` : ''}
                </th>
              ))}
              <th style={{ width: 2, padding: 0, background: '#3c3c3c' }} />
              {truthTable.outputHeaders.map((h) => (
                <th key={`out_${h.name}`} style={{ color: '#4ec9b0' }}>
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
                  <td style={{ width: 2, padding: 0, background: '#2b2b2b' }} />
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
