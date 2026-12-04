import { OPCODE_INFO_MAP, formatHex4 } from './opcodes';

export interface DisassembledInstruction {
  readonly address: number;
  readonly words: readonly number[];
  readonly text: string;
  readonly length: number;
}

/**
 * 指定番地の COMET2 機械語を逆アセンブルする。
 */
export function disassembleInstruction(
  memory: Uint16Array,
  address: number
): DisassembledInstruction {
  const addr = address & 0xffff;
  const word1 = memory[addr];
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

  const word2 = memory[(addr + 1) & 0xffff];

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
      text: `${meta.mnemonic.padEnd(8, ' ')}GR${rOrR1}, #${formatHex4(word2)}${indexSuffix}`,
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
    text: `${meta.mnemonic.padEnd(8, ' ')}#${formatHex4(word2)}${indexSuffix}`,
    length: 2,
  };
}

/**
 * 指定番地から wordCount 語分を逆アセンブルした行リストを返す（FCO di / disasm 準拠）。
 */
export function disassembleRange(
  memory: Uint16Array,
  startAddress: number,
  wordCount = 32
): string[] {
  const lines: string[] = [];
  let addr = startAddress & 0xffff;
  let consumed = 0;

  while (consumed < wordCount) {
    const inst = disassembleInstruction(memory, addr);
    const wordHex = inst.words.map((w) => formatHex4(w)).join(' ').padEnd(9, ' ');
    lines.push(`${formatHex4(addr)}: ${wordHex}  ${inst.text}`);
    addr = (addr + inst.length) & 0xffff;
    consumed += inst.length;
  }

  return lines;
}
