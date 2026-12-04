import { parseCasl2Line } from './lineParser';
import { AlignmentConfig, DiagnosticItem, FormatResult, IndentStyle } from './types';

/**
 * CASL2 列揃えのデフォルト設定（タブ幅8・スペース揃え）
 */
export const DEFAULT_ALIGNMENT_CONFIG: AlignmentConfig = {
  labelColumn: 0,
  opcodeColumn: 8,
  operandColumn: 16,
  commentColumn: 32,
  minSeparatorSpaces: 1,
  indentStyle: 'spaces',
  tabSize: 8,
  preserveCommentOnlyLines: true,
};

function isValidInt(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/**
 * 外部設定値を検証し、不正値・負数・列順逆転がある場合は安全なデフォルト値へフォールバックする。
 */
export function normalizeAlignmentConfig(
  raw?: Partial<Record<keyof AlignmentConfig, unknown>>
): { config: AlignmentConfig; warnings: string[] } {
  const warnings: string[] = [];
  const source = raw ?? {};

  let tabSize = DEFAULT_ALIGNMENT_CONFIG.tabSize;
  if (source.tabSize !== undefined) {
    if (isValidInt(source.tabSize, 1, 32)) {
      tabSize = source.tabSize;
    } else {
      warnings.push(
        `設定 casl2.alignment.tabSize の値 (${String(source.tabSize)}) が不正なため、デフォルト値 ${DEFAULT_ALIGNMENT_CONFIG.tabSize} を使用します。`
      );
    }
  }

  let minSeparatorSpaces = DEFAULT_ALIGNMENT_CONFIG.minSeparatorSpaces;
  if (source.minSeparatorSpaces !== undefined) {
    if (isValidInt(source.minSeparatorSpaces, 1, 16)) {
      minSeparatorSpaces = source.minSeparatorSpaces;
    } else {
      warnings.push(
        `設定 casl2.alignment.minSeparatorSpaces の値 (${String(source.minSeparatorSpaces)}) が不正なため、デフォルト値 ${DEFAULT_ALIGNMENT_CONFIG.minSeparatorSpaces} を使用します。`
      );
    }
  }

  let indentStyle: IndentStyle = DEFAULT_ALIGNMENT_CONFIG.indentStyle;
  if (source.indentStyle !== undefined) {
    if (source.indentStyle === 'spaces' || source.indentStyle === 'tabs') {
      indentStyle = source.indentStyle;
    } else {
      warnings.push(
        `設定 casl2.alignment.indentStyle の値 (${String(source.indentStyle)}) が不正なため、デフォルト値 "${DEFAULT_ALIGNMENT_CONFIG.indentStyle}" を使用します。`
      );
    }
  }

  let preserveCommentOnlyLines = DEFAULT_ALIGNMENT_CONFIG.preserveCommentOnlyLines;
  if (source.preserveCommentOnlyLines !== undefined) {
    if (typeof source.preserveCommentOnlyLines === 'boolean') {
      preserveCommentOnlyLines = source.preserveCommentOnlyLines;
    } else {
      warnings.push(
        `設定 casl2.alignment.preserveCommentOnlyLines の値が不正なため、デフォルト値 ${String(DEFAULT_ALIGNMENT_CONFIG.preserveCommentOnlyLines)} を使用します。`
      );
    }
  }

  let labelColumn = DEFAULT_ALIGNMENT_CONFIG.labelColumn;
  if (source.labelColumn !== undefined) {
    if (isValidInt(source.labelColumn, 0, 200)) {
      labelColumn = source.labelColumn;
    } else {
      warnings.push(
        `設定 casl2.alignment.labelColumn の値 (${String(source.labelColumn)}) が不正なため、デフォルト値 ${DEFAULT_ALIGNMENT_CONFIG.labelColumn} を使用します。`
      );
    }
  }

  let opcodeColumn = DEFAULT_ALIGNMENT_CONFIG.opcodeColumn;
  if (source.opcodeColumn !== undefined) {
    if (isValidInt(source.opcodeColumn, 1, 200)) {
      opcodeColumn = source.opcodeColumn;
    } else {
      warnings.push(
        `設定 casl2.alignment.opcodeColumn の値 (${String(source.opcodeColumn)}) が不正なため、デフォルト値 ${DEFAULT_ALIGNMENT_CONFIG.opcodeColumn} を使用します。`
      );
    }
  }

  let operandColumn = DEFAULT_ALIGNMENT_CONFIG.operandColumn;
  if (source.operandColumn !== undefined) {
    if (isValidInt(source.operandColumn, 2, 200)) {
      operandColumn = source.operandColumn;
    } else {
      warnings.push(
        `設定 casl2.alignment.operandColumn の値 (${String(source.operandColumn)}) が不正なため、デフォルト値 ${DEFAULT_ALIGNMENT_CONFIG.operandColumn} を使用します。`
      );
    }
  }

  let commentColumn = DEFAULT_ALIGNMENT_CONFIG.commentColumn;
  if (source.commentColumn !== undefined) {
    if (isValidInt(source.commentColumn, 3, 240)) {
      commentColumn = source.commentColumn;
    } else {
      warnings.push(
        `設定 casl2.alignment.commentColumn の値 (${String(source.commentColumn)}) が不正なため、デフォルト値 ${DEFAULT_ALIGNMENT_CONFIG.commentColumn} を使用します。`
      );
    }
  }

  // 列開始位置が単調増加 (label < opcode < operand < comment) でない場合はデフォルト列配置へ戻す
  if (!(labelColumn < opcodeColumn && opcodeColumn < operandColumn && operandColumn < commentColumn)) {
    warnings.push(
      `列開始位置の順序 (label=${labelColumn}, opcode=${opcodeColumn}, operand=${operandColumn}, comment=${commentColumn}) が不正なため、デフォルトの列配置 (0, 8, 16, 32) を使用します。`
    );
    labelColumn = DEFAULT_ALIGNMENT_CONFIG.labelColumn;
    opcodeColumn = DEFAULT_ALIGNMENT_CONFIG.opcodeColumn;
    operandColumn = DEFAULT_ALIGNMENT_CONFIG.operandColumn;
    commentColumn = DEFAULT_ALIGNMENT_CONFIG.commentColumn;
  }

  return {
    config: {
      labelColumn,
      opcodeColumn,
      operandColumn,
      commentColumn,
      minSeparatorSpaces,
      indentStyle,
      tabSize,
      preserveCommentOnlyLines,
    },
    warnings,
  };
}

function isFullWidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/**
 * タブストップおよび全角文字を考慮して、startCol から text を描画した後の表示幅（増分）を返す。
 */
export function getVisualWidth(text: string, tabSize: number, startCol = 0): number {
  let col = startCol;
  for (const ch of text) {
    if (ch === '\t') {
      col += tabSize - (col % tabSize);
    } else {
      const cp = ch.codePointAt(0) ?? 0;
      col += isFullWidthCodePoint(cp) ? 2 : 1;
    }
  }
  return col - startCol;
}

/**
 * 現在列位置 currentCol から目標列位置 targetCol までのパディング文字列を生成する。
 * targetCol をすでに超過している場合は、requireSeparator に応じて最小区切り幅を補う。
 */
export function buildPadding(
  currentCol: number,
  targetCol: number,
  config: AlignmentConfig,
  requireSeparator: boolean
): string {
  if (currentCol >= targetCol) {
    if (!requireSeparator) {
      return '';
    }
    if (config.indentStyle === 'spaces') {
      return ' '.repeat(config.minSeparatorSpaces);
    }
    const minTarget = currentCol + config.minSeparatorSpaces;
    let col = currentCol;
    let tabs = '';
    while (col < minTarget) {
      col += config.tabSize - (col % config.tabSize);
      tabs += '\t';
    }
    return tabs;
  }

  if (config.indentStyle === 'spaces') {
    return ' '.repeat(targetCol - currentCol);
  }

  let col = currentCol;
  let out = '';
  while (col < targetCol) {
    const nextTabStop = col + (config.tabSize - (col % config.tabSize));
    if (nextTabStop <= targetCol) {
      out += '\t';
      col = nextTabStop;
    } else {
      out += ' '.repeat(targetCol - col);
      col = targetCol;
    }
  }
  return out;
}

/**
 * 単一行を CASL2 列配置ルールに従って整形する。
 */
export function formatCasl2Line(
  rawLine: string,
  config: AlignmentConfig,
  lineNumber = 0
): { formattedLine: string; skipped: boolean; diagnostic?: DiagnosticItem } {
  const { tokens, diagnostic } = parseCasl2Line(rawLine, lineNumber);

  if (tokens.isBlank) {
    return { formattedLine: '', skipped: false };
  }

  if (tokens.isCommentOnly) {
    if (config.preserveCommentOnlyLines) {
      return { formattedLine: tokens.leadingWhitespace + tokens.comment, skipped: false };
    }
    const pad = buildPadding(0, config.labelColumn, config, false);
    return { formattedLine: pad + tokens.comment, skipped: false };
  }

  if (tokens.hasUnclosedString || tokens.isAmbiguous) {
    return { formattedLine: rawLine, skipped: true, diagnostic };
  }

  let result = '';
  let col = 0;

  if (tokens.label) {
    const pad = buildPadding(col, config.labelColumn, config, false);
    result += pad + tokens.label;
    col = getVisualWidth(result, config.tabSize);
  }

  if (tokens.opcode) {
    const pad = buildPadding(col, config.opcodeColumn, config, col > 0);
    result += pad + tokens.opcode;
    col = getVisualWidth(result, config.tabSize);
  }

  if (tokens.operands) {
    const pad = buildPadding(col, config.operandColumn, config, col > 0);
    result += pad + tokens.operands;
    col = getVisualWidth(result, config.tabSize);
  }

  if (tokens.comment) {
    const pad = buildPadding(col, config.commentColumn, config, col > 0);
    result += pad + tokens.comment;
  }

  return { formattedLine: result, skipped: false };
}

/**
 * CASL2 テキスト全体または指定行範囲 [startLine, endLine] を整形する。
 * 改行コード（CRLF / LF）を保持し、未閉じリテラル等を含む行は破壊せずスキップする。
 */
export function formatCasl2Text(
  text: string,
  rawConfig?: Partial<Record<keyof AlignmentConfig, unknown>>,
  startLine?: number,
  endLine?: number
): FormatResult {
  const { config, warnings } = normalizeAlignmentConfig(rawConfig);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);

  const first = startLine !== undefined ? Math.max(0, startLine) : 0;
  const last = endLine !== undefined ? Math.min(lines.length - 1, endLine) : lines.length - 1;

  const formattedLines = [...lines];
  const changedLineNumbers: number[] = [];
  const skippedLineNumbers: number[] = [];
  const diagnostics: DiagnosticItem[] = [];

  for (let i = first; i <= last; i += 1) {
    const original = lines[i];
    const { formattedLine, skipped, diagnostic } = formatCasl2Line(original, config, i);
    if (skipped) {
      skippedLineNumbers.push(i);
    }
    if (diagnostic) {
      diagnostics.push(diagnostic);
    }
    if (formattedLine !== original) {
      formattedLines[i] = formattedLine;
      changedLineNumbers.push(i);
    }
  }

  return {
    formattedText: formattedLines.join(eol),
    formattedLines,
    changedLineNumbers,
    skippedLineNumbers,
    diagnostics,
    configWarnings: warnings,
  };
}
