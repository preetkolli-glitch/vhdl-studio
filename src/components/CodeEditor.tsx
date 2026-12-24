import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, closeCompletion, startCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { lintGutter } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { Diagnostic } from '../compiler/types';
import { createVhdlLinter, vhdlCompletions, vhdlLanguage } from '../editor/vhdlLanguage';

export interface CodeEditorHandle {
  focusLine: (line: number, col?: number) => void;
  insertText: (snippet: string, cursorBackOffset?: number) => void;
  undo: () => void;
  redo: () => void;
  focus: () => void;
  replaceAll: (nextValue: string) => void;
  resetDoc: (docKey: string, nextValue: string) => void;
  removeDoc: (docKey: string) => void;
}

interface CodeEditorProps {
  docKey: string;
  value: string;
  onChange: (next: string) => void;
  diagnostics: Diagnostic[];
  onApplyFix: (fix: NonNullable<Diagnostic['fix']>) => void;
  fontSize?: number;
  lineWrap?: boolean;
  mobileMode?: boolean;
}

// Theme-adaptive syntax colors: light purple libraries, bright blue core keywords (user invariant preserved!)
const vhdlHighlight = HighlightStyle.define([
  { tag: tags.namespace, color: 'var(--syntax-lib)', fontWeight: '600' },
  { tag: tags.keyword, color: 'var(--syntax-kw)', fontWeight: '600' },
  { tag: tags.typeName, color: 'var(--syntax-type)' },
  { tag: tags.variableName, color: 'var(--ink-0)' },
  { tag: tags.string, color: 'var(--syntax-str)' },
  { tag: tags.number, color: 'var(--syntax-num)' },
  { tag: tags.comment, color: 'var(--syntax-cmt)', fontStyle: 'italic' },
  { tag: tags.operator, color: 'var(--ink-1)' },
  { tag: tags.attributeName, color: 'var(--ink-1)' },
  { tag: tags.punctuation, color: 'var(--syntax-punct)' },
]);

const instrumentEditorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--editor-bg)',
    color: 'var(--ink-0)',
    height: '100%',
  },
  '.cm-scroller': {
    overflow: 'auto',
    WebkitOverflowScrolling: 'touch',
  },
  '.cm-content': {
    caretColor: 'var(--trigger-ink)',
    padding: '10px 0 64px 0',
    fontFamily: 'var(--font-mono)',
    fontVariantLigatures: 'none',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--chassis-0)',
    color: 'var(--ink-2)',
    borderRight: '1px solid var(--seam)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--chassis-1)',
    color: 'var(--trigger-ink)',
    fontWeight: '700',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--cm-active-line)',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--trigger-ink)',
    borderLeftWidth: '2px',
  },
  '&.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--cm-sel)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--chassis-1)',
    border: '1px solid var(--seam-hi)',
    color: 'var(--ink-0)',
    borderRadius: '3px',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--chassis-3)',
    color: 'var(--ink-0)',
  },
  '.cm-matchingBracket': {
    backgroundColor: 'var(--trigger-glow)',
    outline: '1px solid var(--trigger-ink)',
    color: 'var(--ink-0)',
  },
});

function buildFontTheme(fontSize?: number) {
  return fontSize
    ? EditorView.theme({
        '&': { fontSize: `${fontSize}px` },
        '.cm-content': { fontSize: `${fontSize}px`, lineHeight: '1.52' },
        '.cm-gutters': { fontSize: `${Math.max(10, fontSize - 1.5)}px` },
      })
    : [];
}

