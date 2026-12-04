import { getRegisterSpec } from './instructions';
import { parseCasl2Line } from './lineParser';
import { LabelScope } from './types';

export type Casl2SymbolKind = 'program' | 'constant' | 'variable' | 'label';

export interface Casl2SymbolDefinition {
  readonly name: string;
  readonly kind: Casl2SymbolKind;
  readonly opcode: string;
  readonly line: number;
  readonly startChar: number;
  readonly endChar: number;
  readonly lineText: string;
  readonly unitIndex: number;
  readonly isEntry: boolean;
}

export interface Casl2ProgramUnit {
  readonly unitIndex: number;
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly startSpan: { readonly startChar: number; readonly endChar: number };
}

export interface Casl2TokenOccurrence {
  readonly name: string;
  readonly tokenKind: 'label' | 'register';
  readonly role: 'definition' | 'reference' | 'read' | 'write';
  readonly line: number;
  readonly startChar: number;
  readonly endChar: number;
  readonly unitIndex: number;
}

export interface Casl2TextEdit {
  readonly line: number;
  readonly startChar: number;
  readonly endChar: number;
  readonly newText: string;
}

export interface Casl2FoldingRange {
  readonly startLine: number;
  readonly endLine: number;
  readonly kind: 'region' | 'comment';
}

export interface Casl2PrepareRenameResult {
  readonly name: string;
  readonly line: number;
  readonly startChar: number;
  readonly endChar: number;
}

export interface Casl2RenameResult {
  readonly edits: readonly Casl2TextEdit[];
  readonly error?: string;
}

const STRICT_LABEL_RE = /^[A-Z][A-Z0-9]{0,7}$/;
const STRICT_REG_RE = /^GR[0-7]$/;
const WRITE_FIRST_OPERAND_OPCODES = new Set([
  'LD',
  'LAD',
  'ADDA',
  'SUBA',
  'ADDL',
  'SUBL',
  'AND',
  'OR',
  'XOR',
  'SLA',
  'SRA',
  'SLL',
  'SRL',
  'POP',
]);

interface OperandSpanToken {
  readonly value: string;
  readonly startChar: number;
  readonly endChar: number;
}

