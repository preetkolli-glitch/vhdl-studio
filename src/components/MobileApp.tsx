import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Code2,
  Cpu,
  Download,
  FilePlus2,
  FolderOpen,
  Layers,
  Menu,
  MoreVertical,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Share2,
  Sun,
  Table2,
  Undo2,
  WrapText,
  Wrench,
  X,
} from 'lucide-react';
import { CompileResult, Diagnostic, VhdlSimulator } from '../compiler';
import { SchematicGraph } from '../compiler/schematic';
import { VHDL_EXAMPLES } from '../examples/presets';
import { androidHaptic, isAndroidApp } from '../types/android';
import { CodeEditor, CodeEditorHandle } from './CodeEditor';
import { ErrorBoundary } from './ErrorBoundary';
import { GuidancePanel } from './GuidancePanel';
import { HardwareLabBar } from './HardwareLabBar';
import { SchematicView } from './SchematicView';
import { TruthTableView } from './TruthTableView';
import { WaveformView } from './WaveformView';

type MobileScreen = 'code' | 'result' | 'errors';
type ResultTab = 'schematic' | 'waveform' | 'truth';
type DrawerTab = 'examples' | 'guide';

export interface MobileTabInfo {
  id: string;
  name: string;
  code: string;
  savedCode: string;
  activeExampleId: string;
  selectedEntity?: string;
  compileResult: CompileResult;
  explicitCompiled: boolean;
}

interface MobileAppProps {
  tabs: MobileTabInfo[];
  activeTab: MobileTabInfo;
  liveSchematic: SchematicGraph;
  simulator: VhdlSimulator | null;
  simError: string | null;
  simTick: number;
  gateLevel: boolean;
  autoClockPort: string | null;
  isOnline: boolean;
  toast: string | null;
  onToggleGateLevel: () => void;
  onToggleAutoClock: (portName: string) => void;
  onSetInput: (portName: string, value: string) => void;
  onToggleInput: (portName: string) => void;
  onPulseClock: (portName: string) => void;
  onResetSim: () => void;
  onRunTestbench: (ns: number) => void;
  onApplyTruthRow: (inputs: Record<string, string>) => void;
  onCodeChange: (next: string) => void;
  onCompileNow: () => { errorCount: number; simError: string | null; isTestbench: boolean };
  onApplyFix: (fix: NonNullable<Diagnostic['fix']>) => void;
  onNewTab: () => void;
  onSwitchTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onSelectExample: (exId: string) => void;
  onResetBlank: () => void;
  onOpenFile: () => void;
  onSaveFile: () => void;
  onShareCode: () => void;
  onSetSelectedEntity: (entity: string) => void;
}

const SYMBOL_KEYS: { label: string; insert: string; back?: number; aria?: string }[] = [
  { label: '<=', insert: ' <= ' },
  { label: ':=', insert: ' := ' },
  { label: '=>', insert: ' => ' },
  { label: "'0'", insert: "'0'" },
  { label: "'1'", insert: "'1'" },
  { label: "'", insert: "''", back: 1, aria: 'Single quotes' },
  { label: '"', insert: '""', back: 1, aria: 'Double quotes' },
  { label: ';', insert: ';' },
  { label: '(', insert: '()', back: 1, aria: 'Parentheses' },
  { label: ')', insert: ')' },
  { label: ':', insert: ' : ' },
  { label: '--', insert: '-- ' },
  { label: 'Tab', insert: '  ', aria: 'Indent' },
];

