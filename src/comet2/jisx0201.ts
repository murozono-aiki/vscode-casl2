/**
 * IPA 基本情報技術者試験 CASL2 仕様 1.3「文字の符号表」（JIS X 0201 ラテン文字・片仮名用 8 ビット符号）
 */

export function encodeJisX0201Char(ch: string): number {
  const code = ch.charCodeAt(0);
  // ラテン図形文字 (0x20〜0x7E)
  if (code >= 0x20 && code <= 0x7e) {
    return code;
  }
  // 半角カタカナ (U+FF61〜U+FF9F -> 0xA1〜0xDF)
  if (code >= 0xff61 && code <= 0xff9f) {
    return 0xa1 + (code - 0xff61);
  }
  // 円記号 U+00A5 -> 0x5C, オーバーライン U+203E -> 0x7E
  if (code === 0x00a5) {
    return 0x5c;
  }
  if (code === 0x203e) {
    return 0x7e;
  }
  return 0x3f; // '?'
}

export function encodeJisX0201String(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    bytes.push(encodeJisX0201Char(ch));
  }
  return bytes;
}

export function decodeJisX0201Byte(byte: number, nonPrintableFallback = ''): string {
  const b = byte & 0xff;
  if (b >= 0x20 && b <= 0x7e) {
    return String.fromCharCode(b);
  }
  if (b >= 0xa1 && b <= 0xdf) {
    return String.fromCharCode(0xff61 + (b - 0xa1));
  }
  return nonPrintableFallback;
}

export function decodeJisX0201Words(words: readonly number[]): string {
  let out = '';
  for (const w of words) {
    out += decodeJisX0201Byte(w & 0xff, ' ');
  }
  return out;
}
