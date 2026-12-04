import { getInstructionSpec, getRegisterSpec } from './instructions';
import { parseCasl2Line } from './lineParser';
import { analyzeCasl2Document } from './symbols';
import {
  Casl2HoverInfo,
  InstructionCategory,
  InstructionSpec,
  LabelScope,
  RegisterSpec,
} from './types';

function isWordChar(ch: string): boolean {
  return (
    (ch >= 'A' && ch <= 'Z') ||
    (ch >= 'a' && ch <= 'z') ||
    (ch >= '0' && ch <= '9') ||
    ch === '_'
  );
}

function isInsideStringOrComment(line: string, character: number): boolean {
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inString) {
      if (i === character) {
        return true;
      }
      if (ch === "'") {
        if (i + 1 < line.length && line[i + 1] === "'") {
          if (i + 1 === character) {
            return true;
          }
          i += 1;
        } else {
          inString = false;
        }
      }
    } else if (ch === "'") {
      if (i === character) {
        return true;
      }
      inString = true;
    } else if (ch === ';') {
      return character >= i;
    } else if (i === character) {
      return false;
    }
  }
  return inString;
}

function formatCategoryLabel(category: InstructionCategory): string {
  switch (category) {
    case 'machine':
      return '機械語命令';
    case 'directive':
      return 'アセンブラ命令（擬似命令）';
    case 'macro':
      return 'マクロ命令';
  }
}

function formatInstructionMarkdown(spec: InstructionSpec): string {
  const parts = [
    `**${spec.mnemonic}** — ${formatCategoryLabel(spec.category)}`,
    '',
    spec.descriptionJa,
    '',
    '**書式**',
    '```casl2',
    ...spec.syntax,
    '```',
    '',
    `**フラグ変化:** ${spec.flagsJa}`,
  ];
  if (spec.notesJa) {
    parts.push('', `**補足:** ${spec.notesJa}`);
  }
  return parts.join('\n');
}

function formatRegisterMarkdown(spec: RegisterSpec): string {
  return [
    `**${spec.name}** — 汎用レジスタ`,
    '',
    spec.descriptionJa,
    '',
    `- **指標レジスタ (x) 指定:** ${spec.canBeIndex ? '可（GR1〜GR7）' : '不可（GR0 は指定不可）'}`,
    `- **RPUSH / RPOP 対象:** ${spec.savedByRpush ? '対象（自動退避・復元）' : '対象外'}`,
  ].join('\n');
}

function findLabelDefinition(
  lines: readonly string[],
  labelName: string
): { lineNumber: number; lineText: string } | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    const { tokens } = parseCasl2Line(line, i);
    if (tokens.label === labelName) {
      return { lineNumber: i, lineText: line };
    }
  }
  return null;
}

function isWithinSpan(
  startChar: number,
  endChar: number,
  span: { start: number; end: number } | null
): boolean {
  return span !== null && startChar >= span.start && endChar <= span.end;
}

/**
 * 指定位置（行・列）のトークンに応じた CASL2 ホバー情報（命令・レジスタ・ラベル定義）を返す。
 * 文字列リテラルや注釈の内部、および対象外トークンの場合は null を返す。
 */
export function getCasl2Hover(
  documentText: string,
  lineNumber: number,
  character: number,
  options?: { readonly labelScope?: LabelScope }
): Casl2HoverInfo | null {
  const lines = documentText.split(/\r?\n/);
  if (lineNumber < 0 || lineNumber >= lines.length) {
    return null;
  }

  const rawLine = lines[lineNumber];
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (character < 0 || character >= line.length || !isWordChar(line[character])) {
    return null;
  }

  if (isInsideStringOrComment(line, character)) {
    return null;
  }

  let wordStart = character;
  while (wordStart > 0 && isWordChar(line[wordStart - 1])) {
    wordStart -= 1;
  }
  let wordEnd = character + 1;
  while (wordEnd < line.length && isWordChar(line[wordEnd])) {
    wordEnd += 1;
  }

  // #00FF などの16進定数の一部をラベルとして誤認しない
  if (wordStart > 0 && line[wordStart - 1] === '#') {
    return null;
  }

  const word = line.slice(wordStart, wordEnd);
  const { tokens } = parseCasl2Line(line, lineNumber);

  if (isWithinSpan(wordStart, wordEnd, tokens.opcodeSpan)) {
    const spec = getInstructionSpec(word);
    if (spec && word === spec.mnemonic) {
      return {
        markdown: formatInstructionMarkdown(spec),
        startChar: wordStart,
        endChar: wordEnd,
      };
    }
    return null;
  }

  if (isWithinSpan(wordStart, wordEnd, tokens.operandsSpan)) {
    const regSpec = getRegisterSpec(word);
    if (regSpec && word === regSpec.name) {
      return {
        markdown: formatRegisterMarkdown(regSpec),
        startChar: wordStart,
        endChar: wordEnd,
      };
    }
  }

  if (
    /^[A-Z][A-Z0-9]{0,7}$/.test(word) &&
    !getRegisterSpec(word) &&
    (isWithinSpan(wordStart, wordEnd, tokens.operandsSpan) ||
      isWithinSpan(wordStart, wordEnd, tokens.labelSpan))
  ) {
    const docIndex = analyzeCasl2Document(documentText, options);
    const resolvedDef = docIndex.resolveDefinitionAt(lineNumber, character);
    const def = resolvedDef
      ? { lineNumber: resolvedDef.line, lineText: resolvedDef.lineText }
      : findLabelDefinition(lines, word);
    if (def) {
      return {
        markdown: [
          `**${word}** — ラベル定義（${def.lineNumber + 1}行目）`,
          '',
          '```casl2',
          def.lineText,
          '```',
        ].join('\n'),
        startChar: wordStart,
        endChar: wordEnd,
      };
    }
  }

  return null;
}