export const MobileApp: React.FC<MobileAppProps> = ({
  tabs,
  activeTab,
  liveSchematic,
  simulator,
  simError,
  simTick,
  gateLevel,
  autoClockPort,
  isOnline,
  toast,
  onToggleGateLevel,
  onToggleAutoClock,
  onSetInput,
  onToggleInput,
  onPulseClock,
  onResetSim,
  onRunTestbench,
  onApplyTruthRow,
  onCodeChange,
  onCompileNow,
  onApplyFix,
  onNewTab,
  onSwitchTab,
  onCloseTab,
  onSelectExample,
  onResetBlank,
  onOpenFile,
  onSaveFile,
  onShareCode,
  onSetSelectedEntity,
}) => {
  // Phone-first UX: show ONLY code while typing; compile jumps to Schematic (clean) or Errors (with line numbers)
  const [screen, setScreen] = useState<MobileScreen>('code');
  const [resultTab, setResultTab] = useState<ResultTab>('schematic');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('examples');
  const [tabsSheetOpen, setTabsSheetOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [consoleSheetOpen, setConsoleSheetOpen] = useState(false);
  const [fontSize, setFontSize] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('vhdl_mobile_font_size'));
      return Number.isFinite(saved) && saved >= 11 && saved <= 22 ? saved : 14;
    } catch {
      return 14;
    }
  });
  const [lineWrap, setLineWrap] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vhdl_mobile_line_wrap') === '1';
    } catch {
      return false;
    }
  });
  const [keepScreenOn, setKeepScreenOn] = useState(false);
  const [viewportH, setViewportH] = useState<number | null>(null);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Track visualViewport so the symbol bar and Compile FAB stay cleanly above the Android soft keyboard
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setViewportH(Math.round(vv.height));
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, []);

  // Close overflow menu on outside tap
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menuOpen]);

  // Android hardware back button handling: close sheets/drawers -> return to code -> let OS exit
  useEffect(() => {
    window.__vhdlHandleBack = () => {
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (consoleSheetOpen) {
        setConsoleSheetOpen(false);
        return true;
      }
      if (tabsSheetOpen) {
        setTabsSheetOpen(false);
        return true;
      }
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      if (screen !== 'code') {
        setScreen('code');
        return true;
      }
      return false;
    };
    return () => {
      delete window.__vhdlHandleBack;
    };
  }, [menuOpen, consoleSheetOpen, tabsSheetOpen, drawerOpen, screen]);

  const updateFontSize = (next: number) => {
    const clamped = Math.max(11, Math.min(22, next));
    setFontSize(clamped);
    try {
      localStorage.setItem('vhdl_mobile_font_size', String(clamped));
    } catch {
      // ignore
    }
  };

  const toggleWrap = () => {
    setLineWrap((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('vhdl_mobile_line_wrap', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleKeepScreenOn = () => {
    const next = !keepScreenOn;
    setKeepScreenOn(next);
    window.vhdlAndroid?.setKeepScreenOn?.(next);
  };

  const handleCompilePress = () => {
    const { errorCount, simError: nextSimError, isTestbench } = onCompileNow();
    if (errorCount > 0 || nextSimError) {
      androidHaptic('error');
      setScreen('errors');
    } else {
      androidHaptic('medium');
      setResultTab(isTestbench ? 'waveform' : 'schematic');
      setScreen('result');
    }
  };

  const handleJumpToLine = (line: number, col = 1) => {
    androidHaptic('light');
    setScreen('code');
    window.setTimeout(() => {
      editorRef.current?.focusLine(line, col);
    }, 60);
  };

  const handleApplyFixAndCheck = (fix: NonNullable<Diagnostic['fix']>) => {
    androidHaptic('light');
    onApplyFix(fix);
  };

  const handleSymbolTap = (e: React.PointerEvent, insert: string, back = 0) => {
    // Prevent losing editor focus/selection when tapping the accessory bar
    e.preventDefault();
    androidHaptic('light');
    editorRef.current?.insertText(insert, back);
  };

  const diagnostics = activeTab.compileResult.diagnostics;
  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');
  const logs = simulator?.logs ?? [];
  const hasSimError = Boolean(simError || simulator?.runtimeError);
  const categories: Array<'Gates' | 'Combinational' | 'Arithmetic' | 'Sequential' | 'Testbench'> = [
    'Gates',
    'Combinational',
    'Arithmetic',
    'Sequential',
    'Testbench',
  ];

  const isDirty = activeTab.code !== activeTab.savedCode;

  return (
    <div
      className="mobile-shell"
      style={viewportH ? { height: `${viewportH}px` } : undefined}
    >
      {/* 1. CODE MODE — clean full-screen editor only while typing */}
      {screen === 'code' && (
        <>
          <header className="m-topbar">
            <button
              type="button"
              className="m-icon-btn"
              onClick={() => {
                androidHaptic('light');
                setDrawerTab('examples');
                setDrawerOpen(true);
              }}
              aria-label="Open examples and guide menu"
            >
              <Menu size={20} />
            </button>

            <button
              type="button"
              className="m-tab-pill"
              onClick={() => {
                androidHaptic('light');
                setTabsSheetOpen(true);
              }}
              aria-label="Switch open circuit tabs"
            >
              {errors.length > 0 && activeTab.explicitCompiled ? (
                <span className="tab-dot err" />
              ) : isDirty ? (
                <span className="tab-dot" />
              ) : null}
              <span className="m-tab-pill-name">{activeTab.name}</span>
              <span className="m-tab-count">{tabs.length}</span>
            </button>

            <button
              type="button"
              className="m-icon-btn"
              onClick={() => {
                androidHaptic('light');
                onNewTab();
              }}
              aria-label="New independent circuit tab"
              title="New tab"
            >
              <Plus size={20} />
            </button>

            <div ref={menuRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="m-icon-btn"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More options"
                aria-expanded={menuOpen}
              >
                <MoreVertical size={19} />
              </button>
              {menuOpen && (
                <div className="dropdown-menu m-menu">
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenFile();
                    }}
                  >
                    <FolderOpen size={15} /> Open .vhd...
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onSaveFile();
                    }}
                  >
                    <Download size={15} /> Save .vhd...
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onShareCode();
                    }}
                  >
                    <Share2 size={15} /> Share Code
                  </button>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onResetBlank();
                    }}
                  >
                    <FilePlus2 size={15} /> Reset Tab to Blank
                  </button>
                  <div className="dropdown-sep" />
                  <div className="m-menu-row">
                    <span style={{ fontSize: 12, color: '#cccccc' }}>Font ({fontSize}px)</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn btn-xs" onClick={() => updateFontSize(fontSize - 1)}>
                        A-
                      </button>
                      <button className="btn btn-xs" onClick={() => updateFontSize(fontSize + 1)}>
                        A+
                      </button>
                    </div>
                  </div>
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      toggleWrap();
                      setMenuOpen(false);
                    }}
                  >
                    <WrapText size={15} /> Word Wrap: {lineWrap ? 'On' : 'Off'}
                  </button>
                  {isAndroidApp() && (
                    <button
                      className="dropdown-item"
                      onClick={() => {
                        toggleKeepScreenOn();
                        setMenuOpen(false);
                      }}
                    >
                      <Sun size={15} /> Keep Screen On: {keepScreenOn ? 'On' : 'Off'}
                    </button>
                  )}
                  <div className="dropdown-sep" />
                  <button
                    className="dropdown-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setDrawerTab('guide');
                      setDrawerOpen(true);
                    }}
                  >
                    <BookOpen size={15} /> Coding Guide & IEEE
                  </button>
                </div>
              )}
            </div>
          </header>

          <div className="m-editor-host">
            <CodeEditor
              ref={editorRef}
              docKey={activeTab.id}
              value={activeTab.code}
              onChange={onCodeChange}
              diagnostics={activeTab.explicitCompiled ? diagnostics : []}
              onApplyFix={handleApplyFixAndCheck}
              fontSize={fontSize}
              lineWrap={lineWrap}
              mobileMode
            />

            {/* Prominent thumb-zone Compile FAB (inspired by Pydroid / Cxxdroid) */}
            <button
              type="button"
              className="m-compile-fab"
              onClick={handleCompilePress}
              aria-label="Compile and simulate VHDL"
            >
              <Play size={18} fill="currentColor" />
              <span>Compile</span>
            </button>
          </div>

          {/* Spck / Pydroid-style quick symbol accessory bar pinned above the software keyboard */}
          <div className="m-symbol-bar" role="toolbar" aria-label="VHDL quick symbols">
            <button
              type="button"
              className="m-sym-btn"
              onPointerDown={(e) => {
                e.preventDefault();
                androidHaptic('light');
                editorRef.current?.undo();
              }}
              aria-label="Undo"
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              className="m-sym-btn"
              onPointerDown={(e) => {
                e.preventDefault();
                androidHaptic('light');
                editorRef.current?.redo();
              }}
              aria-label="Redo"
            >
              <Redo2 size={15} />
            </button>
            {SYMBOL_KEYS.map((k) => (
              <button
                key={k.label}
                type="button"
                className="m-sym-btn"
                onPointerDown={(e) => handleSymbolTap(e, k.insert, k.back)}
                aria-label={k.aria || `Insert ${k.label}`}
              >
                {k.label}
              </button>
            ))}
          </div>
        </>
      )}

      {/* 2. ERRORS MODE — shown automatically on Compile when syntax/semantic errors exist */}
      {screen === 'errors' && (
        <>
          <header className="m-topbar">
            <button
              type="button"
              className="m-back-btn"
              onClick={() => {
                androidHaptic('light');
                setScreen('code');
              }}
            >
              <ArrowLeft size={18} /> Code
            </button>
            <span className="m-header-title">
              <span className="pill pill-err">
                {errors.length + (hasSimError ? 1 : 0)} err
              </span>
              {warnings.length > 0 && (
                <span className="pill pill-warn" style={{ marginLeft: 6 }}>
                  {warnings.length} warn
                </span>
              )}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={handleCompilePress}
              style={{ height: 32, padding: '0 10px' }}
            >
              <RotateCcw size={13} /> Retry
            </button>
          </header>

          <main className="m-scroll-body">
            <div className="m-errors-hint">
              Tap any error to jump straight to that line in your code.
            </div>

            {(simError || simulator?.runtimeError) && (
              <div className="m-error-card">
                <div className="m-error-top">
                  <span className="m-line-badge err">RUNTIME</span>
                  <AlertCircle size={15} color="#f44747" />
                </div>
                <div className="m-error-msg">{simError || simulator?.runtimeError}</div>
              </div>
            )}

            {diagnostics.map((d, idx) => {
              const isErr = d.severity === 'error';
              return (
                <div
                  key={idx}
                  className="m-error-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => handleJumpToLine(d.span.line, d.span.col)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleJumpToLine(d.span.line, d.span.col);
                    }
                  }}
                >
                  <div className="m-error-top">
                    <span className={`m-line-badge ${isErr ? 'err' : 'warn'}`}>
                      Line {d.span.line}:{d.span.col}
                    </span>
                    <span className="mono m-diag-code">{d.code}</span>
                    {isErr ? (
                      <AlertCircle size={14} color="#f44747" style={{ marginLeft: 'auto' }} />
                    ) : (
                      <AlertTriangle size={14} color="#cca700" style={{ marginLeft: 'auto' }} />
                    )}
                  </div>
                  <div className="m-error-msg">{d.message}</div>
                  {d.hint && <div className="diag-hint">Tip: {d.hint}</div>}
                  {d.fix && (
                    <button
                      type="button"
                      className="btn btn-xs"
                      style={{ marginTop: 8, padding: '5px 10px' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleApplyFixAndCheck(d.fix!);
                      }}
                    >
                      <Wrench size={12} /> {d.fix.title}
                    </button>
                  )}
                </div>
              );
            })}
          </main>
        </>
      )}

      {/* 3. RESULT / SCHEMATIC MODE — shown automatically on clean Compile */}
      {screen === 'result' && (
        <>
          <header className="m-topbar">
            <button
              type="button"
              className="m-back-btn"
              onClick={() => {
                androidHaptic('light');
                setScreen('code');
              }}
            >
              <ArrowLeft size={18} /> Code
            </button>

            <div className="m-result-title">
              {activeTab.compileResult.design.availableEntities.length > 1 ? (
                <select
                  className="select-compact"
                  value={activeTab.compileResult.design.topEntity}
                  onChange={(e) => onSetSelectedEntity(e.target.value)}
                >
                  {activeTab.compileResult.design.availableEntities.map((ent) => (
                    <option key={ent.name} value={ent.name}>
                      {ent.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="mono">{activeTab.compileResult.design.topEntity || 'Circuit'}</span>
              )}
            </div>

            {(warnings.length > 0 || logs.length > 0) && (
              <button
                type="button"
                className={`pill ${warnings.length > 0 ? 'pill-warn' : 'pill-ok'}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setConsoleSheetOpen(true)}
              >
                {warnings.length > 0 ? `${warnings.length}w` : `${logs.length} log`}
              </button>
            )}

            <button
              type="button"
              className="btn btn-xs"
              style={{ height: 30 }}
              onClick={() => {
                androidHaptic('light');
                onToggleGateLevel();
              }}
            >
              <Layers size={12} /> {gateLevel ? 'Gates' : 'RTL'}
            </button>
          </header>

          {/* Compact horizontally scrollable Touch I/O Bar */}
          <div className="m-io-scroll">
            <HardwareLabBar
              design={activeTab.compileResult.design}
              simulator={simulator}
              simTick={simTick}
              autoClockPort={autoClockPort}
              onToggleAutoClock={(portName) => {
                androidHaptic('light');
                onToggleAutoClock(portName);
              }}
              onSetInput={(portName, val) => {
                androidHaptic('light');
                onSetInput(portName, val);
              }}
              onPulseClock={(portName) => {
                androidHaptic('light');
                onPulseClock(portName);
              }}
              onResetSim={() => {
                androidHaptic('light');
                onResetSim();
              }}
              onRunTestbench={(ns) => {
                androidHaptic('medium');
                onRunTestbench(ns);
              }}
            />
          </div>

          <div className="m-result-body">
            {resultTab === 'schematic' && (
              <ErrorBoundary fallbackTitle="Gate diagram recovered from an unexpected syntax state">
                <SchematicView
                  graph={liveSchematic}
                  simulator={simulator}
                  simTick={simTick}
                  gateLevel={gateLevel}
                  onToggleGateLevel={onToggleGateLevel}
                  onToggleInput={(p) => {
                    androidHaptic('light');
                    onToggleInput(p);
                  }}
                  touchPanDefault
                />
              </ErrorBoundary>
            )}
            {resultTab === 'waveform' && (
              <WaveformView
                design={activeTab.compileResult.design}
                samples={simulator?.waveform ?? []}
                truncated={simulator?.waveformTruncated ?? false}
                resetKey={activeTab.id}
              />
            )}
            {resultTab === 'truth' && (
              <TruthTableView
                truthTable={activeTab.compileResult.truthTable}
                simulator={simulator}
                simTick={simTick}
                entityName={activeTab.compileResult.design.topEntity}
                onApplyRowInputs={(inputs) => {
                  androidHaptic('light');
                  onApplyTruthRow(inputs);
                }}
              />
            )}
          </div>

          <nav className="m-bottom-nav" aria-label="Simulation views">
            <button
              type="button"
              className={`m-nav-item ${resultTab === 'schematic' ? 'active' : ''}`}
              onClick={() => setResultTab('schematic')}
            >
              <Cpu size={17} />
              <span>Gates</span>
            </button>
            <button
              type="button"
              className={`m-nav-item ${resultTab === 'waveform' ? 'active' : ''}`}
              onClick={() => setResultTab('waveform')}
            >
              <Activity size={17} />
              <span>Waveform</span>
            </button>
            <button
              type="button"
              className={`m-nav-item ${resultTab === 'truth' ? 'active' : ''}`}
              onClick={() => setResultTab('truth')}
            >
              <Table2 size={17} />
              <span>Truth Table</span>
            </button>
            <button
              type="button"
              className="m-nav-item"
              onClick={() => setScreen('code')}
            >
              <Code2 size={17} />
              <span>Edit Code</span>
            </button>
          </nav>
        </>
      )}

      {/* Slide-over Drawer: Examples Library + Coding Guide */}
      {drawerOpen && (
        <div className="m-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside className="m-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="pane-header" style={{ height: 46 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={`tab-switch-btn ${drawerTab === 'examples' ? 'active' : ''}`}
                  onClick={() => setDrawerTab('examples')}
                >
                  Examples ({VHDL_EXAMPLES.length})
                </button>
                <button
                  type="button"
                  className={`tab-switch-btn ${drawerTab === 'guide' ? 'active' : ''}`}
                  onClick={() => setDrawerTab('guide')}
                >
                  Guide
                </button>
              </div>
              <button
                type="button"
                className="m-icon-btn"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close drawer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="pane-body">
              {drawerTab === 'examples' ? (
                categories.map((cat) => (
                  <div key={cat}>
                    <div className="example-cat">{cat}</div>
                    {VHDL_EXAMPLES.filter((e) => e.category === cat).map((ex) => (
                      <button
                        key={ex.id}
                        className={`example-item ${activeTab.activeExampleId === ex.id ? 'active' : ''}`}
                        style={{ padding: '10px 14px' }}
                        onClick={() => {
                          androidHaptic('light');
                          onSelectExample(ex.id);
                          setDrawerOpen(false);
                          setScreen('code');
                        }}
                      >
                        <div className="example-title">{ex.title}</div>
                        <div className="example-desc">{ex.description}</div>
                      </button>
                    ))}
                  </div>
                ))
              ) : (
                <GuidancePanel
                  guidance={activeTab.compileResult.guidance}
                  isOnline={isOnline}
                  onInsertSnippet={(snippet) => {
                    setDrawerOpen(false);
                    setScreen('code');
                    window.setTimeout(() => editorRef.current?.insertText(snippet), 60);
                  }}
                />
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Bottom Sheet: Open Tabs Switcher */}
      {tabsSheetOpen && (
        <div className="m-backdrop" onClick={() => setTabsSheetOpen(false)}>
          <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pane-header" style={{ height: 42 }}>
              <span>Open Circuits ({tabs.length})</span>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  onClick={() => {
                    androidHaptic('light');
                    onNewTab();
                    setTabsSheetOpen(false);
                    setScreen('code');
                  }}
                >
                  <Plus size={12} /> New
                </button>
                <button
                  type="button"
                  className="m-icon-btn"
                  onClick={() => setTabsSheetOpen(false)}
                  aria-label="Close tabs list"
                >
                  <X size={17} />
                </button>
              </div>
            </div>
            <div className="m-sheet-body">
              {tabs.map((t) => {
                const isActive = t.id === activeTab.id;
                const dirty = t.code !== t.savedCode;
                const err = t.compileResult.errorCount > 0;
                return (
                  <div
                    key={t.id}
                    className={`m-tab-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      androidHaptic('light');
                      onSwitchTab(t.id);
                      setTabsSheetOpen(false);
                      setScreen('code');
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      {err ? (
                        <span className="tab-dot err" />
                      ) : dirty ? (
                        <span className="tab-dot" />
                      ) : (
                        <span style={{ width: 6 }} />
                      )}
                      <span className="mono" style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {t.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="m-icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(t.id);
                      }}
                      aria-label={`Close ${t.name}`}
                    >
                      <X size={16} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Sheet: Warnings / Testbench Logs */}
      {consoleSheetOpen && (
        <div className="m-backdrop" onClick={() => setConsoleSheetOpen(false)}>
          <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pane-header" style={{ height: 42 }}>
              <span>Warnings & Testbench Output</span>
              <button
                type="button"
                className="m-icon-btn"
                onClick={() => setConsoleSheetOpen(false)}
                aria-label="Close console"
              >
                <X size={17} />
              </button>
            </div>
            <div className="m-sheet-body" style={{ padding: 10 }}>
              {warnings.map((w, i) => (
                <div
                  key={`w_${i}`}
                  className="m-error-card"
                  onClick={() => {
                    setConsoleSheetOpen(false);
                    handleJumpToLine(w.span.line, w.span.col);
                  }}
                >
                  <div className="m-error-top">
                    <span className="m-line-badge warn">
                      Line {w.span.line}:{w.span.col}
                    </span>
                    <span className="mono m-diag-code">{w.code}</span>
                  </div>
                  <div className="m-error-msg">{w.message}</div>
                </div>
              ))}
              {logs.map((entry, idx) => (
                <div
                  key={`l_${idx}`}
                  className="mono"
                  style={{
                    fontSize: 12,
                    padding: '4px 2px',
                    color:
                      entry.severity === 'error' || entry.severity === 'failure'
                        ? '#f48771'
                        : entry.severity === 'warning'
                        ? '#dcdcaa'
                        : entry.severity === 'stdout'
                        ? '#9cdcfe'
                        : '#89d185',
                  }}
                >
                  [{entry.timeStr}] [{entry.severity.toUpperCase()}] {entry.message}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {toast && <div className="m-toast">{toast}</div>}
    </div>
  );
};
