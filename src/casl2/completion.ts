import {
  CASL2_INSTRUCTIONS,
  CASL2_REGISTER_SPECS,
  getInstructionSpec,
} from './instructions';
import { parseCasl2Line } from './lineParser';
import {
  CASL2_SNIPPETS,
  renderCasl2SnippetBody,
  renderCasl2SnippetPreview,
} from './snippets';
import { analyzeCasl2Document, Casl2SymbolDefinition } from './symbols';
import { AlignmentConfig, InstructionSpec, LabelScope } from './types';

export type Casl2CompletionKind =
  | 'snippet'
  | 'instruction'
  | 'macro'
  | 'register'
  | 'label';

export interface Casl2CompletionItem {
  readonly label: string;
  readonly kind: Casl2CompletionKind;
  readonly detail: string;
  readonly documentationMarkdown: string;
  readonly insertText: string;
  readonly isSnippet: boolean;
  readonly sortText: string;
}

const GENERAL_AND_LABEL_SECOND_OP = new Set([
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

const FIRST_REG_ONLY_SECOND_LABEL = new Set([
  'ST',
  'LAD',
  'SLA',
  'SRA',
  'SLL',
  'SRL',
]);

const BRANCH_LIKE_ADR = new Set([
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

function splitOperandsBeforeCursor(afterOpcode: string): {
  readonly operandIndex: number;
  readonly currentToken: string;
  readonly inCommentGap: boolean;
} {
  const trimmedLeading = afterOpcode.replace(/^[ \t]+/, '');
  if (trimmedLeading.length === 0) {
    return { operandIndex: 0, currentToken: '', inCommentGap: false };
  }

  // 直前が空白かつその前の非空白文字がカンマでない場合は、オペランド終了後の注釈列付近とみなす
  const lastChar = trimmedLeading[trimmedLeading.length - 1];
  if (lastChar === ' ' || lastChar === '\t') {
    const trimmedRight = trimmedLeading.replace(/[ \t]+$/, '');
    if (trimmedRight.length > 0 && trimmedRight[trimmedRight.length - 1] !== ',') {
      return { operandIndex: 0, currentToken: '', inCommentGap: true };
    }
  }

  let commaCount = 0;
  let lastCommaEnd = 0;
  let inString = false;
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
      commaCount += 1;
      lastCommaEnd = i + 1;
    }
  }

  const currentToken = trimmedLeading.slice(lastCommaEnd).trimStart();
  return {
    operandIndex: commaCount,
    currentToken,
    inCommentGap: false,
  };
}

function buildSnippetItems(config: AlignmentConfig, sortPrefix: string): Casl2CompletionItem[] {
  return CASL2_SNIPPETS.map((spec) => ({
    label: spec.prefix,
    kind: 'snippet',
    detail: spec.name,
    documentationMarkdown: `${spec.description}\n\n\`\`\`casl2\n${renderCasl2SnippetPreview(spec, config)}\n\`\`\``,
    insertText: renderCasl2SnippetBody(spec, config),
    isSnippet: true,
    sortText: `${sortPrefix}${spec.prefix}`,
  }));
}

function formatInstructionDocs(spec: InstructionSpec): string {
  const parts = [
    spec.descriptionJa,
    '',
    '```casl2',
    ...spec.syntax,
    '```',
    `**フラグ変化:** ${spec.flagsJa}`,
  ];
  if (spec.notesJa) {
    parts.push('', `**補足:** ${spec.notesJa}`);
  }
  return parts.join('\n');
}

function buildInstructionItems(sortPrefix: string): Casl2CompletionItem[] {
  return CASL2_INSTRUCTIONS.map((spec) => ({
    label: spec.mnemonic,
    kind: spec.category === 'macro' ? 'macro' : 'instruction',
    detail: spec.syntax[0] ?? spec.mnemonic,
    documentationMarkdown: formatInstructionDocs(spec),
    insertText: spec.mnemonic,
    isSnippet: false,
    sortText: `${sortPrefix}${spec.mnemonic}`,
  }));
}

function buildRegisterItems(
  allowGr0: boolean,
  sortPrefix: string
): Casl2CompletionItem[] {
  return CASL2_REGISTER_SPECS.filter((r) => allowGr0 || r.canBeIndex).map((reg) => ({
    label: reg.name,
    kind: 'register',
    detail: reg.canBeIndex ? '汎用レジスタ（指標指定可）' : '汎用レジスタ（指標指定不可）',
    documentationMarkdown: [
      `**${reg.name}** — 汎用レジスタ`,
      '',
      reg.descriptionJa,
      '',
      `- **指標レジスタ (x) 指定:** ${reg.canBeIndex ? '可' : '不可'}`,
      `- **RPUSH / RPOP 対象:** ${reg.savedByRpush ? '対象' : '対象外'}`,
    ].join('\n'),
    insertText: reg.name,
    isSnippet: false,
    sortText: `${sortPrefix}${reg.name}`,
  }));
}

function formatSymbolKindJa(def: Casl2SymbolDefinition): string {
  switch (def.kind) {
    case 'program':
      return 'プログラム名 (START)';
    case 'constant':
      return '定数ラベル (DC)';
    case 'variable':
      return '領域ラベル (DS)';
    case 'label':
      return 'ラベル';
  }
}

function buildLabelItems(
  labels: readonly Casl2SymbolDefinition[],
  sortPrefix: string,
  preferEntryFirst = false
): Casl2CompletionItem[] {
  return labels.map((def) => {
    const priority = preferEntryFirst && def.isEntry ? '0_' : '1_';
    return {
      label: def.name,
      kind: 'label',
      detail: `${formatSymbolKindJa(def)}・${def.line + 1}行目`,
      documentationMarkdown: [
        `**${def.name}** — ${formatSymbolKindJa(def)}（${def.line + 1}行目）`,
        '',
        '```casl2',
        def.lineText,
        '```',
      ].join('\n'),
      insertText: def.name,
      isSnippet: false,
      sortText: `${sortPrefix}${priority}${def.name}`,
    };
  });
}

/**
 * カーソル位置の文脈（命令位置 / オペランド位置 / スニペット）に応じた CASL2 補完候補を返す。
 */
export function getCasl2Completions(
  documentText: string,
  lineNumber: number,
  character: number,
  alignmentConfig: AlignmentConfig,
  options?: { readonly labelScope?: LabelScope }
): Casl2CompletionItem[] {
  const lines = documentText.split(/\r?\n/);
  if (lineNumber < 0 || lineNumber >= lines.length) {
    return [];
  }

  const rawLine = lines[lineNumber];
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  const cursor = Math.max(0, Math.min(character, line.length));

  if (isInsideStringOrCommentAtCursor(line, cursor)) {
    return [];
  }

  const beforeCursor = line.slice(0, cursor);

  // Zone A: 0列目かつ空白なし（行頭でスニペットまたはラベル／命令を入力し始めた状態）
  if (!/[ \t]/.test(beforeCursor)) {
    return buildSnippetItems(alignmentConfig, '0_');
  }

  const { tokens } = parseCasl2Line(line, lineNumber);
  const spec = tokens.opcode ? getInstructionSpec(tokens.opcode) : undefined;

  // カーソルがまだ命令コード部以前、または命令コード入力途中（直後に空白がまだ無い）場合 -> Zone B
  const inOpcodeArea =
    !tokens.opcodeSpan ||
    cursor <= tokens.opcodeSpan.end;

  if (inOpcodeArea) {
    // すでに先頭ラベル＋空白＋第2語入力中なら命令候補を優先、先頭空白のみなら命令＋スニペットを返す
    const items = buildInstructionItems('0_');
    if (tokens.leadingWhitespace.length > 0 && !tokens.label) {
      return [...items, ...buildSnippetItems(alignmentConfig, '1_')];
    }
    return items;
  }

  // Zone C: 命令コード直後の空白以降（オペランド部）
  if (!spec || !tokens.opcodeSpan || spec.operandMode === 'none') {
    return [];
  }

  const afterOpcode = line.slice(tokens.opcodeSpan.end, cursor);
  const parsed = splitOperandsBeforeCursor(afterOpcode);
  if (parsed.inCommentGap) {
    return [];
  }

  // 数値定数 / 16進定数 / 文字定数 / リテラルの入力中はシンボル補完を抑止する
  if (/^[#='+\-0-9]/.test(parsed.currentToken)) {
    return [];
  }

  const mnemonic = spec.mnemonic;
  const opIdx = parsed.operandIndex;
  const docIndex = analyzeCasl2Document(documentText, options);

  if (mnemonic === 'POP') {
    return opIdx === 0 ? buildRegisterItems(true, '0_') : [];
  }

  if (mnemonic === 'START') {
    if (opIdx !== 0) {
      return [];
    }
    const unitIdx = docIndex.getUnitIndexAtLine(lineNumber);
    const sameUnitLabels = docIndex.definitions.filter(
      (d) => d.unitIndex === unitIdx && !d.isEntry
    );
    return buildLabelItems(sameUnitLabels, '0_');
  }

  if (mnemonic === 'DS') {
    return [];
  }

  if (mnemonic === 'DC' || mnemonic === 'IN' || mnemonic === 'OUT') {
    if (mnemonic !== 'DC' && opIdx > 1) {
      return [];
    }
    const visible = docIndex.getVisibleLabelsAtLine(lineNumber);
    return buildLabelItems(visible, '0_');
  }

  if (GENERAL_AND_LABEL_SECOND_OP.has(mnemonic)) {
    if (opIdx === 0) {
      return buildRegisterItems(true, '0_');
    }
    if (opIdx === 1) {
      const visible = docIndex.getVisibleLabelsAtLine(lineNumber);
      return [...buildRegisterItems(true, '0_'), ...buildLabelItems(visible, '1_')];
    }
    if (opIdx === 2) {
      return buildRegisterItems(false, '0_');
    }
    return [];
  }

  if (FIRST_REG_ONLY_SECOND_LABEL.has(mnemonic)) {
    if (opIdx === 0) {
      return buildRegisterItems(true, '0_');
    }
    if (opIdx === 1) {
      const visible = docIndex.getVisibleLabelsAtLine(lineNumber);
      return buildLabelItems(visible, '0_');
    }
    if (opIdx === 2) {
      return buildRegisterItems(false, '0_');
    }
    return [];
  }

  if (BRANCH_LIKE_ADR.has(mnemonic)) {
    if (opIdx === 0) {
      const visible = docIndex.getVisibleLabelsAtLine(lineNumber);
      return buildLabelItems(visible, '0_', mnemonic === 'CALL');
    }
    if (opIdx === 1) {
      return buildRegisterItems(false, '0_');
    }
    return [];
  }

  return [];
}
