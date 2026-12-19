import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  FilePlus2,
  FolderOpen,
  PanelLeft,
  Play,
  Share2,
  Table2,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { CompileResult, compileVhdl, createSimulator, Diagnostic, extractSchematic, VhdlSimulator } from './compiler';
import { CodeEditor, CodeEditorHandle } from './components/CodeEditor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GuidancePanel } from './components/GuidancePanel';
import { HardwareLabBar } from './components/HardwareLabBar';
import { SchematicView } from './components/SchematicView';
import { TruthTableView } from './components/TruthTableView';
import { WaveformView } from './components/WaveformView';
import { VHDL_EXAMPLES } from './examples/presets';

type DrawerTool = 'waveform' | 'truth' | 'guide' | null;

declare global {
  interface Window {
    vhdlDesktop?: {
      isDesktop: boolean;
      openVhd: () => Promise<{ filePath: string; name: string; content: string } | null>;
      saveVhd: (payload: { defaultName: string; content: string }) => Promise<string | null>;
      onMenuOpen: (cb: () => void) => () => void;
      onMenuSave: (cb: () => void) => () => void;
      onMenuCompile: (cb: () => void) => () => void;
      onMenuToggleExamples: (cb: () => void) => () => void;
    };
  }
}

const STORAGE_KEY = 'vhdl_studio_autosave_v1';

const BLANK_CIRCUIT = `library ieee;
use ieee.std_logic_1164.all;

entity my_circuit is
  port (
    a : in  std_logic;
    b : in  std_logic;
    y : out std_logic
  );
end entity my_circuit;

architecture rtl of my_circuit is
begin
  y <= a and b;
end architecture rtl;
`;

function getInitialCode(): { exampleId: string; code: string } {
  try {
    if (window.location.hash.startsWith('#code=')) {
      const encoded = window.location.hash.slice(6);
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const decoded = new TextDecoder().decode(bytes);
      if (decoded.trim().length > 0) {
        return { exampleId: 'custom', code: decoded };
      }
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim().length > 0) {
      const match = VHDL_EXAMPLES.find((e) => e.code === saved);
      return { exampleId: match ? match.id : 'custom', code: saved };
    }
  } catch {
    // ignore storage/hash decode errors
  }
  return { exampleId: VHDL_EXAMPLES[0].id, code: VHDL_EXAMPLES[0].code };
}

