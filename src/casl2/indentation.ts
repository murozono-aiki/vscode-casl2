/**
 * CASL2 ドキュメントが開かれた直後にタブインデント主体かどうかを判定する。
 * 空行・注釈のみの行、および文字定数 ('...') や行末注釈 (;) 内の文字は判定から除外する。
 */
export function isTabIndentedCasl2Document(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let leadingTabLines = 0;
  let leadingSpaceLines = 0;
  let codeTabLines = 0;
  let codeMultiSpaceLines = 0;

  for (const line of lines) {
    if (!line.trim() || /^\s*;/.test(line)) {
      continue;
    }

    if (line.startsWith('\t')) {
      leadingTabLines += 1;
    } else if (/^ {2,}/.test(line)) {
      leadingSpaceLines += 1;
    }

    let inString = false;
    let codePart = '';
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inString) {
        if (ch === "'") {
          if (line[i + 1] === "'") {
            i += 1;
          } else {
            inString = false;
          }
        }
        continue;
      }
      if (ch === "'") {
        inString = true;
        continue;
      }
      if (ch === ';') {
        break;
      }
      codePart += ch;
    }

    if (codePart.includes('\t')) {
      codeTabLines += 1;
    } else if (codePart.includes('  ')) {
      codeMultiSpaceLines += 1;
    }
  }

  if (leadingTabLines > 0 || leadingSpaceLines > 0) {
    return leadingTabLines > leadingSpaceLines;
  }

  return codeTabLines > 0 && codeTabLines >= codeMultiSpaceLines;
}
