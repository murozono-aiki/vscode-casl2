import { getInstructionSpec } from './instructions';
import { parseCasl2Line } from './lineParser';
import { DiagnosticItem, DiagnosticSeverity, ValidationOptions } from './types';

interface ParsedOperand {
  readonly value: string;
  readonly startChar: number;
  readonly endChar: number;
}

const REG_ANY_NUMERIC = /^GR[0-9]+$/i;
const REG_GENERAL_UPPER = /^GR[0-7]$/;
const REG_GENERAL_ANYCASE = /^gr[0-7]$/i;
const REG_INDEX_UPPER = /^GR[1-7]$/;
const LABEL_STRICT = /^[A-Z][A-Z0-9]{0,7}$/;
const HEX_STRICT = /^#[0-9A-F]{4}$/;
const HEX_RELAXED = /^#[0-9A-Fa-f]{1,4}$/;
const DECIMAL_PATTERN = /^[+-]?[0-9]+$/;

function pushDiag(
  diagnostics: DiagnosticItem[],
  line: number,
  startChar: number,
  endChar: number,
  severity: DiagnosticSeverity,
  code: string,
  message: string
): void {
  const safeStart = Math.max(0, startChar);
  const safeEnd = Math.max(safeStart + 1, endChar);
  diagnostics.push({
    line,
    startChar: safeStart,
    endChar: safeEnd,
    severity,
    code,
    message,
  });
}

function findUnclosedQuoteIndex(line: string): number {
  let inString = false;
  let openIndex = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === "'") {
        if (i + 1 < line.length && line[i + 1] === "'") {
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (ch === "'") {
      inString = true;
      openIndex = i;
    } else if (ch === ';') {
      break;
    }
  }
  return inString ? openIndex : -1;
}

function hasUnquotedWhitespace(text: string): boolean {
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "'") {
        if (i + 1 < text.length && text[i + 1] === "'") {
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (ch === "'") {
      inString = true;
    } else if (ch === ' ' || ch === '\t') {
      return true;
    }
  }
  return false;
}

function splitOperands(
  operandsText: string,
  operandsStartChar: number,
  line: number,
  diagnostics: DiagnosticItem[]
): ParsedOperand[] {
  const result: ParsedOperand[] = [];
  let segStart = 0;
  let inString = false;

  const pushSegment = (rawStart: number, rawEnd: number) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && (operandsText[s] === ' ' || operandsText[s] === '\t')) {
      s += 1;
    }
    while (e > s && (operandsText[e - 1] === ' ' || operandsText[e - 1] === '\t')) {
      e -= 1;
    }
    if (s === e) {
      const errPos = operandsStartChar + rawStart;
      pushDiag(
        diagnostics,
        line,
        errPos,
        errPos + 1,
        'error',
        'CASL2-E030',
        '空のオペランドがあります。不要なカンマ "," を確認してください。'
      );
      return;
    }
    const value = operandsText.slice(s, e);
    const absStart = operandsStartChar + s;
    const absEnd = operandsStartChar + e;
    if (hasUnquotedWhitespace(value)) {
      pushDiag(
        diagnostics,
        line,
        absStart,
        absEnd,
        'error',
        'CASL2-E030',
        `オペランド "${value}" の区切り形式が不正です。複数のオペランドはカンマ "," で区切ってください。`
      );
      return;
    }
    result.push({ value, startChar: absStart, endChar: absEnd });
  };

  for (let i = 0; i < operandsText.length; i += 1) {
    const ch = operandsText[i];
    if (inString) {
      if (ch === "'") {
        if (i + 1 < operandsText.length && operandsText[i + 1] === "'") {
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (ch === "'") {
      inString = true;
    } else if (ch === ',') {
      pushSegment(segStart, i);
      segStart = i + 1;
    }
  }
  pushSegment(segStart, operandsText.length);
  return result;
}

function validateLabelFormat(
  label: string,
  line: number,
  startChar: number,
  endChar: number,
  diagnostics: DiagnosticItem[]
): boolean {
  if (REG_GENERAL_ANYCASE.test(label)) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E010',
      `汎用レジスタ名（${label.toUpperCase()}）はラベルとして使用できません。`
    );
    return false;
  }
  if (!/^[A-Z][A-Z0-9]*$/.test(label)) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E011',
      'ラベルは先頭が英大文字（A〜Z）で、英大文字と数字（A〜Z, 0〜9）のみで構成してください。'
    );
    return false;
  }
  if (label.length > 8) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E012',
      `ラベルは1〜8文字以内で指定してください（現在 ${label.length} 文字）。`
    );
    return false;
  }
  return true;
}

