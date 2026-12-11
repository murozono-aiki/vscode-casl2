/**
 * CASL2 命令の種別（IPA 基本情報技術者試験仕様に基づく分類）
 */
export type InstructionCategory = 'machine' | 'directive' | 'macro';

export type InstructionOperandMode = 'none' | 'optional' | 'required';

/**
 * CASL2 命令定義メタデータ
 */
export interface InstructionSpec {
  readonly mnemonic: string;
  readonly category: InstructionCategory;
  readonly operandMode: InstructionOperandMode;
  readonly descriptionJa: string;
  readonly syntax: readonly string[];
  readonly flagsJa: string;
  readonly notesJa?: string;
}

/**
 * 汎用レジスタ定義メタデータ
 */
export interface RegisterSpec {
  readonly name: string;
  readonly canBeIndex: boolean;
  readonly savedByRpush: boolean;
  readonly descriptionJa: string;
}

/**
 * ホバー表示用情報
 */
export interface Casl2HoverInfo {
  readonly markdown: string;
  readonly startChar: number;
  readonly endChar: number;
}

/**
 * 行内の文字インデックス範囲 [start, end)
 */
export interface TokenSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * 1行の CASL2 ソースコードを分解した中間構造
 */
export interface Casl2LineTokens {
  readonly label: string;
  readonly opcode: string;
  readonly operands: string;
  readonly comment: string;
  readonly raw: string;
  readonly isCommentOnly: boolean;
  readonly isBlank: boolean;
  readonly hasUnclosedString: boolean;
  readonly isAmbiguous: boolean;
  readonly leadingWhitespace: string;
  readonly labelSpan: TokenSpan | null;
  readonly opcodeSpan: TokenSpan | null;
  readonly operandsSpan: TokenSpan | null;
  readonly commentSpan: TokenSpan | null;
}

/**
 * インデント／列揃えに使用する文字種別
 */
export type IndentStyle = 'spaces' | 'tabs';

/**
 * CASL2 列揃え・整形設定
 */
export interface AlignmentConfig {
  readonly labelColumn: number;
  readonly opcodeColumn: number;
  readonly operandColumn: number;
  readonly commentColumn: number;
  readonly minSeparatorSpaces: number;
  readonly indentStyle: IndentStyle;
  readonly tabSize: number;
  readonly preserveCommentOnlyLines: boolean;
}

/**
 * 診断情報の重大度
 */
export type DiagnosticSeverity = 'warning' | 'error';

/**
 * 整形・解析時の診断情報（行番号は0始まり）
 */
export interface DiagnosticItem {
  readonly line: number;
  readonly startChar?: number;
  readonly endChar?: number;
  readonly message: string;
  readonly severity: DiagnosticSeverity;
  readonly code?: string;
}

/**
 * ラベルのスコープ方式
 * - global: ファイル全体を単一の名前空間として扱う（既定）
 * - local: プログラム単位（START〜END）ごとに名前空間を分離する
 */
export type LabelScope = 'global' | 'local';

/**
 * COMET2 実行開始時・DS領域の未指定メモリ／レジスタの初期値方式
 */
export type UninitializedFill = 'undefined' | 'zero' | 'ones' | 'random' | 'randomNonZero';

/**
 * 静的検証オプション
 */
export interface ValidationOptions {
  readonly labelScope?: LabelScope;
}

/**
 * ドキュメントまたは選択範囲の整形結果
 */
export interface FormatResult {
  readonly formattedText: string;
  readonly formattedLines: string[];
  readonly changedLineNumbers: number[];
  readonly skippedLineNumbers: number[];
  readonly diagnostics: DiagnosticItem[];
  readonly configWarnings: string[];
}

/**
 * Tab / Shift+Tab 操作による単一行編集結果
 */
export interface TabAlignEdit {
  readonly newLineText: string;
  readonly newCursorCharacter: number;
  readonly changed: boolean;
}
