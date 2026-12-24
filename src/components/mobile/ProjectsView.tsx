import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Download, FolderOpen, Plus, Save, Search, Trash2, X } from 'lucide-react';
import { VHDL_EXAMPLES } from '../../examples/presets';
import { GuidancePanel } from '../GuidancePanel';
import { MobileTabInfo, SavedVhdlFile } from '../MobileApp';

interface ProjectsViewProps {
  tabs: MobileTabInfo[];
  activeTab: MobileTabInfo;
  savedFiles: SavedVhdlFile[];
  isOnline: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onOpenFile: () => void;
  onExportFile: () => void;
  onSaveCurrent: () => void;
  onLoadSavedFile: (fileId: string) => void;
  onDeleteSavedFile: (fileId: string) => void;
  onSelectExample: (exId: string) => void;
  onInsertSnippet: (code: string) => void;
}

function formatSavedTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  tabs,
  activeTab,
  savedFiles,
  isOnline,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onOpenFile,
  onExportFile,
  onSaveCurrent,
  onLoadSavedFile,
  onDeleteSavedFile,
  onSelectExample,
  onInsertSnippet,
}) => {
  const [section, setSection] = useState<'workspace' | 'guide'>('workspace');
  const [query, setQuery] = useState('');
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});

  const norm = query.trim().toLowerCase();
  const filteredExamples = norm
    ? VHDL_EXAMPLES.filter(
        (ex) =>
          ex.title.toLowerCase().includes(norm) ||
          ex.category.toLowerCase().includes(norm) ||
          ex.description.toLowerCase().includes(norm)
      )
    : VHDL_EXAMPLES;

  const categories: Array<'Gates' | 'Combinational' | 'Arithmetic' | 'Sequential' | 'Testbench'> = [
    'Gates',
    'Combinational',
    'Arithmetic',
    'Sequential',
    'Testbench',
  ];

  return (
    <div className="ed-screen">
      <div className="ed-subbar">
        <div className="ed-seg">
          <button
            type="button"
            className={`ed-seg-btn ${section === 'workspace' ? 'active' : ''}`}
            onClick={() => setSection('workspace')}
          >
            Files
          </button>
          <button
            type="button"
            className={`ed-seg-btn ${section === 'guide' ? 'active' : ''}`}
            onClick={() => setSection('guide')}
          >
            Reference
          </button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="ed-btn" onClick={onNewTab}>
            <Plus size={13} /> New
          </button>
        </div>
      </div>

      {section === 'guide' ? (
        <div className="ed-scroll">
          <GuidancePanel
            guidance={activeTab.compileResult.guidance}
            isOnline={isOnline}
            onInsertSnippet={onInsertSnippet}
          />
        </div>
      ) : (
        <div className="ed-scroll">
          <div className="ed-saved-toolbar">
            <button type="button" className="ed-btn" onClick={onSaveCurrent}>
              <Save size={12} /> Save Current
            </button>
            <button type="button" className="ed-btn" onClick={onOpenFile}>
              <FolderOpen size={12} /> Import .vhd
            </button>
            <button type="button" className="ed-btn" onClick={onExportFile}>
              <Download size={12} /> Export .vhd
            </button>
          </div>

          <div className="ed-section-label">Saved VHDL Files ({savedFiles.length})</div>
          {savedFiles.length === 0 ? (
            <div className="ed-empty-hint-line">
              Tap Save Current to store {activeTab.name} on-device for 1-tap reload.
            </div>
          ) : (
            <div className="ed-list">
              {savedFiles.map((file) => {
                const lines = file.code.split('\n').length;
                return (
                  <div
                    key={file.id}
                    className="ed-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => onLoadSavedFile(file.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onLoadSavedFile(file.id);
                      }
                    }}
                  >
                    <div className="ed-row-main">
                      <div className="ed-row-title mono">{file.name}</div>
                      <div className="ed-row-sub mono">
                        {lines} lines{file.updatedAt ? ` · ${formatSavedTime(file.updatedAt)}` : ''}
                      </div>
                    </div>
                    <div className="ed-row-actions">
                      <button
                        type="button"
                        className="ed-btn"
                        style={{ height: 26, fontSize: 10 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onLoadSavedFile(file.id);
                        }}
                      >
                        Load
                      </button>
                      <button
                        type="button"
                        className="ed-icon-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`Delete saved file "${file.name}"?`)) {
                            onDeleteSavedFile(file.id);
                          }
                        }}
                        aria-label={`Delete ${file.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="ed-section-label" style={{ marginTop: 14 }}>Open Circuits ({tabs.length})</div>
          <div className="ed-list">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab.id;
              const isDirty = tab.code !== tab.savedCode;
              const errCount = tab.compileResult.errorCount;
              return (
                <div
                  key={tab.id}
                  className={`ed-row ${isActive ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectTab(tab.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectTab(tab.id);
                    }
                  }}
                >
                  <div className="ed-row-main">
                    <div className="ed-row-title mono">
                      {errCount > 0 ? (
                        <span className="ed-dot err" />
                      ) : isDirty ? (
                        <span className="ed-dot warn" />
                      ) : null}
                      <span>{tab.name}</span>
                    </div>
                    <div className="ed-row-sub">
                      {errCount > 0
                        ? `${errCount} error${errCount > 1 ? 's' : ''}`
                        : tab.compileResult.guidance.detectedStyle}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ed-icon-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                    aria-label={`Close ${tab.name}`}
                  >
                    <X size={15} />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="ed-section-label" style={{ marginTop: 14 }}>
            Templates & Lab Examples
          </div>
          <div className="ed-search-wrap">
            <Search size={13} color="var(--ink-2)" />
            <input
              type="text"
              className="ed-search-input"
              placeholder="Filter examples (adder, mux, counter...)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="ed-clear-btn"
                onClick={() => setQuery('')}
                aria-label="Clear filter"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {filteredExamples.length === 0 ? (
            <div className="ed-empty">
              <div className="ed-empty-title">No matching examples</div>
              <div className="ed-empty-sub">Try searching for gate, mux, decoder, or adder.</div>
            </div>
          ) : (
            categories.map((cat) => {
              const items = filteredExamples.filter((e) => e.category === cat);
              if (items.length === 0) return null;
              const isCatOpen = Boolean(norm) || Boolean(openCategories[cat]);
              return (
                <div key={cat}>
                  <button
                    type="button"
                    className="ed-cat-label"
                    aria-expanded={isCatOpen}
                    onClick={() =>
                      setOpenCategories((prev) => ({ ...prev, [cat]: !prev[cat] }))
                    }
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {isCatOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <span>{cat}</span>
                    </span>
                    <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-2)' }}>{items.length}</span>
                  </button>
                  {isCatOpen && (
                    <div className="ed-list">
                      {items.map((ex) => (
                        <button
                          key={ex.id}
                          type="button"
                          className={`ed-row ${activeTab.activeExampleId === ex.id ? 'active' : ''}`}
                          onClick={() => onSelectExample(ex.id)}
                        >
                          <div className="ed-row-main">
                            <div className="ed-row-title">{ex.title}</div>
                            <div className="ed-row-sub">{ex.description}</div>
                          </div>
                          <span className="ed-meta-tag">{ex.difficulty === 'Beginner' ? 'Basic' : 'Interm.'}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
