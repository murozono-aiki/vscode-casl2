import * as vscode from 'vscode';
import {
  Casl2DebugSession,
  DapProtocolMessage,
  DapRequest,
  normalizePathKey,
} from './comet2/debugSession';
import { formatHex4 } from './comet2/opcodes';
import { formatSymWordHex } from './comet2/symbolic';
import { loadComet2Config } from './config';
import { MESSAGES } from './messages';

function isUriString(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) && !/^[a-zA-Z]:[\\/]/.test(value);
}

function resolveRemoteBaseUri(folder?: vscode.WorkspaceFolder): vscode.Uri | undefined {
  if (folder && folder.uri.scheme !== 'file') {
    return folder.uri;
  }
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  if (activeUri && activeUri.scheme !== 'file') {
    return activeUri;
  }
  return vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme !== 'file')?.uri;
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
        const targetKey = normalizePathKey(programPath);
        const openDoc = vscode.workspace.textDocuments.find(
          (doc) =>
            doc.uri.toString() === programPath ||
            normalizePathKey(doc.uri.fsPath) === targetKey ||
            normalizePathKey(doc.uri.path) === targetKey
        );
        if (openDoc) {
          return openDoc.getText();
        }
        let uri: vscode.Uri;
        if (isUriString(programPath)) {
          uri = vscode.Uri.parse(programPath);
        } else if (programPath.startsWith('/')) {
          const remoteBase = resolveRemoteBaseUri();
          uri = remoteBase
            ? remoteBase.with({ path: programPath })
            : vscode.Uri.file(programPath);
        } else {
          uri = vscode.Uri.file(programPath);
        }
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
      resolveUndefinedBranch: async (ctx) => {
        const targetStr = `#${formatSymWordHex(ctx.targetAddress)}`;
        const choice = await vscode.window.showWarningMessage(
          `#${formatHex4(ctx.instructionAddress)} の ${ctx.mnemonic} 命令で参照フラグが不定です (${ctx.flagDescription} / 分岐先: ${targetStr})。どう続行しますか？`,
          { modal: true },
          'ジャンプする',
          'ジャンプせず続行',
          '実行を停止'
        );
        if (choice === 'ジャンプする') {
          return 'jump';
        }
        if (choice === 'ジャンプせず続行') {
          return 'fallthrough';
        }
        return 'stop';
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

    if (
      typeof resolved.program === 'string' &&
      !isUriString(resolved.program) &&
      resolved.program.startsWith('/')
    ) {
      const remoteBase = resolveRemoteBaseUri(folder);
      if (remoteBase) {
        resolved.program = remoteBase.with({ path: resolved.program }).toString();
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
