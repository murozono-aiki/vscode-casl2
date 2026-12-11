import { OPCODE_INFO_MAP, formatHex4 } from './opcodes';
import { SymWord, concreteWord, formatSymWordHex } from './symbolic';

export interface DisassembledInstruction {
  readonly address: number;
  readonly words: readonly number[];
  readonly wordHexTexts?: readonly string[];
  readonly text: string;
  readonly length: number;
}

/**
 * 指定番地の COMET2 機械語を逆アセンブルする。
 */
export function disassembleInstruction(
  memory: Uint16Array,
  address: number,
  peekWord?: (address: number) => SymWord
): DisassembledInstruction {
  const addr = address & 0xffff;
  const w1 = peekWord ? peekWord(addr) : concreteWord(memory[addr]);
  if (w1.concrete === null) {
    const hex = formatSymWordHex(w1);
    return {
      address: addr,
      words: [0],
      wordHexTexts: [hex],
      text: `DC      #${hex}`,
      length: 1,
    };
  }
  const word1 = w1.concrete;
  const opByte = (word1 >> 8) & 0xff;
  const rOrR1 = (word1 >> 4) & 0x0f;
  const xOrR2 = word1 & 0x0f;
  const meta = OPCODE_INFO_MAP.get(opByte);

  if (!meta) {
    return {
      address: addr,
      words: [word1],
      text: `DC      #${formatHex4(word1)}`,
      length: 1,
    };
  }

  if (meta.form === 'none') {
    if (rOrR1 !== 0 || xOrR2 !== 0) {
      return {
        address: addr,
        words: [word1],
        text: `DC      #${formatHex4(word1)}`,
        length: 1,
      };
    }
    return {
      address: addr,
      words: [word1],
      text: meta.mnemonic,
      length: 1,
    };
  }

  if (meta.form === 'r') {
    if (rOrR1 > 7 || xOrR2 !== 0) {
      return {
        address: addr,
        words: [word1],
        text: `DC      #${formatHex4(word1)}`,
        length: 1,
      };
    }
    return {
      address: addr,
      words: [word1],
      text: `${meta.mnemonic.padEnd(8, ' ')}GR${rOrR1}`,
      length: 1,
    };
  }

  if (meta.form === 'r1_r2') {
    if (rOrR1 > 7 || xOrR2 > 7) {
      return {
        address: addr,
        words: [word1],
        text: `DC      #${formatHex4(word1)}`,
        length: 1,
      };
    }
    return {
      address: addr,
      words: [word1],
      text: `${meta.mnemonic.padEnd(8, ' ')}GR${rOrR1}, GR${xOrR2}`,
      length: 1,
    };
  }

  const nextAddr = (addr + 1) & 0xffff;
  const w2 = peekWord ? peekWord(nextAddr) : concreteWord(memory[nextAddr]);
  const word2 = w2.concrete ?? 0;
  const word2Hex = formatSymWordHex(w2);

  if (meta.form === 'r_adr_x') {
    if (rOrR1 > 7 || xOrR2 > 7) {
      return {
        address: addr,
        words: [word1],
        text: `DC      #${formatHex4(word1)}`,
        length: 1,
      };
    }
    const indexSuffix = xOrR2 >= 1 ? `, GR${xOrR2}` : '';
    return {
      address: addr,
      words: [word1, word2],
      wordHexTexts: [formatHex4(word1), word2Hex],
      text: `${meta.mnemonic.padEnd(8, ' ')}GR${rOrR1}, #${word2Hex}${indexSuffix}`,
      length: 2,
    };
  }

  // adr_x
  if (rOrR1 !== 0 || xOrR2 > 7) {
    return {
      address: addr,
      words: [word1],
      text: `DC      #${formatHex4(word1)}`,
      length: 1,
    };
  }
  const indexSuffix = xOrR2 >= 1 ? `, GR${xOrR2}` : '';
  return {
    address: addr,
    words: [word1, word2],
    wordHexTexts: [formatHex4(word1), word2Hex],
    text: `${meta.mnemonic.padEnd(8, ' ')}#${word2Hex}${indexSuffix}`,
    length: 2,
  };
}

/**
 * 指定番地から wordCount 語分を逆アセンブルした行リストを返す（di / disasm コマンド用）。
 */
export function disassembleRange(
  memory: Uint16Array,
  startAddress: number,
  wordCount = 32,
  peekWord?: (address: number) => SymWord
): string[] {
  const lines: string[] = [];
  let addr = startAddress & 0xffff;
  let consumed = 0;

  while (consumed < wordCount) {
    const inst = disassembleInstruction(memory, addr, peekWord);
    const wordHex = (inst.wordHexTexts ?? inst.words.map((w) => formatHex4(w)))
      .join(' ')
      .padEnd(9, ' ');
    lines.push(`${formatHex4(addr)}: ${wordHex}  ${inst.text}`);
    addr = (addr + inst.length) & 0xffff;
    consumed += inst.length;
  }

  return lines;
}
