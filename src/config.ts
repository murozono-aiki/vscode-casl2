import * as vscode from 'vscode';
import { normalizeAlignmentConfig } from './casl2/formatter';
import { AlignmentConfig } from './casl2/types';

/**
 * VS Code の設定（casl2.alignment.*）を読み込み、不正値がある場合はフォールバックして警告を出力する。
 */
export function loadAlignmentConfig(
  uri?: vscode.Uri,
  outputChannel?: vscode.OutputChannel
): AlignmentConfig {
  const cfg = vscode.workspace.getConfiguration('casl2', uri);
  const raw: Partial<Record<keyof AlignmentConfig, unknown>> = {
    labelColumn: cfg.get('alignment.labelColumn'),
    opcodeColumn: cfg.get('alignment.opcodeColumn'),
    operandColumn: cfg.get('alignment.operandColumn'),
    commentColumn: cfg.get('alignment.commentColumn'),
    minSeparatorSpaces: cfg.get('alignment.minSeparatorSpaces'),
    indentStyle: cfg.get('alignment.indentStyle'),
    tabSize: cfg.get('alignment.tabSize'),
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
