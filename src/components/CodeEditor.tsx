import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, closeCompletion, startCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { lintGutter } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { Diagnostic } from '../compiler/types';
import { createVhdlLinter, vhdlCompletions, vhdlLanguage } from '../editor/vhdlLanguage';

export interface CodeEditorHandle {
  focusLine: (line: number, col?: number) => void;
  insertText: (snippet: string) => void;
}

interface CodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  diagnostics: Diagnostic[];
  onApplyFix: (fix: NonNullable<Diagnostic['fix']>) => void;
}

// Simple, clean syntax colors: light purple for libraries, bright blue for core keywords
const vhdlHighlight = HighlightStyle.define([
  { tag: tags.namespace, color: '#cba6f7', fontWeight: '500' },
  { tag: tags.keyword, color: '#4fc1ff', fontWeight: '600' },
  { tag: tags.typeName, color: '#9cdcfe' },
  { tag: tags.variableName, color: '#d4d4d4' },
  { tag: tags.string, color: '#ce9178' },
  { tag: tags.number, color: '#b5cea8' },
  { tag: tags.comment, color: '#6a9955', fontStyle: 'italic' },
  { tag: tags.operator, color: '#d4d4d4' },
  { tag: tags.attributeName, color: '#d4d4d4' },
  { tag: tags.punctuation, color: '#9d9d9d' },
]);

const vscodeDarkTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#1e1e1e',
      color: '#d4d4d4',
      height: '100%',
    },
    '.cm-scroller': {
      overflow: 'auto',
    },
    '.cm-content': {
      caretColor: '#aeafad',
      padding: '8px 0',
      fontFamily: 'var(--font-mono)',
      fontVariantLigatures: 'none',
    },
    '.cm-gutters': {
      backgroundColor: '#1e1e1e',
      color: '#858585',
      borderRight: '1px solid #2b2b2b',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#1e1e1e',
      color: '#c6c6c6',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(255, 255, 255, 0.04)',
    },
    '.cm-cursor': {
      borderLeftColor: '#aeafad',
      borderLeftWidth: '1.5px',
    },
    '&.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: '#264f78',
    },
    '.cm-tooltip': {
      backgroundColor: '#252526',
      border: '1px solid #454545',
      color: '#cccccc',
      borderRadius: '4px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#094771',
      color: '#ffffff',
    },
  },
  { dark: true }
);

export const CodeEditor = React.forwardRef<CodeEditorHandle, CodeEditorProps>(
  ({ value, onChange, diagnostics, onApplyFix }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const diagsRef = useRef<Diagnostic[]>(diagnostics);
    const fixRef = useRef(onApplyFix);
    const onChangeRef = useRef(onChange);

    diagsRef.current = diagnostics;
    fixRef.current = onApplyFix;
    onChangeRef.current = onChange;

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
      insertText: (snippet: string) => {
        const view = viewRef.current;
        if (!view) return;
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: snippet },
          selection: { anchor: sel.from + snippet.length },
        });
        view.focus();
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;

      const state = EditorState.create({
        doc: value,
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
          vscodeDarkTheme,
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

      const view = new EditorView({
        state,
        parent: containerRef.current,
      });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      }
    }, [value]);

    return <div ref={containerRef} className="editor-wrap" />;
  }
);

CodeEditor.displayName = 'CodeEditor';
