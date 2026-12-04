import { buildPadding, getVisualWidth, normalizeAlignmentConfig } from './formatter';
import { AlignmentConfig } from './types';

export interface Casl2SnippetLineSpec {
  readonly label?: string;
  readonly opcode?: string;
  readonly operands?: string;
  readonly comment?: string;
}

export interface Casl2SnippetSpec {
  readonly name: string;
  readonly prefix: string;
  readonly description: string;
  readonly lines: readonly Casl2SnippetLineSpec[];
}

/**
 * IPA 基本情報技術者試験 CASL2 の主要パターンに基づくスニペット定義一覧
 */
export const CASL2_SNIPPETS: readonly Casl2SnippetSpec[] = [
  {
    name: 'プログラム骨格 (START〜END)',
    prefix: 'start',
    description: 'CASL2 プログラムの基本骨格（START 〜 RET 〜 END）を挿入します。',
    lines: [
      { label: '${1:MAIN}', opcode: 'START', operands: '${2}' },
      { opcode: '${0:NOP}' },
      { opcode: 'RET' },
      { opcode: 'END' },
    ],
  },
  {
    name: 'サブルーチン骨格 (RPUSH/RPOP付き)',
    prefix: 'sub',
    description: 'レジスタ退避・復元（RPUSH / RPOP）付きのサブルーチン骨格を挿入します。',
    lines: [
      { label: '${1:SUB}', opcode: 'RPUSH', comment: '; レジスタ退避' },
      { opcode: '${0:NOP}' },
      { opcode: 'RPOP', comment: '; レジスタ復元' },
      { opcode: 'RET' },
    ],
  },
  {
    name: 'レジスタ退避・復元 (RPUSH〜RPOP)',
    prefix: 'rpush',
    description: 'RPUSH と RPOP のレジスタ退避・復元ブロックを挿入します。',
    lines: [
      { opcode: 'RPUSH' },
      { opcode: '${0}' },
      { opcode: 'RPOP' },
    ],
  },
  {
    name: '入力マクロ (IN)',
    prefix: 'in',
    description: 'IN マクロ命令を挿入します。',
    lines: [{ opcode: 'IN', operands: '${1:IBUF},${2:ILEN}' }],
  },
  {
    name: '出力マクロ (OUT)',
    prefix: 'out',
    description: 'OUT マクロ命令を挿入します。',
    lines: [{ opcode: 'OUT', operands: '${1:OBUF},${2:OLEN}' }],
  },
  {
    name: '入出力領域定義 (BUF/LEN)',
    prefix: 'io',
    description: 'IN / OUT で使用するバッファ領域と文字数領域（DS）を定義します。',
    lines: [
      { label: '${1:BUF}', opcode: 'DS', operands: '${2:256}' },
      { label: '${3:LEN}', opcode: 'DS', operands: '1' },
    ],
  },
  {
    name: '定数定義 (DC)',
    prefix: 'dc',
    description: '数値またはアドレス定数（DC）を定義します。',
    lines: [{ label: '${1:VAL}', opcode: 'DC', operands: '${2:0}' }],
  },
  {
    name: '文字定数定義 (DC 文字列と長さ)',
    prefix: 'dcs',
    description: '文字列定数と文字数（DC）を定義します。',
    lines: [
      { label: '${1:MSG}', opcode: 'DC', operands: "'${2:HELLO}'" },
      { label: '${3:LEN}', opcode: 'DC', operands: '${4:5}' },
    ],
  },
  {
    name: '領域確保 (DS)',
    prefix: 'ds',
    description: 'メモリ領域確保（DS）を定義します。',
    lines: [{ label: '${1:AREA}', opcode: 'DS', operands: '${2:1}' }],
  },
  {
    name: '算術比較と分岐 (CPA)',
    prefix: 'cmp',
    description: 'CPA による算術比較と条件分岐を挿入します。',
    lines: [
      { opcode: 'CPA', operands: '${1:GR1},${2:GR2}' },
      { opcode: '${3|JZE,JNZ,JPL,JMI|}', operands: '${4:TARGET}' },
    ],
  },
  {
    name: '論理比較と分岐 (CPL)',
    prefix: 'cpl',
    description: 'CPL による論理比較と条件分岐を挿入します。',
    lines: [
      { opcode: 'CPL', operands: '${1:GR1},${2:GR2}' },
      { opcode: '${3|JZE,JNZ,JPL,JMI|}', operands: '${4:TARGET}' },
    ],
  },
  {
    name: 'カウンタ制御ループ',
    prefix: 'loop',
    description: '汎用レジスタをカウンタに用いたループ骨格を挿入します。',
    lines: [
      { opcode: 'LAD', operands: '${1:GR1},0', comment: '; カウンタ初期化' },
      { label: '${2:LOOP}', opcode: 'CPA', operands: '${1:GR1},${3:=10}', comment: '; 終了条件判定' },
      { opcode: 'JZE', operands: '${4:ENDLOOP}' },
      { opcode: '${0:NOP}' },
      { opcode: 'LAD', operands: '${1:GR1},1,${1:GR1}', comment: '; カウンタ加算' },
      { opcode: 'JUMP', operands: '${2:LOOP}' },
      { label: '${4:ENDLOOP}', opcode: 'NOP' },
    ],
  },
  {
    name: 'サブルーチン呼出し (CALL)',
    prefix: 'call',
    description: 'サブルーチン呼出し（CALL）を挿入します。',
    lines: [{ opcode: 'CALL', operands: '${1:SUB}' }],
  },
];

