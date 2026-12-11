import {
  formatCasl2Line,
  getVisualWidth,
  normalizeAlignmentConfig,
} from '../casl2/formatter';
import { parseCasl2Line } from '../casl2/lineParser';
import { AlignmentConfig, LabelScope } from '../casl2/types';
import { validateCasl2Document } from '../casl2/validator';
import { encodeJisX0201String } from './jisx0201';
import { COMET2_OPCODES, encodeFirstWord, formatHex4 } from './opcodes';
import {
  AssembleError,
  AssembledProgram,
  ListingEntry,
  SymbolEntry,
} from './types';

const REGISTER_TO_CODE: Record<string, number> = {
  GR0: 0,
  GR1: 1,
  GR2: 2,
  GR3: 3,
  GR4: 4,
  GR5: 5,
  GR6: 6,
  GR7: 7,
};

interface LiteralItem {
  readonly key: string;
  readonly words: readonly number[];
  address: number;
}

interface ParsedStatement {
  readonly line: number;
  readonly source: string;
  readonly label: string;
  readonly opcode: string;
  readonly operands: readonly string[];
  readonly unitIndex: number;
  readonly address: number;
  readonly size: number;
}

function splitOperandList(operandsText: string): string[] {
  if (!operandsText) {
    return [];
  }
  const out: string[] = [];
  let start = 0;
  let inString = false;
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
      out.push(operandsText.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(operandsText.slice(start).trim());
  return out.filter((s) => s.length > 0);
}

function decodeStringLiteralChars(quoted: string): number[] {
  const inner = quoted.slice(1, -1).replace(/''/g, "'");
  return encodeJisX0201String(inner);
}

function parseNumericConstant(token: string): number | null {
  if (token.startsWith('#')) {
    return Number.parseInt(token.slice(1), 16) & 0xffff;
  }
  if (/^[+-]?[0-9]+$/.test(token)) {
    return Number.parseInt(token, 10) & 0xffff;
  }
  return null;
}

function buildLiteralItem(literalOperand: string): LiteralItem | null {
  if (!literalOperand.startsWith('=')) {
    return null;
  }
  const body = literalOperand.slice(1);
  if (body.startsWith("'")) {
    const words = decodeStringLiteralChars(body);
    return {
      key: `S:${words.join(',')}`,
      words,
      address: 0,
    };
  }
  const num = parseNumericConstant(body);
  if (num !== null) {
    return {
      key: `N:${num}`,
      words: [num],
      address: 0,
    };
  }
  return null;
}

function isRegisterToken(token: string): boolean {
  return Object.prototype.hasOwnProperty.call(REGISTER_TO_CODE, token);
}

function getInstructionWordCount(opcode: string, operands: readonly string[]): number {
  switch (opcode) {
    case 'START':
    case 'END':
      return 0;
    case 'DS':
      return Number.parseInt(operands[0], 10);
    case 'DC': {
      let count = 0;
      for (const op of operands) {
        count += op.startsWith("'") ? decodeStringLiteralChars(op).length : 1;
      }
      return count;
    }
    case 'IN':
    case 'OUT':
      // PUSH 0,GR1 (2) + PUSH 0,GR2 (2) + LAD GR1,buf (2) + LAD GR2,len (2) + SVC (2) + POP (1) + POP (1)
      return 12;
    case 'RPUSH':
      return 14; // 7 * PUSH 0, GR1..GR7
    case 'RPOP':
      return 7; // 7 * POP GR7..GR1
    case 'NOP':
    case 'RET':
    case 'POP':
      return 1;
    case 'LD':
    case 'ADDA':
    case 'SUBA':
    case 'ADDL':
    case 'SUBL':
    case 'AND':
    case 'OR':
    case 'XOR':
    case 'CPA':
    case 'CPL':
      return operands.length === 2 && isRegisterToken(operands[1]) ? 1 : 2;
    default:
      return 2;
  }
}

const REG_MEM_OPCODE_MAP: Record<string, { reg?: number; mem: number }> = {
  LD: { reg: COMET2_OPCODES.LD_R, mem: COMET2_OPCODES.LD_M },
  ST: { mem: COMET2_OPCODES.ST },
  LAD: { mem: COMET2_OPCODES.LAD },
  ADDA: { reg: COMET2_OPCODES.ADDA_R, mem: COMET2_OPCODES.ADDA_M },
  SUBA: { reg: COMET2_OPCODES.SUBA_R, mem: COMET2_OPCODES.SUBA_M },
  ADDL: { reg: COMET2_OPCODES.ADDL_R, mem: COMET2_OPCODES.ADDL_M },
  SUBL: { reg: COMET2_OPCODES.SUBL_R, mem: COMET2_OPCODES.SUBL_M },
  AND: { reg: COMET2_OPCODES.AND_R, mem: COMET2_OPCODES.AND_M },
  OR: { reg: COMET2_OPCODES.OR_R, mem: COMET2_OPCODES.OR_M },
  XOR: { reg: COMET2_OPCODES.XOR_R, mem: COMET2_OPCODES.XOR_M },
  CPA: { reg: COMET2_OPCODES.CPA_R, mem: COMET2_OPCODES.CPA_M },
  CPL: { reg: COMET2_OPCODES.CPL_R, mem: COMET2_OPCODES.CPL_M },
  SLA: { mem: COMET2_OPCODES.SLA },
  SRA: { mem: COMET2_OPCODES.SRA },
  SLL: { mem: COMET2_OPCODES.SLL },
  SRL: { mem: COMET2_OPCODES.SRL },
};

const BRANCH_OPCODE_MAP: Record<string, number> = {
  JMI: COMET2_OPCODES.JMI,
  JNZ: COMET2_OPCODES.JNZ,
  JZE: COMET2_OPCODES.JZE,
  JUMP: COMET2_OPCODES.JUMP,
  JPL: COMET2_OPCODES.JPL,
  JOV: COMET2_OPCODES.JOV,
  PUSH: COMET2_OPCODES.PUSH,
  CALL: COMET2_OPCODES.CALL,
  SVC: COMET2_OPCODES.SVC,
};

/**
 * IPA 基本情報技術者試験（FE）CASL2 仕様に準拠した 2 パスアセンブラ。
 */
export function assembleCasl2(
  source: string,
  options?: { readonly labelScope?: LabelScope; readonly loadAddress?: number }
): AssembledProgram {
  const labelScope: LabelScope = options?.labelScope ?? 'global';
  const loadAddress = (options?.loadAddress ?? 0) & 0xffff;

  const emptyResult = (errors: AssembleError[]): AssembledProgram => ({
    words: new Uint16Array(0),
    initializedMask: new Uint8Array(0),
    loadAddress,
    entryAddress: loadAddress,
    listing: [],
    symbols: [],
    addressToLine: new Map(),
    executableLineToAddress: new Map(),
    errors,
  });

  const diagErrors: AssembleError[] = validateCasl2Document(source, { labelScope })
    .filter((d) => d.severity === 'error')
    .map((d) => ({ line: d.line, message: d.message }));

  if (diagErrors.length > 0) {
    return emptyResult(diagErrors);
  }

  const lines = source.split(/\r?\n/);
  const errors: AssembleError[] = [];
  const statements: ParsedStatement[] = [];

  const globalSymbols = new Map<string, SymbolEntry>();
  const entrySymbols = new Map<string, SymbolEntry>();
  const unitSymbols: Map<string, SymbolEntry>[] = [];
  const unitLiterals: Map<string, LiteralItem>[] = [];
  const symbols: SymbolEntry[] = [];

  let currentAddr = loadAddress;
  let unitIndex = -1;
  let inUnit = false;

  // Pass 1: アドレス割当て・シンボル表およびリテラルプールの構築
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    const { tokens } = parseCasl2Line(rawLine, i);

    if (tokens.isBlank || tokens.isCommentOnly) {
      continue;
    }

    const ops = splitOperandList(tokens.operands);

    if (tokens.opcode === 'START') {
      inUnit = true;
      unitIndex += 1;
      unitSymbols[unitIndex] = new Map<string, SymbolEntry>();
      unitLiterals[unitIndex] = new Map<string, LiteralItem>();

      if (tokens.label) {
        const entry: SymbolEntry = {
          name: tokens.label,
          address: currentAddr,
          line: i,
          scope: labelScope,
          unitIndex,
          isEntry: true,
        };
        unitSymbols[unitIndex].set(tokens.label, entry);
        entrySymbols.set(tokens.label, entry);
        globalSymbols.set(tokens.label, entry);
        symbols.push(entry);
      }

      statements.push({
        line: i,
        source: rawLine,
        label: tokens.label,
        opcode: tokens.opcode,
        operands: ops,
        unitIndex,
        address: currentAddr,
        size: 0,
      });
      continue;
    }

    if (!inUnit) {
      errors.push({
        line: i,
        message: `${i + 1}行目: START 命令の前に命令またはデータ定義が記述されています。`,
      });
      continue;
    }

    if (tokens.opcode === 'END') {
      const litMap = unitLiterals[unitIndex];
      for (const lit of litMap.values()) {
        lit.address = currentAddr;
        currentAddr += lit.words.length;
      }

      statements.push({
        line: i,
        source: rawLine,
        label: '',
        opcode: 'END',
        operands: ops,
        unitIndex,
        address: currentAddr,
        size: 0,
      });
      inUnit = false;
      continue;
    }

    if (tokens.label) {
      const sym: SymbolEntry = {
        name: tokens.label,
        address: currentAddr,
        line: i,
        scope: labelScope,
        unitIndex,
        isEntry: false,
      };
      unitSymbols[unitIndex].set(tokens.label, sym);
      globalSymbols.set(tokens.label, sym);
      symbols.push(sym);
    }

    // 機械語命令のリテラルを収集
    for (const op of ops) {
      if (op.startsWith('=')) {
        const lit = buildLiteralItem(op);
        if (lit) {
          const litMap = unitLiterals[unitIndex];
          if (!litMap.has(lit.key)) {
            litMap.set(lit.key, lit);
          }
        }
      }
    }

    const size = getInstructionWordCount(tokens.opcode, ops);
    if (currentAddr + size > 0x10000) {
      errors.push({
        line: i,
        message: `${i + 1}行目: 主記憶容量（65536語）を超過しました。`,
      });
      break;
    }

    statements.push({
      line: i,
      source: rawLine,
      label: tokens.label,
      opcode: tokens.opcode,
      operands: ops,
      unitIndex,
      address: currentAddr,
      size,
    });
    currentAddr += size;
  }

  if (unitIndex < 0) {
    errors.push({
      line: 0,
      message: 'プログラムに START 命令が見つかりません。',
    });
  } else if (inUnit) {
    errors.push({
      line: statements[statements.length - 1]?.line ?? 0,
      message: 'START に対応する END 命令が見つかりません。',
    });
  }

  if (errors.length > 0) {
    return emptyResult(errors);
  }

  // Pass 1.5: すべての START 命令の実行開始番地オペランドを解決し、エントリーシンボルを更新する
  const startEntryAddressByUnit = new Map<number, number>();
  for (const stmt of statements) {
    if (stmt.opcode !== 'START') {
      continue;
    }
    let resolvedEntry = stmt.address;
    if (stmt.operands.length === 1) {
      const targetName = stmt.operands[0];
      const targetSym =
        labelScope === 'global'
          ? unitSymbols[stmt.unitIndex]?.get(targetName) ?? globalSymbols.get(targetName)
          : unitSymbols[stmt.unitIndex]?.get(targetName);
      if (!targetSym) {
        errors.push({
          line: stmt.line,
          message: `${stmt.line + 1}行目: 未定義のラベル "${targetName}" が参照されています。`,
        });
      } else {
        resolvedEntry = targetSym.address;
        if (stmt.label) {
          const startSym = unitSymbols[stmt.unitIndex]?.get(stmt.label);
          if (startSym) {
            const updated: SymbolEntry = { ...startSym, address: resolvedEntry };
            unitSymbols[stmt.unitIndex]?.set(stmt.label, updated);
            if (entrySymbols.get(stmt.label) === startSym) {
              entrySymbols.set(stmt.label, updated);
            }
            if (globalSymbols.get(stmt.label) === startSym) {
              globalSymbols.set(stmt.label, updated);
            }
            const symIdx = symbols.indexOf(startSym);
            if (symIdx !== -1) {
              symbols[symIdx] = updated;
            }
          }
        }
      }
    }
    startEntryAddressByUnit.set(stmt.unitIndex, resolvedEntry);
  }

  if (errors.length > 0) {
    return emptyResult(errors);
  }

  const totalSize = currentAddr - loadAddress;
  const words = new Uint16Array(totalSize);
  const initializedMask = new Uint8Array(totalSize);
  const listing: ListingEntry[] = [];
  const addressToLine = new Map<number, number>();
  const executableLineToAddress = new Map<number, number>();
  let entryAddress = loadAddress;
  let firstEntryResolved = false;

  const resolveSymbol = (name: string, stmtUnitIdx: number, lineNum: number): number => {
    const found =
      labelScope === 'global'
        ? globalSymbols.get(name)
        : unitSymbols[stmtUnitIdx]?.get(name) ?? entrySymbols.get(name);
    if (!found) {
      errors.push({
        line: lineNum,
        message: `${lineNum + 1}行目: 未定義のラベル "${name}" が参照されています。`,
      });
      return 0;
    }
    return found.address;
  };

  const resolveAdr = (token: string, stmtUnitIdx: number, lineNum: number): number => {
    if (token.startsWith('=')) {
      const lit = buildLiteralItem(token);
      if (lit) {
        const stored = unitLiterals[stmtUnitIdx]?.get(lit.key);
        if (stored) {
          return stored.address;
        }
      }
      errors.push({
        line: lineNum,
        message: `${lineNum + 1}行目: リテラル "${token}" を解決できませんでした。`,
      });
      return 0;
    }
    const num = parseNumericConstant(token);
    if (num !== null) {
      return num;
    }
    return resolveSymbol(token, stmtUnitIdx, lineNum);
  };

  const writeWord = (addr: number, value: number, lineNum?: number): void => {
    const offset = addr - loadAddress;
    if (offset >= 0 && offset < words.length) {
      words[offset] = value & 0xffff;
      initializedMask[offset] = 1;
      if (lineNum !== undefined && !addressToLine.has(addr)) {
        addressToLine.set(addr, lineNum);
      }
    }
  };

  // Pass 2: 機械語ワードの生成
  for (const stmt of statements) {
    const { opcode, operands, address, unitIndex: uIdx, line } = stmt;

    if (opcode === 'START') {
      if (!firstEntryResolved) {
        entryAddress = startEntryAddressByUnit.get(uIdx) ?? address;
        firstEntryResolved = true;
      }
      listing.push({ line, address, words: [], source: stmt.source });
      continue;
    }

    if (opcode === 'END') {
      const litMap = unitLiterals[uIdx];
      for (const lit of litMap.values()) {
        for (let k = 0; k < lit.words.length; k += 1) {
          writeWord(lit.address + k, lit.words[k], line);
        }
        listing.push({
          line,
          address: lit.address,
          words: [...lit.words],
          source: '        DC      (リテラル)',
        });
      }
      listing.push({ line, address, words: [], source: stmt.source });
      continue;
    }

    if (opcode === 'DS') {
      // DS は初期値不定領域のため initializedMask を立てないが、
      // 誤って DS 領域へ実行が突入した際に正確な行を特定できるよう addressToLine のみ登録する。
      for (let k = 0; k < stmt.size; k += 1) {
        const addr = address + k;
        if (!addressToLine.has(addr)) {
          addressToLine.set(addr, line);
        }
      }
      listing.push({ line, address, words: [], source: stmt.source });
      continue;
    }

    const emitted: number[] = [];

    if (opcode === 'DC') {
      for (const op of operands) {
        if (op.startsWith("'")) {
          emitted.push(...decodeStringLiteralChars(op));
        } else {
          const num = parseNumericConstant(op);
          emitted.push(num !== null ? num : resolveSymbol(op, uIdx, line));
        }
      }
    } else if (opcode === 'NOP') {
      emitted.push(encodeFirstWord(COMET2_OPCODES.NOP, 0, 0));
    } else if (opcode === 'RET') {
      emitted.push(encodeFirstWord(COMET2_OPCODES.RET, 0, 0));
    } else if (opcode === 'POP') {
      const r = REGISTER_TO_CODE[operands[0]];
      emitted.push(encodeFirstWord(COMET2_OPCODES.POP, r, 0));
    } else if (opcode === 'RPUSH') {
      for (let r = 1; r <= 7; r += 1) {
        emitted.push(encodeFirstWord(COMET2_OPCODES.PUSH, 0, r), 0);
      }
    } else if (opcode === 'RPOP') {
      for (let r = 7; r >= 1; r -= 1) {
        emitted.push(encodeFirstWord(COMET2_OPCODES.POP, r, 0));
      }
    } else if (opcode === 'IN' || opcode === 'OUT') {
      // IPA 参考資料 2. マクロ命令に準拠した展開
      const bufAddr = resolveAdr(operands[0], uIdx, line);
      const lenAddr = resolveAdr(operands[1], uIdx, line);
      const svcNo = opcode === 'IN' ? 1 : 2;
      emitted.push(
        encodeFirstWord(COMET2_OPCODES.PUSH, 0, 1),
        0,
        encodeFirstWord(COMET2_OPCODES.PUSH, 0, 2),
        0,
        encodeFirstWord(COMET2_OPCODES.LAD, 1, 0),
        bufAddr,
        encodeFirstWord(COMET2_OPCODES.LAD, 2, 0),
        lenAddr,
        encodeFirstWord(COMET2_OPCODES.SVC, 0, 0),
        svcNo,
        encodeFirstWord(COMET2_OPCODES.POP, 2, 0),
        encodeFirstWord(COMET2_OPCODES.POP, 1, 0)
      );
    } else if (Object.prototype.hasOwnProperty.call(BRANCH_OPCODE_MAP, opcode)) {
      const opCode = BRANCH_OPCODE_MAP[opcode];
      const adr = resolveAdr(operands[0], uIdx, line);
      const x = operands.length === 2 ? REGISTER_TO_CODE[operands[1]] : 0;
      emitted.push(encodeFirstWord(opCode, 0, x), adr);
    } else if (Object.prototype.hasOwnProperty.call(REG_MEM_OPCODE_MAP, opcode)) {
      const entry = REG_MEM_OPCODE_MAP[opcode];
      const r1 = REGISTER_TO_CODE[operands[0]];
      if (operands.length === 2 && isRegisterToken(operands[1]) && entry.reg !== undefined) {
        const r2 = REGISTER_TO_CODE[operands[1]];
        emitted.push(encodeFirstWord(entry.reg, r1, r2));
      } else {
        const adr = resolveAdr(operands[1], uIdx, line);
        const x = operands.length === 3 ? REGISTER_TO_CODE[operands[2]] : 0;
        emitted.push(encodeFirstWord(entry.mem, r1, x), adr);
      }
    }

    if (opcode !== 'DC' && !executableLineToAddress.has(line)) {
      executableLineToAddress.set(line, address);
    }
    for (let k = 0; k < emitted.length; k += 1) {
      writeWord(address + k, emitted[k], line);
    }
    listing.push({ line, address, words: emitted, source: stmt.source });
  }

  if (errors.length > 0) {
    return emptyResult(errors);
  }

  return {
    words,
    initializedMask,
    loadAddress,
    entryAddress,
    listing,
    symbols,
    addressToLine,
    executableLineToAddress,
    errors: [],
  };
}

