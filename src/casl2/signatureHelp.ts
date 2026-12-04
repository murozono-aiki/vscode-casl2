import { getInstructionSpec } from './instructions';
import { parseCasl2Line } from './lineParser';

export interface Casl2ParameterInfo {
  readonly label: string;
  readonly documentation: string;
}

export interface Casl2SignatureInfo {
  readonly label: string;
  readonly documentation: string;
  readonly parameters: readonly Casl2ParameterInfo[];
}

export interface Casl2SignatureHelpResult {
  readonly signatures: readonly Casl2SignatureInfo[];
  readonly activeSignature: number;
  readonly activeParameter: number;
}

const PARAM_R: Casl2ParameterInfo = {
  label: 'r',
  documentation: '汎用レジスタ（GR0〜GR7）',
};
const PARAM_R1: Casl2ParameterInfo = {
  label: 'r1',
  documentation: '対象汎用レジスタ（GR0〜GR7）',
};
const PARAM_R2: Casl2ParameterInfo = {
  label: 'r2',
  documentation: '右辺汎用レジスタ（GR0〜GR7）',
};
const PARAM_ADR: Casl2ParameterInfo = {
  label: 'adr',
  documentation: 'アドレス（ラベル / 10進数 / #16進数 / リテラル =...）',
};
const PARAM_X: Casl2ParameterInfo = {
  label: 'x',
  documentation: '指標レジスタ（省略可・GR1〜GR7 のみ、GR0 は不可）',
};

const DUAL_FORM_OPCODES = new Set([
  'LD',
  'ADDA',
  'SUBA',
  'ADDL',
  'SUBL',
  'AND',
  'OR',
  'XOR',
  'CPA',
  'CPL',
]);

const REG_MEM_ONLY_OPCODES = new Set([
  'ST',
  'LAD',
  'SLA',
  'SRA',
  'SLL',
  'SRL',
]);

const BRANCH_ADR_X_OPCODES = new Set([
  'JMI',
  'JNZ',
  'JZE',
  'JUMP',
  'JPL',
  'JOV',
  'PUSH',
  'CALL',
  'SVC',
]);