export const CodeEditor = React.forwardRef<CodeEditorHandle, CodeEditorProps>(
  ({ docKey, value, onChange, diagnostics, onApplyFix, fontSize, lineWrap = false, mobileMode = false }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const stateCacheRef = useRef<Map<string, EditorState>>(new Map());
    const activeKeyRef = useRef<string>(docKey);
    const diagsRef = useRef<Diagnostic[]>(diagnostics);
    const fixRef = useRef(onApplyFix);
    const onChangeRef = useRef(onChange);
    const fontCompartmentRef = useRef(new Compartment());
    const wrapCompartmentRef = useRef(new Compartment());
    const fontSizeRef = useRef(fontSize);
    const lineWrapRef = useRef(lineWrap);

    diagsRef.current = diagnostics;
    fixRef.current = onApplyFix;
    onChangeRef.current = onChange;
    fontSizeRef.current = fontSize;
    lineWrapRef.current = lineWrap;

    const createEditorState = (doc: string) =>
      EditorState.create({
        doc,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          vhdlLanguage,
          syntaxHighlighting(vhdlHighlight),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          // Click-only autocomplete: Enter always inserts a newline; mouse click / tap accepts a suggestion
          autocompletion({
            override: [vhdlCompletions],
            defaultKeymap: false,
            selectOnOpen: false,
          }),
          lintGutter(),
          createVhdlLinter(
            () => diagsRef.current,
            (fix) => fixRef.current(fix)
          ),
          instrumentEditorTheme,
          fontCompartmentRef.current.of(buildFontTheme(fontSizeRef.current)),
          wrapCompartmentRef.current.of(lineWrapRef.current ? EditorView.lineWrapping : []),
          mobileMode
            ? EditorView.contentAttributes.of({
                autocapitalize: 'off',
                autocorrect: 'off',
                spellcheck: 'false',
                autocomplete: 'off',
              })
            : [],
          keymap.of([
            { key: 'Ctrl-Space', run: startCompletion },
            { key: 'Escape', run: closeCompletion },
            indentWithTab,
            ...closeBracketsKeymap,
            ...searchKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      });

    useImperativeHandle(ref, () => ({
      focusLine: (line: number, col = 1) => {
        const view = viewRef.current;
        if (!view) return;
        const clampedLine = Math.max(1, Math.min(line, view.state.doc.lines));
        const lineInfo = view.state.doc.line(clampedLine);
        const pos = Math.min(lineInfo.to, lineInfo.from + Math.max(0, col - 1));
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
        view.focus();
      },
      insertText: (snippet: string, cursorBackOffset = 0) => {
        const view = viewRef.current;
        if (!view) return;
        const sel = view.state.selection.main;
        const anchor = Math.max(sel.from, sel.from + snippet.length - cursorBackOffset);
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: snippet },
          selection: { anchor },
          effects: EditorView.scrollIntoView(anchor),
        });
        view.focus();
      },
      undo: () => {
        const view = viewRef.current;
        if (!view) return;
        undo(view);
        view.focus();
      },
      redo: () => {
        const view = viewRef.current;
        if (!view) return;
        redo(view);
        view.focus();
      },
      focus: () => {
        viewRef.current?.focus();
      },
      replaceAll: (nextValue: string) => {
        const view = viewRef.current;
        if (!view) return;
        const current = view.state.doc.toString();
        if (current === nextValue) return;
        const anchor = Math.min(view.state.selection.main.anchor, nextValue.length);
        view.dispatch({
          changes: { from: 0, to: current.length, insert: nextValue },
          selection: { anchor },
        });
      },
      resetDoc: (targetKey: string, nextValue: string) => {
        const fresh = createEditorState(nextValue);
        stateCacheRef.current.set(targetKey, fresh);
        if (activeKeyRef.current === targetKey && viewRef.current) {
          viewRef.current.setState(fresh);
        }
      },
      removeDoc: (targetKey: string) => {
        stateCacheRef.current.delete(targetKey);
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;
      const initialState = createEditorState(value);
      stateCacheRef.current.set(docKey, initialState);
      activeKeyRef.current = docKey;

      const view = new EditorView({
        state: initialState,
        parent: containerRef.current,
      });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Live-update fontSize and lineWrap without losing undo history
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: fontCompartmentRef.current.reconfigure(buildFontTheme(fontSize)),
      });
    }, [fontSize]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: wrapCompartmentRef.current.reconfigure(lineWrap ? EditorView.lineWrapping : []),
      });
    }, [lineWrap]);

    // Switch EditorState cleanly per tab (preserving cursor, scroll, and undo history per tab)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;

      if (activeKeyRef.current !== docKey) {
        stateCacheRef.current.set(activeKeyRef.current, view.state);
        activeKeyRef.current = docKey;
        let nextState = stateCacheRef.current.get(docKey);
        if (!nextState || nextState.doc.toString() !== value) {
          nextState = createEditorState(value);
          stateCacheRef.current.set(docKey, nextState);
        }
        view.setState(nextState);
        view.dispatch({
          effects: [
            fontCompartmentRef.current.reconfigure(buildFontTheme(fontSizeRef.current)),
            wrapCompartmentRef.current.reconfigure(lineWrapRef.current ? EditorView.lineWrapping : []),
          ],
        });
        return;
      }

      const current = view.state.doc.toString();
      if (current !== value) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey, value]);

    return <div ref={containerRef} className="editor-wrap" aria-label="VHDL code editor" />;
  }
);

CodeEditor.displayName = 'CodeEditor';