function validateGeneralRegister(
  op: ParsedOperand,
  line: number,
  diagnostics: DiagnosticItem[]
): void {
  if (REG_GENERAL_UPPER.test(op.value)) {
    return;
  }
  if (REG_GENERAL_ANYCASE.test(op.value)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E032',
      `汎用レジスタは英大文字で記述してください（例: "${op.value.toUpperCase()}"）。`
    );
    return;
  }
  if (REG_ANY_NUMERIC.test(op.value)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E031',
      `"${op.value}" は使用できません。IPA CASL2 仕様の汎用レジスタは GR0〜GR7 です。`
    );
    return;
  }
  pushDiag(
    diagnostics,
    line,
    op.startChar,
    op.endChar,
    'error',
    'CASL2-E033',
    `汎用レジスタ（GR0〜GR7）を指定してください（指定値: "${op.value}"）。`
  );
}

function validateIndexRegister(
  op: ParsedOperand,
  line: number,
  diagnostics: DiagnosticItem[]
): void {
  if (REG_INDEX_UPPER.test(op.value)) {
    return;
  }
  if (/^GR0$/i.test(op.value)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E034',
      'GR0 は指標レジスタとして指定できません（GR1〜GR7 を使用してください）。'
    );
    return;
  }
  if (REG_GENERAL_ANYCASE.test(op.value)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E032',
      `指標レジスタは英大文字で記述してください（例: "${op.value.toUpperCase()}"）。`
    );
    return;
  }
  if (REG_ANY_NUMERIC.test(op.value)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E031',
      `"${op.value}" は使用できません。指標レジスタには GR1〜GR7 を指定してください。`
    );
    return;
  }
  pushDiag(
    diagnostics,
    line,
    op.startChar,
    op.endChar,
    'error',
    'CASL2-E033',
    `指標レジスタ（GR1〜GR7）を指定してください（指定値: "${op.value}"）。`
  );
}

function validateHexConstant(
  value: string,
  line: number,
  startChar: number,
  endChar: number,
  diagnostics: DiagnosticItem[]
): void {
  if (HEX_STRICT.test(value)) {
    return;
  }
  if (HEX_RELAXED.test(value)) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'warning',
      'CASL2-W001',
      '16進定数は # の後に英大文字4桁（#0000〜#FFFF）で記述するのが IPA CASL2 標準仕様です。'
    );
    return;
  }
  pushDiag(
    diagnostics,
    line,
    startChar,
    endChar,
    'error',
    'CASL2-E035',
    `16進定数 "${value}" の形式が不正です（#0000〜#FFFF の形式で指定してください）。`
  );
}

function validateStringConstant(
  value: string,
  line: number,
  startChar: number,
  endChar: number,
  diagnostics: DiagnosticItem[]
): void {
  if (!value.startsWith("'") || !value.endsWith("'") || value.length < 2) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E036',
      `文字定数 "${value}" の形式が不正です。`
    );
    return;
  }
  if (value.length === 2) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E036',
      '文字定数は1文字以上を指定してください（空文字列は指定できません）。'
    );
  }
}