function isInsideStringOrCommentAtCursor(line: string, cursorChar: number): boolean {
  let inString = false;
  const limit = Math.min(cursorChar, line.length);
  for (let i = 0; i < limit; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === "'") {
        if (i + 1 < limit && line[i + 1] === "'") {
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (ch === "'") {
      inString = true;
    } else if (ch === ';') {
      return true;
    }
  }
  return inString;
}

function analyzeOperandsAtCursor(afterOpcode: string): {
  readonly activeParam: number;
  readonly tokens: readonly string[];
  readonly inCommentGap: boolean;
} {
  const trimmedLeading = afterOpcode.replace(/^[ \t]+/, '');
  if (trimmedLeading.length === 0) {
    return { activeParam: 0, tokens: [], inCommentGap: false };
  }

  const lastChar = trimmedLeading[trimmedLeading.length - 1];
  if (lastChar === ' ' || lastChar === '\t') {
    const trimmedRight = trimmedLeading.replace(/[ \t]+$/, '');
    if (trimmedRight.length > 0 && trimmedRight[trimmedRight.length - 1] !== ',') {
      return { activeParam: 0, tokens: [], inCommentGap: true };
    }
  }

  const tokens: string[] = [];
  let segStart = 0;
  let inString = false;
  let commaCount = 0;
  for (let i = 0; i < trimmedLeading.length; i += 1) {
    const ch = trimmedLeading[i];
    if (inString) {
      if (ch === "'") {
        if (i + 1 < trimmedLeading.length && trimmedLeading[i + 1] === "'") {
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (ch === "'") {
      inString = true;
    } else if (ch === ',') {
      tokens.push(trimmedLeading.slice(segStart, i).trim());
      segStart = i + 1;
      commaCount += 1;
    }
  }
  tokens.push(trimmedLeading.slice(segStart).trim());

  return {
    activeParam: commaCount,
    tokens,
    inCommentGap: false,
  };
}

function buildSignatures(mnemonic: string, descriptionJa: string): Casl2SignatureInfo[] {
  if (DUAL_FORM_OPCODES.has(mnemonic)) {
    const memParamAdr: Casl2ParameterInfo =
      mnemonic === 'LD' || mnemonic === 'CPA' || mnemonic === 'CPL'
        ? PARAM_ADR
        : {
            label: 'adr',
            documentation: 'アドレスまたはリテラル（ラベル / 定数 / =...）',
          };
    return [
      {
        label: `${mnemonic} r, adr, x`,
        documentation: `${descriptionJa}\n書式: ${mnemonic} r, adr[, x]`,
        parameters: [PARAM_R, memParamAdr, PARAM_X],
      },
      {
        label: `${mnemonic} r1, r2`,
        documentation: `${descriptionJa}\n書式: ${mnemonic} r1, r2（レジスタ間演算）`,
        parameters: [PARAM_R1, PARAM_R2],
      },
    ];
  }

  if (REG_MEM_ONLY_OPCODES.has(mnemonic)) {
    const adrDoc =
      mnemonic === 'ST'
        ? '格納先アドレス（ラベル / 定数。リテラル不可）'
        : mnemonic === 'LAD'
          ? '実効アドレスとして設定する値（ラベル / 定数）'
          : 'シフトビット数を与える実効アドレス（定数 / ラベル）';
    return [
      {
        label: `${mnemonic} r, adr, x`,
        documentation: `${descriptionJa}\n書式: ${mnemonic} r, adr[, x]`,
        parameters: [
          PARAM_R,
          { label: 'adr', documentation: adrDoc },
          PARAM_X,
        ],
      },
    ];
  }

  if (BRANCH_ADR_X_OPCODES.has(mnemonic)) {
    const firstDoc =
      mnemonic === 'CALL'
        ? '呼び出し先サブルーチンラベル（または番地）'
        : mnemonic === 'SVC'
          ? 'スーパーバイザコール番号（例: 0, 1, 2）'
          : mnemonic === 'PUSH'
            ? 'スタックへ積む数値（またはアドレス adr。汎用レジスタ直接指定不可）'
            : '分岐先アドレス（ラベル / 番地）';
    return [
      {
        label: `${mnemonic} adr, x`,
        documentation: `${descriptionJa}\n書式: ${mnemonic} adr[, x]`,
        parameters: [
          { label: 'adr', documentation: firstDoc },
          PARAM_X,
        ],
      },
    ];
  }

  if (mnemonic === 'POP') {
    return [
      {
        label: 'POP r',
        documentation: descriptionJa,
        parameters: [PARAM_R],
      },
    ];
  }

  if (mnemonic === 'START') {
    return [
      {
        label: 'START 実行開始番地',
        documentation: descriptionJa,
        parameters: [
          {
            label: '実行開始番地',
            documentation: '省略可。プログラム単位内で定義した実行開始ラベルを指定します。',
          },
        ],
      },
    ];
  }

  if (mnemonic === 'DS') {
    return [
      {
        label: 'DS 語数',
        documentation: descriptionJa,
        parameters: [
          {
            label: '語数',
            documentation: '確保する領域の語数（0 以上の 10 進定数）',
          },
        ],
      },
    ];
  }

  if (mnemonic === 'DC') {
    return [
      {
        label: 'DC 定数1, 定数2, ...',
        documentation: descriptionJa,
        parameters: [
          {
            label: '定数...',
            documentation: "10進定数 / #16進定数 / '文字定数' / アドレスラベルをカンマ区切りで複数指定可",
          },
        ],
      },
    ];
  }

  if (mnemonic === 'IN' || mnemonic === 'OUT') {
    return [
      {
        label: `${mnemonic} 入力領域, 文字長領域`,
        documentation: descriptionJa,
        parameters: [
          {
            label: '領域ラベル',
            documentation:
              mnemonic === 'IN'
                ? '入力文字を格納する領域ラベル（DS で確保）'
                : '出力文字列が格納された領域ラベル',
          },
          {
            label: '文字長ラベル',
            documentation:
              mnemonic === 'IN'
                ? '入力文字数（EOF時は -1）を受け取る 1 語領域ラベル'
                : '出力文字数（0〜256）を格納した 1 語領域ラベル',
          },
        ],
      },
    ];
  }

  return [];
}

/**
 * CASL2 命令のオペランド入力位置に応じたシグネチャヘルプ（引数ヒント）を返す。
 */
export function getCasl2SignatureHelp(
  documentText: string,
  lineNumber: number,
  character: number
): Casl2SignatureHelpResult | null {
  const lines = documentText.split(/\r?\n/);
  if (lineNumber < 0 || lineNumber >= lines.length) {
    return null;
  }

  const rawLine = lines[lineNumber];
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  const cursor = Math.max(0, Math.min(character, line.length));

  if (isInsideStringOrCommentAtCursor(line, cursor)) {
    return null;
  }

  const { tokens } = parseCasl2Line(line, lineNumber);
  if (!tokens.opcode || !tokens.opcodeSpan) {
    return null;
  }

  const spec = getInstructionSpec(tokens.opcode);
  if (!spec || spec.operandMode === 'none') {
    return null;
  }

  // 命令コードの直後に少なくとも 1 つ空白が入力され、カーソルがその空白以降にある場合のみ表示
  if (cursor <= tokens.opcodeSpan.end) {
    return null;
  }
  const chAfterOpcode = line[tokens.opcodeSpan.end];
  if (chAfterOpcode !== ' ' && chAfterOpcode !== '\t') {
    return null;
  }

  const afterOpcode = line.slice(tokens.opcodeSpan.end, cursor);
  const analysis = analyzeOperandsAtCursor(afterOpcode);
  if (analysis.inCommentGap) {
    return null;
  }

  const signatures = buildSignatures(spec.mnemonic, spec.descriptionJa);
  if (signatures.length === 0) {
    return null;
  }

  let activeSignature = 0;
  if (signatures.length > 1 && analysis.tokens.length <= 2) {
    const second = analysis.tokens[1] ?? '';
    if (/^GR[0-7]?$/i.test(second) && second.length >= 1) {
      activeSignature = 1;
    }
  }

  const paramCount = signatures[activeSignature].parameters.length;
  const activeParameter = Math.min(analysis.activeParam, Math.max(0, paramCount - 1));

  return {
    signatures,
    activeSignature,
    activeParameter,
  };
}
