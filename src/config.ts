import * as vscode from 'vscode';
import { normalizeAlignmentConfig } from './casl2/formatter';
import { AlignmentConfig } from './casl2/types';

export interface EditorIndentOptions {
  readonly insertSpaces?: boolean | string;
  readonly tabSize?: number | string;
}

/**
 * VS Code の設定（casl2.alignment.*）およびエディタの「インデントの選択」（editor.insertSpaces / editor.tabSize）を読み込み、
 * 不正値がある場合はフォールバックして警告を出力する。
 */
export function loadAlignmentConfig(
  uri?: vscode.Uri,
  outputChannel?: vscode.OutputChannel,
  editorOptions?: EditorIndentOptions
): AlignmentConfig {
  const cfg = vscode.workspace.getConfiguration('casl2', uri);
  const editorCfg = vscode.workspace.getConfiguration('editor', uri);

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