function validateDecimalRange(
  value: string,
  min: number,
  max: number,
  line: number,
  startChar: number,
  endChar: number,
  diagnostics: DiagnosticItem[]
): void {
  if (!DECIMAL_PATTERN.test(value)) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E037',
      `10進定数 "${value}" の形式が不正です。`
    );
    return;
  }
  const num = Number.parseInt(value, 10);
  if (Number.isNaN(num) || num < min || num > max) {
    pushDiag(
      diagnostics,
      line,
      startChar,
      endChar,
      'error',
      'CASL2-E037',
      `10進定数 ${value} は有効範囲（${min}〜${max}）を超えています。`
    );
  }
}

function validateLiteral(
  op: ParsedOperand,
  line: number,
  diagnostics: DiagnosticItem[]
): void {
  const body = op.value.slice(1);
  if (body.length === 0) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E038',
      'リテラル "=" の後ろに10進定数・16進定数・文字定数のいずれかを指定してください。'
    );
    return;
  }
  if (body.startsWith('#')) {
    validateHexConstant(body, line, op.startChar + 1, op.endChar, diagnostics);
    return;
  }
  if (body.startsWith("'")) {
    validateStringConstant(body, line, op.startChar + 1, op.endChar, diagnostics);
    return;
  }
  if (DECIMAL_PATTERN.test(body)) {
    validateDecimalRange(body, -32768, 32767, line, op.startChar + 1, op.endChar, diagnostics);
    return;
  }
  pushDiag(
    diagnostics,
    line,
    op.startChar,
    op.endChar,
    'error',
    'CASL2-E038',
    `リテラル "${op.value}" が不正です。= の後ろには10進定数・16進定数（#...）・文字定数（'...'）のみ指定できます。`
  );
}

function validateAdr(
  op: ParsedOperand,
  line: number,
  allowLiteral: boolean,
  diagnostics: DiagnosticItem[]
): void {
  const v = op.value;
  if (REG_ANY_NUMERIC.test(v)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E039',
      `アドレス部（adr）に汎用レジスタ "${v}" は指定できません。`
    );
    return;
  }
  if (v.startsWith('=')) {
    if (!allowLiteral) {
      pushDiag(
        diagnostics,
        line,
        op.startChar,
        op.endChar,
        'error',
        'CASL2-E038',
        `この命令のオペランドにリテラル "${v}" は指定できません。`
      );
      return;
    }
    validateLiteral(op, line, diagnostics);
    return;
  }
  if (v.startsWith('#')) {
    validateHexConstant(v, line, op.startChar, op.endChar, diagnostics);
    return;
  }
  if (v.startsWith("'")) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E040',
      'アドレス部には文字定数を直接記述できません。リテラルとして使う場合は =\'...\' を指定してください。'
    );
    return;
  }
  if (DECIMAL_PATTERN.test(v)) {
    validateDecimalRange(v, -32768, 65535, line, op.startChar, op.endChar, diagnostics);
    return;
  }
  if (!LABEL_STRICT.test(v)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E041',
      `アドレス部のラベルまたは定数 "${v}" の形式が不正です（ラベルは先頭英大文字、1〜8文字の英大文字・数字）。`
    );
  }
}

function validateDcOperand(
  op: ParsedOperand,
  line: number,
  diagnostics: DiagnosticItem[]
): void {
  const v = op.value;
  if (v.startsWith('=')) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E038',
      'DC 命令の定数にリテラル接頭辞 "=" は付けられません（例: DC 1, DC #00FF, DC \'ABC\'）。'
    );
    return;
  }
  if (REG_ANY_NUMERIC.test(v)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E039',
      `DC 命令のオペランドにレジスタ "${v}" は指定できません。`
    );
    return;
  }
  if (v.startsWith('#')) {
    validateHexConstant(v, line, op.startChar, op.endChar, diagnostics);
    return;
  }
  if (v.startsWith("'")) {
    validateStringConstant(v, line, op.startChar, op.endChar, diagnostics);
    return;
  }
  if (DECIMAL_PATTERN.test(v)) {
    validateDecimalRange(v, -32768, 32767, line, op.startChar, op.endChar, diagnostics);
    return;
  }
  if (!LABEL_STRICT.test(v)) {
    pushDiag(
      diagnostics,
      line,
      op.startChar,
      op.endChar,
      'error',
      'CASL2-E041',
      `DC 命令の定数 "${v}" の形式が不正です。`
    );
  }
}