export function App() {
  const initial = useMemo(() => getInitialCode(), []);
  const [code, setCode] = useState<string>(initial.code);
  const [activeExampleId, setActiveExampleId] = useState<string>(initial.exampleId);
  const [selectedEntity, setSelectedEntity] = useState<string | undefined>(undefined);
  const [gateLevel, setGateLevel] = useState<boolean>(true);
  const [activeDrawer, setActiveDrawer] = useState<DrawerTool>(null);
  const [fileMenuOpen, setFileMenuOpen] = useState<boolean>(false);

  // Roll-in / roll-out collapsible panels + resizable sizes
  const [examplesOpen, setExamplesOpen] = useState<boolean>(true);
  const [leftWidth, setLeftWidth] = useState<number>(225);
  const [middleWidth, setMiddleWidth] = useState<number>(530);
  const [consoleOpen, setConsoleOpen] = useState<boolean>(true);
  const [consoleHeight, setConsoleHeight] = useState<number>(170);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [toast, setToast] = useState<string | null>(null);

  const [compileResult, setCompileResult] = useState<CompileResult>(() =>
    compileVhdl(initial.code, undefined, true)
  );
  const [explicitCompiled, setExplicitCompiled] = useState<boolean>(true);
  const simRef = useRef<VhdlSimulator | null>(null);
  const [simTick, setSimTick] = useState<number>(0);
  const [autoClockPort, setAutoClockPort] = useState<string | null>(null);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const middleRef = useRef<HTMLElement | null>(null);
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const lastCompiledRef = useRef<{ code: string; entity?: string }>({
    code: initial.code,
    entity: undefined,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  // Clamp panel widths on window resize so the right schematic pane never clips off-screen
  useEffect(() => {
    const onResize = () => {
      const totalW = workbenchRef.current?.clientWidth ?? window.innerWidth;
      const effLeft = examplesOpen ? Math.min(leftWidth, Math.max(150, totalW - 560)) : 0;
      const maxMid = Math.max(260, totalW - effLeft - 280);
      if (examplesOpen && effLeft !== leftWidth) setLeftWidth(effLeft);
      if (middleWidth > maxMid) setMiddleWidth(maxMid);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [examplesOpen, leftWidth, middleWidth]);

  useEffect(() => {
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  // Close File menu when clicking outside
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const initSimFromResult = useCallback((res: CompileResult) => {
    setAutoClockPort(null);
    if (res.success) {
      try {
        const sim = createSimulator(res);
        if (res.design.isTestbench) {
          sim.runUntil(200_000_000n);
        }
        simRef.current = sim;
      } catch {
        simRef.current = null;
      }
    } else {
      simRef.current = null;
    }
    setSimTick((t) => t + 1);
  }, []);

  useEffect(() => {
    initSimFromResult(compileResult);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // ignore
    }

    // Skip redundant re-compile if code & selectedEntity already match last compiled state
    if (
      lastCompiledRef.current.code === code &&
      lastCompiledRef.current.entity === selectedEntity
    ) {
      return;
    }

    if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      lastCompiledRef.current = { code, entity: selectedEntity };
      const res = compileVhdl(code, selectedEntity, gateLevel);
      setCompileResult(res);
      initSimFromResult(res);
    }, 750);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [code, selectedEntity, gateLevel, initSimFromResult]);

  // Separate schematic extraction from compilation so toggling Gate Symbols / RTL Blocks is instant & preserves sim state
  const liveSchematic = useMemo(
    () => extractSchematic(compileResult.design, gateLevel),
    [compileResult.design, gateLevel]
  );

  useEffect(() => {
    if (!autoClockPort || !simRef.current) return;
    const clkPort = compileResult.design.ports.find(
      (p) => p.mode === 'in' && p.name.toLowerCase() === autoClockPort.toLowerCase()
    );
    if (!clkPort) {
      setAutoClockPort(null);
      return;
    }
    const id = window.setInterval(() => {
      if (simRef.current) {
        simRef.current.pulseClock(clkPort.name, 2);
        setSimTick((t) => t + 1);
      }
    }, 650);
    return () => window.clearInterval(id);
  }, [autoClockPort, compileResult]);

  // Drag splitters with unmount cleanup
  const startDragLeft = (e: React.MouseEvent) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    setIsDragging(true);
    const startX = e.clientX;
    const baseW = examplesOpen ? leftWidth : 0;
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(150, Math.min(380, baseW + (mv.clientX - startX)));
      setExamplesOpen(true);
      setLeftWidth(next);
    };
    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = onUp;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startDragMiddleRight = (e: React.MouseEvent) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    setIsDragging(true);
    const startX = e.clientX;
    const baseW = middleWidth;
    const maxW = Math.max(320, (workbenchRef.current?.clientWidth ?? 1200) - (examplesOpen ? leftWidth : 0) - 280);
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(260, Math.min(maxW, baseW + (mv.clientX - startX)));
      setMiddleWidth(next);
    };
    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = onUp;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startDragConsole = (e: React.MouseEvent) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    setIsDragging(true);
    const startY = e.clientY;
    const baseH = consoleOpen ? consoleHeight : 32;
    const maxH = Math.max(160, (middleRef.current?.clientHeight ?? 600) - 160);
    const onMove = (mv: MouseEvent) => {
      const next = Math.max(80, Math.min(maxH, baseH - (mv.clientY - startY)));
      setConsoleOpen(true);
      setConsoleHeight(next);
    };
    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = onUp;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleCompileNow = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setExplicitCompiled(true);
    lastCompiledRef.current = { code, entity: selectedEntity };
    const res = compileVhdl(code, selectedEntity, gateLevel);
    setCompileResult(res);
    initSimFromResult(res);
    if (res.errorCount > 0 || res.warningCount > 0) {
      setConsoleOpen(true);
    }
    showToast(res.success ? 'Compiled cleanly' : `${res.errorCount} error(s) found`);
  }, [code, selectedEntity, gateLevel, initSimFromResult, showToast]);

  const handleSelectExample = (exId: string) => {
    const ex = VHDL_EXAMPLES.find((e) => e.id === exId);
    if (!ex) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setExplicitCompiled(true);
    setActiveExampleId(ex.id);
    setSelectedEntity(undefined);
    lastCompiledRef.current = { code: ex.code, entity: undefined };
    setCode(ex.code);
    const res = compileVhdl(ex.code, undefined, gateLevel);
    setCompileResult(res);
    initSimFromResult(res);
    if (res.design.isTestbench) {
      setActiveDrawer('waveform');
    } else if (activeDrawer === 'waveform') {
      setActiveDrawer(null);
    }
  };

  const handleApplyFix = (fix: NonNullable<Diagnostic['fix']>) => {
    // Guard against stale diagnostic offsets when user has edited code since last compile
    if (compileResult.source !== code) {
      showToast('Recompiling first — click fix again');
      handleCompileNow();
      return;
    }
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setExplicitCompiled(true);
    const start = Math.max(0, Math.min(code.length, fix.span.offset));
    const end = Math.max(start, Math.min(code.length, fix.span.offset + fix.span.length));
    const next = code.slice(0, start) + fix.replacement + code.slice(end);
    lastCompiledRef.current = { code: next, entity: selectedEntity };
    setCode(next);
    const res = compileVhdl(next, selectedEntity, gateLevel);
    setCompileResult(res);
    initSimFromResult(res);
  };

  const handleSetInput = (portName: string, value: string) => {
    if (!simRef.current) return;
    simRef.current.setInputValue(portName, value);
    setSimTick((t) => t + 1);
  };

  const handleToggleInput = (portName: string) => {
    if (!simRef.current) return;
    const port = compileResult.design.ports.find(
      (p) => p.name.toLowerCase() === portName.toLowerCase()
    );
    if (!port) return;
    const cur = simRef.current.getSignalString(port.name);
    if (!port.isVector) {
      if (port.type.scalarKind === 'boolean') {
        simRef.current.setInputValue(port.name, cur.toLowerCase() === 'true' ? 'false' : 'true');
      } else if (port.type.scalarKind === 'integer') {
        const hi = port.type.rangeHigh ?? 15;
        const lo = port.type.rangeLow ?? 0;
        const num = parseInt(cur, 10) || 0;
        simRef.current.setInputValue(port.name, num >= hi ? lo : num + 1);
      } else if (port.type.scalarKind === 'enum' && port.type.enumLiterals?.length) {
        const idx = port.type.enumLiterals.findIndex((l) => l.toLowerCase() === cur.toLowerCase());
        const nextLit = port.type.enumLiterals[(idx + 1) % port.type.enumLiterals.length];
        simRef.current.setInputValue(port.name, nextLit);
      } else {
        simRef.current.setInputValue(port.name, cur === '1' ? '0' : '1');
      }
    } else {
      const maskBits = Math.min(16, port.width);
      const num = /^[01]+$/.test(cur) ? parseInt(cur.slice(-maskBits), 2) : 0;
      const next = (num + 1) % (1 << maskBits);
      const prefix = port.width > maskBits ? cur.slice(0, port.width - maskBits).padStart(port.width - maskBits, '0') : '';
      simRef.current.setInputValue(port.name, prefix + next.toString(2).padStart(maskBits, '0'));
    }
    setSimTick((t) => t + 1);
  };

  const handlePulseClock = (portName: string) => {
    if (!simRef.current) return;
    simRef.current.pulseClock(portName, 2);
    setSimTick((t) => t + 1);
  };

  const handleResetSim = () => {
    if (!simRef.current) return;
    setAutoClockPort(null);
    simRef.current.reset();
    if (compileResult.design.isTestbench) {
      simRef.current.runUntil(200_000_000n);
    }
    setSimTick((t) => t + 1);
  };

  const handleRunTestbench = (ns: number) => {
    if (!simRef.current) return;
    simRef.current.reset();
    simRef.current.runUntil(BigInt(ns) * 1_000_000n);
    setSimTick((t) => t + 1);
  };

  const handleApplyTruthRow = (inputs: Record<string, string>) => {
    if (!simRef.current) return;
    simRef.current.setInputValuesBatch(inputs);
    setSimTick((t) => t + 1);
  };

  const handleOpenVhd = useCallback(async () => {
    setFileMenuOpen(false);
    if (window.vhdlDesktop) {
      const res = await window.vhdlDesktop.openVhd();
      if (res) {
        setExplicitCompiled(true);
        setActiveExampleId('custom');
        setSelectedEntity(undefined);
        setCode(res.content);
        showToast(`Opened ${res.name}`);
      }
    } else {
      fileInputRef.current?.click();
    }
  }, [showToast]);

  const handleSaveVhd = useCallback(async () => {
    setFileMenuOpen(false);
    const defaultName = `${compileResult.design.topEntity || 'circuit'}.vhd`;
    if (window.vhdlDesktop) {
      const saved = await window.vhdlDesktop.saveVhd({ defaultName, content: code });
      if (saved) showToast('Saved VHDL file');
    } else {
      const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = defaultName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }, [code, compileResult.design.topEntity, showToast]);

  // Listen for Electron native menu shortcuts (Open, Save, Compile, Toggle Examples)
  useEffect(() => {
    if (!window.vhdlDesktop) return;
    const unsubOpen = window.vhdlDesktop.onMenuOpen(() => {
      void handleOpenVhd();
    });
    const unsubSave = window.vhdlDesktop.onMenuSave(() => {
      void handleSaveVhd();
    });
    const unsubCompile = window.vhdlDesktop.onMenuCompile(() => {
      handleCompileNow();
    });
    const unsubExamples = window.vhdlDesktop.onMenuToggleExamples(() => {
      setExamplesOpen((v) => !v);
    });
    return () => {
      unsubOpen();
      unsubSave();
      unsubCompile();
      unsubExamples();
    };
  }, [handleOpenVhd, handleSaveVhd, handleCompileNow]);

  const handleUploadVhdFallback = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setExplicitCompiled(true);
        setActiveExampleId('custom');
        setSelectedEntity(undefined);
        setCode(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleShareCode = async () => {
    setFileMenuOpen(false);
    try {
      const bytes = new TextEncoder().encode(code);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      const encoded = btoa(bin);
      if (window.location.protocol === 'file:') {
        showToast('Share links work in Web Mode (save .vhd in Desktop)');
        return;
      }
      const baseUrl = window.location.href.split('#')[0];
      const url = `${baseUrl}#code=${encoded}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        showToast('Share link copied');
      } else {
        showToast('Clipboard unavailable');
      }
    } catch {
      showToast('Copy unavailable');
    }
  };

  const toggleDrawer = (tool: Exclude<DrawerTool, null>) => {
    setActiveDrawer((cur) => (cur === tool ? null : tool));
  };

  const categories: Array<'Gates' | 'Combinational' | 'Arithmetic' | 'Sequential' | 'Testbench'> = [
    'Gates',
    'Combinational',
    'Arithmetic',
    'Sequential',
    'Testbench',
  ];

  const sim = simRef.current;

  // Before Compile is clicked, only surface major blocking errors (avoid nagging at each step)
  const visibleDiagnostics = useMemo(() => {
    if (explicitCompiled) return compileResult.diagnostics;
    return compileResult.diagnostics.filter((d) => d.severity === 'error');
  }, [compileResult.diagnostics, explicitCompiled]);

  const visibleErrorCount = visibleDiagnostics.filter((d) => d.severity === 'error').length;
  const visibleWarnCount = visibleDiagnostics.filter((d) => d.severity === 'warning').length;
  const problemLogs = useMemo(() => {
    if (!sim) return [];
    // Show note/stdout logs (testbench pass reports & textio) in addition to warnings/errors;
    // normal clean combinational compiles emit zero logs so console remains completely clear!
    return sim.logs;
  }, [sim, simTick]);
  const isRunCompletelyClean =
    visibleErrorCount === 0 &&
    visibleWarnCount === 0 &&
    !sim?.runtimeError &&
    problemLogs.length === 0;

  return (
    <div className="app-shell">
      {/* Slim Top Toolbar */}
      <header className="topbar">
        <div className="brand">
          <button
            className={`btn btn-ghost ${examplesOpen ? 'active-toggle' : ''}`}
            onClick={() => setExamplesOpen((v) => !v)}
            title="Toggle Examples Library (roll in/out)"
          >
            <PanelLeft size={15} /> Examples
          </button>

          <div className="brand-title">
            <svg width="18" height="18" viewBox="0 0 64 64" aria-hidden="true">
              <rect width="64" height="64" rx="10" fill="#1e1e1e" stroke="#454545" strokeWidth="3" />
              <line x1="6" y1="32" x2="18" y2="32" stroke="#d4d4d4" strokeWidth="4" />
              <polygon points="18,16 42,32 18,48" fill="#2d2d30" stroke="#e5e5e5" strokeWidth="4" />
              <circle cx="47" cy="32" r="5" fill="#1e1e1e" stroke="#e5e5e5" strokeWidth="4" />
              <line x1="52" y1="32" x2="60" y2="32" stroke="#d4d4d4" strokeWidth="4" />
            </svg>
            <span>VHDL Studio</span>
          </div>

          {compileResult.design.availableEntities.length > 1 && (
            <select
              className="select-compact"
              value={compileResult.design.topEntity}
              onChange={(e) => setSelectedEntity(e.target.value)}
              title="Select top-level entity"
            >
              {compileResult.design.availableEntities.map((ent) => (
                <option key={ent.name} value={ent.name}>
                  {ent.name} ({ent.portCount === 0 ? 'TB' : `${ent.portCount}p`})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="toolbar-group">
          {toast && <span className="pill">{toast}</span>}

          <button className="btn btn-primary" onClick={handleCompileNow}>
            <Play size={13} /> Compile
          </button>

          {/* Nice Roll-Out Panel Toggles (hide away cleanly when clicked again) */}
          <button
            className={`btn btn-ghost ${activeDrawer === 'waveform' ? 'active-toggle' : ''}`}
            onClick={() => toggleDrawer('waveform')}
            title="Roll out/in Timing Waveform"
          >
            <Activity size={14} /> Waveform
          </button>

          <button
            className={`btn btn-ghost ${activeDrawer === 'truth' ? 'active-toggle' : ''}`}
            onClick={() => toggleDrawer('truth')}
            title="Roll out/in Truth Table"
          >
            <Table2 size={14} /> Truth Table
          </button>

          <button
            className={`btn btn-ghost ${activeDrawer === 'guide' ? 'active-toggle' : ''}`}
            onClick={() => toggleDrawer('guide')}
            title="Roll out/in Coding Guide, Snippets & IEEE Libraries"
          >
            <BookOpen size={14} /> Guide
          </button>

          {/* Clean File Menu */}
          <div ref={fileMenuRef} style={{ position: 'relative' }}>
            <button
              className={`btn btn-ghost ${fileMenuOpen ? 'active-toggle' : ''}`}
              onClick={() => setFileMenuOpen((v) => !v)}
            >
              File <ChevronDown size={13} />
            </button>
            {fileMenuOpen && (
              <div className="dropdown-menu">
                <button
                  className="dropdown-item"
                  onClick={() => {
                    setFileMenuOpen(false);
                    setActiveExampleId('custom');
                    setSelectedEntity(undefined);
                    setCode(BLANK_CIRCUIT);
                  }}
                >
                  <FilePlus2 size={14} /> New Blank Circuit
                </button>
                <button className="dropdown-item" onClick={handleOpenVhd}>
                  <FolderOpen size={14} /> Open .vhd...
                </button>
                <button className="dropdown-item" onClick={handleSaveVhd}>
                  <Download size={14} /> Save .vhd...
                </button>
                <div className="dropdown-sep" />
                <button className="dropdown-item" onClick={handleShareCode}>
                  <Share2 size={14} /> Copy Share URL
                </button>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".vhd,.vhdl,.txt"
            style={{ display: 'none' }}
            onChange={handleUploadVhdFallback}
          />
        </div>
      </header>

      {/* Main Resizable 3-Column Workbench */}
      <main ref={workbenchRef} className="workbench-flex">
        {/* 1. LEFT: Examples Library (rolls in/out smoothly) */}
        <aside
          className={`sidebar-pane ${isDragging ? '' : 'animated'}`}
          style={{
            width: examplesOpen ? leftWidth : 0,
            opacity: examplesOpen ? 1 : 0,
            borderRightWidth: examplesOpen ? 1 : 0,
          }}
        >
          <div className="pane-header">
            <span>Examples Library</span>
            <span style={{ fontSize: 10, color: '#858585' }}>{VHDL_EXAMPLES.length}</span>
          </div>
          <div className="pane-body">
            {categories.map((cat) => {
              const items = VHDL_EXAMPLES.filter((e) => e.category === cat);
              return (
                <div key={cat}>
                  <div className="example-cat">{cat}</div>
                  {items.map((ex) => (
                    <button
                      key={ex.id}
                      className={`example-item ${activeExampleId === ex.id ? 'active' : ''}`}
                      onClick={() => handleSelectExample(ex.id)}
                    >
                      <div className="example-title">
                        <span>{ex.title}</span>
                      </div>
                      <div className="example-desc">{ex.description}</div>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </aside>

        {examplesOpen && (
          <div
            className={`splitter-v ${isDragging ? 'dragging' : ''}`}
            onMouseDown={startDragLeft}
            title="Drag to resize Examples panel"
          />
        )}

        {/* 2. MIDDLE: Code Editor + Compiler Diagnostic Console Underneath */}
        <section
          ref={middleRef}
          className="middle-pane"
          style={{ width: middleWidth }}
        >
          <div className="pane-header">
            <span className="mono" style={{ textTransform: 'none', color: '#cccccc' }}>
              {compileResult.design.topEntity ? `${compileResult.design.topEntity}.vhd` : 'design.vhd'}
            </span>
            <span style={{ fontSize: 10.5, textTransform: 'none', color: '#858585' }}>
              {compileResult.guidance.detectedStyle}
            </span>
          </div>

          <CodeEditor
            ref={editorRef}
            value={code}
            onChange={(next) => {
              setExplicitCompiled(false);
              setCode(next);
              if (activeExampleId !== 'custom') setActiveExampleId('custom');
            }}
            diagnostics={visibleDiagnostics}
            onApplyFix={handleApplyFix}
          />

          <div
            className={`splitter-h ${isDragging ? 'dragging' : ''}`}
            onMouseDown={startDragConsole}
            title="Drag to resize Compiler Diagnostic Console"
          />

          <div
            className={`console-drawer ${isDragging ? '' : 'animated'}`}
            style={{ height: consoleOpen ? consoleHeight : 32 }}
          >
            <div
              className="pane-header"
              style={{ cursor: 'pointer' }}
              onClick={() => setConsoleOpen((v) => !v)}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                Compiler & Diagnostic Console
                <span className={`pill ${visibleErrorCount === 0 ? 'pill-ok' : 'pill-err'}`}>
                  {visibleErrorCount} err
                </span>
                {visibleWarnCount > 0 && (
                  <span className="pill pill-warn">{visibleWarnCount} warn</span>
                )}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {consoleOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </span>
            </div>

            {consoleOpen && (
              <div className="pane-body">
                {!isRunCompletelyClean && (
                  <>
                    {sim?.runtimeError && (
                      <div className="diag-item" style={{ color: '#f48771' }}>
                        <span>Runtime Halt: {sim.runtimeError}</span>
                      </div>
                    )}

                    {visibleDiagnostics.map((d, i) => (
                      <div
                        key={i}
                        className="diag-item"
                        onClick={() => editorRef.current?.focusLine(d.span.line, d.span.col)}
                      >
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {d.severity === 'error' ? (
                              <AlertCircle size={13} color="#f44747" />
                            ) : (
                              <AlertTriangle size={13} color="#cca700" />
                            )}
                            <span className="mono" style={{ fontSize: 11, color: '#858585' }}>
                              Ln {d.span.line}:{d.span.col} [{d.code}]
                            </span>
                            <span style={{ color: d.severity === 'error' ? '#f48771' : '#dcdcaa', fontWeight: 500 }}>
                              {d.message}
                            </span>
                          </div>
                          {explicitCompiled && d.hint && <div className="diag-hint">Tip: {d.hint}</div>}
                        </div>
                        {explicitCompiled && d.fix && (
                          <button
                            className="btn btn-xs"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              handleApplyFix(d.fix!);
                            }}
                          >
                            <Wrench size={11} /> {d.fix.title}
                          </button>
                        )}
                      </div>
                    ))}

                    {problemLogs.length > 0 && (
                      <div style={{ padding: '6px 10px', borderTop: '1px solid #2b2b2b' }}>
                        {problemLogs.map((entry, idx) => (
                          <div
                            key={idx}
                            className="mono"
                            style={{
                              fontSize: 11.5,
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
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </section>

        <div
          className={`splitter-v ${isDragging ? 'dragging' : ''}`}
          onMouseDown={startDragMiddleRight}
          title="Drag to resize Code vs Gate Diagrams"
        />

        {/* 3. RIGHT: Gate Diagrams & Live Circuit Simulator */}
        <section className="right-pane">
          <div className="pane-header">
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Cpu size={13} /> Gate Structure & Live Simulation
            </span>
            <span className={`pill ${compileResult.success ? 'pill-ok' : 'pill-err'}`}>
              {compileResult.success ? 'Live' : 'Fix Errors'}
            </span>
          </div>

          <HardwareLabBar
            design={compileResult.design}
            simulator={sim}
            simTick={simTick}
            autoClockPort={autoClockPort}
            onToggleAutoClock={(portName) =>
              setAutoClockPort((cur) => (cur === portName ? null : portName))
            }
            onSetInput={handleSetInput}
            onPulseClock={handlePulseClock}
            onResetSim={handleResetSim}
            onRunTestbench={handleRunTestbench}
          />

          <div className="pane-body">
            <ErrorBoundary fallbackTitle="Gate diagram recovered from an unexpected syntax state">
              <SchematicView
                graph={liveSchematic}
                simulator={sim}
                simTick={simTick}
                gateLevel={gateLevel}
                onToggleGateLevel={() => setGateLevel((g) => !g)}
                onToggleInput={handleToggleInput}
              />
            </ErrorBoundary>
          </div>

          {/* Roll-out Drawer for Waveform / Truth Table / Guide */}
          <div className={`rollout-drawer ${activeDrawer ? 'open' : ''}`}>
            <div className="pane-header">
              <span>
                {activeDrawer === 'waveform'
                  ? 'Timing Waveform'
                  : activeDrawer === 'truth'
                  ? 'Truth Table'
                  : activeDrawer === 'guide'
                  ? 'Coding Guide & IEEE Libraries'
                  : ''}
              </span>
              <button className="btn btn-ghost btn-xs" onClick={() => setActiveDrawer(null)} title="Roll away">
                <X size={14} />
              </button>
            </div>
            <div className="pane-body">
              {activeDrawer === 'waveform' && (
                <WaveformView design={compileResult.design} samples={sim?.waveform ?? []} />
              )}
              {activeDrawer === 'truth' && (
                <TruthTableView
                  truthTable={compileResult.truthTable}
                  simulator={sim}
                  simTick={simTick}
                  onApplyRowInputs={handleApplyTruthRow}
                />
              )}
              {activeDrawer === 'guide' && (
                <GuidancePanel
                  guidance={compileResult.guidance}
                  isOnline={isOnline}
                  onInsertSnippet={(snippet) => {
                    editorRef.current?.insertText(snippet);
                  }}
                />
              )}
            </div>
          </div>
        </section>
      </main>

      {/* VS Code Bottom Status Bar */}
      <footer className="status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span>
            {compileResult.success ? '✓ Ready' : `✕ ${compileResult.errorCount} Error(s)`}
          </span>
          <span>{compileResult.design.topEntity || 'No Entity'}</span>
          <span>{compileResult.guidance.detectedStyle}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span>{window.vhdlDesktop?.isDesktop ? 'Desktop App' : 'Web Mode'}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {isOnline ? <Wifi size={11} /> : <WifiOff size={11} />}
            {isOnline ? 'Online + Offline' : 'Offline Mode'}
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
