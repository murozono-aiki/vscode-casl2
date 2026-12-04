import { InstructionSpec } from './types';

/**
 * IPA 基本情報技術者試験（FE）CASL2 仕様に準拠した命令定義一覧。
 *
 * node-casl2-comet2/node-casl2（MIT）の命令分類（機械語・擬似命令・マクロ命令）の
 * 語彙整理を参考にしつつ、試験仕様から外れる独自拡張（GR8 等）は意図的に除外している。
 */
export const CASL2_INSTRUCTIONS: readonly InstructionSpec[] = [
  // 機械語命令（ロード・ストア・アドレスロード）
  { mnemonic: 'LD', category: 'machine', operandMode: 'required', descriptionJa: 'ロード（メモリまたはレジスタの値を汎用レジスタに読み込む）' },
  { mnemonic: 'ST', category: 'machine', operandMode: 'required', descriptionJa: 'ストア（汎用レジスタの値をメモリに格納する）' },
  { mnemonic: 'LAD', category: 'machine', operandMode: 'required', descriptionJa: 'ロードアドレス（実効アドレスを汎用レジスタに格納する）' },

  // 機械語命令（算術・論理演算）
  { mnemonic: 'ADDA', category: 'machine', operandMode: 'required', descriptionJa: '算術加算' },
  { mnemonic: 'SUBA', category: 'machine', operandMode: 'required', descriptionJa: '算術減算' },
  { mnemonic: 'ADDL', category: 'machine', operandMode: 'required', descriptionJa: '論理加算' },
  { mnemonic: 'SUBL', category: 'machine', operandMode: 'required', descriptionJa: '論理減算' },
  { mnemonic: 'AND', category: 'machine', operandMode: 'required', descriptionJa: '論理積' },
  { mnemonic: 'OR', category: 'machine', operandMode: 'required', descriptionJa: '論理和' },
  { mnemonic: 'XOR', category: 'machine', operandMode: 'required', descriptionJa: '排他的論理和' },

  // 機械語命令（比較）
  { mnemonic: 'CPA', category: 'machine', operandMode: 'required', descriptionJa: '算術比較' },
  { mnemonic: 'CPL', category: 'machine', operandMode: 'required', descriptionJa: '論理比較' },

  // 機械語命令（シフト）
  { mnemonic: 'SLA', category: 'machine', operandMode: 'required', descriptionJa: '算術左シフト' },
  { mnemonic: 'SRA', category: 'machine', operandMode: 'required', descriptionJa: '算術右シフト' },
  { mnemonic: 'SLL', category: 'machine', operandMode: 'required', descriptionJa: '論理左シフト' },
  { mnemonic: 'SRL', category: 'machine', operandMode: 'required', descriptionJa: '論理右シフト' },

  // 機械語命令（分岐）
  { mnemonic: 'JMI', category: 'machine', operandMode: 'required', descriptionJa: '負のとき分岐（SF=1）' },
  { mnemonic: 'JNZ', category: 'machine', operandMode: 'required', descriptionJa: '非零のとき分岐（ZF=0）' },
  { mnemonic: 'JZE', category: 'machine', operandMode: 'required', descriptionJa: '零のとき分岐（ZF=1）' },
  { mnemonic: 'JUMP', category: 'machine', operandMode: 'required', descriptionJa: '無条件分岐' },
  { mnemonic: 'JPL', category: 'machine', operandMode: 'required', descriptionJa: '正のとき分岐（SF=0 かつ ZF=0）' },
  { mnemonic: 'JOV', category: 'machine', operandMode: 'required', descriptionJa: 'オーバーフローのとき分岐（OF=1）' },

  // 機械語命令（スタック・サブルーチン・その他）
  { mnemonic: 'PUSH', category: 'machine', operandMode: 'required', descriptionJa: 'スタックへの格納' },
  { mnemonic: 'POP', category: 'machine', operandMode: 'required', descriptionJa: 'スタックからの取出し' },
  { mnemonic: 'CALL', category: 'machine', operandMode: 'required', descriptionJa: 'サブルーチン呼出し' },
  { mnemonic: 'RET', category: 'machine', operandMode: 'none', descriptionJa: 'サブルーチンからの復帰' },
  { mnemonic: 'SVC', category: 'machine', operandMode: 'required', descriptionJa: 'スーパーバイザコール' },
  { mnemonic: 'NOP', category: 'machine', operandMode: 'none', descriptionJa: '何もしない（No Operation）' },

  // アセンブラ命令（擬似命令）
  { mnemonic: 'START', category: 'directive', operandMode: 'optional', descriptionJa: 'プログラムの開始定義' },
  { mnemonic: 'END', category: 'directive', operandMode: 'none', descriptionJa: 'プログラムの終了定義' },
  { mnemonic: 'DS', category: 'directive', operandMode: 'required', descriptionJa: '領域確保（Define Storage）' },
  { mnemonic: 'DC', category: 'directive', operandMode: 'required', descriptionJa: '定数定義（Define Constant）' },

  // マクロ命令
  { mnemonic: 'IN', category: 'macro', operandMode: 'required', descriptionJa: '入力装置からの文字列入力' },
  { mnemonic: 'OUT', category: 'macro', operandMode: 'required', descriptionJa: '出力装置への文字列出力' },
  { mnemonic: 'RPUSH', category: 'macro', operandMode: 'none', descriptionJa: '汎用レジスタ GR1〜GR7 の一括退避' },
  { mnemonic: 'RPOP', category: 'macro', operandMode: 'none', descriptionJa: '汎用レジスタ GR7〜GR1 の一括復元' },
] as const;

/**
 * 汎用レジスタ（GR0〜GR7 のみ。GR8 は非標準のため含めない）
 */
export const CASL2_REGISTERS: readonly string[] = [
  'GR0',
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'GR7',
] as const;

/**
 * 指標レジスタとして使用可能なレジスタ（GR1〜GR7）
 */
export const CASL2_INDEX_REGISTERS: readonly string[] = [
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
  'GR7',
] as const;

const INSTRUCTION_MAP = new Map<string, InstructionSpec>(
  CASL2_INSTRUCTIONS.map((spec) => [spec.mnemonic, spec])
);

const REGISTER_SET = new Set<string>(CASL2_REGISTERS);

/**
 * 指定された語が IPA CASL2 の命令（機械語・擬似・マクロ）かどうかを判定する。
 * パーサ・整形用途では入力途中の小文字も許容して大文字正規化して判定する。
 */
export function isKnownMnemonic(word: string): boolean {
  if (!word) {
    return false;
  }
  return INSTRUCTION_MAP.has(word.toUpperCase());
}

/**
 * 指定された語が標準汎用レジスタ（GR0〜GR7）かどうかを判定する。
 */
export function isRegister(word: string): boolean {
  if (!word) {
    return false;
  }
  return REGISTER_SET.has(word.toUpperCase());
}

/**
 * 命令名から定義情報を取得する。該当しない場合は undefined を返す。
 */
export function getInstructionSpec(word: string): InstructionSpec | undefined {
  if (!word) {
    return undefined;
  }
  return INSTRUCTION_MAP.get(word.toUpperCase());
}

/**
 * オペランドを持たない命令（RET, NOP, END, RPUSH, RPOP）かどうかを判定する。
 */
export function isZeroOperandInstruction(word: string): boolean {
  const spec = getInstructionSpec(word);
  return spec?.operandMode === 'none';
}
