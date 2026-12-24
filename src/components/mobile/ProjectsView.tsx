import React, { useState } from 'react';
import { FolderOpen, Plus, Search, X } from 'lucide-react';
import { VHDL_EXAMPLES } from '../../examples/presets';
import { GuidancePanel } from '../GuidancePanel';
import { MobileTabInfo } from '../MobileApp';

interface ProjectsViewProps {
  tabs: MobileTabInfo[];
  activeTab: MobileTabInfo;
  isOnline: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onOpenFile: () => void;
  onSelectExample: (exId: string) => void;
  onInsertSnippet: (code: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  tabs,
  activeTab,
  isOnline,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onOpenFile,
  onSelectExample,
  onInsertSnippet,
}) => {
  const [section, setSection] = useState<'workspace' | 'guide'>('workspace');
  const [query, setQuery] = useState('');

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
          <button type="button" className="ed-btn" onClick={onOpenFile}>
            <FolderOpen size={13} /> Open
          </button>
          <button type="button" className="ed-btn ed-btn-accent" onClick={onNewTab}>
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
          <div className="ed-section-label">Open Circuits ({tabs.length})</div>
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
                      ) : (
                        <span className="ed-dot ok" />
                      )}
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
              return (
                <div key={cat}>
                  <div className="ed-cat-label">{cat}</div>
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
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
