import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  AlignLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cpu,
  Download,
  FilePlus2,
  FolderOpen,
  Moon,
  PanelLeft,
  Play,
  Plus,
  Share2,
  Sun,
  Table2,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { CompileResult, compileVhdl, createSimulator, Diagnostic, extractSchematic, VhdlSimulator } from './compiler';
import { formatVhdl } from './compiler/formatter';
import { CodeEditor, CodeEditorHandle } from './components/CodeEditor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GuidancePanel } from './components/GuidancePanel';
import { HardwareLabBar } from './components/HardwareLabBar';
import { MobileApp, SavedVhdlFile } from './components/MobileApp';
import { SchematicView } from './components/SchematicView';
import { TruthTableView } from './components/TruthTableView';
import { WaveformView } from './components/WaveformView';
import { VHDL_EXAMPLES } from './examples/presets';
import { isAndroidApp } from './types/android';

type BottomTool = 'waveform' | 'truth' | null;

interface SaveVhdResult {
  ok: boolean;
  filePath?: string;
  canceled?: boolean;
  error?: string;
}

declare global {
  interface Window {
    vhdlDesktop?: {
      isDesktop: boolean;
      openVhd: () => Promise<{ filePath: string; name: string; content: string } | null>;
      saveVhd: (payload: { defaultName: string; content: string }) => Promise<SaveVhdResult | string | null>;
      onMenuOpen: (cb: () => void) => () => void;
      onMenuSave: (cb: () => void) => () => void;
      onMenuCompile: (cb: () => void) => () => void;
      onMenuToggleExamples: (cb: () => void) => () => void;
    };
  }
}

interface PersistedTab {
  id: string;
  code: string;
  savedCode: string;
  label: string;
  activeExampleId: string;
  selectedEntity?: string;
}

interface PersistedWorkspace {
  activeTabId: string;
  tabs: PersistedTab[];
}

interface TabSession extends PersistedTab {
  compileResult: CompileResult;
  explicitCompiled: boolean;
}

interface SimEntry {
  sim: VhdlSimulator | null;
  error: string | null;
}

const LEGACY_STORAGE_KEY = 'vhdl_studio_autosave_v1';
const TABS_STORAGE_KEY = 'vhdl_studio_tabs_v1';
const SAVED_FILES_STORAGE_KEY = 'vhdl_studio_saved_v1';
const DEFAULT_LEFT_W = 225;
const DEFAULT_MID_W = 530;
const DEFAULT_CONSOLE_H = 170;
const DEFAULT_BOTTOM_H = 260;

function loadInitialSavedFiles(): SavedVhdlFile[] {
  try {
    const raw = localStorage.getItem(SAVED_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (f): f is SavedVhdlFile =>
        typeof f?.id === 'string' &&
        typeof f?.name === 'string' &&
        typeof f?.code === 'string' &&
        typeof f?.updatedAt === 'number'
    );
  } catch {
    return [];
  }
}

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

let tabCounter = 1;
function createTabId(): string {
  return `tab_${Date.now()}_${tabCounter++}`;
}

function buildTabSession(opts: {
  id?: string;
  code: string;
  savedCode?: string;
  label?: string;
  activeExampleId: string;
  selectedEntity?: string;
  explicitCompiled?: boolean;
}): TabSession {
  const compileResult = compileVhdl(opts.code, opts.selectedEntity, true, {
    skipSchematic: true,
  });
  return {
    id: opts.id ?? createTabId(),
    code: opts.code,
    savedCode: opts.savedCode ?? opts.code,
    label: opts.label ?? '',
    activeExampleId: opts.activeExampleId,
    selectedEntity: opts.selectedEntity,
    compileResult,
    explicitCompiled: opts.explicitCompiled ?? true,
  };
}

function getTabDisplayName(tab: TabSession): string {
  if (tab.label) return tab.label;
  if (tab.compileResult.design.topEntity) return `${tab.compileResult.design.topEntity}.vhd`;
  return 'design.vhd';
}

function getInitialWorkspace(): { tabs: TabSession[]; activeTabId: string; hasSharedTab: boolean } {
  let baseTabs: PersistedTab[] = [];
  let activeTabId = '';

  try {
    const rawTabs = localStorage.getItem(TABS_STORAGE_KEY);
    if (rawTabs) {
      const parsed = JSON.parse(rawTabs) as Partial<PersistedWorkspace>;
      if (Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
        baseTabs = parsed.tabs
          .filter((t): t is PersistedTab => typeof t?.code === 'string' && typeof t?.id === 'string')
          .map((t) => ({
            id: t.id,
            code: t.code,
            savedCode: typeof t.savedCode === 'string' ? t.savedCode : t.code,
            label: typeof t.label === 'string' ? t.label : '',
            activeExampleId: typeof t.activeExampleId === 'string' ? t.activeExampleId : 'custom',
            selectedEntity: typeof t.selectedEntity === 'string' ? t.selectedEntity : undefined,
          }));
        activeTabId = typeof parsed.activeTabId === 'string' ? parsed.activeTabId : '';
      }
    }

    if (baseTabs.length === 0) {
      const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacy && legacy.trim().length > 0) {
        const match = VHDL_EXAMPLES.find((e) => e.code === legacy);
        const id = createTabId();
        baseTabs = [
          {
            id,
            code: legacy,
            savedCode: legacy,
            label: '',
            activeExampleId: match ? match.id : 'custom',
          },
        ];
        activeTabId = id;
      }
    }
  } catch {
    // ignore storage decode errors
  }

  if (baseTabs.length === 0) {
    const id = createTabId();
    baseTabs = [
      {
        id,
        code: VHDL_EXAMPLES[0].code,
        savedCode: VHDL_EXAMPLES[0].code,
        label: '',
        activeExampleId: VHDL_EXAMPLES[0].id,
      },
    ];
    activeTabId = id;
  }

  const sessions = baseTabs.map((t) =>
    buildTabSession({
      id: t.id,
      code: t.code,
      savedCode: t.savedCode,
      label: t.label,
      activeExampleId: t.activeExampleId,
      selectedEntity: t.selectedEntity,
      explicitCompiled: true,
    })
  );

  // Open #code= share links in a dedicated new tab so autosaved work is never overwritten
  let hasSharedTab = false;
  try {
    if (window.location.hash.startsWith('#code=')) {
      const encoded = window.location.hash.slice(6);
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const decoded = new TextDecoder().decode(bytes);
      if (decoded.trim().length > 0) {
        const shared = buildTabSession({
          code: decoded,
          savedCode: decoded,
          label: 'shared.vhd',
          activeExampleId: 'custom',
          explicitCompiled: true,
        });
        sessions.push(shared);
        activeTabId = shared.id;
        hasSharedTab = true;
      }
    }
  } catch {
    // ignore malformed hash
  }

  if (!sessions.some((s) => s.id === activeTabId)) {
    activeTabId = sessions[0].id;
  }

  return { tabs: sessions, activeTabId, hasSharedTab };
}

