import { json } from '@codemirror/lang-json';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import React, { useEffect, useRef } from 'react';

/**
 * CodeMirror 6 최소 코어 트리쉐이킹 래퍼 (basicSetup 통째 임포트 배제)
 */
export function CodeEditor({
  value,
  onChange,
  readOnly = false,
  minHeight = 140,
}: {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  minHeight?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!containerRef.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        json(),
        EditorState.readOnly.of(readOnly),
        keymap.of([]),
        EditorView.theme({
          '&': { minHeight: `${minHeight}px`, maxHeight: '360px' },
          '.cm-scroller': { overflow: 'auto' },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && onChangeRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [readOnly, minHeight]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div ref={containerRef} />;
}
