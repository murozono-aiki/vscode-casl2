import * as vscode from 'vscode';
import {
  Casl2DebugSession,
  DapProtocolMessage,
  DapRequest,
} from './comet2/debugSession';
import { loadComet2Config } from './config';
import { MESSAGES } from './messages';

function isUriString(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) && !/^[a-zA-Z]:[\\/]/.test(value);
}

function normalizePathOrUri(value: string): string {
  const unified = value.replace(/\\/g, '/');
  return /^[A-Za-z]:\//.test(unified) ? unified.toLowerCase() : unified;
}

/**
 * VS Code Inline DebugAdapter と純粋 TS 製 Casl2DebugSession のブリッジ。
 */
export class Casl2DebugAdapter implements vscode.DebugAdapter {
  private readonly sendMessageEmitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  public readonly onDidSendMessage: vscode.Event<vscode.DebugProtocolMessage> =
    this.sendMessageEmitter.event;

  private readonly session: Casl2DebugSession;
  private requestQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.session = new Casl2DebugSession({
      readSourceFile: async (programPath: string): Promise<string> => {
        const targetKey = normalizePathOrUri(programPath);
        const openDoc = vscode.workspace.textDocuments.find(
          (doc) =>
            doc.uri.toString() === programPath ||
            normalizePathOrUri(doc.uri.fsPath) === targetKey
        );
        if (openDoc) {
          return openDoc.getText();
        }
        const uri = isUriString(programPath)
          ? vscode.Uri.parse(programPath)
          : vscode.Uri.file(programPath);
        const raw = await vscode.workspace.fs.readFile(uri);
        return new TextDecoder('utf-8').decode(raw);
      },
      requestInput: async (prompt: string): Promise<string | null> => {
        const value = await vscode.window.showInputBox({
          prompt,
          placeHolder: 'COMET2 IN 命令の入力文字列を入力（Esc で中断）',
          ignoreFocusOut: true,
        });
        return value !== undefined ? value : null;
      },
      sendMessage: (message: DapProtocolMessage): void => {
        this.sendMessageEmitter.fire(message as unknown as vscode.DebugProtocolMessage);
      },
    });
  }

  public handleMessage(message: vscode.DebugProtocolMessage): void {
    const raw = message as unknown as { type?: string; command?: string };
    if (raw.type !== 'request') {
      return;
    }
    const req = message as unknown as DapRequest;
    if (raw.command === 'pause' || raw.command === 'terminate' || raw.command === 'disconnect') {
      void this.session.handleRequest(req);
      return;
    }
    this.requestQueue = this.requestQueue
      .then(() => this.session.handleRequest(req))
      .catch(() => undefined);
  }

  public dispose(): void {
    this.sendMessageEmitter.dispose();
  }
}

export class Casl2DebugConfigurationProvider implements vscode.DebugConfigurationProvider {
  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  public resolveDebugConfiguration(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): vscode.ProviderResult<vscode.DebugConfiguration> {
    const resolved: vscode.DebugConfiguration = { ...config };

    if (!resolved.type && !resolved.request && !resolved.name) {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== 'casl2') {
        void vscode.window.showInformationMessage(MESSAGES.noActiveCasl2Editor);
        return undefined;
      }
      resolved.type = 'casl2';
      resolved.name = 'CASL2: COMET2 デバッグ';
      resolved.request = 'launch';
      resolved.program =
        editor.document.uri.scheme === 'file'
          ? editor.document.fileName
          : editor.document.uri.toString();
      resolved.stopOnEntry = true;
    }

    if (!resolved.program) {
      const editor = vscode.window.activeTextEditor;
      if (editor && editor.document.languageId === 'casl2') {
        resolved.program =
          editor.document.uri.scheme === 'file'
            ? editor.document.fileName
            : editor.document.uri.toString();
      } else {
        void vscode.window.showErrorMessage('デバッグ対象の CASL2 ファイル（program）が指定されていません。');
        return undefined;
      }
    }

    const activeUri =
      vscode.window.activeTextEditor?.document.uri ?? folder?.uri;
    const cometCfg = loadComet2Config(activeUri, this.outputChannel);

    if (resolved.labelScope === undefined) {
      resolved.labelScope = cometCfg.labelScope;
    }
    if (resolved.uninitializedFill === undefined) {
      resolved.uninitializedFill = cometCfg.uninitializedFill;
    }
    if (resolved.maxSteps === undefined) {
      resolved.maxSteps = cometCfg.maxSteps;
    }
    if (resolved.dumpLines === undefined) {
      resolved.dumpLines = cometCfg.dumpLines;
    }
    if (resolved.stopOnEntry === undefined) {
      resolved.stopOnEntry = true;
    }

    return resolved;
  }
}

export class Casl2DebugAdapterDescriptorFactory
  implements vscode.DebugAdapterDescriptorFactory
{
  public createDebugAdapterDescriptor(): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
    return new vscode.DebugAdapterInlineImplementation(new Casl2DebugAdapter());
  }
}
