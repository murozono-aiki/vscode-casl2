import * as vscode from 'vscode';
import { normalizeAlignmentConfig } from './casl2/formatter';
import { AlignmentConfig, LabelScope, UninitializedFill } from './casl2/types';
import { DEFAULT_DUMP_LINES } from './comet2/repl';
import { DEFAULT_MAX_STEPS, DEFAULT_UNINITIALIZED_FILL } from './comet2/vm';

export interface EditorIndentOptions {
  readonly insertSpaces?: boolean | string;
  readonly tabSize?: number | string;
}

export interface Comet2RuntimeConfig {
  readonly labelScope: LabelScope;
  readonly uninitializedFill: UninitializedFill;
  readonly maxSteps: number;
  readonly dumpLines: number;
}

/**
 * VS Code の設定（casl2.alignment.*）およびエディタの「インデントの選択」（editor.insertSpaces / editor.tabSize）を読み込み、
 * 不正値がある場合はフォールバックして警告を出力する。
 */
export function loadAlignmentConfig(
  scope?: vscode.ConfigurationScope,
  outputChannel?: vscode.OutputChannel,
  editorOptions?: EditorIndentOptions
): AlignmentConfig {
  const cfg = vscode.workspace.getConfiguration('casl2', scope);
  const editorCfg = vscode.workspace.getConfiguration('editor', scope);

  const insertSpaces =
    typeof editorOptions?.insertSpaces === 'boolean'
      ? editorOptions.insertSpaces
      : editorCfg.get<boolean>('insertSpaces', true);
  const tabSize =
    typeof editorOptions?.tabSize === 'number'
      ? editorOptions.tabSize
      : editorCfg.get<number>('tabSize', 8);

  const raw: Partial<Record<keyof AlignmentConfig, unknown>> = {
    labelColumn: cfg.get('alignment.labelColumn'),
    opcodeColumn: cfg.get('alignment.opcodeColumn'),
    operandColumn: cfg.get('alignment.operandColumn'),
    commentColumn: cfg.get('alignment.commentColumn'),
    minSeparatorSpaces: cfg.get('alignment.minSeparatorSpaces'),
    indentStyle: insertSpaces ? 'spaces' : 'tabs',
    tabSize,
    preserveCommentOnlyLines: cfg.get('alignment.preserveCommentOnlyLines'),
  };

  const { config, warnings } = normalizeAlignmentConfig(raw);
  if (outputChannel && warnings.length > 0) {
    for (const warning of warnings) {
      outputChannel.appendLine(`[設定警告] ${warning}`);
    }
  }
  return config;
}

export function resolveCasl2DefaultTabSize(document: vscode.TextDocument): number {
  const inspected = vscode.workspace.getConfiguration('editor', document).inspect<number>('tabSize');
  const candidate =
    inspected?.workspaceFolderLanguageValue ??
    inspected?.workspaceLanguageValue ??
    inspected?.globalLanguageValue ??
    inspected?.defaultLanguageValue;

  if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 1) {
    return candidate;
  }
  return 8;
}

export function loadLabelScope(uri?: vscode.Uri): LabelScope {
  const raw = vscode.workspace.getConfiguration('casl2', uri).get<string>('assembler.labelScope');
  return raw === 'local' ? 'local' : 'global';
}

export function loadComet2Config(
  uri?: vscode.Uri,
  outputChannel?: vscode.OutputChannel
): Comet2RuntimeConfig {
  const cfg = vscode.workspace.getConfiguration('casl2', uri);
  const rawScope = cfg.get<string>('assembler.labelScope');
  const labelScope: LabelScope =
    rawScope === 'local' || rawScope === 'global' ? rawScope : 'global';

  const rawFill = cfg.get<string>('comet2.uninitializedFill');
  let uninitializedFill: UninitializedFill = DEFAULT_UNINITIALIZED_FILL;
  if (
    rawFill === 'undefined' ||
    rawFill === 'zero' ||
    rawFill === 'ones' ||
    rawFill === 'random' ||
    rawFill === 'randomNonZero'
  ) {
    uninitializedFill = rawFill;
  } else if (rawFill !== undefined && outputChannel) {
    outputChannel.appendLine(
      `[設定警告] casl2.comet2.uninitializedFill の値 (${String(rawFill)}) が不正なため、"${DEFAULT_UNINITIALIZED_FILL}" を使用します。`
    );
  }

  const rawMaxSteps = cfg.get<number>('comet2.maxSteps');
  let maxSteps = DEFAULT_MAX_STEPS;
  if (typeof rawMaxSteps === 'number' && Number.isInteger(rawMaxSteps) && rawMaxSteps >= 1) {
    maxSteps = rawMaxSteps;
  } else if (rawMaxSteps !== undefined && outputChannel) {
    outputChannel.appendLine(
      `[設定警告] casl2.comet2.maxSteps の値 (${String(rawMaxSteps)}) が不正なため、${DEFAULT_MAX_STEPS} を使用します。`
    );
  }

  const rawDumpLines = cfg.get<number>('comet2.dumpLines');
  let dumpLines = DEFAULT_DUMP_LINES;
  if (
    typeof rawDumpLines === 'number' &&
    Number.isInteger(rawDumpLines) &&
    rawDumpLines >= 1 &&
    rawDumpLines <= 1024
  ) {
    dumpLines = rawDumpLines;
  } else if (rawDumpLines !== undefined && outputChannel) {
    outputChannel.appendLine(
      `[設定警告] casl2.comet2.dumpLines の値 (${String(rawDumpLines)}) が不正なため、${DEFAULT_DUMP_LINES} を使用します。`
    );
  }

  return { labelScope, uninitializedFill, maxSteps, dumpLines };
}
