import React, { useState } from 'react';
import { CheckCircle2, Share2, Wrench } from 'lucide-react';
import { Diagnostic } from '../../compiler';
import { SimLogEntry } from '../../compiler/simulator';

interface ProblemsViewProps {
  fileName: string;
  diagnostics: Diagnostic[];
  simError: string | null;
  runtimeError: string | null;
  logs: SimLogEntry[];
  onSelectDiagnostic: (diagIndex: number, diag: Diagnostic) => void;
  onFixAndRecompile: (fix: NonNullable<Diagnostic['fix']>) => void;
  onShareLog: () => void;
  onOpenSchematic: () => void;
}

type ProblemFilter = 'all' | 'errors' | 'warnings';

export const ProblemsView: React.FC<ProblemsViewProps> = ({
  fileName,
  diagnostics,
  simError,
  runtimeError,
  logs,
  onSelectDiagnostic,
  onFixAndRecompile,
  onShareLog,
  onOpenSchematic,
}) => {
  const [filter, setFilter] = useState<ProblemFilter>('all');

  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');
  const runtimeMsg = simError || runtimeError;

  const indexed = diagnostics.map((diag, idx) => ({ diag, idx }));
  const visible = indexed.filter(({ diag }) => {
    if (filter === 'errors') return diag.severity === 'error';
    if (filter === 'warnings') return diag.severity === 'warning';
    return true;
  });

  const hasAny = diagnostics.length > 0 || Boolean(runtimeMsg);

  return (
    <div className="ed-screen">
      <div className="ed-subbar">
        <div className="ed-seg">
          <button
            type="button"
            className={`ed-seg-btn ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All ({diagnostics.length})
          </button>
          <button
            type="button"
            className={`ed-seg-btn ${filter === 'errors' ? 'active' : ''}`}
            onClick={() => setFilter('errors')}
          >
            Err ({errors.length + (runtimeMsg ? 1 : 0)})
          </button>
          <button
            type="button"
            className={`ed-seg-btn ${filter === 'warnings' ? 'active' : ''}`}
            onClick={() => setFilter('warnings')}
          >
            Warn ({warnings.length})
          </button>
        </div>
        {(hasAny || logs.length > 0) && (
          <button type="button" className="ed-btn" onClick={onShareLog} aria-label="Share compile log">
            <Share2 size={13} /> Log
          </button>
        )}
      </div>

      <div className="ed-scroll">
        {!hasAny ? (
          <div className="ed-empty">
            <CheckCircle2 size={28} color="var(--logic-1)" strokeWidth={1.6} />
            <div className="ed-empty-title">0 problems in {fileName}</div>
            <div className="ed-empty-sub">Build is clean and ready to inspect.</div>
            <button type="button" className="ed-btn ed-btn-accent" onClick={onOpenSchematic} style={{ marginTop: 6 }}>
              Open Schematic
            </button>
          </div>
        ) : (
          <div className="ed-list">
            {runtimeMsg && filter !== 'warnings' && (
              <div className="ed-prob-row err">
                <div className="ed-prob-loc mono">RUNTIME</div>
                <div className="ed-prob-body">
                  <div className="ed-prob-msg">{runtimeMsg}</div>
                </div>
              </div>
            )}

            {visible.map(({ diag, idx }) => {
              const isErr = diag.severity === 'error';
              return (
                <div
                  key={`${diag.code}_${diag.span.line}_${diag.span.col}_${idx}`}
                  className={`ed-prob-row ${isErr ? 'err' : 'warn'}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectDiagnostic(idx, diag)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectDiagnostic(idx, diag);
                    }
                  }}
                >
                  <div className="ed-prob-loc mono">
                    L{diag.span.line}:{diag.span.col}
                  </div>
                  <div className="ed-prob-body">
                    <div className="ed-prob-msg">{diag.message}</div>
                    {diag.hint && <div className="ed-prob-hint">{diag.hint}</div>}
                    <div className="ed-prob-meta">
                      <span className="mono">{diag.code}</span>
                      {diag.fix && (
                        <button
                          type="button"
                          className="ed-btn"
                          style={{ height: 26, fontSize: 11 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onFixAndRecompile(diag.fix!);
                          }}
                        >
                          <Wrench size={11} /> Fix & Recompile
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {logs.length > 0 && (
          <>
            <div className="ed-section-label" style={{ marginTop: 14 }}>
              Simulation Log ({logs.length})
            </div>
            <div className="ed-log-box mono">
              {logs.map((entry, idx) => (
                <div
                  key={idx}
                  className={`ed-log-line ${entry.severity}`}
                >
                  [{entry.timeStr}] {entry.severity.toUpperCase()}: {entry.message}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
