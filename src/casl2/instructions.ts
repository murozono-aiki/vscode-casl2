import { InstructionSpec, RegisterSpec } from './types';

/**
 * IPA 基本情報技術者試験（FE）CASL2 仕様に準拠した命令定義一覧。
 *
 * node-casl2-comet2/node-casl2（MIT）の命令分類（機械語・擬似命令・マクロ命令）の
 * 語彙整理を参考にしつつ、試験仕様から外れる独自拡張（GR8 等）は意図的に除外している。
 */
export const CASL2_INSTRUCTIONS: readonly InstructionSpec[] = [
  // 機械語命令（ロード・ストア・アドレスロード）
  {
    mnemonic: 'LD',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'ロード（第2オペランドの内容または指定番地の内容を第1オペランドの汎用レジスタへ読み込む）',
    syntax: ['LD r1, r2', 'LD r, adr [, x]'],
    flagsJa: 'OF: 0, SF・ZF: 格納結果に応じて変化',
    notesJa: 'r1, r2 形式と r, adr [, x] 形式の両方が利用できます。',
  },
  {
    mnemonic: 'ST',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'ストア（汎用レジスタ r の内容を実効アドレスの記憶域に格納する）',
    syntax: ['ST r, adr [, x]'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'LAD',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'ロードアドレス（実効アドレスの値そのものを汎用レジスタ r に格納する）',
    syntax: ['LAD r, adr [, x]'],
    flagsJa: '変化しない',
    notesJa: 'メモリアクセスを行わずアドレス値（または小数値・加算値）を直接設定します。',
  },

  // 機械語命令（算術・論理演算）
  {
    mnemonic: 'ADDA',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '算術加算（符号付き16ビット整数として加算する）',
    syntax: ['ADDA r1, r2', 'ADDA r, adr [, x]'],
    flagsJa: 'OF・SF・ZF: 演算結果に応じて変化（-32768〜32767 の範囲外で OF=1）',
  },
  {
    mnemonic: 'SUBA',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '算術減算（符号付き16ビット整数として減算する）',
    syntax: ['SUBA r1, r2', 'SUBA r, adr [, x]'],
    flagsJa: 'OF・SF・ZF: 演算結果に応じて変化（-32768〜32767 の範囲外で OF=1）',
  },
  {
    mnemonic: 'ADDL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理加算（符号なし16ビット整数として加算する）',
    syntax: ['ADDL r1, r2', 'ADDL r, adr [, x]'],
    flagsJa: 'OF・SF・ZF: 演算結果に応じて変化（0〜65535 の範囲外で OF=1）',
  },
  {
    mnemonic: 'SUBL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理減算（符号なし16ビット整数として減算する）',
    syntax: ['SUBL r1, r2', 'SUBL r, adr [, x]'],
    flagsJa: 'OF・SF・ZF: 演算結果に応じて変化（0〜65535 の範囲外で OF=1）',
  },
  {
    mnemonic: 'AND',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理積（ビット単位の AND を計算する）',
    syntax: ['AND r1, r2', 'AND r, adr [, x]'],
    flagsJa: 'OF: 0, SF・ZF: 演算結果に応じて変化',
  },
  {
    mnemonic: 'OR',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理和（ビット単位の OR を計算する）',
    syntax: ['OR r1, r2', 'OR r, adr [, x]'],
    flagsJa: 'OF: 0, SF・ZF: 演算結果に応じて変化',
  },
  {
    mnemonic: 'XOR',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '排他的論理和（ビット単位の XOR を計算する）',
    syntax: ['XOR r1, r2', 'XOR r, adr [, x]'],
    flagsJa: 'OF: 0, SF・ZF: 演算結果に応じて変化',
  },

  // 機械語命令（比較）
  {
    mnemonic: 'CPA',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '算術比較（符号付き16ビット整数として第1オペランドと第2オペランドを比較する）',
    syntax: ['CPA r1, r2', 'CPA r, adr [, x]'],
    flagsJa: 'OF: 0, SF・ZF: 比較結果に応じて変化（左>右: SF=0,ZF=0 / 左=右: SF=0,ZF=1 / 左<右: SF=1,ZF=0）',
    notesJa: 'レジスタおよび記憶域の内容は変更されません。',
  },
  {
    mnemonic: 'CPL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理比較（符号なし16ビット整数として第1オペランドと第2オペランドを比較する）',
    syntax: ['CPL r1, r2', 'CPL r, adr [, x]'],
    flagsJa: 'OF: 0, SF・ZF: 比較結果に応じて変化（左>右: SF=0,ZF=0 / 左=右: SF=0,ZF=1 / 左<右: SF=1,ZF=0）',
    notesJa: 'レジスタおよび記憶域の内容は変更されません。',
  },

  // 機械語命令（シフト）
  {
    mnemonic: 'SLA',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '算術左シフト（符号ビット第15ビットを除き、実効アドレスのビット数だけ左へシフトする）',
    syntax: ['SLA r, adr [, x]'],
    flagsJa: 'OF: 最後に送り出されたビット値, SF・ZF: 結果に応じて変化',
  },
  {
    mnemonic: 'SRA',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '算術右シフト（符号ビットを維持したまま、実効アドレスのビット数だけ右へシフトする）',
    syntax: ['SRA r, adr [, x]'],
    flagsJa: 'OF: 最後に送り出されたビット値, SF・ZF: 結果に応じて変化',
  },
  {
    mnemonic: 'SLL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理左シフト（全16ビットを実効アドレスのビット数だけ左へシフトする）',
    syntax: ['SLL r, adr [, x]'],
    flagsJa: 'OF: 最後に送り出されたビット値, SF・ZF: 結果に応じて変化',
  },
  {
    mnemonic: 'SRL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '論理右シフト（全16ビットを実効アドレスのビット数だけ右へシフトする）',
    syntax: ['SRL r, adr [, x]'],
    flagsJa: 'OF: 最後に送り出されたビット値, SF・ZF: 結果に応じて変化',
  },

  // 機械語命令（分岐）
  {
    mnemonic: 'JMI',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '負のとき分岐（SF = 1 のとき実効アドレスへ分岐する）',
    syntax: ['JMI adr [, x]'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'JNZ',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '非零のとき分岐（ZF = 0 のとき実効アドレスへ分岐する）',
    syntax: ['JNZ adr [, x]'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'JZE',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '零のとき分岐（ZF = 1 のとき実効アドレスへ分岐する）',
    syntax: ['JZE adr [, x]'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'JUMP',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '無条件分岐（フラグに関わらず実効アドレスへ分岐する）',
    syntax: ['JUMP adr [, x]'],
    flagsJa: '変化しない',
    notesJa: 'IPA CASL2 では JMP ではなく JUMP を使用します。',
  },
  {
    mnemonic: 'JPL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: '正のとき分岐（SF = 0 かつ ZF = 0 のとき実効アドレスへ分岐する）',
    syntax: ['JPL adr [, x]'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'JOV',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'オーバーフローのとき分岐（OF = 1 のとき実効アドレスへ分岐する）',
    syntax: ['JOV adr [, x]'],
    flagsJa: '変化しない',
  },

  // 機械語命令（スタック・サブルーチン・その他）
  {
    mnemonic: 'PUSH',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'スタックへの格納（SP を 1 減算し、実効アドレスの値をスタックに積む）',
    syntax: ['PUSH adr [, x]'],
    flagsJa: '変化しない',
    notesJa: 'レジスタ値を積む場合は PUSH 0, GR1 のように指標レジスタとして指定します。',
  },
  {
    mnemonic: 'POP',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'スタックからの取出し（スタック最上位の値を汎用レジスタ r に取り出し、SP を 1 加算する）',
    syntax: ['POP r'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'CALL',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'サブルーチン呼出し（戻り先番地 PR をスタックに積み、実効アドレスへ分岐する）',
    syntax: ['CALL adr [, x]'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'RET',
    category: 'machine',
    operandMode: 'none',
    descriptionJa: 'サブルーチンからの復帰（スタックから戻り先番地を取り出し PR に設定する）',
    syntax: ['RET'],
    flagsJa: '変化しない',
  },
  {
    mnemonic: 'SVC',
    category: 'machine',
    operandMode: 'required',
    descriptionJa: 'スーパーバイザコール（実効アドレスを番号として OS の機能・入出力等を呼び出す）',
    syntax: ['SVC adr [, x]'],
    flagsJa: '不定（OS 側の処理による）',
  },
  {
    mnemonic: 'NOP',
    category: 'machine',
    operandMode: 'none',
    descriptionJa: '何もしない（No Operation）',
    syntax: ['NOP'],
    flagsJa: '変化しない',
  },

  // アセンブラ命令（擬似命令）
  {
    mnemonic: 'START',
    category: 'directive',
    operandMode: 'optional',
    descriptionJa: 'プログラムの開始を宣言し、必要に応じて実行開始番地を指定するアセンブラ命令',
    syntax: ['プログラム名 START [実行開始番地]'],
    flagsJa: '該当なし（アセンブラ命令）',
    notesJa: 'ラベル（プログラム名）の記述が必須です。',
  },
  {
    mnemonic: 'END',
    category: 'directive',
    operandMode: 'none',
    descriptionJa: 'プログラムの終わりを宣言するアセンブラ命令',
    syntax: ['END'],
    flagsJa: '該当なし（アセンブラ命令）',
    notesJa: 'ラベルおよびオペランドは記述できません。',
  },
  {
    mnemonic: 'DS',
    category: 'directive',
    operandMode: 'required',
    descriptionJa: '領域確保（指定した語数分の連続した記憶領域を確保するアセンブラ命令）',
    syntax: ['[ラベル] DS 語数'],
    flagsJa: '該当なし（アセンブラ命令）',
    notesJa: '確保された領域の初期値は不定です（0 語指定も可）。',
  },
  {
    mnemonic: 'DC',
    category: 'directive',
    operandMode: 'required',
    descriptionJa: '定数定義（10進定数・16進定数・文字定数・アドレス定数を記憶域に配置するアセンブラ命令）',
    syntax: ['[ラベル] DC 定数 [, 定数 ...]'],
    flagsJa: '該当なし（アセンブラ命令）',
    notesJa: 'リテラル接頭辞 "=" は付けられません。文字定数は 1 文字以上を指定します。',
  },

  // マクロ命令
  {
    mnemonic: 'IN',
    category: 'macro',
    operandMode: 'required',
    descriptionJa: '入力装置から文字列データを読み込み、入力領域および文字数格納領域へ格納するマクロ命令',
    syntax: ['[ラベル] IN 入力領域, 文字数領域'],
    flagsJa: '不定（SVC 展開による）',
    notesJa: 'リテラルや汎用レジスタは指定できません。',
  },
  {
    mnemonic: 'OUT',
    category: 'macro',
    operandMode: 'required',
    descriptionJa: '出力領域の文字列を指定文字数だけ出力装置へ出力するマクロ命令',
    syntax: ['[ラベル] OUT 出力領域, 文字数領域'],
    flagsJa: '不定（SVC 展開による）',
    notesJa: 'リテラルや汎用レジスタは指定できません。',
  },
  {
    mnemonic: 'RPUSH',
    category: 'macro',
    operandMode: 'none',
    descriptionJa: '汎用レジスタ GR1〜GR7 の内容を順にスタックへ一括退避するマクロ命令',
    syntax: ['[ラベル] RPUSH'],
    flagsJa: '変化しない',
    notesJa: 'GR0 は退避対象に含まれません。',
  },
  {
    mnemonic: 'RPOP',
    category: 'macro',
    operandMode: 'none',
    descriptionJa: 'スタックから汎用レジスタ GR7〜GR1 の順で一括復元するマクロ命令',
    syntax: ['[ラベル] RPOP'],
    flagsJa: '変化しない',
    notesJa: 'GR0 は復元対象に含まれません。',
  },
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

/**
 * 汎用レジスタの詳細メタデータ一覧
 */
export const CASL2_REGISTER_SPECS: readonly RegisterSpec[] = CASL2_REGISTERS.map((name) => {
  const isGr0 = name === 'GR0';
  return {
    name,
    canBeIndex: !isGr0,
    savedByRpush: !isGr0,
    descriptionJa: isGr0
      ? '16ビット汎用レジスタ（アキュムレータ用途）。指標レジスタとしては指定できず、RPUSH / RPOP の一括退避・復元対象にも含まれません。'
      : '16ビット汎用レジスタ。演算・データ保持のほか指標レジスタ（x）として使用でき、RPUSH / RPOP の一括退避・復元対象です。',
  };
});

const INSTRUCTION_MAP = new Map<string, InstructionSpec>(
  CASL2_INSTRUCTIONS.map((spec) => [spec.mnemonic, spec])
);

const REGISTER_MAP = new Map<string, RegisterSpec>(
  CASL2_REGISTER_SPECS.map((spec) => [spec.name, spec])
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
 * 汎用レジスタ名から詳細情報を取得する。該当しない場合は undefined を返す。
 */
export function getRegisterSpec(word: string): RegisterSpec | undefined {
  if (!word) {
    return undefined;
  }
  return REGISTER_MAP.get(word.toUpperCase());
}

/**
 * オペランドを持たない命令（RET, NOP, END, RPUSH, RPOP）かどうかを判定する。
 */
export function isZeroOperandInstruction(word: string): boolean {
  const spec = getInstructionSpec(word);
  return spec?.operandMode === 'none';
}
