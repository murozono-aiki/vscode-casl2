import { getRegisterSpec } from './instructions';
import { parseCasl2Line } from './lineParser';
import { Casl2TextEdit } from './symbols';
import { AlignmentConfig, DiagnosticItem } from './types';

export interface Casl2QuickFix {
  readonly title: string;
  readonly isPreferred: boolean;
  readonly diagnosticCode: string;
  readonly edits: readonly Casl2TextEdit[];
}

function getIndentUnit(config: AlignmentConfig): string {
  return config.indentStyle === 'tabs' ? '\t' : ' '.repeat(config.opcodeColumn);
}

function findCodeEndBeforeComment(line: string): number {
  let inString = false;
  let commentIdx = line.length;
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
    } else if (ch === ';') {
      commentIdx = i;
      break;
    }
  }
  let end = commentIdx;
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) {
    end -= 1;
  }
  return end;
}

/**
 * CASL2 診断結果（DiagnosticItem[]）に対するクイックフィックス（Code Action）候補を生成する。
 */
export function getCasl2QuickFixes(
  documentText: string,
  diagnostics: readonly DiagnosticItem[],
  alignmentConfig: AlignmentConfig
): Casl2QuickFix[] {
  const lines = documentText.split(/\r?\n/);
  const fixes: Casl2QuickFix[] = [];
  const indent = getIndentUnit(alignmentConfig);

  for (const diag of diagnostics) {
    const code = diag.code;
    if (!code) {
      continue;
    }

    const rawLine = lines[diag.line] ?? '';
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const startChar = diag.startChar ?? 0;
    const endChar = diag.endChar ?? line.length;
    const spanText = line.slice(startChar, endChar);

    switch (code) {
      case 'CASL2-E004': {
        fixes.push({
          title: '命令コードの前に空白（インデント）を挿入',
          isPreferred: true,
          diagnosticCode: code,
          edits: [
            {
              line: diag.line,
              startChar: 0,
              endChar: 0,
              newText: indent,
            },
          ],
        });
        break;
      }

      case 'CASL2-E020': {
        if (spanText.trim().toUpperCase() === 'JMP') {
          fixes.push({
            title: '"JMP" を "JUMP" に置換',
            isPreferred: true,
            diagnosticCode: code,
            edits: [
              {
                line: diag.line,
                startChar,
                endChar,
                newText: 'JUMP',
              },
            ],
          });
        }
        break;
      }

      case 'CASL2-E021':
      case 'CASL2-E032': {
        const upper = spanText.toUpperCase();
        if (upper !== spanText) {
          fixes.push({
            title: `"${spanText}" を大文字 "${upper}" に変換`,
            isPreferred: true,
            diagnosticCode: code,
            edits: [
              {
                line: diag.line,
                startChar,
                endChar,
                newText: upper,
              },
            ],
          });
        }
        break;
      }

      case 'CASL2-E011':
      case 'CASL2-E041': {
        const upper = spanText.toUpperCase();
        if (
          upper !== spanText &&
          /^[A-Z][A-Z0-9]{0,7}$/.test(upper) &&
          !getRegisterSpec(upper)
        ) {
          fixes.push({
            title: `"${spanText}" を大文字 "${upper}" に変換`,
            isPreferred: true,
            diagnosticCode: code,
            edits: [
              {
                line: diag.line,
                startChar,
                endChar,
                newText: upper,
              },
            ],
          });
        }
        break;
      }

      case 'CASL2-W001': {
        if (/^#[0-9A-Fa-f]{1,4}$/.test(spanText)) {
          const normalized = `#${spanText.slice(1).toUpperCase().padStart(4, '0')}`;
          fixes.push({
            title: `16進定数を標準形式 "${normalized}" に整形`,
            isPreferred: true,
            diagnosticCode: code,
            edits: [
              {
                line: diag.line,
                startChar,
                endChar,
                newText: normalized,
              },
            ],
          });
        }
        break;
      }

      case 'CASL2-E001': {
        const codeEnd = findCodeEndBeforeComment(line);
        fixes.push({
          title: "閉じ単一引用符 ' を補完",
          isPreferred: true,
          diagnosticCode: code,
          edits: [
            {
              line: diag.line,
              startChar: codeEnd,
              endChar: codeEnd,
              newText: "'",
            },
          ],
        });
        break;
      }

      case 'CASL2-E039': {
        const { tokens } = parseCasl2Line(line, diag.line);
        const upper = spanText.trim().toUpperCase();
        if (tokens.opcode.toUpperCase() === 'PUSH' && /^GR[1-7]$/.test(upper)) {
          fixes.push({
            title: `"PUSH 0,${upper}" に修正`,
            isPreferred: true,
            diagnosticCode: code,
            edits: [
              {
                line: diag.line,
                startChar,
                endChar,
                newText: `0,${upper}`,
              },
            ],
          });
        }
        break;
      }

      case 'CASL2-E040': {
        fixes.push({
          title: `リテラル "=${spanText}" に変換`,
          isPreferred: true,
          diagnosticCode: code,
          edits: [
            {
              line: diag.line,
              startChar,
              endChar,
              newText: `=${spanText}`,
            },
          ],
        });
        break;
      }

      case 'CASL2-W003': {
        const lastLineIdx = Math.max(0, lines.length - 1);
        const lastLineRaw = lines[lastLineIdx] ?? '';
        const lastLineLen = lastLineRaw.endsWith('\r')
          ? lastLineRaw.length - 1
          : lastLineRaw.length;
        const prefix = lastLineRaw.trim().length === 0 ? '' : '\n';
        fixes.push({
          title: '末尾に END 命令を追加',
          isPreferred: false,
          diagnosticCode: code,
          edits: [
            {
              line: lastLineIdx,
              startChar: lastLineLen,
              endChar: lastLineLen,
              newText: `${prefix}${indent}END`,
            },
          ],
        });
        break;
      }

      case 'CASL2-E014': {
        const { tokens } = parseCasl2Line(line, diag.line);
        if (tokens.opcode.toUpperCase() === 'END' && tokens.opcodeSpan) {
          fixes.push({
            title: 'END 行のラベルを削除',
            isPreferred: true,
            diagnosticCode: code,
            edits: [
              {
                line: diag.line,
                startChar: 0,
                endChar: tokens.opcodeSpan.start,
                newText: indent,
              },
            ],
          });
        }
        break;
      }

      default:
        break;
    }
  }

  return fixes;
}
