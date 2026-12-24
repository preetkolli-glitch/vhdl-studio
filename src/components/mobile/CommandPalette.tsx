import React, { useState } from 'react';
import { Search, X } from 'lucide-react';

export interface CommandItem {
  id: string;
  label: string;
  detail?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: CommandItem[];
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, commands, onClose }) => {
  const [query, setQuery] = useState('');

  if (!open) return null;

  const norm = query.trim().toLowerCase();
  const filtered = norm
    ? commands.filter(
        (c) =>
          c.label.toLowerCase().includes(norm) ||
          (c.detail ?? '').toLowerCase().includes(norm)
      )
    : commands;

  return (
    <div className="ed-backdrop" onClick={onClose}>
      <div className="ed-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="ed-palette-head">
          <Search size={14} color="var(--ink-2)" />
          <input
            autoFocus
            type="text"
            className="ed-palette-input"
            placeholder="Run command..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="ed-icon-btn" onClick={onClose} aria-label="Close commands">
            <X size={16} />
          </button>
        </div>
        <div className="ed-sheet-scroll">
          {filtered.length === 0 ? (
            <div className="ed-empty" style={{ padding: 24 }}>
              <div className="ed-empty-sub">No matching commands.</div>
            </div>
          ) : (
            filtered.map((cmd) => (
              <button
                key={cmd.id}
                type="button"
                className="ed-cmd-row"
                onClick={() => {
                  setQuery('');
                  onClose();
                  cmd.run();
                }}
              >
                <span>{cmd.label}</span>
                {cmd.detail && <span className="ed-meta-tag mono">{cmd.detail}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
