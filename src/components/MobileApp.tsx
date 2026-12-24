import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlignLeft,
  ChevronLeft,
  ChevronRight,
  Code2,
  Command,
  Cpu,
  Folder,
  Image as ImageIcon,
  Play,
  Redo2,
  RotateCw,
  Save,
  Search,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { CompileResult, Diagnostic, VhdlSimulator } from '../compiler';
import { formatVhdl } from '../compiler/formatter';
import { SchematicGraph } from '../compiler/schematic';
import { androidHaptic, isAndroidApp } from '../types/android';
import { CodeEditor, CodeEditorHandle } from './CodeEditor';
import { ErrorBoundary } from './ErrorBoundary';
import { HardwareLabBar } from './HardwareLabBar';
import { CommandItem, CommandPalette } from './mobile/CommandPalette';
import { exportSchematicPng, exportSchematicSvg } from './mobile/exportHelpers';
import { ProblemsView } from './mobile/ProblemsView';
import { ProjectsView } from './mobile/ProjectsView';
import { SchematicView } from './SchematicView';
import { TruthTableView } from './TruthTableView';
import { WaveformView } from './WaveformView';

type MobileScreen = 'projects' | 'editor' | 'problems' | 'schematic';
type InspectTab = 'gates' | 'waveform' | 'truth';
type KeyboardBarMode = 'symbols' | 'snippets';

export interface SavedVhdlFile {
  id: string;
  name: string;
  code: string;
  updatedAt: number;
}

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
  savedFiles: SavedVhdlFile[];
  onSaveNamedFile: (name?: string) => void;
  onLoadSavedFile: (fileId: string) => void;
  onDeleteSavedFile: (fileId: string) => void;
  onSetSelectedEntity: (entity: string) => void;
  theme: 'carbon' | 'paper';
  onToggleTheme: () => void;
}

const SYMBOL_KEYS: { label: string; insert: string; back?: number }[] = [
  { label: '<=', insert: ' <= ' },
  { label: ':=', insert: ' := ' },
  { label: '=>', insert: ' => ' },
  { label: "'0'", insert: "'0'" },
  { label: "'1'", insert: "'1'" },
  { label: "'", insert: "''", back: 1 },
  { label: '"', insert: '""', back: 1 },
  { label: ';', insert: ';' },
  { label: '(', insert: '()', back: 1 },
  { label: ')', insert: ')' },
  { label: ':', insert: ' : ' },
  { label: '--', insert: '-- ' },
  { label: 'Tab', insert: '  ' },
];

