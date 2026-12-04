import { isKnownMnemonic } from './instructions';
import { Casl2LineTokens, DiagnosticItem, TokenSpan } from './types';

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}

function isIdentifierStart(ch: string): boolean {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}

function skipWhitespace(text: string, index: number, limit: number): number {
  let i = index;
  while (i < limit && isWhitespace(text[i])) {
    i += 1;
  }
  return i;
}

function readToken(text: string, index: number, limit: number): { value: string; span: TokenSpan } | null {
  if (index >= limit) {
    return null;
  }
  let end = index;
  while (end < limit && !isWhitespace(text[end])) {
    end += 1;
  }
  if (end === index) {
    return null;
  }
  return {
    value: text.slice(index, end),
    span: { start: index, end },
  };
}

/**
 * 1行の CASL2 ソースコードを O(n) 単一パスで解析し、ラベル・命令・オペランド・注釈へ分解する。
 * 未閉じ文字列リテラルや不正記号開始行でも例外を投げず、診断情報付きの安全なトークンを返す。
 */
export function parseCasl2Line(
  rawLine: string,
  lineNumber = 0
): { tokens: Casl2LineTokens; diagnostic?: DiagnosticItem } {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  const leadingEnd = skipWhitespace(line, 0, line.length);
  const leadingWhitespace = line.slice(0, leadingEnd);

  if (leadingEnd === line.length) {
    return {
      tokens: {
        label: '',
        opcode: '',
        operands: '',
        comment: '',
        raw: rawLine,
        isCommentOnly: false,
        isBlank: true,
        hasUnclosedString: false,
        isAmbiguous: false,
        leadingWhitespace,
        labelSpan: null,
        opcodeSpan: null,
        operandsSpan: null,
        commentSpan: null,
      },
    };
  }

  // 注釈のみの行（先頭空白後の最初の文字が ';'）
  if (line[leadingEnd] === ';') {
    const comment = line.slice(leadingEnd).trimEnd();
    return {
      tokens: {
        label: '',
        opcode: '',
        operands: '',
        comment,
        raw: rawLine,
        isCommentOnly: true,
        isBlank: false,
        hasUnclosedString: false,
        isAmbiguous: false,
        leadingWhitespace,
        labelSpan: null,
        opcodeSpan: null,
        operandsSpan: null,
        commentSpan: { start: leadingEnd, end: leadingEnd + comment.length },
      },
    };
  }

  // 単一引用符リテラル（'' エスケープを含む）と注釈開始位置 ';' を単一パスで検出
  let inString = false;
  let commentStart = -1;
  for (let i = leadingEnd; i < line.length; i += 1) {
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
      commentStart = i;
      break;
    }
  }

  const hasUnclosedString = inString;
  const codeEndRaw = commentStart >= 0 ? commentStart : line.length;
  let codeEnd = codeEndRaw;
  while (codeEnd > leadingEnd && isWhitespace(line[codeEnd - 1])) {
    codeEnd -= 1;
  }

  const comment = commentStart >= 0 ? line.slice(commentStart).trimEnd() : '';
  const commentSpan: TokenSpan | null =
    commentStart >= 0 ? { start: commentStart, end: commentStart + comment.length } : null;

  if (hasUnclosedString) {
    return {
      tokens: {
        label: '',
        opcode: '',
        operands: '',
        comment,
        raw: rawLine,
        isCommentOnly: false,
        isBlank: false,
        hasUnclosedString: true,
        isAmbiguous: false,
        leadingWhitespace,
        labelSpan: null,
        opcodeSpan: null,
        operandsSpan: null,
        commentSpan,
      },
      diagnostic: {
        line: lineNumber,
        severity: 'warning',
        message: `${lineNumber + 1}行目: 単一引用符 ' が閉じられていないため整形をスキップしました。`,
      },
    };
  }

  // 行の最初の非空白文字が識別子開始文字でない場合は曖昧／不正行として安全にスキップ対象にする
  if (!isIdentifierStart(line[leadingEnd])) {
    return {
      tokens: {
        label: '',
        opcode: '',
        operands: '',
        comment,
        raw: rawLine,
        isCommentOnly: false,
        isBlank: false,
        hasUnclosedString: false,
        isAmbiguous: true,
        leadingWhitespace,
        labelSpan: null,
        opcodeSpan: null,
        operandsSpan: null,
        commentSpan,
      },
      diagnostic: {
        line: lineNumber,
        severity: 'warning',
        message: `${lineNumber + 1}行目: ラベルまたは命令コードの形式が不明瞭なため整形をスキップしました。`,
      },
    };
  }

  const tok1 = readToken(line, leadingEnd, codeEnd);
  if (!tok1) {
    return {
      tokens: {
        label: '',
        opcode: '',
        operands: '',
        comment,
        raw: rawLine,
        isCommentOnly: comment.length > 0,
        isBlank: comment.length === 0,
        hasUnclosedString: false,
        isAmbiguous: false,
        leadingWhitespace,
        labelSpan: null,
        opcodeSpan: null,
        operandsSpan: null,
        commentSpan,
      },
    };
  }

  const afterTok1 = skipWhitespace(line, tok1.span.end, codeEnd);
  const tok2 = readToken(line, afterTok1, codeEnd);
  const afterTok2 = tok2 ? skipWhitespace(line, tok2.span.end, codeEnd) : codeEnd;

  let label = '';
  let opcode = '';
  let operands = '';
  let labelSpan: TokenSpan | null = null;
  let opcodeSpan: TokenSpan | null = null;
  let operandsSpan: TokenSpan | null = null;

  if (leadingWhitespace.length > 0) {
    // 先頭空白がある場合はラベルなし行として扱う
    opcode = tok1.value;
    opcodeSpan = tok1.span;
    if (tok2) {
      operands = line.slice(tok2.span.start, codeEnd);
      operandsSpan = { start: tok2.span.start, end: codeEnd };
    }
  } else if (tok2 && isKnownMnemonic(tok2.value)) {
    // 0列目開始かつ2語目が既知命令: ラベル + 命令 + オペランド
    label = tok1.value;
    labelSpan = tok1.span;
    opcode = tok2.value;
    opcodeSpan = tok2.span;
    if (afterTok2 < codeEnd) {
      operands = line.slice(afterTok2, codeEnd);
      operandsSpan = { start: afterTok2, end: codeEnd };
    }
  } else if (isKnownMnemonic(tok1.value)) {
    // 0列目開始だが1語目が既知命令（インデント忘れの救済）
    opcode = tok1.value;
    opcodeSpan = tok1.span;
    if (tok2) {
      operands = line.slice(tok2.span.start, codeEnd);
      operandsSpan = { start: tok2.span.start, end: codeEnd };
    }
  } else if (tok2) {
    // 2語あり既知命令でない場合もラベル + 命令の2列として扱う
    label = tok1.value;
    labelSpan = tok1.span;
    opcode = tok2.value;
    opcodeSpan = tok2.span;
    if (afterTok2 < codeEnd) {
      operands = line.slice(afterTok2, codeEnd);
      operandsSpan = { start: afterTok2, end: codeEnd };
    }
  } else {
    // 0列目開始で1語のみ（単独ラベル行など）
    label = tok1.value;
    labelSpan = tok1.span;
  }

  return {
    tokens: {
      label,
      opcode,
      operands,
      comment,
      raw: rawLine,
      isCommentOnly: false,
      isBlank: false,
      hasUnclosedString: false,
      isAmbiguous: false,
      leadingWhitespace,
      labelSpan,
      opcodeSpan,
      operandsSpan,
      commentSpan,
    },
  };
}