export interface AssembleListingOptions {
  /** ソース列揃え設定（省略時はデフォルト 8 桁区切り・スペース展開） */
  alignmentConfig?: Partial<AlignmentConfig>;
  /** 1行あたりの最大表示幅（超過する長いコメントを整形して折り返す） */
  maxLineWidth?: number;
}

const LISTING_PREFIX_WIDTH = 21; // "LINE ADDR WORDS      ".length
const DEFAULT_LISTING_MAX_WIDTH = 100;

function expandTabsToSpaces(text: string, tabSize: number, startCol = 0): string {
  let out = '';
  let col = startCol;
  for (const ch of text) {
    if (ch === '\t') {
      const spaces = tabSize - (col % tabSize);
      out += ' '.repeat(spaces);
      col += spaces;
    } else {
      out += ch;
      col += getVisualWidth(ch, tabSize, col);
    }
  }
  return out;
}

function wrapCommentText(text: string, maxBodyWidth: number, tabSize: number): string[] {
  const limit = Math.max(12, maxBodyWidth);
  const trimmed = text.trim();
  if (!trimmed) {
    return [''];
  }

  const lines: string[] = [];
  let remaining = trimmed;

  while (remaining.length > 0) {
    if (getVisualWidth(remaining, tabSize) <= limit) {
      lines.push(remaining);
      break;
    }

    let width = 0;
    let cutIndex = 0;
    let lastSpaceIndex = -1;
    let i = 0;

    for (const ch of remaining) {
      const chWidth = getVisualWidth(ch, tabSize, width);
      if (width + chWidth > limit) {
        break;
      }
      if (ch === ' ') {
        lastSpaceIndex = i;
      }
      width += chWidth;
      i += ch.length;
      cutIndex = i;
    }

    if (cutIndex === 0) {
      // 単一文字が幅上限を超える場合は無限ループ防止のため 1 文字だけ進む
      const first = remaining[Symbol.iterator]().next().value as string;
      cutIndex = first.length;
    } else if (lastSpaceIndex > 0) {
      // 空白区切りが後半にあれば単語境界で折り返す
      const pieceUpToSpace = remaining.slice(0, lastSpaceIndex);
      if (getVisualWidth(pieceUpToSpace, tabSize) >= Math.floor(limit * 0.4)) {
        cutIndex = lastSpaceIndex;
      }
    }

    lines.push(remaining.slice(0, cutIndex).trimEnd());
    remaining = remaining.slice(cutIndex).trimStart();
  }

  return lines;
}