function validateInstructionOperands(
  upperOpcode: string,
  ops: readonly ParsedOperand[],
  line: number,
  opcodeSpan: { start: number; end: number },
  diagnostics: DiagnosticItem[]
): void {
  switch (upperOpcode) {
    case 'RET':
    case 'NOP':
    case 'END':
    case 'RPUSH':
    case 'RPOP': {
      if (ops.length > 0) {
        pushDiag(
          diagnostics,
          line,
          ops[0].startChar,
          ops[ops.length - 1].endChar,
          'error',
          'CASL2-E050',
          `${upperOpcode} 命令にオペランドは指定できません。`
        );
      }
      break;
    }
    case 'START': {
      if (ops.length > 1) {
        pushDiag(
          diagnostics,
          line,
          ops[1].startChar,
          ops[ops.length - 1].endChar,
          'error',
          'CASL2-E051',
          'START 命令のオペランドは0個または1個（実行開始番地ラベル）で指定してください。'
        );
      } else if (ops.length === 1) {
        validateLabelFormat(ops[0].value, line, ops[0].startChar, ops[0].endChar, diagnostics);
      }
      break;
    }
    case 'DS': {
      if (ops.length !== 1) {
        const spanStart = ops.length > 0 ? ops[0].startChar : opcodeSpan.start;
        const spanEnd = ops.length > 0 ? ops[ops.length - 1].endChar : opcodeSpan.end;
        pushDiag(
          diagnostics,
          line,
          spanStart,
          spanEnd,
          'error',
          'CASL2-E051',
          'DS 命令のオペランドは1個（確保語数: 0以上の10進定数）で指定してください。'
        );
      } else {
        validateDecimalRange(
          ops[0].value,
          0,
          65535,
          line,
          ops[0].startChar,
          ops[0].endChar,
          diagnostics
        );
      }
      break;
    }
    case 'DC': {
      if (ops.length === 0) {
        pushDiag(
          diagnostics,
          line,
          opcodeSpan.start,
          opcodeSpan.end,
          'error',
          'CASL2-E051',
          'DC 命令には1個以上の定数オペランドが必要です。'
        );
      } else {
        for (const op of ops) {
          validateDcOperand(op, line, diagnostics);
        }
      }
      break;
    }
    case 'IN':
    case 'OUT': {
      if (ops.length !== 2) {
        const spanStart = ops.length > 0 ? ops[0].startChar : opcodeSpan.start;
        const spanEnd = ops.length > 0 ? ops[ops.length - 1].endChar : opcodeSpan.end;
        pushDiag(
          diagnostics,
          line,
          spanStart,
          spanEnd,
          'error',
          'CASL2-E051',
          `${upperOpcode} 命令のオペランドは2個（領域ラベル, 文字数領域ラベル）で指定してください。`
        );
      } else {
        validateAdr(ops[0], line, false, diagnostics);
        validateAdr(ops[1], line, false, diagnostics);
      }
      break;
    }
    case 'POP': {
      if (ops.length !== 1) {
        const spanStart = ops.length > 0 ? ops[0].startChar : opcodeSpan.start;
        const spanEnd = ops.length > 0 ? ops[ops.length - 1].endChar : opcodeSpan.end;
        pushDiag(
          diagnostics,
          line,
          spanStart,
          spanEnd,
          'error',
          'CASL2-E051',
          'POP 命令のオペランドは1個（汎用レジスタ GR0〜GR7）で指定してください。'
        );
      } else {
        validateGeneralRegister(ops[0], line, diagnostics);
      }
      break;
    }
    case 'JMI':
    case 'JNZ':
    case 'JZE':
    case 'JUMP':
    case 'JPL':
    case 'JOV':
    case 'PUSH':
    case 'CALL':
    case 'SVC': {
      if (ops.length < 1 || ops.length > 2) {
        const spanStart = ops.length > 0 ? ops[0].startChar : opcodeSpan.start;
        const spanEnd = ops.length > 0 ? ops[ops.length - 1].endChar : opcodeSpan.end;
        pushDiag(
          diagnostics,
          line,
          spanStart,
          spanEnd,
          'error',
          'CASL2-E051',
          `${upperOpcode} 命令のオペランドは1個または2個（adr [, x]）で指定してください。`
        );
      } else {
        if (upperOpcode === 'PUSH' && REG_ANY_NUMERIC.test(ops[0].value)) {
          pushDiag(
            diagnostics,
            line,
            ops[0].startChar,
            ops[0].endChar,
            'error',
            'CASL2-E039',
            `PUSH 命令の第1オペランドは汎用レジスタではなく実効アドレスを指定してください（例: PUSH 0,${ops[0].value.toUpperCase()}）。`
          );
        } else {
          validateAdr(ops[0], line, true, diagnostics);
        }
        if (ops.length === 2) {
          validateIndexRegister(ops[1], line, diagnostics);
        }
      }
      break;
    }
    case 'ST':
    case 'LAD':
    case 'SLA':
    case 'SRA':
    case 'SLL':
    case 'SRL': {
      if (ops.length < 2 || ops.length > 3) {
        const spanStart = ops.length > 0 ? ops[0].startChar : opcodeSpan.start;
        const spanEnd = ops.length > 0 ? ops[ops.length - 1].endChar : opcodeSpan.end;
        pushDiag(
          diagnostics,
          line,
          spanStart,
          spanEnd,
          'error',
          'CASL2-E051',
          `${upperOpcode} 命令のオペランドは2個または3個（r, adr [, x]）で指定してください。`
        );
      } else {
        validateGeneralRegister(ops[0], line, diagnostics);
        validateAdr(ops[1], line, upperOpcode !== 'ST', diagnostics);
        if (ops.length === 3) {
          validateIndexRegister(ops[2], line, diagnostics);
        }
      }
      break;
    }
    case 'LD':
    case 'ADDA':
    case 'SUBA':
    case 'ADDL':
    case 'SUBL':
    case 'AND':
    case 'OR':
    case 'XOR':
    case 'CPA':
    case 'CPL': {
      if (ops.length < 2 || ops.length > 3) {
        const spanStart = ops.length > 0 ? ops[0].startChar : opcodeSpan.start;
        const spanEnd = ops.length > 0 ? ops[ops.length - 1].endChar : opcodeSpan.end;
        pushDiag(
          diagnostics,
          line,
          spanStart,
          spanEnd,
          'error',
          'CASL2-E051',
          `${upperOpcode} 命令のオペランドは2個（r1, r2 または r, adr）または3個（r, adr, x）で指定してください。`
        );
      } else {
        validateGeneralRegister(ops[0], line, diagnostics);
        if (ops.length === 2) {
          if (REG_ANY_NUMERIC.test(ops[1].value)) {
            validateGeneralRegister(ops[1], line, diagnostics);
          } else {
            validateAdr(ops[1], line, true, diagnostics);
          }
        } else {
          validateAdr(ops[1], line, true, diagnostics);
          validateIndexRegister(ops[2], line, diagnostics);
        }
      }
      break;
    }
    default:
      break;
  }
}

