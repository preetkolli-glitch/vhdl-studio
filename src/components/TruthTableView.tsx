import React from 'react';
import { TruthTableResult, VhdlSimulator } from '../compiler/simulator';

interface TruthTableViewProps {
  truthTable: TruthTableResult;
  simulator: VhdlSimulator | null;
  simTick: number;
  onApplyRowInputs: (inputs: Record<string, string>) => void;
}

export const TruthTableView: React.FC<TruthTableViewProps> = ({
  truthTable,
  simulator,
  simTick,
  onApplyRowInputs,
}) => {
  void simTick;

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

  return (
    <div style={{ height: '100%', overflow: 'auto', background: '#1e1e1e' }}>
      <div
        style={{
          padding: '6px 12px',
          background: '#252526',
          borderBottom: '1px solid #333333',
          fontSize: 11,
          color: '#9d9d9d',
          display: 'flex',
          justifyContent: 'space-between',
        }}
      >
        <span>Click any row to apply those inputs to the gate diagram.</span>
        <span className="mono">{truthTable.rows.length} rows</span>
      </div>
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
              truthTable.inputHeaders.every(
                (h) => simulator.getSignalString(h.name) === row.inputs[h.name]
              );
            return (
              <tr
                key={idx}
                className={isCurrent ? 'active-row' : ''}
                onClick={() => onApplyRowInputs(row.inputs)}
              >
                {truthTable.inputHeaders.map((h) => (
                  <td key={h.name}>{row.inputs[h.name]}</td>
                ))}
                <td style={{ width: 2, padding: 0, background: '#2b2b2b' }} />
                {truthTable.outputHeaders.map((h) => (
                  <td
                    key={h.name}
                    style={{
                      color: (() => {
                        const ov = (row.outputs[h.name] ?? '').toUpperCase();
                        if (ov.includes('X') || ov.includes('W')) return '#f48771';
                        if (ov.includes('U')) return '#dcdcaa';
                        if (ov === 'Z') return '#c586c0';
                        if (ov === '1' || ov === 'H' || ov === 'TRUE') return '#89d185';
                        return undefined;
                      })(),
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
  );
};