function initSimEntry(res: CompileResult): SimEntry {
  if (!res.success) return { sim: null, error: null };
  try {
    const sim = createSimulator(res);
    if (res.design.isTestbench) {
      sim.runUntil(200_000_000n);
    }
    return { sim, error: null };
  } catch (err) {
    return {
      sim: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function App() {
  const initial = useMemo(() => getInitialWorkspace(), []);
  const [tabs, setTabs] = useState<TabSession[]>(initial.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initial.activeTabId);
  const [savedFiles, setSavedFiles] = useState<SavedVhdlFile[]>(() => loadInitialSavedFiles());
  const [gateLevel, setGateLevel] = useState<boolean>(true);
  const [activeBottomTool, setActiveBottomTool] = useState<BottomTool>(null);
  const [bottomPanelHeight, setBottomPanelHeight] = useState<number>(DEFAULT_BOTTOM_H);
  const [guideOpen, setGuideOpen] = useState<boolean>(false);
  const [fileMenuOpen, setFileMenuOpen] = useState<boolean>(false);

  // Roll-in / roll-out collapsible panels + resizable sizes (Module Rack & categories start retracted)
  const [examplesOpen, setExamplesOpen] = useState<boolean>(false);
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});
  const [leftWidth, setLeftWidth] = useState<number>(DEFAULT_LEFT_W);
  const [middleWidth, setMiddleWidth] = useState<number>(DEFAULT_MID_W);
  const [consoleOpen, setConsoleOpen] = useState<boolean>(true);
  const [consoleHeight, setConsoleHeight] = useState<number>(DEFAULT_CONSOLE_H);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isMobileLayout, setIsMobileLayout] = useState<boolean>(
    typeof window !== 'undefined' ? isAndroidApp() || window.innerWidth <= 820 : false
  );
  const [theme, setTheme] = useState<'carbon' | 'paper'>(() => {
    try {
      return localStorage.getItem('vhdl_studio_theme_v2') === 'paper' ? 'paper' : 'carbon';
    } catch {
      return 'carbon';
    }
  });
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('vhdl_studio_theme_v2', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'carbon' ? 'paper' : 'carbon'));
  }, []);
  const [swUpdateAvailable, setSwUpdateAvailable] = useState<boolean>(false);

  const simsRef = useRef<Map<string, SimEntry>>(new Map());
  const [simTick, setSimTick] = useState<number>(0);
  const [autoClockPort, setAutoClockPort] = useState<string | null>(null);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const middleRef = useRef<HTMLElement | null>(null);
  const rightPaneRef = useRef<HTMLElement | null>(null);
  const fileMenuRef = useRef<HTMLDivElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const lastCompiledRef = useRef<Map<string, { code: string; entity?: string }>>(new Map());

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  // Initialize simulator instances for initially restored tabs
  useEffect(() => {
    for (const tab of initial.tabs) {
      simsRef.current.set(tab.id, initSimEntry(tab.compileResult));
      lastCompiledRef.current.set(tab.id, { code: tab.code, entity: tab.selectedEntity });
    }
    setSimTick((t) => t + 1);
    // Clean #code= hash after importing into its own tab so refreshes keep user state cleanly
    if (initial.hasSharedTab && window.history?.replaceState) {
      window.history.replaceState(null, '', window.location.href.split('#')[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  // Persist saved VHDL library cleanly to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(SAVED_FILES_STORAGE_KEY, JSON.stringify(savedFiles));
    } catch {
      // ignore storage quota errors
    }
  }, [savedFiles]);

  // Persist open tabs & active tab cleanly to localStorage
  useEffect(() => {
    try {
      const payload: PersistedWorkspace = {
        activeTabId: activeTab.id,
        tabs: tabs.map((t) => ({
          id: t.id,
          code: t.code,
          savedCode: t.savedCode,
          label: t.label,
          activeExampleId: t.activeExampleId,
          selectedEntity: t.selectedEntity,
        })),
      };
      localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(payload));
      localStorage.setItem(LEGACY_STORAGE_KEY, activeTab.code);
    } catch {
      // ignore storage quota errors
    }
  }, [tabs, activeTab]);

  // Clamp panel widths/heights on container resize (handles DevTools docking too)
  useEffect(() => {
    const clampSizes = () => {
      const totalW = workbenchRef.current?.clientWidth ?? window.innerWidth;
      const effLeft = examplesOpen ? Math.min(leftWidth, Math.max(150, totalW - 560)) : 0;
      const maxMid = Math.max(320, totalW - effLeft - 320);
      if (examplesOpen && effLeft !== leftWidth) setLeftWidth(effLeft);
      if (middleWidth > maxMid) setMiddleWidth(maxMid);
      else if (totalW >= 1200 && middleWidth < 400) setMiddleWidth(DEFAULT_MID_W);
      const rightH = rightPaneRef.current?.clientHeight;
      if (rightH && rightH > 320) {
        const maxBottom = Math.max(120, rightH - 220);
        if (bottomPanelHeight > maxBottom) setBottomPanelHeight(maxBottom);
      }
    };
    window.addEventListener('resize', clampSizes);
    const el = workbenchRef.current;
    let ro: ResizeObserver | undefined;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(clampSizes);
      ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', clampSizes);
      ro?.disconnect();
    };
  }, [examplesOpen, leftWidth, middleWidth, bottomPanelHeight]);

  useEffect(() => {
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    const onSwUpdate = () => setSwUpdateAvailable(true);
    const onViewportResize = () => setIsMobileLayout(isAndroidApp() || window.innerWidth <= 820);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    window.addEventListener('vhdl-sw-update', onSwUpdate);
    window.addEventListener('resize', onViewportResize);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
      window.removeEventListener('vhdl-sw-update', onSwUpdate);
      window.removeEventListener('resize', onViewportResize);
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

  const cancelPendingDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const setSimForTab = useCallback((tabId: string, res: CompileResult): SimEntry => {
    const entry = initSimEntry(res);
    simsRef.current.set(tabId, entry);
    setSimTick((t) => t + 1);
    return entry;
  }, []);

  // Debounced auto-compile for the active tab (gateLevel intentionally omitted so toggling never resets debounce)
  useEffect(() => {
    const targetId = activeTab.id;
    const targetCode = activeTab.code;
    const targetEntity = activeTab.selectedEntity;
    const last = lastCompiledRef.current.get(targetId);
    if (last && last.code === targetCode && last.entity === targetEntity) {
      return;
    }

    cancelPendingDebounce();
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      lastCompiledRef.current.set(targetId, { code: targetCode, entity: targetEntity });
      const res = compileVhdl(targetCode, targetEntity, true, { skipSchematic: true });
      setTabs((prev) =>
        prev.map((t) => (t.id === targetId ? { ...t, compileResult: res } : t))
      );
      setSimForTab(targetId, res);
    }, 750);

    return () => {
      cancelPendingDebounce();
    };
  }, [activeTab.id, activeTab.code, activeTab.selectedEntity, cancelPendingDebounce, setSimForTab]);

  // Extract schematic once from active tab's compiled design (instant toggle between Gate Symbols / RTL Blocks)
  const liveSchematic = useMemo(
    () => extractSchematic(activeTab.compileResult.design, gateLevel),
    [activeTab.compileResult.design, gateLevel]
  );

  useEffect(() => {
    const entry = simsRef.current.get(activeTab.id);
    if (!autoClockPort || !entry?.sim) return;
    const clkPort = activeTab.compileResult.design.ports.find(
      (p) => (p.mode === 'in' || p.mode === 'inout') && p.name.toLowerCase() === autoClockPort.toLowerCase()
    );
    if (!clkPort) {
      setAutoClockPort(null);
      return;
    }
    const id = window.setInterval(() => {
      const curEntry = simsRef.current.get(activeTab.id);
      if (curEntry?.sim) {
        curEntry.sim.pulseClock(clkPort.name, 2);
        setSimTick((t) => t + 1);
      }
    }, 650);
    return () => window.clearInterval(id);
  }, [autoClockPort, activeTab.id, activeTab.compileResult.design.ports]);

  // Pointer-based drag splitters (works for mouse & touch)
  const startPointerDrag = (
    e: React.PointerEvent,
    onMoveDelta: (dx: number, dy: number) => void
  ) => {
    e.preventDefault();
    dragCleanupRef.current?.();
    setIsDragging(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const onMove = (mv: PointerEvent) => {
      onMoveDelta(mv.clientX - startX, mv.clientY - startY);
    };
    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = onUp;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startDragLeft = (e: React.PointerEvent) => {
    const baseW = examplesOpen ? leftWidth : 0;
    startPointerDrag(e, (dx) => {
      const next = Math.max(150, Math.min(380, baseW + dx));
      setExamplesOpen(true);
      setLeftWidth(next);
    });
  };

  const startDragMiddleRight = (e: React.PointerEvent) => {
    const baseW = middleWidth;
    const maxW = Math.max(
      320,
      (workbenchRef.current?.clientWidth ?? 1200) - (examplesOpen ? leftWidth : 0) - 280
    );
    startPointerDrag(e, (dx) => {
      setMiddleWidth(Math.max(260, Math.min(maxW, baseW + dx)));
    });
  };

  const startDragConsole = (e: React.PointerEvent) => {
    const baseH = consoleOpen ? consoleHeight : 32;
    const maxH = Math.max(160, (middleRef.current?.clientHeight ?? 600) - 160);
    startPointerDrag(e, (_dx, dy) => {
      setConsoleOpen(true);
      setConsoleHeight(Math.max(80, Math.min(maxH, baseH - dy)));
    });
  };

  const startDragBottomSplit = (e: React.PointerEvent) => {
    const baseH = bottomPanelHeight;
    const maxH = Math.max(140, (rightPaneRef.current?.clientHeight ?? 700) - 220);
    startPointerDrag(e, (_dx, dy) => {
      setBottomPanelHeight(Math.max(120, Math.min(maxH, baseH - dy)));
    });
  };

  const compileTabImmediate = useCallback(
    (
      tabId: string,
      nextCode: string,
      opts?: {
        selectedEntity?: string;
        activeExampleId?: string;
        label?: string;
        savedCode?: string;
        resetEditor?: boolean;
        explicitCompiled?: boolean;
      }
    ): CompileResult => {
      cancelPendingDebounce();
      setAutoClockPort(null);
      const res = compileVhdl(nextCode, opts?.selectedEntity, true, { skipSchematic: true });
      lastCompiledRef.current.set(tabId, { code: nextCode, entity: opts?.selectedEntity });
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? {
                ...t,
                code: nextCode,
                savedCode: opts?.savedCode !== undefined ? opts.savedCode : t.savedCode,
                label: opts?.label !== undefined ? opts.label : t.label,
                activeExampleId:
                  opts?.activeExampleId !== undefined ? opts.activeExampleId : t.activeExampleId,
                selectedEntity: opts?.selectedEntity,
                compileResult: res,
                explicitCompiled: opts?.explicitCompiled ?? true,
              }
            : t
        )
      );
      if (opts?.resetEditor) {
        editorRef.current?.resetDoc(tabId, nextCode);
      }
      setSimForTab(tabId, res);
      return res;
    },
    [cancelPendingDebounce, setSimForTab]
  );

  const openNewTabWithCode = useCallback(
    (opts: {
      code: string;
      label?: string;
      activeExampleId?: string;
      savedCode?: string;
    }) => {
      cancelPendingDebounce();
      setAutoClockPort(null);
      const session = buildTabSession({
        code: opts.code,
        savedCode: opts.savedCode ?? opts.code,
        label: opts.label ?? '',
        activeExampleId: opts.activeExampleId ?? 'custom',
        explicitCompiled: true,
      });
      lastCompiledRef.current.set(session.id, { code: session.code, entity: session.selectedEntity });
      const entry = initSimEntry(session.compileResult);
      simsRef.current.set(session.id, entry);
      setTabs((prev) => [...prev, session]);
      setActiveTabId(session.id);
      setSimTick((t) => t + 1);
      if (session.compileResult.design.isTestbench) {
        setActiveBottomTool('waveform');
      }
      return session;
    },
    [cancelPendingDebounce]
  );

  const handleNewTab = useCallback(() => {
    openNewTabWithCode({
      code: BLANK_CIRCUIT,
      activeExampleId: 'custom',
    });
    showToast('Opened new circuit tab');
  }, [openNewTabWithCode, showToast]);

  const handleSwitchTab = useCallback(
    (nextId: string) => {
      if (nextId === activeTabId) return;
      cancelPendingDebounce();
      setAutoClockPort(null);
      setActiveTabId(nextId);
      setSimTick((t) => t + 1);
    },
    [activeTabId, cancelPendingDebounce]
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      if (target.code !== target.savedCode) {
        const ok = window.confirm(
          `Close "${getTabDisplayName(target)}" with unsaved changes?`
        );
        if (!ok) return;
      }

      cancelPendingDebounce();
      setAutoClockPort(null);
      simsRef.current.delete(tabId);
      lastCompiledRef.current.delete(tabId);
      editorRef.current?.removeDoc(tabId);

      if (tabs.length === 1) {
        const replacement = buildTabSession({
          code: BLANK_CIRCUIT,
          savedCode: BLANK_CIRCUIT,
          activeExampleId: 'custom',
          explicitCompiled: true,
        });
        lastCompiledRef.current.set(replacement.id, {
          code: replacement.code,
          entity: replacement.selectedEntity,
        });
        simsRef.current.set(replacement.id, initSimEntry(replacement.compileResult));
        setTabs([replacement]);
        setActiveTabId(replacement.id);
        setSimTick((t) => t + 1);
        return;
      }

      const idx = tabs.findIndex((t) => t.id === tabId);
      const nextTabs = tabs.filter((t) => t.id !== tabId);
      setTabs(nextTabs);
      if (activeTabId === tabId) {
        const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)];
        setActiveTabId(fallback.id);
      }
      setSimTick((t) => t + 1);
    },
    [tabs, activeTabId, cancelPendingDebounce]
  );

  const handleCompileNow = useCallback(() => {
    const res = compileTabImmediate(activeTab.id, activeTab.code, {
      selectedEntity: activeTab.selectedEntity,
      explicitCompiled: true,
    });
    const simEntry = simsRef.current.get(activeTab.id);
    if (res.errorCount > 0 || res.warningCount > 0 || simEntry?.error) {
      setConsoleOpen(true);
    }
    showToast(
      simEntry?.error
        ? 'Compiled with simulator error'
        : res.success
        ? 'Compiled cleanly'
        : `${res.errorCount} error(s) found`
    );
  }, [activeTab.id, activeTab.code, activeTab.selectedEntity, compileTabImmediate, showToast]);

  const handleSelectExample = (exId: string) => {
    const ex = VHDL_EXAMPLES.find((e) => e.id === exId);
    if (!ex) return;
    const isDirty = activeTab.code !== activeTab.savedCode;
    if (isDirty) {
      const ok = window.confirm(
        `Replace unsaved changes in "${getTabDisplayName(activeTab)}" with "${ex.title}"?\n(Click Cancel and press "+" above the editor to keep your work in its own tab.)`
      );
      if (!ok) return;
    }
    const res = compileTabImmediate(activeTab.id, ex.code, {
      selectedEntity: undefined,
      activeExampleId: ex.id,
      label: '',
      savedCode: ex.code,
      resetEditor: true,
      explicitCompiled: true,
    });
    if (res.design.isTestbench) {
      setActiveBottomTool('waveform');
    } else if (activeBottomTool === 'waveform') {
      setActiveBottomTool(null);
    }
  };

  const handleNewBlankCircuit = () => {
    setFileMenuOpen(false);
    const isDirty = activeTab.code !== activeTab.savedCode;
    if (isDirty) {
      const ok = window.confirm(
        `Replace unsaved changes in "${getTabDisplayName(activeTab)}" with a blank circuit?`
      );
      if (!ok) return;
    }
    compileTabImmediate(activeTab.id, BLANK_CIRCUIT, {
      selectedEntity: undefined,
      activeExampleId: 'custom',
      label: '',
      savedCode: BLANK_CIRCUIT,
      resetEditor: true,
      explicitCompiled: true,
    });
  };

  const handleApplyFix = (fix: NonNullable<Diagnostic['fix']>) => {
    if (activeTab.compileResult.source !== activeTab.code) {
      showToast('Recompiling first — click fix again');
      handleCompileNow();
      return;
    }
    const start = Math.max(0, Math.min(activeTab.code.length, fix.span.offset));
    const end = Math.max(start, Math.min(activeTab.code.length, fix.span.offset + fix.span.length));
    const next = activeTab.code.slice(0, start) + fix.replacement + activeTab.code.slice(end);
    compileTabImmediate(activeTab.id, next, {
      selectedEntity: activeTab.selectedEntity,
      explicitCompiled: true,
    });
  };

  const handleCodeChange = useCallback(
    (next: string) => {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTabId
            ? {
                ...t,
                code: next,
                explicitCompiled: false,
                activeExampleId: t.activeExampleId !== 'custom' ? 'custom' : t.activeExampleId,
              }
            : t
        )
      );
    },
    [activeTabId]
  );

  const handleSetSelectedEntity = (nextEntity: string) => {
    compileTabImmediate(activeTab.id, activeTab.code, {
      selectedEntity: nextEntity,
      explicitCompiled: activeTab.explicitCompiled,
    });
  };

  const activeSimEntry = simsRef.current.get(activeTab.id) ?? { sim: null, error: null };
  const sim = activeSimEntry.sim;
  const simError = activeSimEntry.error;

  const handleSetInput = (portName: string, value: string) => {
    if (!sim) return;
    sim.setInputValue(portName, value);
    setSimTick((t) => t + 1);
  };

  const handleToggleInput = (portName: string) => {
    if (!sim) return;
    const port = activeTab.compileResult.design.ports.find(
      (p) => p.name.toLowerCase() === portName.toLowerCase()
    );
    if (!port) return;
    const cur = sim.getSignalString(port.name);
    if (!port.isVector) {
      if (port.type.scalarKind === 'boolean') {
        sim.setInputValue(port.name, cur.toLowerCase() === 'true' ? 'false' : 'true');
      } else if (port.type.scalarKind === 'integer') {
        const hi = port.type.rangeHigh ?? 15;
        const lo = port.type.rangeLow ?? 0;
        const num = parseInt(cur, 10) || 0;
        sim.setInputValue(port.name, num >= hi ? lo : num + 1);
      } else if (port.type.scalarKind === 'enum' && port.type.enumLiterals?.length) {
        const idx = port.type.enumLiterals.findIndex((l) => l.toLowerCase() === cur.toLowerCase());
        const nextLit = port.type.enumLiterals[(idx + 1) % port.type.enumLiterals.length];
        sim.setInputValue(port.name, nextLit);
      } else {
        sim.setInputValue(port.name, cur === '1' ? '0' : '1');
      }
    } else {
      const maskBits = Math.min(16, port.width);
      const num = /^[01]+$/.test(cur) ? parseInt(cur.slice(-maskBits), 2) : 0;
      const next = (num + 1) % (1 << maskBits);
      const prefix =
        port.width > maskBits
          ? cur.slice(0, port.width - maskBits).padStart(port.width - maskBits, '0')
          : '';
      sim.setInputValue(port.name, prefix + next.toString(2).padStart(maskBits, '0'));
    }
    setSimTick((t) => t + 1);
  };

  const handlePulseClock = (portName: string) => {
    if (!sim) return;
    sim.pulseClock(portName, 2);
    setSimTick((t) => t + 1);
  };

  const handleResetSim = () => {
    if (!sim) return;
    setAutoClockPort(null);
    sim.reset();
    if (activeTab.compileResult.design.isTestbench) {
      sim.runUntil(200_000_000n);
    }
    setSimTick((t) => t + 1);
  };

  const handleRunTestbench = (ns: number) => {
    if (!sim) return;
    sim.reset();
    sim.runUntil(BigInt(ns) * 1_000_000n);
    setSimTick((t) => t + 1);
  };

  const handleApplyTruthRow = (inputs: Record<string, string>) => {
    if (!sim) return;
    sim.setInputValuesBatch(inputs);
    setSimTick((t) => t + 1);
  };

  const loadOpenedFile = useCallback(
    (name: string, content: string) => {
      const isDirty = activeTab.code !== activeTab.savedCode;
      if (isDirty) {
        openNewTabWithCode({ code: content, savedCode: content, label: name });
        showToast(`Opened ${name} in new tab`);
      } else {
        compileTabImmediate(activeTab.id, content, {
          selectedEntity: undefined,
          activeExampleId: 'custom',
          label: name,
          savedCode: content,
          resetEditor: true,
          explicitCompiled: true,
        });
        showToast(`Opened ${name}`);
      }
    },
    [activeTab.id, activeTab.code, activeTab.savedCode, compileTabImmediate, openNewTabWithCode, showToast]
  );

  const handleOpenVhd = useCallback(async () => {
    setFileMenuOpen(false);
    if (window.vhdlDesktop) {
      const res = await window.vhdlDesktop.openVhd();
      if (res) {
        loadOpenedFile(res.name, res.content);
      }
    } else if (window.vhdlAndroid?.openFile) {
      window.vhdlAndroid.openFile();
    } else {
      fileInputRef.current?.click();
    }
  }, [loadOpenedFile]);

  // Receive native Android file open & save callbacks
  useEffect(() => {
    window.__vhdlOnFileOpened = (name: string, content: string) => {
      loadOpenedFile(name, content);
    };
    window.__vhdlOnSaveResult = (ok: boolean, message: string) => {
      if (ok) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === activeTab.id ? { ...t, savedCode: activeTab.code } : t
          )
        );
      }
      if (message) showToast(message);
    };
    return () => {
      delete window.__vhdlOnFileOpened;
      delete window.__vhdlOnSaveResult;
    };
  }, [loadOpenedFile, activeTab.id, activeTab.code, showToast]);

  const handleSaveVhd = useCallback(async () => {
    setFileMenuOpen(false);
    const defaultName = getTabDisplayName(activeTab);
    if (window.vhdlAndroid?.saveFile) {
      window.vhdlAndroid.saveFile(defaultName, 'text/plain', activeTab.code);
      return;
    }
    if (window.vhdlDesktop) {
      const result = await window.vhdlDesktop.saveVhd({ defaultName, content: activeTab.code });
      if (typeof result === 'string') {
        const base = result.split(/[\\/]/).pop() || defaultName;
        setTabs((prev) =>
          prev.map((t) =>
            t.id === activeTab.id ? { ...t, savedCode: activeTab.code, label: base } : t
          )
        );
        showToast('Saved VHDL file');
      } else if (result && typeof result === 'object') {
        if (result.ok) {
          const base = result.filePath?.split(/[\\/]/).pop() || defaultName;
          setTabs((prev) =>
            prev.map((t) =>
              t.id === activeTab.id ? { ...t, savedCode: activeTab.code, label: base } : t
            )
          );
          showToast(`Saved ${base}`);
        } else if (!result.canceled && result.error) {
          showToast(`Save failed: ${result.error}`);
        }
      }
    } else {
      const blob = new Blob([activeTab.code], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = defaultName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, savedCode: activeTab.code } : t))
      );
      showToast(`Downloaded ${defaultName}`);
    }
  }, [activeTab, showToast]);

  const handleBeautify = useCallback(() => {
    const formatted = formatVhdl(activeTab.code);
    if (formatted === activeTab.code) {
      showToast('Already formatted');
      return;
    }
    if (editorRef.current) {
      editorRef.current.replaceAll(formatted);
    } else {
      handleCodeChange(formatted);
    }
    showToast('Formatted VHDL');
  }, [activeTab.code, handleCodeChange, showToast]);

  const handleSaveNamedFile = useCallback(
    (rawName?: string) => {
      const base = (rawName ?? getTabDisplayName(activeTab)).trim() || getTabDisplayName(activeTab);
      const finalName = /\.(vhd|vhdl|txt)$/i.test(base) ? base : `${base}.vhd`;
      const now = Date.now();
      setSavedFiles((prev) => {
        const idx = prev.findIndex((f) => f.name.toLowerCase() === finalName.toLowerCase());
        if (idx >= 0) {
          const updated: SavedVhdlFile = { ...prev[idx], name: finalName, code: activeTab.code, updatedAt: now };
          return [updated, ...prev.filter((_, i) => i !== idx)];
        }
        return [
          { id: `sav_${now}_${Math.random().toString(36).slice(2, 6)}`, name: finalName, code: activeTab.code, updatedAt: now },
          ...prev,
        ];
      });
      setTabs((prev) =>
        prev.map((t) => (t.id === activeTab.id ? { ...t, savedCode: activeTab.code, label: finalName } : t))
      );
      showToast(`Saved ${finalName}`);
    },
    [activeTab, showToast]
  );

  const handleLoadSavedFile = useCallback(
    (fileId: string) => {
      const found = savedFiles.find((f) => f.id === fileId);
      if (!found) return;
      const existing = tabs.find(
        (t) => getTabDisplayName(t).toLowerCase() === found.name.toLowerCase() && t.code === found.code
      );
      if (existing) {
        handleSwitchTab(existing.id);
        showToast(`Opened ${found.name}`);
        return;
      }
      if (activeTab.code !== activeTab.savedCode) {
        openNewTabWithCode({ code: found.code, savedCode: found.code, label: found.name });
        showToast(`Loaded ${found.name} in new tab`);
      } else {
        compileTabImmediate(activeTab.id, found.code, {
          selectedEntity: undefined,
          activeExampleId: 'custom',
          label: found.name,
          savedCode: found.code,
          resetEditor: true,
          explicitCompiled: true,
        });
        showToast(`Loaded ${found.name}`);
      }
    },
    [savedFiles, tabs, activeTab, handleSwitchTab, openNewTabWithCode, compileTabImmediate, showToast]
  );

  const handleDeleteSavedFile = useCallback(
    (fileId: string) => {
      const found = savedFiles.find((f) => f.id === fileId);
      setSavedFiles((prev) => prev.filter((f) => f.id !== fileId));
      if (found) showToast(`Removed ${found.name}`);
    },
    [savedFiles, showToast]
  );

  // Beautify shortcut (Shift+Alt+F) active in both Desktop & Web modes
  useEffect(() => {
    const onFormatKey = (e: KeyboardEvent) => {
      if (e.shiftKey && e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleBeautify();
      }
    };
    window.addEventListener('keydown', onFormatKey);
    return () => window.removeEventListener('keydown', onFormatKey);
  }, [handleBeautify]);

  // Native Electron menu shortcuts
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

  // Web-mode keyboard shortcuts matching Desktop App (Ctrl+O, Ctrl+S, Ctrl+Enter, F5, Ctrl+B)
  useEffect(() => {
    if (window.vhdlDesktop) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'F5' || (mod && e.key === 'Enter')) {
        e.preventDefault();
        handleCompileNow();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveVhd();
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpenVhd();
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setExamplesOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCompileNow, handleSaveVhd, handleOpenVhd]);

  const handleUploadVhdFallback = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        loadOpenedFile(file.name, reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleShareCode = async () => {
    setFileMenuOpen(false);
    if (window.vhdlAndroid?.shareText) {
      window.vhdlAndroid.shareText(getTabDisplayName(activeTab), activeTab.code);
      return;
    }
    try {
      const bytes = new TextEncoder().encode(activeTab.code);
      let bin = '';
      for (const b of bytes) bin += String.fromCharCode(b);
      const encoded = btoa(bin);
      if (window.location.protocol === 'file:') {
        showToast('Share links work in Web Mode (save .vhd in Desktop)');
        return;
      }
      const baseUrl = window.location.href.split('#')[0];
      const url = `${baseUrl}#code=${encoded}`;
      if (url.length > 12000) {
        showToast('Code is too large for a share link — save .vhd instead');
        return;
      }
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

  const toggleBottomTool = (tool: Exclude<BottomTool, null>) => {
    setActiveBottomTool((cur) => (cur === tool ? null : tool));
  };

  const categories: Array<'Gates' | 'Combinational' | 'Arithmetic' | 'Sequential' | 'Testbench'> = [
    'Gates',
    'Combinational',
    'Arithmetic',
    'Sequential',
    'Testbench',
  ];

  // Before Compile is clicked, only surface major blocking errors
  const visibleDiagnostics = useMemo(() => {
    if (activeTab.explicitCompiled) return activeTab.compileResult.diagnostics;
    return activeTab.compileResult.diagnostics.filter((d) => d.severity === 'error');
  }, [activeTab.compileResult.diagnostics, activeTab.explicitCompiled]);

  const visibleErrorCount = visibleDiagnostics.filter((d) => d.severity === 'error').length;
  const visibleWarnCount = visibleDiagnostics.filter((d) => d.severity === 'warning').length;
  const problemLogs = useMemo(() => {
    if (!sim) return [];
    return sim.logs;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim, simTick]);
  const isRunCompletelyClean =
    visibleErrorCount === 0 &&
    visibleWarnCount === 0 &&
    !sim?.runtimeError &&
    !simError &&
    problemLogs.length === 0;

  if (isMobileLayout) {
    return (
      <>
        <MobileApp
          tabs={tabs.map((t) => ({
            id: t.id,
            name: getTabDisplayName(t),
            code: t.code,
            savedCode: t.savedCode,
            activeExampleId: t.activeExampleId,
            selectedEntity: t.selectedEntity,
            compileResult: t.compileResult,
            explicitCompiled: t.explicitCompiled,
          }))}
          activeTab={{
            id: activeTab.id,
            name: getTabDisplayName(activeTab),
            code: activeTab.code,
            savedCode: activeTab.savedCode,
            activeExampleId: activeTab.activeExampleId,
            selectedEntity: activeTab.selectedEntity,
            compileResult: activeTab.compileResult,
            explicitCompiled: activeTab.explicitCompiled,
          }}
          liveSchematic={liveSchematic}
          simulator={sim}
          simError={simError}
          simTick={simTick}
          gateLevel={gateLevel}
          autoClockPort={autoClockPort}
          isOnline={isOnline}
          toast={toast}
          onToggleGateLevel={() => setGateLevel((g) => !g)}
          onToggleAutoClock={(portName) =>
            setAutoClockPort((cur) => (cur === portName ? null : portName))
          }
          onSetInput={handleSetInput}
          onToggleInput={handleToggleInput}
          onPulseClock={handlePulseClock}
          onResetSim={handleResetSim}
          onRunTestbench={handleRunTestbench}
          onApplyTruthRow={handleApplyTruthRow}
          onCodeChange={handleCodeChange}
          onCompileNow={() => {
            const res = compileTabImmediate(activeTab.id, activeTab.code, {
              selectedEntity: activeTab.selectedEntity,
              explicitCompiled: true,
            });
            const entry = simsRef.current.get(activeTab.id);
            return {
              errorCount: res.errorCount,
              simError: entry?.error ?? null,
              isTestbench: res.design.isTestbench,
            };
          }}
          onApplyFix={handleApplyFix}
          onNewTab={handleNewTab}
          onSwitchTab={handleSwitchTab}
          onCloseTab={handleCloseTab}
          onSelectExample={handleSelectExample}
          onResetBlank={handleNewBlankCircuit}
          onOpenFile={() => void handleOpenVhd()}
          onSaveFile={() => void handleSaveVhd()}
          onShareCode={() => void handleShareCode()}
          savedFiles={savedFiles}
          onSaveNamedFile={handleSaveNamedFile}
          onLoadSavedFile={handleLoadSavedFile}
          onDeleteSavedFile={handleDeleteSavedFile}
          onSetSelectedEntity={handleSetSelectedEntity}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".vhd,.vhdl,.txt"
          style={{ display: 'none' }}
          onChange={handleUploadVhdFallback}
        />
      </>
    );
  }

  return (
    <div className="app-shell">
      {/* Machined Instrument Top Deck */}
      <header className="topbar">
        <div className="brand">
          <button
            className={`btn btn-ghost ${examplesOpen ? 'active-toggle' : ''}`}
            onClick={() => setExamplesOpen((v) => !v)}
            title="Toggle Module Cartridge Rack (Ctrl+B)"
          >
            <PanelLeft size={14} /> Rack
          </button>

          <div className="brand-title">
            <svg width="20" height="20" viewBox="0 0 64 64" aria-hidden="true">
              <rect width="64" height="64" rx="8" fill="#171614" stroke="#423e36" strokeWidth="2.5" />
              <line x1="6" y1="32" x2="17" y2="32" stroke="#e0dbd1" strokeWidth="3.5" />
              <polygon points="17,15 41,32 17,49" fill="#24221e" stroke="#f0ede6" strokeWidth="3.5" strokeLinejoin="round" />
              <circle cx="46" cy="32" r="4.5" fill="#171614" stroke="#f0ede6" strokeWidth="3.5" />
              <circle cx="56" cy="32" r="3.5" fill="#6e6a63" />
            </svg>
            <span>VHDL Studio</span>
            <span className="brand-model-tag">HDL-02</span>
          </div>

          {activeTab.compileResult.design.availableEntities.length > 1 && (
            <select
              className="select-compact"
              value={activeTab.compileResult.design.topEntity}
              onChange={(e) => handleSetSelectedEntity(e.target.value)}
              title="Select top-level entity"
            >
              {activeTab.compileResult.design.availableEntities.map((ent) => (
                <option key={ent.name} value={ent.name}>
                  {ent.name} ({ent.portCount === 0 ? 'TB' : `${ent.portCount}p`})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="toolbar-group">
          {swUpdateAvailable && (
            <button
              className="btn btn-xs"
              onClick={() => window.location.reload()}
              title="A cached offline update is ready"
            >
              Update Ready
            </button>
          )}
          {toast && <span className="pill">{toast}</span>}

          <button
            className={`btn btn-ghost ${activeBottomTool === 'waveform' ? 'active-toggle' : ''}`}
            onClick={() => toggleBottomTool('waveform')}
            title="Show/hide Waveform view below the Schematic"
          >
            <Activity size={13} /> Waveform
          </button>

          <button
            className={`btn btn-ghost ${activeBottomTool === 'truth' ? 'active-toggle' : ''}`}
            onClick={() => toggleBottomTool('truth')}
            title="Show/hide Truth Table Datasheet below the Schematic"
          >
            <Table2 size={13} /> Table
          </button>

          <button
            className={`btn btn-ghost ${guideOpen ? 'active-toggle' : ''}`}
            onClick={() => setGuideOpen((v) => !v)}
            title="Roll out/in HDL Reference Manual & IEEE Libraries"
          >
            <BookOpen size={13} /> Manual
          </button>

          <button
            className="btn btn-ghost"
            onClick={toggleTheme}
            title={`Switch to ${theme === 'carbon' ? 'Braun Paper' : 'Carbon OLED'} theme`}
            aria-label="Toggle instrument theme"
          >
            {theme === 'carbon' ? <Sun size={13} /> : <Moon size={13} />}
            {theme === 'carbon' ? 'Paper' : 'OLED'}
          </button>

          {/* Clean File Menu */}
          <div ref={fileMenuRef} style={{ position: 'relative' }}>
            <button
              className={`btn btn-ghost ${fileMenuOpen ? 'active-toggle' : ''}`}
              onClick={() => setFileMenuOpen((v) => !v)}
              aria-expanded={fileMenuOpen}
            >
              File <ChevronDown size={12} />
            </button>
            {fileMenuOpen && (
              <div className="dropdown-menu">
                <button
                  className="dropdown-item"
                  onClick={() => {
                    setFileMenuOpen(false);
                    handleNewTab();
                  }}
                >
                  <Plus size={14} /> New Tab
                </button>
                <button className="dropdown-item" onClick={handleNewBlankCircuit}>
                  <FilePlus2 size={14} /> Reset Tab to Blank
                </button>
                <button className="dropdown-item" onClick={() => void handleOpenVhd()}>
                  <FolderOpen size={14} /> Open .vhd...
                </button>
                <button className="dropdown-item" onClick={() => void handleSaveVhd()}>
                  <Download size={14} /> Save .vhd...
                </button>
                <div className="dropdown-sep" />
                <button className="dropdown-item" onClick={() => void handleShareCode()}>
                  <Share2 size={14} /> Copy Share URL
                </button>
              </div>
            )}
          </div>

          <button className="btn btn-primary" onClick={handleCompileNow} title="Compile & Simulate (F5 / Ctrl+Enter)">
            <Play size={12} fill="currentColor" /> Compile
          </button>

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
            <span>Module Rack</span>
            <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-2)' }}>
              {String(VHDL_EXAMPLES.length).padStart(2, '0')} MOD
            </span>
          </div>
          <div className="pane-body">
            {(() => {
              let rackIdx = 0;
              return categories.map((cat) => {
                const items = VHDL_EXAMPLES.filter((e) => e.category === cat);
                const isCatOpen = Boolean(openCategories[cat]);
                const startIdx = rackIdx;
                rackIdx += items.length;
                return (
                  <div key={cat}>
                    <button
                      type="button"
                      className="example-cat"
                      aria-expanded={isCatOpen}
                      onClick={() =>
                        setOpenCategories((prev) => ({ ...prev, [cat]: !prev[cat] }))
                      }
                    >
                      <span className="example-cat-left">
                        {isCatOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        <span>{cat}</span>
                      </span>
                      <span className="example-cat-count mono">{items.length}</span>
                    </button>
                    {isCatOpen &&
                      items.map((ex, i) => (
                        <button
                          key={ex.id}
                          className={`example-item ${activeTab.activeExampleId === ex.id ? 'active' : ''}`}
                          onClick={() => handleSelectExample(ex.id)}
                        >
                          <span className="example-idx">{String(startIdx + i + 1).padStart(2, '0')}</span>
                          <div>
                            <div className="example-title">
                              <span>{ex.title}</span>
                              {activeTab.activeExampleId === ex.id && <span className="led-pip orange" />}
                            </div>
                            <div className="example-desc">{ex.description}</div>
                          </div>
                        </button>
                      ))}
                  </div>
                );
              });
            })()}
          </div>
        </aside>

        {examplesOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Examples panel"
            className={`splitter-v ${isDragging ? 'dragging' : ''}`}
            onPointerDown={startDragLeft}
            onDoubleClick={() => setLeftWidth(DEFAULT_LEFT_W)}
            title="Drag to resize Examples panel (double-click to reset)"
          />
        )}

        {/* 2. MIDDLE: Multi-Tab Bar + Code Editor + Compiler Diagnostic Console Underneath */}
        <section ref={middleRef} className="middle-pane" style={{ width: middleWidth }}>
          <div className="tab-bar">
            <div className="tab-list" role="tablist" aria-label="Open VHDL circuit tabs">
              {tabs.map((tab) => {
                const isActive = tab.id === activeTab.id;
                const isDirty = tab.code !== tab.savedCode;
                const hasErr = tab.compileResult.errorCount > 0;
                const name = getTabDisplayName(tab);
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    tabIndex={0}
                    aria-selected={isActive}
                    className={`editor-tab ${isActive ? 'active' : ''}`}
                    onClick={() => handleSwitchTab(tab.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSwitchTab(tab.id);
                      }
                    }}
                    title={`${name}${isDirty ? ' (unsaved)' : ''}${hasErr ? ' — has errors' : ''}`}
                  >
                    {hasErr ? (
                      <span className="tab-dot err" aria-hidden="true" />
                    ) : isDirty ? (
                      <span className="tab-dot" aria-hidden="true" />
                    ) : null}
                    <span className="tab-title">{name}</span>
                    <button
                      type="button"
                      className="tab-close"
                      aria-label={`Close ${name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseTab(tab.id);
                      }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="tab-util-btn"
              onClick={handleBeautify}
              aria-label="Beautify VHDL code"
              title="Beautify VHDL code (Shift+Alt+F)"
            >
              <AlignLeft size={12} /> Beautify
            </button>
            <button
              type="button"
              className="tab-add-btn"
              onClick={handleNewTab}
              aria-label="New independent circuit tab"
              title="Open a new independent code & simulation tab"
            >
              <Plus size={14} />
            </button>
          </div>

          <CodeEditor
            ref={editorRef}
            docKey={activeTab.id}
            value={activeTab.code}
            onChange={handleCodeChange}
            diagnostics={visibleDiagnostics}
            onApplyFix={handleApplyFix}
          />

          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize Compiler Diagnostic Console"
            className={`splitter-h ${isDragging ? 'dragging' : ''}`}
            onPointerDown={startDragConsole}
            onDoubleClick={() => setConsoleHeight(DEFAULT_CONSOLE_H)}
            title="Drag to resize Compiler Diagnostic Console (double-click to reset)"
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
                Diagnostic Telemetry
                {visibleErrorCount + (simError ? 1 : 0) > 0 ? (
                  <span className="pill pill-err">
                    {visibleErrorCount + (simError ? 1 : 0)} err
                  </span>
                ) : (
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-2)' }}>
                    0 err
                  </span>
                )}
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
                    {simError && (
                      <div className="diag-item" style={{ color: 'var(--logic-x)' }}>
                        <span>Simulator Init Error: {simError}</span>
                      </div>
                    )}

                    {sim?.runtimeError && (
                      <div className="diag-item" style={{ color: 'var(--logic-x)' }}>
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
                              <AlertCircle size={13} color="var(--logic-x)" />
                            ) : (
                              <AlertTriangle size={13} color="var(--logic-u)" />
                            )}
                            <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-2)' }}>
                              L{d.span.line}:{d.span.col} [{d.code}]
                            </span>
                            <span
                              style={{
                                color: d.severity === 'error' ? 'var(--logic-x)' : 'var(--logic-u)',
                                fontWeight: 600,
                              }}
                            >
                              {d.message}
                            </span>
                          </div>
                          {activeTab.explicitCompiled && d.hint && (
                            <div className="diag-hint">Tip: {d.hint}</div>
                          )}
                        </div>
                        {activeTab.explicitCompiled && d.fix && (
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
                      <div style={{ padding: '6px 10px', borderTop: '1px solid var(--seam)' }}>
                        {problemLogs.map((entry, idx) => (
                          <div
                            key={idx}
                            className="mono"
                            style={{
                              fontSize: 11,
                              color:
                                entry.severity === 'error' || entry.severity === 'failure'
                                  ? 'var(--logic-x)'
                                  : entry.severity === 'warning'
                                  ? 'var(--logic-u)'
                                  : entry.severity === 'stdout'
                                  ? 'var(--syntax-kw)'
                                  : 'var(--logic-1)',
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
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Code vs Gate Diagrams"
          className={`splitter-v ${isDragging ? 'dragging' : ''}`}
          onPointerDown={startDragMiddleRight}
          onDoubleClick={() => setMiddleWidth(DEFAULT_MID_W)}
          title="Drag to resize Code vs Gate Diagrams (double-click to reset)"
        />

        {/* 3. RIGHT: Gate Diagrams (top) + Non-Overlapping Waveform / Truth Table (bottom) */}
        <section ref={rightPaneRef} className="right-pane">
          <div className="pane-header">
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Cpu size={13} /> Schematic
            </span>
            {(simError || !activeTab.compileResult.success) && (
              <span className="pill pill-err">
                {simError ? 'SIM ERR' : 'ERR'}
              </span>
            )}
          </div>

          <HardwareLabBar
            design={activeTab.compileResult.design}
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

          <div className="right-top-schematic">
            <ErrorBoundary fallbackTitle="Gate diagram recovered from an unexpected syntax state">
              <SchematicView
                graph={liveSchematic}
                simulator={sim}
                simTick={simTick}
                gateLevel={gateLevel}
                onToggleGateLevel={() => setGateLevel((g) => !g)}
                onToggleInput={handleToggleInput}
                fitTrigger={activeBottomTool ?? 'none'}
              />
            </ErrorBoundary>
          </div>

          {activeBottomTool && (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize Waveform or Truth Table panel"
                className={`splitter-h ${isDragging ? 'dragging' : ''}`}
                onPointerDown={startDragBottomSplit}
                onDoubleClick={() => setBottomPanelHeight(DEFAULT_BOTTOM_H)}
                title="Drag to resize Waveform / Truth Table (double-click to reset)"
              />
              <div
                className={`right-bottom-panel ${isDragging ? '' : 'animated'}`}
                style={{ height: bottomPanelHeight }}
              >
                <div className="pane-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`tab-switch-btn ${activeBottomTool === 'waveform' ? 'active' : ''}`}
                      onClick={() => setActiveBottomTool('waveform')}
                    >
                      Waveform
                    </button>
                    <button
                      type="button"
                      className={`tab-switch-btn ${activeBottomTool === 'truth' ? 'active' : ''}`}
                      onClick={() => setActiveBottomTool('truth')}
                    >
                      Truth Table
                    </button>
                  </div>
                  <button
                    className="btn btn-ghost btn-xs"
                    onClick={() => setActiveBottomTool(null)}
                    title="Close bottom panel"
                    aria-label="Close Waveform / Truth Table panel"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="pane-body" style={{ overflow: 'hidden' }}>
                  {activeBottomTool === 'waveform' && (
                    <WaveformView
                      design={activeTab.compileResult.design}
                      samples={sim?.waveform ?? []}
                      truncated={sim?.waveformTruncated ?? false}
                      resetKey={activeTab.id}
                    />
                  )}
                  {activeBottomTool === 'truth' && (
                    <TruthTableView
                      truthTable={activeTab.compileResult.truthTable}
                      simulator={sim}
                      simTick={simTick}
                      entityName={activeTab.compileResult.design.topEntity}
                      onApplyRowInputs={handleApplyTruthRow}
                    />
                  )}
                </div>
              </div>
            </>
          )}

          {/* Roll-out Drawer overlay for Coding Guide only */}
          <div className={`rollout-drawer ${guideOpen ? 'open' : ''}`}>
            <div className="pane-header">
              <span>Coding Guide & IEEE Libraries</span>
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => setGuideOpen(false)}
                title="Roll away"
                aria-label="Close Coding Guide"
              >
                <X size={14} />
              </button>
            </div>
            <div className="pane-body">
              {guideOpen && (
                <GuidancePanel
                  guidance={activeTab.compileResult.guidance}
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

      {/* Machined Hardware Status Strip */}
      <footer className="status-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {(simError || !activeTab.compileResult.success) && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--logic-x)' }}>
              <span className="led-pip err" />
              {simError ? 'SIM ERR' : `${activeTab.compileResult.errorCount} ERR`}
            </span>
          )}
          <span>CH:{activeTab.compileResult.design.topEntity || 'NONE'}</span>
          <span>
            {tabs.length} {tabs.length === 1 ? 'BUF' : 'BUFS'}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span>{window.vhdlDesktop?.isDesktop ? 'DESKTOP' : 'WEB'}</span>
          <span>{theme === 'carbon' ? 'OLED' : 'PAPER'}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {isOnline ? <Wifi size={10} /> : <WifiOff size={10} />}
            {isOnline ? 'SYNC/LOCAL' : 'LOCAL ONLY'}
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