function formatListingSource(
  rawSource: string,
  lineNum: number,
  alignConfig: AlignmentConfig,
  maxLineWidth: number
): { firstLine: string; commentContinuations: string[]; commentIndent: number } {
  const { formattedLine, skipped } = formatCasl2Line(rawSource, alignConfig, lineNum);
  const normalized = expandTabsToSpaces(
    skipped ? rawSource : formattedLine,
    alignConfig.tabSize
  ).trimEnd();

  const totalWidth = LISTING_PREFIX_WIDTH + getVisualWidth(normalized, alignConfig.tabSize);
  if (totalWidth <= maxLineWidth) {
    return { firstLine: normalized, commentContinuations: [], commentIndent: 0 };
  }

  const { tokens } = parseCasl2Line(normalized, lineNum);
  if (!tokens.comment || !tokens.commentSpan) {
    return { firstLine: normalized, commentContinuations: [], commentIndent: 0 };
  }

  const codePart = normalized.slice(0, tokens.commentSpan.start);
  const commentStartCol = getVisualWidth(codePart, alignConfig.tabSize);
  const availableCommentWidth = maxLineWidth - LISTING_PREFIX_WIDTH - commentStartCol;
  // '; ' 分の 2 文字を除いたコメント本文幅で折り返す
  const bodyChunks = wrapCommentText(
    tokens.comment.slice(1),
    availableCommentWidth - 2,
    alignConfig.tabSize
  );

  if (bodyChunks.length <= 1) {
    return { firstLine: normalized, commentContinuations: [], commentIndent: 0 };
  }

  return {
    firstLine: `${codePart}; ${bodyChunks[0]}`,
    commentContinuations: bodyChunks.slice(1).map((chunk) => `; ${chunk}`),
    commentIndent: commentStartCol,
  };
}

