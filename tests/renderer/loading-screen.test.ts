import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'LoadingScreen')!.getText(parsed);
const component = ts.transpileModule(declaration, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
const LoadingScreen = runInNewContext(`(() => { ${component}; return LoadingScreen; })()`, { React }) as (props: { error?: string; onRetry: () => void }) => React.ReactElement;

describe('workspace loading recovery (production component)', () => {
  it('keeps ordinary progress free of a retry control', () => {
    const html = renderToStaticMarkup(React.createElement(LoadingScreen, { onRetry: vi.fn() }));
    expect(html).toContain('role="status"'); expect(html).toContain('Warming up'); expect(html).not.toContain('<button');
  });
  it('shows a loading error with an explicit working retry button', () => {
    const onRetry = vi.fn(); const element = LoadingScreen({ error: 'Try loading it again.', onRetry });
    const html = renderToStaticMarkup(element); expect(html).toContain('role="alert"'); expect(html).toContain('Try loading it again.'); expect(html).toContain('Retry loading');
    const buttons: React.ReactElement[] = [];
    const visit = (value: React.ReactNode) => { React.Children.forEach(value, (child) => { if (React.isValidElement<{ children?: React.ReactNode }>(child)) { if (child.type === 'button') buttons.push(child); visit(child.props.children); } }); };
    visit(element); (buttons[0].props as { onClick: () => void }).onClick(); expect(onRetry).toHaveBeenCalledOnce();
  });
  it('routes loading errors and missing documents through recovery', () => {
    expect(source).toContain('if (loading || initializationError || !document) return <LoadingScreen');
    expect(source).toContain('onRetry={() => void initialize()}');
  });
});