/**
 * VS Code スニペットプレースホルダ構文から展開時の既定表示文字列を抽出し、列幅計算に用いる。
 */
export function getPlaceholderDisplayText(raw: string): string {
  return raw
    .replace(/\$\{[0-9]+\|([^,|}]*)[^}]*\}/g, '$1')
    .replace(/\$\{[0-9]+:([^}]*)\}/g, '$1')
    .replace(/\$\{[0-9]+\}/g, '')
    .replace(/\$[0-9]+/g, '');
}

function renderSnippetLine(line: Casl2SnippetLineSpec, config: AlignmentConfig): string {
  let out = '';
  let visualCol = 0;

  if (line.label !== undefined) {
    const pad = buildPadding(visualCol, config.labelColumn, config, false);
    out += pad + line.label;
    visualCol += getVisualWidth(pad + getPlaceholderDisplayText(line.label), config.tabSize, visualCol);
  }

  if (line.opcode !== undefined) {
    const pad = buildPadding(visualCol, config.opcodeColumn, config, visualCol > 0);
    out += pad + line.opcode;
    visualCol += getVisualWidth(pad + getPlaceholderDisplayText(line.opcode), config.tabSize, visualCol);
  }

  if (line.operands !== undefined) {
    const pad = buildPadding(visualCol, config.operandColumn, config, visualCol > 0);
    out += pad + line.operands;
    visualCol += getVisualWidth(pad + getPlaceholderDisplayText(line.operands), config.tabSize, visualCol);
  }

  if (line.comment !== undefined) {
    const pad = buildPadding(visualCol, config.commentColumn, config, visualCol > 0);
    out += pad + line.comment;
  }

  return out;
}

/**
 * 設定（indentStyle: "spaces" / "tabs" および列位置）に応じてスニペット本体文字列を生成する。
 */
export function renderCasl2SnippetBody(
  spec: Casl2SnippetSpec,
  rawConfig?: Partial<Record<keyof AlignmentConfig, unknown>>
): string {
  const { config } = normalizeAlignmentConfig(rawConfig);
  return spec.lines.map((line) => renderSnippetLine(line, config)).join('\n');
}

/**
 * ドキュメントプレビュー表示用にプレースホルダを展開したサンプルテキストを返す。
 */
export function renderCasl2SnippetPreview(
  spec: Casl2SnippetSpec,
  rawConfig?: Partial<Record<keyof AlignmentConfig, unknown>>
): string {
  return getPlaceholderDisplayText(renderCasl2SnippetBody(spec, rawConfig));
}