/**
 * アセンブル詳細リスト文字列（アドレス・機械語ワード・定義済みシンボル一覧）を生成する。
 */
export function formatAssembleListing(
  program: AssembledProgram,
  fileName = 'program.cas',
  options?: AssembleListingOptions
): string {
  const { config: normalized } = normalizeAlignmentConfig(options?.alignmentConfig);
  const listingAlignConfig: AlignmentConfig = {
    ...normalized,
    indentStyle: 'spaces',
  };
  const maxLineWidth = options?.maxLineWidth ?? DEFAULT_LISTING_MAX_WIDTH;

  const lines: string[] = [
    `CASL LISTING ${fileName}`,
    'LINE ADDR WORDS      SOURCE',
  ];

  for (const item of program.listing) {
    const lineNo = String(item.line + 1).padStart(4, ' ');
    const addrHex = formatHex4(item.address);
    const wordsText =
      item.words.length === 0
        ? '         '
        : item.words
            .slice(0, 2)
            .map((w) => formatHex4(w))
            .join(' ')
            .padEnd(9, ' ');
    const { firstLine, commentContinuations, commentIndent } = formatListingSource(
      item.source,
      item.line,
      listingAlignConfig,
      maxLineWidth
    );
    lines.push(`${lineNo} ${addrHex} ${wordsText}  ${firstLine}`);

    const extraWordLines: string[] = [];
    for (let offset = 2; offset < item.words.length; offset += 2) {
      const extraWords = item.words
        .slice(offset, offset + 2)
        .map((w) => formatHex4(w))
        .join(' ');
      extraWordLines.push(`${lineNo} ${formatHex4(item.address + offset)} ${extraWords}`);
    }

    const extraRows = Math.max(extraWordLines.length, commentContinuations.length);
    for (let r = 0; r < extraRows; r += 1) {
      const wordRow = extraWordLines[r];
      const commentCont = commentContinuations[r];
      if (wordRow && commentCont) {
        const paddedWordRow = wordRow.padEnd(LISTING_PREFIX_WIDTH, ' ');
        lines.push(`${paddedWordRow}${' '.repeat(commentIndent)}${commentCont}`);
      } else if (wordRow) {
        lines.push(wordRow);
      } else if (commentCont) {
        lines.push(`${' '.repeat(LISTING_PREFIX_WIDTH + commentIndent)}${commentCont}`);
      }
    }
  }

  lines.push('');
  lines.push('DEFINED SYMBOLS');
  for (const sym of program.symbols) {
    const scopeTag = sym.scope === 'local' ? ` [unit ${sym.unitIndex + 1}]` : '';
    lines.push(
      `${fileName}:${sym.line + 1}:    ${formatHex4(sym.address)}    ${sym.name}${scopeTag}`
    );
  }

  return lines.join('\n');
}