/**
 * CASL2 ドキュメント全体を IPA 基本情報技術者試験（FE）仕様に基づいて静的検証し、
 * 赤・黄の波線表示に用いる診断情報リストを返す。
 */
export function validateCasl2Document(
  text: string,
  options?: ValidationOptions
): DiagnosticItem[] {
  const labelScope = options?.labelScope ?? 'global';
  const lines = text.split(/\r?\n/);
  const diagnostics: DiagnosticItem[] = [];

  let inProgram = false;
  let startLine = -1;
  let startSpan: { start: number; end: number } | null = null;
  let startEntryRef: { name: string; line: number; start: number; end: number } | null = null;
  let unitLabels = new Map<string, number>();
  const globalLabels = new Map<string, number>();
  const programNames = new Map<string, number>();

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx];
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const { tokens } = parseCasl2Line(line, lineIdx);

    if (tokens.isBlank || tokens.isCommentOnly) {
      continue;
    }

    if (tokens.hasUnclosedString) {
      const openIdx = findUnclosedQuoteIndex(line);
      pushDiag(
        diagnostics,
        lineIdx,
        openIdx >= 0 ? openIdx : tokens.leadingWhitespace.length,
        line.length,
        'error',
        'CASL2-E001',
        "文字定数の単一引用符 ' が閉じられていません。"
      );
      continue;
    }

    if (tokens.isAmbiguous) {
      const trimmed = line.slice(tokens.leadingWhitespace.length).trimEnd();
      const firstTokenMatch = /^(\S+)/.exec(trimmed);
      const firstTok = firstTokenMatch?.[1] ?? trimmed;
      const start = tokens.leadingWhitespace.length;
      if (/^[0-9]/.test(firstTok)) {
        pushDiag(
          diagnostics,
          lineIdx,
          start,
          start + firstTok.length,
          'error',
          'CASL2-E011',
          'ラベルは先頭が英大文字（A〜Z）で、英大文字と数字（A〜Z, 0〜9）のみで構成してください。'
        );
      } else {
        pushDiag(
          diagnostics,
          lineIdx,
          start,
          start + trimmed.length,
          'error',
          'CASL2-E002',
          '行の構文が CASL2 仕様に適合していません。先頭の記号や記述位置を確認してください。'
        );
      }
      continue;
    }

    // ラベル検証
    let hasValidLabel = false;
    if (tokens.label && tokens.labelSpan) {
      hasValidLabel = validateLabelFormat(
        tokens.label,
        lineIdx,
        tokens.labelSpan.start,
        tokens.labelSpan.end,
        diagnostics
      );
      if (hasValidLabel && tokens.opcode.toUpperCase() !== 'END') {
        const activeLabelMap = labelScope === 'global' ? globalLabels : unitLabels;
        const prevLine = activeLabelMap.get(tokens.label);
        if (prevLine !== undefined) {
          pushDiag(
            diagnostics,
            lineIdx,
            tokens.labelSpan.start,
            tokens.labelSpan.end,
            'error',
            'CASL2-E015',
            `ラベル "${tokens.label}" はすでに ${prevLine + 1} 行目で定義されています。`
          );
        } else {
          activeLabelMap.set(tokens.label, lineIdx);
          if (labelScope === 'global') {
            unitLabels.set(tokens.label, lineIdx);
          }
        }
      }
    }

    // 単独ラベル行（命令コード欠如）
    if (!tokens.opcode) {
      if (tokens.labelSpan) {
        pushDiag(
          diagnostics,
          lineIdx,
          tokens.labelSpan.start,
          tokens.labelSpan.end,
          'error',
          'CASL2-E003',
          `ラベル "${tokens.label}" の後に命令コードが記述されていません。`
        );
      }
      continue;
    }

    const opcodeSpan = tokens.opcodeSpan ?? {
      start: tokens.leadingWhitespace.length,
      end: tokens.leadingWhitespace.length + tokens.opcode.length,
    };
    const spec = getInstructionSpec(tokens.opcode);

    if (!spec) {
      const upper = tokens.opcode.toUpperCase();
      const msg =
        upper === 'JMP'
          ? '未定義の命令コード "JMP" です。IPA CASL2 の無条件分岐命令は "JUMP" を使用してください。'
          : `未定義の命令コード "${tokens.opcode}" です。IPA 基本情報技術者試験 CASL2 仕様の命令を使用してください。`;
      pushDiag(diagnostics, lineIdx, opcodeSpan.start, opcodeSpan.end, 'error', 'CASL2-E020', msg);
      continue;
    }

    if (tokens.opcode !== spec.mnemonic) {
      pushDiag(
        diagnostics,
        lineIdx,
        opcodeSpan.start,
        opcodeSpan.end,
        'error',
        'CASL2-E021',
        `命令コードは英大文字で記述してください（例: "${spec.mnemonic}"）。`
      );
    }

    if (!tokens.label && tokens.leadingWhitespace.length === 0 && spec.mnemonic !== 'START') {
      pushDiag(
        diagnostics,
        lineIdx,
        opcodeSpan.start,
        opcodeSpan.end,
        'error',
        'CASL2-E004',
        'ラベルを省略する場合、命令コードの前に 1 文字以上の空白（またはタブ）が必要です。'
      );
    }

    const ops =
      tokens.operands && tokens.operandsSpan
        ? splitOperands(tokens.operands, tokens.operandsSpan.start, lineIdx, diagnostics)
        : [];

    // プログラム構造（START / END）の整合性検証
    if (spec.mnemonic === 'START') {
      if (inProgram) {
        pushDiag(
          diagnostics,
          lineIdx,
          opcodeSpan.start,
          opcodeSpan.end,
          'error',
          'CASL2-E060',
          `直前の START（${startLine + 1} 行目）に対応する END 命令の前に新しい START が記述されています。`
        );
      }
      if (!tokens.label) {
        pushDiag(
          diagnostics,
          lineIdx,
          opcodeSpan.start,
          opcodeSpan.end,
          'error',
          'CASL2-E013',
          'START 命令にはラベル（プログラム名）の記述が必要です。'
        );
      } else if (hasValidLabel && tokens.labelSpan) {
        const prevProgLine = programNames.get(tokens.label);
        if (prevProgLine !== undefined && labelScope === 'local') {
          pushDiag(
            diagnostics,
            lineIdx,
            tokens.labelSpan.start,
            tokens.labelSpan.end,
            'error',
            'CASL2-E015',
            `プログラム名 "${tokens.label}" はすでに ${prevProgLine + 1} 行目の START で使用されています。`
          );
        } else if (prevProgLine === undefined) {
          programNames.set(tokens.label, lineIdx);
        }
      }

      inProgram = true;
      startLine = lineIdx;
      startSpan = opcodeSpan;
      unitLabels = new Map<string, number>();
      if (hasValidLabel && tokens.label) {
        unitLabels.set(tokens.label, lineIdx);
      }
      startEntryRef =
        ops.length === 1 && LABEL_STRICT.test(ops[0].value)
          ? {
              name: ops[0].value,
              line: lineIdx,
              start: ops[0].startChar,
              end: ops[0].endChar,
            }
          : null;
    } else if (spec.mnemonic === 'END') {
      if (tokens.label && tokens.labelSpan) {
        pushDiag(
          diagnostics,
          lineIdx,
          tokens.labelSpan.start,
          tokens.labelSpan.end,
          'error',
          'CASL2-E014',
          'END 命令にはラベルを記述できません。'
        );
      }
      if (!inProgram) {
        pushDiag(
          diagnostics,
          lineIdx,
          opcodeSpan.start,
          opcodeSpan.end,
          'error',
          'CASL2-E061',
          '対応する START 命令が存在しない状態で END 命令が記述されています。'
        );
      } else if (startEntryRef && !unitLabels.has(startEntryRef.name)) {
        pushDiag(
          diagnostics,
          startEntryRef.line,
          startEntryRef.start,
          startEntryRef.end,
          'warning',
          'CASL2-W002',
          `START で指定された実行開始番地ラベル "${startEntryRef.name}" がこのプログラム内で定義されていません。`
        );
      }
      inProgram = false;
      startLine = -1;
      startSpan = null;
      startEntryRef = null;
      unitLabels = new Map<string, number>();
    }

    validateInstructionOperands(spec.mnemonic, ops, lineIdx, opcodeSpan, diagnostics);
  }

  if (inProgram && startLine >= 0 && startSpan) {
    pushDiag(
      diagnostics,
      startLine,
      startSpan.start,
      startSpan.end,
      'warning',
      'CASL2-W003',
      'START に対応する END 命令が見つかりません。'
    );
  }

  return diagnostics;
}