const SNIPPET_KEYS: { label: string; insert: string }[] = [
  {
    label: 'entity',
    insert:
      'entity block_name is\n  port (\n    a : in  std_logic;\n    y : out std_logic\n  );\nend entity block_name;\n',
  },
  {
    label: 'arch',
    insert: 'architecture rtl of block_name is\nbegin\n  y <= a;\nend architecture rtl;\n',
  },
  {
    label: 'process',
    insert: 'process(all)\nbegin\n  \nend process;\n',
  },
  {
    label: 'when',
    insert: "a when sel = '0' else b;",
  },
  {
    label: 'case',
    insert: 'case sel is\n  when "0" => y <= a;\n  when others => y <= b;\nend case;\n',
  },
  {
    label: 'clk edge',
    insert: 'if rising_edge(clk) then\n  q <= d;\nend if;\n',
  },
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
  savedFiles,
  onSaveNamedFile,
  onLoadSavedFile,
  onDeleteSavedFile,
  onSetSelectedEntity,
  theme,
  onToggleTheme,
}) => {
  // Clean 4-screen mobile EDA IA: Projects · Editor · Problems · Schematic
  const [screen, setScreen] = useState<MobileScreen>('editor');
  const [inspectTab, setInspectTab] = useState<InspectTab>('gates');
  const [kbBarMode, setKbBarMode] = useState<KeyboardBarMode>('symbols');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [localToast, setLocalToast] = useState<string | null>(null);
  const [errorCursorIdx, setErrorCursorIdx] = useState<number | null>(null);

  // Schematic reading aids
  const [signalSearchOpen, setSignalSearchOpen] = useState(false);
  const [signalQuery, setSignalQuery] = useState('');
  const [ioDockOpen, setIoDockOpen] = useState(true);
  const [landscapeLocked, setLandscapeLocked] = useState(false);

  // Editor preferences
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
      const saved = localStorage.getItem('vhdl_mobile_line_wrap');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [keepScreenOn, setKeepScreenOn] = useState(false);

  // Detect software keyboard visibility so bottom nav hides while typing (maximizes code area!)
  const [viewportH, setViewportH] = useState<number | null>(null);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const maxViewportHRef = useRef<number>(typeof window !== 'undefined' ? window.innerHeight : 800);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const schematicSvgRef = useRef<SVGSVGElement | null>(null);
  const localToastTimerRef = useRef<number | null>(null);

  const showMobileToast = (msg: string) => {
    setLocalToast(msg);
    if (localToastTimerRef.current !== null) window.clearTimeout(localToastTimerRef.current);
    localToastTimerRef.current = window.setTimeout(() => {
      localToastTimerRef.current = null;
      setLocalToast(null);
    }, 2200);
  };

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      const h = Math.round(vv.height);
      if (h > maxViewportHRef.current) maxViewportHRef.current = h;
      setViewportH(h);
      setKeyboardOpen(maxViewportHRef.current - h > 140);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (localToastTimerRef.current !== null) window.clearTimeout(localToastTimerRef.current);
    };
  }, []);

  // Android hardware back button handling
  useEffect(() => {
    window.__vhdlHandleBack = () => {
      if (paletteOpen) {
        setPaletteOpen(false);
        return true;
      }
      if (signalSearchOpen) {
        setSignalSearchOpen(false);
        setSignalQuery('');
        return true;
      }
      if (landscapeLocked) {
        setLandscapeLocked(false);
        window.vhdlAndroid?.setOrientationMode?.('auto');
        return true;
      }
      if (screen !== 'editor') {
        setScreen('editor');
        return true;
      }
      return false;
    };
    return () => {
      delete window.__vhdlHandleBack;
    };
  }, [paletteOpen, signalSearchOpen, landscapeLocked, screen]);

  const diagnostics = activeTab.compileResult.diagnostics;
  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');
  const logs = simulator?.logs ?? [];
  const runtimeError = simulator?.runtimeError ?? null;
  const hasSimError = Boolean(simError || runtimeError);
  const totalErrors = errors.length + (hasSimError ? 1 : 0);

  const activeError =
    errorCursorIdx !== null && errorCursorIdx < diagnostics.length
      ? diagnostics[errorCursorIdx]
      : null;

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

  const toggleLandscapeLock = () => {
    const next = !landscapeLocked;
    setLandscapeLocked(next);
    if (window.vhdlAndroid?.setOrientationMode) {
      window.vhdlAndroid.setOrientationMode(next ? 'landscape' : 'auto');
    } else {
      showMobileToast(next ? 'Rotate phone to landscape for wide view' : 'Auto rotation');
    }
  };

  const toggleKeepScreenOn = () => {
    const next = !keepScreenOn;
    setKeepScreenOn(next);
    window.vhdlAndroid?.setKeepScreenOn?.(next);
    showMobileToast(next ? 'Screen stays awake' : 'Normal screen timeout');
  };

  const handleCompilePress = () => {
    const { errorCount, simError: nextSimError, isTestbench } = onCompileNow();
    if (errorCount > 0 || nextSimError) {
      androidHaptic('error');
      setErrorCursorIdx(0);
      setScreen('problems');
    } else {
      androidHaptic('medium');
      setErrorCursorIdx(null);
      setInspectTab(isTestbench ? 'waveform' : 'gates');
      setScreen('schematic');
    }
  };

  const jumpToDiag = (idx: number, diag: Diagnostic) => {
    androidHaptic('light');
    setErrorCursorIdx(idx);
    setScreen('editor');
    window.setTimeout(() => editorRef.current?.focusLine(diag.span.line, diag.span.col), 60);
  };

  const stepDiagnostic = (delta: number) => {
    if (diagnostics.length === 0) return;
    const base = errorCursorIdx ?? 0;
    const next = (base + delta + diagnostics.length) % diagnostics.length;
    jumpToDiag(next, diagnostics[next]);
  };

  const handleFixAndRecompile = (fix: NonNullable<Diagnostic['fix']>) => {
    androidHaptic('light');
    onApplyFix(fix);
    const after = onCompileNow();
    if (after.errorCount === 0 && !after.simError) {
      setErrorCursorIdx(null);
      showMobileToast('Fixed and compiled cleanly');
    }
  };

  const handleShareCompileLog = () => {
    const lines = [
      `VHDL Studio — ${activeTab.name}`,
      `Errors: ${totalErrors}, Warnings: ${warnings.length}`,
      '',
      ...(simError ? [`[RUNTIME] ${simError}`] : []),
      ...(runtimeError ? [`[RUNTIME] ${runtimeError}`] : []),
      ...diagnostics.map((d) => `[${d.severity.toUpperCase()}] L${d.span.line}:${d.span.col} ${d.code}: ${d.message}`),
      ...logs.map((l) => `[${l.timeStr}] ${l.severity.toUpperCase()}: ${l.message}`),
    ];
    const text = lines.join('\n');
    if (window.vhdlAndroid?.shareText) {
      window.vhdlAndroid.shareText(`${activeTab.name} log`, text);
    } else if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
      showMobileToast('Log copied');
    }
  };

  const handleJumpToLinePrompt = () => {
    const totalLines = activeTab.code.split('\n').length;
    const raw = window.prompt(`Jump to line (1–${totalLines}):`, '1');
    if (!raw) return;
    const ln = parseInt(raw, 10);
    if (Number.isFinite(ln) && ln >= 1) {
      setScreen('editor');
      window.setTimeout(() => editorRef.current?.focusLine(Math.min(ln, totalLines), 1), 60);
    }
  };

  const handleBeautifyCode = () => {
    const formatted = formatVhdl(activeTab.code);
    if (formatted === activeTab.code) {
      showMobileToast('Already formatted');
      return;
    }
    androidHaptic('light');
    if (editorRef.current && screen === 'editor') {
      editorRef.current.replaceAll(formatted);
    } else {
      onCodeChange(formatted);
    }
    showMobileToast('Formatted VHDL');
  };

  const handleQuickSaveLibrary = () => {
    const suggested = activeTab.name || 'design.vhd';
    const raw = window.prompt('Save VHDL file name:', suggested);
    if (raw === null) return;
    androidHaptic('light');
    onSaveNamedFile(raw.trim() || suggested);
  };

  const commands: CommandItem[] = [
    { id: 'compile', label: 'Compile & Run', detail: 'Build', run: handleCompilePress },
    { id: 'beautify', label: 'Beautify VHDL Code', detail: 'Format', run: handleBeautifyCode },
    { id: 'save-lib', label: 'Save to Saved Files', detail: 'Local', run: handleQuickSaveLibrary },
    ...(totalErrors > 0 || warnings.length > 0
      ? [{ id: 'problems', label: 'View Errors & Warnings', detail: `${totalErrors} err`, run: () => setScreen('problems') }]
      : []),
    { id: 'line', label: 'Jump to Line...', detail: 'Editor', run: handleJumpToLinePrompt },
    {
      id: 'sig-search',
      label: 'Find Signal or Gate in Schematic',
      detail: 'Trace',
      run: () => {
        setScreen('schematic');
        setInspectTab('gates');
        setSignalSearchOpen(true);
      },
    },
    {
      id: 'toggle-view',
      label: `Switch Schematic View to ${gateLevel ? 'RTL Blocks' : 'Gate Symbols'}`,
      detail: 'Schematic',
      run: onToggleGateLevel,
    },
    {
      id: 'export-png',
      label: 'Export Schematic as PNG',
      detail: '.png',
      run: () => {
        setScreen('schematic');
        setInspectTab('gates');
        window.setTimeout(() => exportSchematicPng(schematicSvgRef.current, liveSchematic, showMobileToast), 80);
      },
    },
    {
      id: 'export-svg',
      label: 'Export Schematic as SVG',
      detail: '.svg',
      run: () => {
        setScreen('schematic');
        setInspectTab('gates');
        window.setTimeout(() => exportSchematicSvg(schematicSvgRef.current, liveSchematic, showMobileToast), 80);
      },
    },
    { id: 'share-log', label: 'Share Compile Log', detail: 'Text', run: handleShareCompileLog },
    { id: 'share-code', label: 'Share VHDL Source', detail: '.vhd', run: onShareCode },
    { id: 'open', label: 'Import .vhd File...', detail: 'File', run: onOpenFile },
    { id: 'save', label: 'Export .vhd File...', detail: 'File', run: onSaveFile },
    { id: 'new-tab', label: 'New Independent Circuit', detail: '+', run: () => { onNewTab(); setScreen('editor'); } },
    { id: 'blank', label: 'Reset Current Tab to Blank', detail: 'Clear', run: onResetBlank },
    {
      id: 'theme',
      label: `Switch Theme to ${theme === 'carbon' ? 'Braun Paper' : 'Carbon OLED'}`,
      detail: theme === 'carbon' ? 'Light' : 'Dark',
      run: onToggleTheme,
    },
    { id: 'rotate', label: landscapeLocked ? 'Unlock Screen Rotation' : 'Lock Landscape for Schematic', detail: 'Display', run: toggleLandscapeLock },
    { id: 'wrap', label: `Word Wrap: ${lineWrap ? 'On' : 'Off'}`, detail: 'Editor', run: toggleWrap },
    { id: 'font-inc', label: 'Increase Editor Font', detail: `${fontSize}px`, run: () => updateFontSize(fontSize + 1) },
    { id: 'font-dec', label: 'Decrease Editor Font', detail: `${fontSize}px`, run: () => updateFontSize(fontSize - 1) },
    ...(isAndroidApp()
      ? [{ id: 'awake', label: `Keep Screen On: ${keepScreenOn ? 'On' : 'Off'}`, detail: 'Power', run: toggleKeepScreenOn }]
      : []),
  ];

  const handleSymbolTap = (e: React.PointerEvent, insert: string, back = 0) => {
    e.preventDefault();
    androidHaptic('light');
    editorRef.current?.insertText(insert, back);
  };

  const displayedToast = localToast || toast;
  const hierarchyCount = activeTab.compileResult.design.rootInstance.children.length;

  return (
    <div
      className="ed-shell"
      style={viewportH ? { height: `${viewportH}px` } : undefined}
    >
      {/* Persistent razor-flat top bar with top-right Compile button & inline error badge */}
      <header className="ed-topbar">
        <button
          type="button"
          className="ed-title-btn"
          onClick={() => setScreen('projects')}
          aria-label="Open projects and saved files"
        >
          <span className="ed-filename mono">{activeTab.name}</span>
        </button>

        <div className="ed-topbar-actions">
          {(totalErrors > 0 || warnings.length > 0) && (
            <button
              type="button"
              className={`ed-top-err-btn ${totalErrors > 0 ? 'err' : 'warn'}`}
              onClick={() => setScreen('problems')}
              aria-label={totalErrors > 0 ? `${totalErrors} errors` : `${warnings.length} warnings`}
            >
              <span>{totalErrors > 0 ? `${totalErrors} ERR` : `${warnings.length} W`}</span>
            </button>
          )}
          <button
            type="button"
            className="ed-icon-btn"
            onClick={() => setPaletteOpen(true)}
            aria-label="Open command palette"
            title="Commands"
          >
            <Command size={16} />
          </button>
          <button
            type="button"
            className="ed-compile-btn"
            onClick={handleCompilePress}
            aria-label="Compile and simulate VHDL"
          >
            <Play size={13} fill="currentColor" />
            <span>Compile</span>
          </button>
        </div>
      </header>

      {/* Main single-surface area */}
      <main className="ed-main">
        {screen === 'projects' && (
          <ProjectsView
            tabs={tabs}
            activeTab={activeTab}
            savedFiles={savedFiles}
            isOnline={isOnline}
            onSelectTab={(id) => {
              onSwitchTab(id);
              setErrorCursorIdx(null);
              setScreen('editor');
            }}
            onCloseTab={onCloseTab}
            onNewTab={() => {
              onNewTab();
              setErrorCursorIdx(null);
              setScreen('editor');
            }}
            onOpenFile={onOpenFile}
            onExportFile={onSaveFile}
            onSaveCurrent={handleQuickSaveLibrary}
            onLoadSavedFile={(id) => {
              onLoadSavedFile(id);
              setErrorCursorIdx(null);
              setScreen('editor');
            }}
            onDeleteSavedFile={onDeleteSavedFile}
            onSelectExample={(exId) => {
              onSelectExample(exId);
              setErrorCursorIdx(null);
              setScreen('editor');
            }}
            onInsertSnippet={(snippet) => {
              setScreen('editor');
              window.setTimeout(() => editorRef.current?.insertText(snippet), 60);
            }}
          />
        )}

        {screen === 'editor' && (
          <div className="ed-screen">
            {/* Compact inline error stepper when navigating from Problems */}
            {activeError && (
              <div className="ed-err-stepper">
                <span className={`ed-step-loc mono ${activeError.severity === 'error' ? 'err' : 'warn'}`}>
                  {(errorCursorIdx ?? 0) + 1}/{diagnostics.length} L{activeError.span.line}
                </span>
                <span className="ed-step-msg">{activeError.message}</span>
                {activeError.fix && (
                  <button
                    type="button"
                    className="ed-step-btn accent"
                    onClick={() => handleFixAndRecompile(activeError.fix!)}
                  >
                    Fix
                  </button>
                )}
                <button type="button" className="ed-step-btn" onClick={() => stepDiagnostic(-1)} aria-label="Previous error">
                  <ChevronLeft size={14} />
                </button>
                <button type="button" className="ed-step-btn" onClick={() => stepDiagnostic(1)} aria-label="Next error">
                  <ChevronRight size={14} />
                </button>
                <button type="button" className="ed-step-btn" onClick={() => setErrorCursorIdx(null)} aria-label="Dismiss error bar">
                  <X size={13} />
                </button>
              </div>
            )}

            <div className="ed-editor-host">
              <CodeEditor
                ref={editorRef}
                docKey={activeTab.id}
                value={activeTab.code}
                onChange={onCodeChange}
                diagnostics={activeTab.explicitCompiled ? diagnostics : []}
                onApplyFix={handleFixAndRecompile}
                fontSize={fontSize}
                lineWrap={lineWrap}
                mobileMode
              />
            </div>

            {/* Compact two-mode thumb accessory bar (Symbols / Snippets) pinned above soft keyboard */}
            <div className="ed-kb-bar" role="toolbar" aria-label="VHDL editor tools">
              <button
                type="button"
                className="ed-kb-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  androidHaptic('light');
                  editorRef.current?.undo();
                }}
                aria-label="Undo"
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="ed-kb-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  androidHaptic('light');
                  editorRef.current?.redo();
                }}
                aria-label="Redo"
              >
                <Redo2 size={14} />
              </button>
              <button
                type="button"
                className="ed-kb-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleBeautifyCode();
                }}
                aria-label="Beautify VHDL code"
                title="Beautify"
              >
                <AlignLeft size={14} />
              </button>
              <button
                type="button"
                className="ed-kb-btn"
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleQuickSaveLibrary();
                }}
                aria-label="Save VHDL file"
                title="Save"
              >
                <Save size={14} />
              </button>
              <button
                type="button"
                className="ed-kb-mode"
                onPointerDown={(e) => {
                  e.preventDefault();
                  setKbBarMode((m) => (m === 'symbols' ? 'snippets' : 'symbols'));
                }}
              >
                {kbBarMode === 'symbols' ? 'Snip' : 'Sym'}
              </button>
              <div className="ed-kb-divider" />
              {kbBarMode === 'symbols'
                ? SYMBOL_KEYS.map((k) => (
                    <button
                      key={k.label}
                      type="button"
                      className="ed-kb-btn mono"
                      onPointerDown={(e) => handleSymbolTap(e, k.insert, k.back)}
                    >
                      {k.label}
                    </button>
                  ))
                : SNIPPET_KEYS.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      className="ed-kb-btn chip mono"
                      onPointerDown={(e) => handleSymbolTap(e, s.insert)}
                    >
                      {s.label}
                    </button>
                  ))}
            </div>
          </div>
        )}

        {screen === 'problems' && (
          <ProblemsView
            fileName={activeTab.name}
            diagnostics={diagnostics}
            simError={simError}
            runtimeError={runtimeError}
            logs={logs}
            onSelectDiagnostic={jumpToDiag}
            onFixAndRecompile={handleFixAndRecompile}
            onShareLog={handleShareCompileLog}
            onOpenSchematic={() => setScreen('schematic')}
          />
        )}

        {screen === 'schematic' && (
          <div className="ed-screen">
            {/* Compact EDA schematic toolbar: breadcrumb · view tabs · search · rotate · export */}
            <div className="ed-subbar">
              <div className="ed-seg">
                <button
                  type="button"
                  className={`ed-seg-btn ${inspectTab === 'gates' ? 'active' : ''}`}
                  onClick={() => setInspectTab('gates')}
                >
                  Gates
                </button>
                <button
                  type="button"
                  className={`ed-seg-btn ${inspectTab === 'waveform' ? 'active' : ''}`}
                  onClick={() => setInspectTab('waveform')}
                >
                  Wave
                </button>
                <button
                  type="button"
                  className={`ed-seg-btn ${inspectTab === 'truth' ? 'active' : ''}`}
                  onClick={() => setInspectTab('truth')}
                >
                  Truth
                </button>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                {inspectTab === 'gates' && (
                  <>
                    <button
                      type="button"
                      className={`ed-icon-btn ${signalSearchOpen ? 'active' : ''}`}
                      onClick={() => {
                        setSignalSearchOpen((v) => !v);
                        if (signalSearchOpen) setSignalQuery('');
                      }}
                      aria-label="Search signals and gates"
                    >
                      <Search size={15} />
                    </button>
                    <button
                      type="button"
                      className="ed-icon-btn"
                      onClick={() => exportSchematicPng(schematicSvgRef.current, liveSchematic, showMobileToast)}
                      aria-label="Export schematic PNG"
                    >
                      <ImageIcon size={15} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={`ed-icon-btn ${ioDockOpen ? 'active' : ''}`}
                  onClick={() => setIoDockOpen((v) => !v)}
                  aria-label="Toggle input and output switches"
                >
                  <SlidersHorizontal size={15} />
                </button>
                <button
                  type="button"
                  className={`ed-icon-btn ${landscapeLocked ? 'active' : ''}`}
                  onClick={toggleLandscapeLock}
                  aria-label="Toggle landscape lock"
                >
                  <RotateCw size={15} />
                </button>
              </div>
            </div>

            {/* Hierarchy breadcrumb + Gates/RTL switch (shown on Gates tab when compiled) */}
            {inspectTab === 'gates' && !signalSearchOpen && activeTab.compileResult.success && (
              <div className="ed-breadcrumb">
                <div className="ed-bc-path mono">
                  <span>{activeTab.compileResult.design.topEntity || 'top'}</span>
                  {hierarchyCount > 0 && (
                    <span className="ed-bc-sub">/ {hierarchyCount} inst</span>
                  )}
                  {activeTab.compileResult.design.availableEntities.length > 1 && (
                    <select
                      className="ed-bc-select"
                      value={activeTab.compileResult.design.topEntity}
                      onChange={(e) => onSetSelectedEntity(e.target.value)}
                      aria-label="Select top entity"
                    >
                      {activeTab.compileResult.design.availableEntities.map((ent) => (
                        <option key={ent.name} value={ent.name}>
                          {ent.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <button
                  type="button"
                  className="ed-btn"
                  style={{ height: 24, fontSize: 10.5 }}
                  onClick={onToggleGateLevel}
                >
                  {gateLevel ? 'RTL View' : 'Gate View'}
                </button>
              </div>
            )}

            {/* Signal / Gate search & path highlight bar */}
            {inspectTab === 'gates' && signalSearchOpen && (
              <div className="ed-search-bar">
                <Search size={13} color="var(--ink-2)" />
                <input
                  autoFocus
                  type="text"
                  className="ed-search-input"
                  placeholder="Highlight signal, port, or gate..."
                  value={signalQuery}
                  onChange={(e) => setSignalQuery(e.target.value)}
                />
                {signalQuery && (
                  <button
                    type="button"
                    className="ed-clear-btn"
                    onClick={() => setSignalQuery('')}
                    aria-label="Clear highlight"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            {/* Collapsible touch I/O bar */}
            {ioDockOpen && activeTab.compileResult.success && (
              <div className="ed-io-strip">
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
            )}

            <div className="ed-canvas-host">
              {totalErrors > 0 ? (
                <div className="ed-empty">
                  <AlertCircle size={28} color="var(--logic-x)" strokeWidth={1.6} />
                  <div className="ed-empty-title">Schematic unavailable</div>
                  <div className="ed-empty-sub">
                    Fix {totalErrors} compile {totalErrors === 1 ? 'error' : 'errors'} to generate the circuit diagram.
                  </div>
                  <button
                    type="button"
                    className="ed-btn"
                    onClick={() => setScreen('problems')}
                    style={{ marginTop: 6 }}
                  >
                    View Problems
                  </button>
                </div>
              ) : inspectTab === 'gates' ? (
                liveSchematic.isEmpty || liveSchematic.nodes.length === 0 ? (
                  <div className="ed-empty">
                    <Cpu size={28} color="var(--ink-2)" strokeWidth={1.5} />
                    <div className="ed-empty-title">No schematic blocks</div>
                    <div className="ed-empty-sub">
                      {activeTab.compileResult.design.isTestbench
                        ? 'Testbenches have no top-level pins. Inspect simulation traces in Waveform.'
                        : 'Add an entity with logic assignments to view gates.'}
                    </div>
                    <button
                      type="button"
                      className="ed-btn"
                      onClick={() => setInspectTab('waveform')}
                      style={{ marginTop: 6 }}
                    >
                      Open Waveform
                    </button>
                  </div>
                ) : (
                  <ErrorBoundary fallbackTitle="Schematic recovered from an unexpected syntax state">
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
                      hideToolbar
                      showMinimap
                      highlightQuery={signalQuery}
                      svgRef={schematicSvgRef}
                    />
                  </ErrorBoundary>
                )
              ) : inspectTab === 'waveform' ? (
                <WaveformView
                  design={activeTab.compileResult.design}
                  samples={simulator?.waveform ?? []}
                  truncated={simulator?.waveformTruncated ?? false}
                  resetKey={activeTab.id}
                />
              ) : (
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
          </div>
        )}
      </main>

      {/* Bottom 3-tab nav (Rack · Code · Schematic) hides when keyboard is up in Editor */}
      {!(screen === 'editor' && keyboardOpen) && (
        <nav className="ed-bottom-nav" aria-label="Primary navigation">
          <button
            type="button"
            className={`ed-nav-btn ${screen === 'projects' ? 'active' : ''}`}
            onClick={() => setScreen('projects')}
          >
            <Folder size={16} strokeWidth={1.8} />
            <span>Rack</span>
          </button>
          <button
            type="button"
            className={`ed-nav-btn ${screen === 'editor' ? 'active' : ''}`}
            onClick={() => setScreen('editor')}
          >
            <Code2 size={16} strokeWidth={1.8} />
            <span>Code</span>
          </button>
          <button
            type="button"
            className={`ed-nav-btn ${screen === 'schematic' ? 'active' : ''}`}
            onClick={() => setScreen('schematic')}
          >
            <Cpu size={16} strokeWidth={1.8} />
            <span>Schematic</span>
          </button>
        </nav>
      )}

      <CommandPalette
        open={paletteOpen}
        commands={commands}
        onClose={() => setPaletteOpen(false)}
      />

      {displayedToast && <div className="ed-toast">{displayedToast}</div>}
    </div>
  );
};
