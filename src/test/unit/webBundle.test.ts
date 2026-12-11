import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import * as vm from 'node:vm';

const ROOT_DIR = path.resolve(__dirname, '../../../');
const WEB_BUNDLE_PATH = path.join(ROOT_DIR, 'dist', 'web', 'extension.js');

describe('Phase 2C: Web バンドル互換性・サンドボックス検証', () => {
  it('dist/web/extension.js が存在し、Node 固有 API (node:* / Buffer / setImmediate) を含まないこと', () => {
    assert.equal(fs.existsSync(WEB_BUNDLE_PATH), true, 'dist/web/extension.js が未生成です');
    const code = fs.readFileSync(WEB_BUNDLE_PATH, 'utf8');
    assert.equal(code.includes('require("node:'), false);
    assert.equal(code.includes("require('node:"), false);
    assert.equal(/\bBuffer\b/.test(code), false, 'ブラウザバンドルに Buffer 参照が残っています');
    assert.equal(/\bsetImmediate\b/.test(code), false, 'ブラウザバンドルに setImmediate 参照が残っています');
  });

  it('ブラウザ相当サンドボックス（Node 組み込み・Buffer・process なし）で起動し、仮想 URI で DAP デバッグできること', async () => {
    const code = fs.readFileSync(WEB_BUNDLE_PATH, 'utf8');

    const virtualCasSource = [
      'MAIN    START',
      '        LAD     GR1,5',
      '        OUT     BUF,LEN',
      '        RET',
      "BUF     DC      'OK'",
      'LEN     DC      2',
      '        END',
    ].join('\n');

    let capturedFactory: { createDebugAdapterDescriptor: () => { implementation: unknown } } | null =
      null;

    class MockEmitter<T> {
      private listeners: Array<(e: T) => void> = [];
      public event = (cb: (e: T) => void) => {
        this.listeners.push(cb);
        return { dispose: () => undefined };
      };
      public fire(data: T): void {
        for (const cb of this.listeners) {
          cb(data);
        }
      }
      public dispose(): void {
        this.listeners = [];
      }
    }

    const mockVscode = {
      EventEmitter: MockEmitter,
      DiagnosticSeverity: { Error: 0, Warning: 1 },
      CompletionItemKind: {
        Snippet: 14,
        Keyword: 13,
        Function: 2,
        Variable: 5,
        Constant: 20,
      },
      SymbolKind: { Module: 1, Constant: 13, Variable: 12, Function: 11 },
      CodeActionKind: { QuickFix: 'quickfix' },
      DocumentHighlightKind: { Text: 0, Read: 1, Write: 2 },
      FoldingRangeKind: { Comment: 1, Region: 3 },
      Diagnostic: class {
        public source = '';
        public code = '';
        constructor(
          public range: unknown,
          public message: string,
          public severity: number
        ) {}
      },
      Range: class {
        constructor(
          public startLine: number,
          public startCharacter: number,
          public endLine: number,
          public endCharacter: number
        ) {}
      },
      Position: class {
        constructor(
          public line: number,
          public character: number
        ) {}
      },
      Selection: class {
        constructor(
          public anchor: unknown,
          public active: unknown
        ) {}
      },
      CompletionItem: class {
        public detail = '';
        public insertText: unknown;
        public documentation: unknown;
        constructor(
          public label: string,
          public kind: number
        ) {}
      },
      SnippetString: class {
        constructor(public value: string) {}
      },
      MarkdownString: class {
        public value = '';
        constructor(initial = '') {
          this.value = initial;
        }
        appendMarkdown(v: string): void {
          this.value += v;
        }
        appendCodeblock(v: string): void {
          this.value += v;
        }
      },
      Hover: class {
        constructor(
          public contents: unknown,
          public range?: unknown
        ) {}
      },
      TextEdit: { replace: (range: unknown, newText: string) => ({ range, newText }) },
      DebugAdapterInlineImplementation: class {
        constructor(public implementation: unknown) {}
      },
      Uri: {
        from: (c: { scheme: string; path?: string }) => ({
          scheme: c.scheme,
          path: c.path ?? '',
          fsPath: c.path ?? '',
          toString: () => `${c.scheme}:${c.path ?? ''}`,
        }),
        parse: (s: string) => ({
          scheme: s.split(':')[0] ?? 'vscode-vfs',
          path: s,
          fsPath: s,
          with: () => ({ scheme: 'vscode-vfs', path: s, fsPath: s, toString: () => s }),
          toString: () => s,
        }),
        file: (p: string) => ({ scheme: 'file', path: p, fsPath: p, toString: () => `file://${p}` }),
      },
      ViewColumn: { Beside: -2 },
      workspace: {
        workspaceFolders: [],
        textDocuments: [],
        registerTextDocumentContentProvider: () => ({ dispose: () => undefined }),
        onDidOpenTextDocument: () => ({ dispose: () => undefined }),
        onDidChangeTextDocument: () => ({ dispose: () => undefined }),
        onDidCloseTextDocument: () => ({ dispose: () => undefined }),
        onDidChangeConfiguration: () => ({ dispose: () => undefined }),
        getConfiguration: () => ({
          get: (_key: string, def: unknown) => def,
          inspect: () => ({ defaultLanguageValue: 8 }),
        }),
        fs: {
          readFile: async (uri: { toString: () => string }) => {
            if (uri.toString() === 'vscode-vfs://github/test/repo/sample.cas') {
              return new TextEncoder().encode(virtualCasSource);
            }
            throw new Error(`Unexpected URI: ${uri.toString()}`);
          },
        },
      },
      window: {
        visibleTextEditors: [],
        activeTextEditor: undefined,
        onDidChangeVisibleTextEditors: () => ({ dispose: () => undefined }),
        onDidChangeActiveTextEditor: () => ({ dispose: () => undefined }),
        createOutputChannel: () => ({
          appendLine: () => undefined,
          clear: () => undefined,
          show: () => undefined,
          dispose: () => undefined,
        }),
        showInputBox: async () => undefined,
        showWarningMessage: async () => undefined,
        showInformationMessage: async () => undefined,
        showErrorMessage: async () => undefined,
      },
      languages: {
        createDiagnosticCollection: () => ({
          set: () => undefined,
          delete: () => undefined,
          dispose: () => undefined,
        }),
        registerCompletionItemProvider: () => ({ dispose: () => undefined }),
        registerSignatureHelpProvider: () => ({ dispose: () => undefined }),
        registerHoverProvider: () => ({ dispose: () => undefined }),
        registerDefinitionProvider: () => ({ dispose: () => undefined }),
        registerReferenceProvider: () => ({ dispose: () => undefined }),
        registerDocumentHighlightProvider: () => ({ dispose: () => undefined }),
        registerRenameProvider: () => ({ dispose: () => undefined }),
        registerDocumentSymbolProvider: () => ({ dispose: () => undefined }),
        registerCodeActionsProvider: () => ({ dispose: () => undefined }),
        registerFoldingRangeProvider: () => ({ dispose: () => undefined }),
        registerDocumentFormattingEditProvider: () => ({ dispose: () => undefined }),
        registerDocumentRangeFormattingEditProvider: () => ({ dispose: () => undefined }),
        setTextDocumentLanguage: async (doc: unknown) => doc,
      },
      commands: {
        registerCommand: () => ({ dispose: () => undefined }),
        executeCommand: async () => undefined,
      },
      debug: {
        registerDebugConfigurationProvider: () => ({ dispose: () => undefined }),
        registerDebugAdapterDescriptorFactory: (
          _type: string,
          factory: { createDebugAdapterDescriptor: () => { implementation: unknown } }
        ) => {
          capturedFactory = factory;
          return { dispose: () => undefined };
        },
        startDebugging: async () => true,
        onDidStartDebugSession: () => ({ dispose: () => undefined }),
      },
    };

    const moduleObj = { exports: {} as Record<string, unknown> };
    const sandbox: Record<string, unknown> = {
      exports: moduleObj.exports,
      module: moduleObj,
      require: (id: string) => {
        if (id === 'vscode') {
          return mockVscode;
        }
        throw new Error(`Browser sandbox cannot require "${id}"`);
      },
      TextEncoder,
      TextDecoder,
      Uint8Array,
      Uint16Array,
      Int16Array,
      Int32Array,
      Proxy,
      Reflect,
      Map,
      Set,
      Promise,
      Math,
      Number,
      String,
      Array,
      Object,
      JSON,
      RegExp,
      Error,
      setTimeout,
      clearTimeout,
      console,
    };

    vm.runInNewContext(code, sandbox, { filename: 'dist/web/extension.js' });
    const activateFn = moduleObj.exports.activate as (ctx: { subscriptions: unknown[] }) => void;
    assert.equal(typeof activateFn, 'function');

    const subscriptions: unknown[] = [];
    activateFn({ subscriptions });
    assert.ok(subscriptions.length > 0);
    assert.ok(capturedFactory);

    const descriptor = (
      capturedFactory as { createDebugAdapterDescriptor: () => { implementation: unknown } }
    ).createDebugAdapterDescriptor();
    const adapter = descriptor.implementation as {
      onDidSendMessage: (cb: (msg: Record<string, unknown>) => void) => void;
      handleMessage: (msg: Record<string, unknown>) => void;
    };

    const sent: Array<Record<string, unknown>> = [];
    adapter.onDidSendMessage((msg) => sent.push(msg));

    const sendReq = async (
      seq: number,
      command: string,
      args?: Record<string, unknown>
    ): Promise<Record<string, unknown>> => {
      adapter.handleMessage({ seq, type: 'request', command, arguments: args });
      for (let i = 0; i < 100; i += 1) {
        const resp = sent.find((m) => m.type === 'response' && m.request_seq === seq);
        if (resp) {
          return resp;
        }
        await new Promise<void>((r) => setTimeout(r, 5));
      }
      throw new Error(`No DAP response for ${command}`);
    };

    assert.equal((await sendReq(1, 'initialize', { linesStartAt1: true })).success, true);
    assert.equal(
      (
        await sendReq(2, 'launch', {
          program: 'vscode-vfs://github/test/repo/sample.cas',
          stopOnEntry: true,
        })
      ).success,
      true
    );
    assert.equal((await sendReq(3, 'configurationDone')).success, true);

    const writeResp = await sendReq(4, 'writeMemory', {
      memoryReference: '0x0300',
      offset: 0,
      data: 'EjQ=', // [0x12, 0x34]
    });
    assert.equal(writeResp.success, true);

    const readResp = await sendReq(5, 'readMemory', {
      memoryReference: '0x0300',
      offset: 0,
      count: 2,
    });
    assert.equal((readResp.body as { data: string }).data, 'EjQ=');

    assert.equal((await sendReq(6, 'continue', { threadId: 1 })).success, true);
    for (let i = 0; i < 100; i += 1) {
      if (sent.some((m) => m.type === 'event' && m.event === 'terminated')) {
        break;
      }
      await new Promise<void>((r) => setTimeout(r, 5));
    }
    assert.ok(sent.some((m) => m.type === 'event' && m.event === 'terminated'));
  });
});
