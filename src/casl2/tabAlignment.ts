import { buildPadding, getVisualWidth, normalizeAlignmentConfig } from './formatter';
import { getInstructionSpec, isZeroOperandInstruction } from './instructions';
import { parseCasl2Line } from './lineParser';
import { AlignmentConfig, TabAlignEdit, TokenSpan } from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isInsideStringOrComment(line: string, cursorChar: number): boolean {
  let inString = false;
  for (let i = 0; i < line.length && i < cursorChar; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === "'") {
        if (i + 1 < line.length && line[i + 1] === "'") {
          if (i + 1 >= cursorChar) {
            return true;
          }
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

function nextTabStopCol(currentCol: number, tabSize: number): number {
  return currentCol + (tabSize - (currentCol % tabSize));
}

function nextColumnStop(currentCol: number, config: AlignmentConfig): number {
  const stops = [
    config.labelColumn,
    config.opcodeColumn,
    config.operandColumn,
    config.commentColumn,
  ];
  for (const stop of stops) {
    if (currentCol < stop) {
      return stop;
    }
  }
  return nextTabStopCol(currentCol, config.tabSize);
}

function prevColumnStop(
  currentCol: number,
  minCol: number,
  config: AlignmentConfig,
  skipOperandStop = false,
  preferSemanticStop = false
): number {
  const candidates = [
    config.labelColumn,
    config.opcodeColumn,
    ...(skipOperandStop ? [] : [config.operandColumn]),
    config.commentColumn,
  ].filter((c) => c >= minCol && c < currentCol);

  if (candidates.length > 0) {
    return candidates[candidates.length - 1];
  }

  if (preferSemanticStop && currentCol <= config.commentColumn) {
    return minCol;
  }

  if (currentCol > minCol) {
    const prevTab = Math.floor((currentCol - 1) / config.tabSize) * config.tabSize;
    return Math.max(minCol, prevTab);
  }

  return minCol;
}

interface PositionedToken {
  readonly kind: 'label' | 'opcode' | 'operands' | 'comment';
  readonly span: TokenSpan;
  readonly targetCol: number;
}

function collectTokens(line: string): {
  list: PositionedToken[];
  configStops: (config: AlignmentConfig) => PositionedToken[];
  hasUnclosedOrAmbiguous: boolean;
} {
  const { tokens } = parseCasl2Line(line, 0);
  const hasUnclosedOrAmbiguous = tokens.hasUnclosedString || tokens.isAmbiguous;
  const builder = (config: AlignmentConfig): PositionedToken[] => {
    const out: PositionedToken[] = [];
    if (tokens.labelSpan) {
      out.push({ kind: 'label', span: tokens.labelSpan, targetCol: config.labelColumn });
    }
    if (tokens.opcodeSpan) {
      out.push({ kind: 'opcode', span: tokens.opcodeSpan, targetCol: config.opcodeColumn });
    }
    if (tokens.operandsSpan) {
      out.push({ kind: 'operands', span: tokens.operandsSpan, targetCol: config.operandColumn });
    }
    if (tokens.commentSpan) {
      out.push({ kind: 'comment', span: tokens.commentSpan, targetCol: config.commentColumn });
    }
    return out;
  };
  return { list: [], configStops: builder, hasUnclosedOrAmbiguous };
}

/**
 * CASL2 行内での Tab キー押下による列位置移動・揃えを計算する。
 */
export function computeTabAlign(
  lineText: string,
  cursorChar: number,
  rawConfig?: Partial<Record<keyof AlignmentConfig, unknown>>
): TabAlignEdit {
  const { config } = normalizeAlignmentConfig(rawConfig);
  const cursor = clamp(cursorChar, 0, lineText.length);

  // 空行または空白のみの行
  if (/^[ \t]*$/.test(lineText)) {
    const currentCol = getVisualWidth(lineText, config.tabSize);
    const targetCol = nextColumnStop(currentCol, config);
    const prefixVisual = getVisualWidth(lineText.slice(0, cursor), config.tabSize);
    const effectiveCurrent = Math.max(currentCol, prefixVisual);
    const effectiveTarget = effectiveCurrent < targetCol ? targetCol : nextColumnStop(effectiveCurrent, config);
    const newIndent = buildPadding(0, effectiveTarget, config, false);
    return {
      newLineText: newIndent,
      newCursorCharacter: newIndent.length,
      changed: newIndent !== lineText || newIndent.length !== cursor,
    };
  }

  // 文字リテラル内部または注釈内部では標準的なタブ幅補完のみ行う
  if (isInsideStringOrComment(lineText, cursor)) {
    const before = lineText.slice(0, cursor);
    const after = lineText.slice(cursor);
    const col = getVisualWidth(before, config.tabSize);
    const targetCol = nextTabStopCol(col, config.tabSize);
    const pad = buildPadding(col, targetCol, config, true);
    const newLineText = before + pad + after;
    return {
      newLineText,
      newCursorCharacter: cursor + pad.length,
      changed: pad.length > 0,
    };
  }

  const parsed = collectTokens(lineText);
  if (parsed.hasUnclosedOrAmbiguous) {
    const before = lineText.slice(0, cursor);
    const after = lineText.slice(cursor);
    const col = getVisualWidth(before, config.tabSize);
    const targetCol = nextTabStopCol(col, config.tabSize);
    const pad = buildPadding(col, targetCol, config, true);
    return {
      newLineText: before + pad + after,
      newCursorCharacter: cursor + pad.length,
      changed: pad.length > 0,
    };
  }

  const tokens = parsed.configStops(config);
  if (tokens.length === 0) {
    const col = getVisualWidth(lineText.slice(0, cursor), config.tabSize);
    const targetCol = nextColumnStop(col, config);
    const pad = buildPadding(col, targetCol, config, false);
    return {
      newLineText: lineText.slice(0, cursor) + pad + lineText.slice(cursor),
      newCursorCharacter: cursor + pad.length,
      changed: pad.length > 0,
    };
  }

  const lastToken = tokens[tokens.length - 1];

  // 最後のトークン以降（末尾空白または行末）にカーソルがある場合
  if (cursor >= lastToken.span.end) {
    const tokenEndPrefix = lineText.slice(0, lastToken.span.end);
    const tokenEndCol = getVisualWidth(tokenEndPrefix, config.tabSize);
    const currentCursorCol = getVisualWidth(lineText.slice(0, cursor), config.tabSize);

    let nextTarget: number;
    if (lastToken.kind === 'label') {
      nextTarget = currentCursorCol < config.opcodeColumn
        ? config.opcodeColumn
        : nextColumnStop(currentCursorCol, config);
    } else if (lastToken.kind === 'opcode') {
      const opcodeText = lineText.slice(lastToken.span.start, lastToken.span.end);
      if (isZeroOperandInstruction(opcodeText)) {
        nextTarget = currentCursorCol < config.commentColumn
          ? config.commentColumn
          : nextColumnStop(currentCursorCol, config);
      } else {
        nextTarget = currentCursorCol < config.operandColumn
          ? config.operandColumn
          : nextColumnStop(currentCursorCol, config);
      }
    } else if (lastToken.kind === 'operands') {
      nextTarget = currentCursorCol < config.commentColumn
        ? config.commentColumn
        : nextColumnStop(currentCursorCol, config);
    } else {
      nextTarget = nextColumnStop(currentCursorCol, config);
    }

    const pad = buildPadding(tokenEndCol, nextTarget, config, true);
    const newLineText = tokenEndPrefix + pad;
    return {
      newLineText,
      newCursorCharacter: newLineText.length,
      changed: newLineText !== lineText || newLineText.length !== cursor,
    };
  }

  // 先頭空白（最初のトークンより前、またはちょうどその先頭）
  const firstToken = tokens[0];
  if (cursor <= firstToken.span.start) {
    const currentStartCol = getVisualWidth(lineText.slice(0, firstToken.span.start), config.tabSize);
    if (currentStartCol < firstToken.targetCol) {
      const pad = buildPadding(0, firstToken.targetCol, config, false);
      const newLineText = pad + lineText.slice(firstToken.span.start);
      return {
        newLineText,
        newCursorCharacter: pad.length,
        changed: true,
      };
    }
    // すでに所定列に揃っていてトークン先頭にいる場合、次のトークンがあればジャンプ
    if (cursor === firstToken.span.start && tokens.length > 1) {
      return {
        newLineText: lineText,
        newCursorCharacter: tokens[1].span.start,
        changed: true,
      };
    }
    const targetCol = nextColumnStop(currentStartCol, config);
    const pad = buildPadding(0, targetCol, config, false);
    const newLineText = pad + lineText.slice(firstToken.span.start);
    return {
      newLineText,
      newCursorCharacter: pad.length,
      changed: newLineText !== lineText || pad.length !== cursor,
    };
  }

  // トークン間の空白ギャップ、またはトークン直前/直後にある場合
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const prev = tokens[i];
    const next = tokens[i + 1];
    if (cursor >= prev.span.end && cursor <= next.span.start) {
      const before = lineText.slice(0, prev.span.end);
      const after = lineText.slice(next.span.start);
      const prevEndCol = getVisualWidth(before, config.tabSize);
      const nextStartCol = getVisualWidth(lineText.slice(0, next.span.start), config.tabSize);

      if (nextStartCol < next.targetCol || nextStartCol - prevEndCol < config.minSeparatorSpaces) {
        const pad = buildPadding(prevEndCol, next.targetCol, config, true);
        const newLineText = before + pad + after;
        return {
          newLineText,
          newCursorCharacter: before.length + pad.length,
          changed: true,
        };
      }

      // ギャップがすでに整列済みなら次のトークン先頭または次の列位置へ進める
      if (cursor < next.span.start) {
        const pad = buildPadding(prevEndCol, next.targetCol, config, true);
        const newLineText = before + pad + after;
        return {
          newLineText,
          newCursorCharacter: before.length + pad.length,
          changed: true,
        };
      }

      // cursor === next.span.start のとき、さらに次トークンがあればそこへ移動、なければ現在のギャップを次ストップへ
      if (i + 2 < tokens.length) {
        return {
          newLineText: lineText,
          newCursorCharacter: tokens[i + 2].span.start,
          changed: true,
        };
      }
      const nextStop = nextColumnStop(nextStartCol, config);
      const pad = buildPadding(prevEndCol, nextStop, config, true);
      const newLineText = before + pad + after;
      return {
        newLineText,
        newCursorCharacter: before.length + pad.length,
        changed: newLineText !== lineText || before.length + pad.length !== cursor,
      };
    }
  }

  // トークン内部にカーソルがある場合はテキストを壊さず次ストップまでのパディングを挿入
  const before = lineText.slice(0, cursor);
  const after = lineText.slice(cursor);
  const col = getVisualWidth(before, config.tabSize);
  const targetCol = nextColumnStop(col, config);
  const pad = buildPadding(col, targetCol, config, true);
  return {
    newLineText: before + pad + after,
    newCursorCharacter: cursor + pad.length,
    changed: pad.length > 0,
  };
}

/**
 * CASL2 行内での Shift+Tab キー押下による逆方向列移動・インデント解除を計算する。
 */
export function computeShiftTabAlign(
  lineText: string,
  cursorChar: number,
  rawConfig?: Partial<Record<keyof AlignmentConfig, unknown>>
): TabAlignEdit {
  const { config } = normalizeAlignmentConfig(rawConfig);
  const cursor = clamp(cursorChar, 0, lineText.length);

  if (cursor === 0) {
    return { newLineText: lineText, newCursorCharacter: 0, changed: false };
  }

  // 空行・空白のみ行
  if (/^[ \t]*$/.test(lineText)) {
    const currentCol = getVisualWidth(lineText.slice(0, cursor), config.tabSize);
    const targetCol = prevColumnStop(currentCol, 0, config);
    const newIndent = buildPadding(0, targetCol, config, false);
    return {
      newLineText: newIndent,
      newCursorCharacter: newIndent.length,
      changed: newIndent !== lineText || newIndent.length !== cursor,
    };
  }

  const parsed = collectTokens(lineText);
  if (parsed.hasUnclosedOrAmbiguous) {
    return { newLineText: lineText, newCursorCharacter: cursor, changed: false };
  }

  const tokens = parsed.configStops(config);
  if (tokens.length === 0) {
    return { newLineText: lineText, newCursorCharacter: cursor, changed: false };
  }

  const firstToken = tokens[0];
  const lastToken = tokens[tokens.length - 1];

  // 先頭空白内または最初のトークン先頭
  if (cursor <= firstToken.span.start) {
    const currentCol = getVisualWidth(lineText.slice(0, firstToken.span.start), config.tabSize);
    if (currentCol === 0) {
      return { newLineText: lineText, newCursorCharacter: 0, changed: false };
    }
    const targetCol = prevColumnStop(currentCol, 0, config);
    const pad = buildPadding(0, targetCol, config, false);
    const newLineText = pad + lineText.slice(firstToken.span.start);
    return {
      newLineText,
      newCursorCharacter: pad.length,
      changed: newLineText !== lineText || pad.length !== cursor,
    };
  }

  // 末尾空白内（最後のトークンより後ろ）
  if (cursor > lastToken.span.end) {
    const tokenEndPrefix = lineText.slice(0, lastToken.span.end);
    const minCol = getVisualWidth(tokenEndPrefix, config.tabSize);
    const currentCol = getVisualWidth(lineText.slice(0, cursor), config.tabSize);
    const skipOperandStop =
      lastToken.kind === 'opcode' &&
      isZeroOperandInstruction(lineText.slice(lastToken.span.start, lastToken.span.end));
    const targetCol = prevColumnStop(currentCol, minCol, config, skipOperandStop, true);
    const pad = targetCol > minCol ? buildPadding(minCol, targetCol, config, true) : '';
    const newLineText = tokenEndPrefix + pad;
    return {
      newLineText,
      newCursorCharacter: newLineText.length,
      changed: newLineText !== lineText || newLineText.length !== cursor,
    };
  }

  // トークン間のギャップ内または後続トークン先頭
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const prev = tokens[i];
    const next = tokens[i + 1];
    if (cursor > prev.span.end && cursor <= next.span.start) {
      const before = lineText.slice(0, prev.span.end);
      const after = lineText.slice(next.span.start);
      const minCol = getVisualWidth(before, config.tabSize) + config.minSeparatorSpaces;
      const currentStartCol = getVisualWidth(lineText.slice(0, next.span.start), config.tabSize);

      if (currentStartCol > next.targetCol && next.targetCol >= minCol) {
        const pad = buildPadding(
          getVisualWidth(before, config.tabSize),
          next.targetCol,
          config,
          true
        );
        const newLineText = before + pad + after;
        return {
          newLineText,
          newCursorCharacter: before.length + pad.length,
          changed: true,
        };
      }

      // すでに揃っている場合は前のトークン先頭へカーソル移動
      return {
        newLineText: lineText,
        newCursorCharacter: prev.span.start,
        changed: true,
      };
    }
  }

  // トークン内部にいる場合は、そのトークンの先頭へ戻る
  for (const tok of tokens) {
    if (cursor > tok.span.start && cursor <= tok.span.end) {
      return {
        newLineText: lineText,
        newCursorCharacter: tok.span.start,
        changed: true,
      };
    }
  }

  return { newLineText: lineText, newCursorCharacter: cursor, changed: false };
}

/**
 * 入力補完候補の確定直後に、続けて次の列位置揃え（Tab）を実行すべきかを判定する。
 * オペランドを持つ命令コード末尾、またはラベルのみ行のラベル末尾で確定された場合に true を返す。
 */
export function shouldAlignAfterSuggestionAccept(
  lineText: string,
  cursorChar: number
): boolean {
  const { tokens } = parseCasl2Line(lineText, 0);
  if (
    tokens.isBlank ||
    tokens.isCommentOnly ||
    tokens.hasUnclosedString ||
    tokens.isAmbiguous
  ) {
    return false;
  }

  if (tokens.operandsSpan || tokens.commentSpan) {
    return false;
  }

  if (tokens.opcodeSpan && cursorChar === tokens.opcodeSpan.end) {
    const spec = getInstructionSpec(tokens.opcode);
    return Boolean(spec && spec.operandMode !== 'none');
  }

  if (tokens.labelSpan && !tokens.opcodeSpan && cursorChar === tokens.labelSpan.end) {
    return true;
  }

  return false;
}