function splitOperandTokensWithSpans(
  operandsText: string,
  operandsStartChar: number
): OperandSpanToken[] {
  const result: OperandSpanToken[] = [];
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
    if (s < e) {
      result.push({
        value: operandsText.slice(s, e),
        startChar: operandsStartChar + s,
        endChar: operandsStartChar + e,
      });
    }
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

function classifySymbolKind(opcode: string): Casl2SymbolKind {
  const upper = opcode.toUpperCase();
  if (upper === 'START') {
    return 'program';
  }
  if (upper === 'DC') {
    return 'constant';
  }
  if (upper === 'DS') {
    return 'variable';
  }
  return 'label';
}

export class Casl2DocumentIndex {
  constructor(
    public readonly labelScope: LabelScope,
    public readonly units: readonly Casl2ProgramUnit[],
    public readonly definitions: readonly Casl2SymbolDefinition[],
    public readonly occurrences: readonly Casl2TokenOccurrence[]
  ) {}

  public getUnitIndexAtLine(line: number): number {
    for (const unit of this.units) {
      if (line >= unit.startLine && line <= unit.endLine) {
        return unit.unitIndex;
      }
    }
    return -1;
  }

  public getVisibleLabelsAtLine(line: number): readonly Casl2SymbolDefinition[] {
    if (this.labelScope === 'global') {
      const seen = new Set<string>();
      const out: Casl2SymbolDefinition[] = [];
      for (const def of this.definitions) {
        if (!seen.has(def.name)) {
          seen.add(def.name);
          out.push(def);
        }
      }
      return out;
    }

    const unitIdx = this.getUnitIndexAtLine(line);
    const seen = new Set<string>();
    const out: Casl2SymbolDefinition[] = [];

    for (const def of this.definitions) {
      if (def.unitIndex === unitIdx && !seen.has(def.name)) {
        seen.add(def.name);
        out.push(def);
      }
    }
    for (const def of this.definitions) {
      if (def.isEntry && !seen.has(def.name)) {
        seen.add(def.name);
        out.push(def);
      }
    }
    return out;
  }

  public findOccurrenceAt(line: number, character: number): Casl2TokenOccurrence | null {
    let boundaryMatch: Casl2TokenOccurrence | null = null;
    for (const occ of this.occurrences) {
      if (occ.line !== line) {
        continue;
      }
      if (character >= occ.startChar && character < occ.endChar) {
        return occ;
      }
      if (character === occ.endChar && !boundaryMatch) {
        boundaryMatch = occ;
      }
    }
    return boundaryMatch;
  }

  private resolveLabelDefinition(name: string, unitIndex: number): Casl2SymbolDefinition | null {
    if (this.labelScope === 'global') {
      const sameUnit = this.definitions.find(
        (d) => d.name === name && d.unitIndex === unitIndex
      );
      if (sameUnit) {
        return sameUnit;
      }
      return this.definitions.find((d) => d.name === name) ?? null;
    }

    const localDef = this.definitions.find((d) => d.name === name && d.unitIndex === unitIndex);
    if (localDef) {
      return localDef;
    }
    return this.definitions.find((d) => d.name === name && d.isEntry) ?? null;
  }

  public resolveDefinitionAt(line: number, character: number): Casl2SymbolDefinition | null {
    const occ = this.findOccurrenceAt(line, character);
    if (!occ || occ.tokenKind !== 'label') {
      return null;
    }
    return this.resolveLabelDefinition(occ.name, occ.unitIndex);
  }

  private unitHasLocalNonEntryDef(unitIndex: number, name: string): boolean {
    return this.definitions.some(
      (d) => d.unitIndex === unitIndex && d.name === name && !d.isEntry
    );
  }

  public findReferencesAt(
    line: number,
    character: number,
    includeDeclaration = true
  ): readonly Casl2TokenOccurrence[] {
    const occ = this.findOccurrenceAt(line, character);
    if (!occ) {
      return [];
    }

    if (occ.tokenKind === 'register') {
      return this.occurrences.filter(
        (o) =>
          o.tokenKind === 'register' &&
          o.name === occ.name &&
          (occ.unitIndex < 0 || o.unitIndex === occ.unitIndex)
      );
    }

    const targetDef = this.resolveLabelDefinition(occ.name, occ.unitIndex);
    if (!targetDef) {
      return this.occurrences.filter(
        (o) =>
          o.tokenKind === 'label' &&
          o.name === occ.name &&
          (this.labelScope === 'global' || o.unitIndex === occ.unitIndex) &&
          (includeDeclaration || o.role !== 'definition')
      );
    }

    return this.occurrences.filter((o) => {
      if (o.tokenKind !== 'label' || o.name !== targetDef.name) {
        return false;
      }
      if (!includeDeclaration && o.role === 'definition') {
        return false;
      }
      if (this.labelScope === 'global') {
        return true;
      }
      if (!targetDef.isEntry) {
        return o.unitIndex === targetDef.unitIndex;
      }
      if (o.unitIndex === targetDef.unitIndex) {
        return true;
      }
      return o.role === 'reference' && !this.unitHasLocalNonEntryDef(o.unitIndex, targetDef.name);
    });
  }

  public findHighlightsAt(line: number, character: number): readonly Casl2TokenOccurrence[] {
    return this.findReferencesAt(line, character, true);
  }

  public prepareRenameAt(line: number, character: number): Casl2PrepareRenameResult | null {
    const occ = this.findOccurrenceAt(line, character);
    if (!occ || occ.tokenKind !== 'label') {
      return null;
    }
    const def = this.resolveLabelDefinition(occ.name, occ.unitIndex);
    if (!def) {
      return null;
    }
    return {
      name: occ.name,
      line: occ.line,
      startChar: occ.startChar,
      endChar: occ.endChar,
    };
  }

  public computeRenameEdits(
    line: number,
    character: number,
    newName: string
  ): Casl2RenameResult {
    const occ = this.findOccurrenceAt(line, character);
    if (!occ || occ.tokenKind !== 'label') {
      return { edits: [], error: '名前変更できるラベルがカーソル位置に見つかりません。' };
    }
    const targetDef = this.resolveLabelDefinition(occ.name, occ.unitIndex);
    if (!targetDef) {
      return {
        edits: [],
        error: `定義が見つからないラベル "${occ.name}" は名前変更できません。`,
      };
    }

    const trimmed = newName.trim();
    if (!STRICT_LABEL_RE.test(trimmed)) {
      return {
        edits: [],
        error:
          'ラベルは先頭が英大文字（A〜Z）の1〜8文字の英大文字・数字（A〜Z, 0〜9）で指定してください。',
      };
    }
    if (getRegisterSpec(trimmed)) {
      return {
        edits: [],
        error: `汎用レジスタ名（${trimmed}）はラベルとして使用できません。`,
      };
    }

    if (trimmed === targetDef.name) {
      return { edits: [] };
    }

    if (this.labelScope === 'global') {
      const conflict = this.definitions.find((d) => d.name === trimmed && d !== targetDef);
      if (conflict) {
        return {
          edits: [],
          error: `ラベル "${trimmed}" はすでに ${conflict.line + 1} 行目で定義されています。`,
        };
      }
    } else if (!targetDef.isEntry) {
      const conflict = this.definitions.find(
        (d) => d.unitIndex === targetDef.unitIndex && d.name === trimmed && d !== targetDef
      );
      if (conflict) {
        return {
          edits: [],
          error: `ラベル "${trimmed}" は同じプログラム単位の ${conflict.line + 1} 行目で定義されています。`,
        };
      }
    } else {
      const entryConflict = this.definitions.find(
        (d) => d.isEntry && d.name === trimmed && d !== targetDef
      );
      if (entryConflict) {
        return {
          edits: [],
          error: `プログラム名 "${trimmed}" はすでに ${entryConflict.line + 1} 行目の START で定義されています。`,
        };
      }
      const sameUnitConflict = this.definitions.find(
        (d) => d.unitIndex === targetDef.unitIndex && d.name === trimmed && d !== targetDef
      );
      if (sameUnitConflict) {
        return {
          edits: [],
          error: `ラベル "${trimmed}" は同じプログラム単位の ${sameUnitConflict.line + 1} 行目で定義されています。`,
        };
      }
    }

    const refs = this.findReferencesAt(line, character, true);
    const edits: Casl2TextEdit[] = refs.map((r) => ({
      line: r.line,
      startChar: r.startChar,
      endChar: r.endChar,
      newText: trimmed,
    }));
    return { edits };
  }
}

/**
 * CASL2 ドキュメント全体を解析し、シンボル定義・参照・レジスタ出現・プログラム単位インデックスを構築する。
 */
export function analyzeCasl2Document(
  text: string,
  options?: { readonly labelScope?: LabelScope }
): Casl2DocumentIndex {
  const labelScope: LabelScope = options?.labelScope === 'local' ? 'local' : 'global';
  const lines = text.split(/\r?\n/);
  const units: Casl2ProgramUnit[] = [];
  const definitions: Casl2SymbolDefinition[] = [];
  const occurrences: Casl2TokenOccurrence[] = [];

  let activeUnit: {
    unitIndex: number;
    name: string;
    startLine: number;
    startSpan: { startChar: number; endChar: number };
  } | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const { tokens } = parseCasl2Line(line, i);

    if (tokens.isBlank || tokens.isCommentOnly || tokens.hasUnclosedString || tokens.isAmbiguous) {
      continue;
    }

    const upperOpcode = tokens.opcode.toUpperCase();

    if (upperOpcode === 'START') {
      if (activeUnit) {
        units.push({
          unitIndex: activeUnit.unitIndex,
          name: activeUnit.name,
          startLine: activeUnit.startLine,
          endLine: Math.max(activeUnit.startLine, i - 1),
          startSpan: activeUnit.startSpan,
        });
      }
      const nextUnitIdx = units.length;
      const startSpan = tokens.labelSpan
        ? { startChar: tokens.labelSpan.start, endChar: tokens.labelSpan.end }
        : tokens.opcodeSpan
          ? { startChar: tokens.opcodeSpan.start, endChar: tokens.opcodeSpan.end }
          : { startChar: 0, endChar: Math.max(1, line.length) };
      activeUnit = {
        unitIndex: nextUnitIdx,
        name: tokens.label || `(プログラム ${nextUnitIdx + 1})`,
        startLine: i,
        startSpan,
      };
    }

    const currentUnitIdx = activeUnit ? activeUnit.unitIndex : -1;

    if (
      tokens.label &&
      tokens.labelSpan &&
      STRICT_LABEL_RE.test(tokens.label) &&
      !getRegisterSpec(tokens.label) &&
      upperOpcode !== 'END'
    ) {
      const isEntry = upperOpcode === 'START';
      definitions.push({
        name: tokens.label,
        kind: classifySymbolKind(tokens.opcode),
        opcode: upperOpcode,
        line: i,
        startChar: tokens.labelSpan.start,
        endChar: tokens.labelSpan.end,
        lineText: line,
        unitIndex: currentUnitIdx,
        isEntry,
      });
      occurrences.push({
        name: tokens.label,
        tokenKind: 'label',
        role: 'definition',
        line: i,
        startChar: tokens.labelSpan.start,
        endChar: tokens.labelSpan.end,
        unitIndex: currentUnitIdx,
      });
    }

    if (tokens.operands && tokens.operandsSpan) {
      const ops = splitOperandTokensWithSpans(tokens.operands, tokens.operandsSpan.start);
      for (let opIdx = 0; opIdx < ops.length; opIdx += 1) {
        const op = ops[opIdx];
        if (STRICT_REG_RE.test(op.value)) {
          const isWrite = opIdx === 0 && WRITE_FIRST_OPERAND_OPCODES.has(upperOpcode);
          occurrences.push({
            name: op.value,
            tokenKind: 'register',
            role: isWrite ? 'write' : 'read',
            line: i,
            startChar: op.startChar,
            endChar: op.endChar,
            unitIndex: currentUnitIdx,
          });
        } else if (STRICT_LABEL_RE.test(op.value) && !getRegisterSpec(op.value)) {
          occurrences.push({
            name: op.value,
            tokenKind: 'label',
            role: 'reference',
            line: i,
            startChar: op.startChar,
            endChar: op.endChar,
            unitIndex: currentUnitIdx,
          });
        }
      }
    }

    if (upperOpcode === 'END' && activeUnit) {
      units.push({
        unitIndex: activeUnit.unitIndex,
        name: activeUnit.name,
        startLine: activeUnit.startLine,
        endLine: i,
        startSpan: activeUnit.startSpan,
      });
      activeUnit = null;
    }
  }

  if (activeUnit) {
    units.push({
      unitIndex: activeUnit.unitIndex,
      name: activeUnit.name,
      startLine: activeUnit.startLine,
      endLine: Math.max(activeUnit.startLine, lines.length - 1),
      startSpan: activeUnit.startSpan,
    });
  }

  return new Casl2DocumentIndex(labelScope, units, definitions, occurrences);
}

/**
 * CASL2 ドキュメントの折りたたみ範囲（START〜END 単位、連続コメント行）を返す。
 */
export function getCasl2FoldingRanges(text: string): Casl2FoldingRange[] {
  const ranges: Casl2FoldingRange[] = [];
  const index = analyzeCasl2Document(text);

  for (const unit of index.units) {
    if (unit.endLine > unit.startLine) {
      ranges.push({
        startLine: unit.startLine,
        endLine: unit.endLine,
        kind: 'region',
      });
    }
  }

  const lines = text.split(/\r?\n/);
  let commentStart = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trimStart();
    if (trimmed.startsWith(';')) {
      if (commentStart < 0) {
        commentStart = i;
      }
    } else {
      if (commentStart >= 0 && i - 1 > commentStart) {
        ranges.push({
          startLine: commentStart,
          endLine: i - 1,
          kind: 'comment',
        });
      }
      commentStart = -1;
    }
  }
  if (commentStart >= 0 && lines.length - 1 > commentStart) {
    ranges.push({
      startLine: commentStart,
      endLine: lines.length - 1,
      kind: 'comment',
    });
  }

  return ranges;
}
