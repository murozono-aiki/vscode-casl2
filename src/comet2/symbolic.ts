import { decodeJisX0201Byte } from './jisx0201';
import { formatHex4 } from './opcodes';

export const BDD_FALSE = 0;
export const BDD_TRUE = 1;
export const BDD_UNKNOWN = -1;
export const DEFAULT_MAX_BDD_NODES = 32768;
export const OS_RETURN_HEX = '====';

/**
 * 16ビットワードのシンボリック表現。
 * 全ビットが定数（0/1）に確定している場合は concrete に数値（0..65535）を保持し、
 * 未確定ビットを含む場合は bits（長さ16、LSB=0 .. MSB=15）に BDD ノードID または BDD_UNKNOWN(-1) を保持する。
 * OS 復帰用の特別な不定値と全 16 ビット一致する場合は isOsReturn が true になる。
 */
export interface SymWord {
  readonly concrete: number | null;
  readonly bits: readonly number[] | null;
  readonly isOsReturn?: boolean;
}

export interface SymFlagRegister {
  readonly of: number;
  readonly sf: number;
  readonly zf: number;
}

export const ALL_UNKNOWN_WORD: SymWord = {
  concrete: null,
  bits: Array.from({ length: 16 }, () => BDD_UNKNOWN),
};

export function toSigned16(u16: number): number {
  const v = u16 & 0xffff;
  return (v & 0x8000) !== 0 ? v - 0x10000 : v;
}

export function concreteWord(u16: number): SymWord {
  return { concrete: u16 & 0xffff, bits: null };
}

export function fromBits(bits: readonly number[]): SymWord {
  let concrete = 0;
  let allConcrete = true;
  for (let i = 0; i < 16; i += 1) {
    const b = bits[i] ?? BDD_UNKNOWN;
    if (b === BDD_TRUE) {
      concrete |= 1 << i;
    } else if (b !== BDD_FALSE) {
      allConcrete = false;
      break;
    }
  }
  if (allConcrete) {
    return { concrete: concrete & 0xffff, bits: null };
  }
  return { concrete: null, bits: bits.slice(0, 16) };
}

export function getBit(word: SymWord, bitIndex: number): number {
  if (word.concrete !== null) {
    return ((word.concrete >> bitIndex) & 1) === 1 ? BDD_TRUE : BDD_FALSE;
  }
  return word.bits?.[bitIndex] ?? BDD_UNKNOWN;
}

export function getKnownMaskAndValue(word: SymWord): {
  readonly knownMask: number;
  readonly knownValue: number;
} {
  if (word.concrete !== null) {
    return { knownMask: 0xffff, knownValue: word.concrete & 0xffff };
  }
  let knownMask = 0;
  let knownValue = 0;
  for (let i = 0; i < 16; i += 1) {
    const b = getBit(word, i);
    if (b === BDD_FALSE) {
      knownMask |= 1 << i;
    } else if (b === BDD_TRUE) {
      knownMask |= 1 << i;
      knownValue |= 1 << i;
    }
  }
  return { knownMask: knownMask & 0xffff, knownValue: knownValue & 0xffff };
}

/**
 * 16進4桁表記を返す。4ビット単位のニブルがすべて確定していれば 0〜F、1ビットでも不定なら '-' を出力する。
 */
export function formatSymWordHex(word: SymWord): string {
  if (word.concrete !== null) {
    return formatHex4(word.concrete);
  }
  if (word.isOsReturn) {
    return OS_RETURN_HEX;
  }
  let out = '';
  for (let nibble = 3; nibble >= 0; nibble -= 1) {
    const base = nibble * 4;
    let val = 0;
    let determined = true;
    for (let k = 0; k < 4; k += 1) {
      const b = getBit(word, base + k);
      if (b === BDD_TRUE) {
        val |= 1 << k;
      } else if (b !== BDD_FALSE) {
        determined = false;
        break;
      }
    }
    out += determined ? val.toString(16).toUpperCase() : '-';
  }
  return out;
}

export function formatSymWordSigned(word: SymWord): string {
  if (word.concrete !== null) {
    return String(toSigned16(word.concrete));
  }
  if (word.isOsReturn) {
    return OS_RETURN_HEX;
  }
  return '----';
}

export function formatSymFlagBit(bit: number): '0' | '1' | '-' {
  if (bit === BDD_FALSE) {
    return '0';
  }
  if (bit === BDD_TRUE) {
    return '1';
  }
  return '-';
}

export function formatSymAsciiByte(word: SymWord): string {
  if (word.concrete !== null) {
    return decodeJisX0201Byte(word.concrete & 0xff, '.');
  }
  if (word.isOsReturn) {
    return '=';
  }
  let lowByte = 0;
  for (let i = 0; i < 8; i += 1) {
    const b = getBit(word, i);
    if (b === BDD_TRUE) {
      lowByte |= 1 << i;
    } else if (b !== BDD_FALSE) {
      return '-';
    }
  }
  return decodeJisX0201Byte(lowByte, '.');
}

export function symWordCacheKey(word: SymWord): string | null {
  if (word.concrete !== null) {
    return `c:${word.concrete}`;
  }
  const bits = word.bits;
  if (!bits) {
    return null;
  }
  for (let i = 0; i < 16; i += 1) {
    if (bits[i] === BDD_UNKNOWN) {
      return null;
    }
  }
  return `b:${bits.join(',')}`;
}

/**
 * 簡約順序付き二分決定図 (ROBDD) による正準ブール式マネージャ。
 * ノード数上限超過時は BDD_UNKNOWN (-1) へフォールバックし、3値論理（Known Bits）として安全に継続する。
 */
export class BddManager {
  private readonly nodeVar: number[] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  private readonly nodeLow: number[] = [BDD_FALSE, BDD_TRUE];
  private readonly nodeHigh: number[] = [BDD_FALSE, BDD_TRUE];
  private readonly uniqueTable = new Map<number | string, number>();
  private readonly applyCache = new Map<number | string, number>();
  private readonly notCache = new Map<number, number>();
  private nextVarId = 0;
  private readonly maxNodes: number;
  private osReturnBits: readonly number[] | null = null;

  constructor(maxNodes = DEFAULT_MAX_BDD_NODES) {
    this.maxNodes = Math.max(4, Math.trunc(maxNodes));
  }

  public get nodeCount(): number {
    return this.nodeVar.length;
  }

  private isOsReturnBits(bits: readonly number[]): boolean {
    const target = this.osReturnBits;
    if (!target || bits.length < 16) {
      return false;
    }
    for (let i = 0; i < 16; i += 1) {
      const osBit = target[i];
      if (osBit === BDD_UNKNOWN || bits[i] !== osBit) {
        return false;
      }
    }
    return true;
  }

  private makeWord(bits: readonly number[]): SymWord {
    const w = fromBits(bits);
    if (w.concrete === null && w.bits !== null && this.isOsReturnBits(w.bits)) {
      return { concrete: null, bits: w.bits, isOsReturn: true };
    }
    return w;
  }

  public freshOsReturnWord(): SymWord {
    const bits: number[] = new Array<number>(16);
    for (let i = 0; i < 16; i += 1) {
      bits[i] = this.freshBit();
    }
    this.osReturnBits = bits;
    return this.makeWord(bits);
  }

  public freshBit(): number {
    if (this.nodeVar.length >= this.maxNodes || this.nextVarId >= 2_000_000) {
      return BDD_UNKNOWN;
    }
    const varId = this.nextVarId;
    this.nextVarId += 1;
    return this.mk(varId, BDD_FALSE, BDD_TRUE);
  }

  public freshWord(): SymWord {
    const bits: number[] = new Array<number>(16);
    for (let i = 0; i < 16; i += 1) {
      bits[i] = this.freshBit();
    }
    return this.makeWord(bits);
  }

  public freshFlags(): SymFlagRegister {
    return {
      of: this.freshBit(),
      sf: this.freshBit(),
      zf: this.freshBit(),
    };
  }

  private mk(varId: number, low: number, high: number): number {
    if (low === BDD_UNKNOWN || high === BDD_UNKNOWN) {
      return BDD_UNKNOWN;
    }
    if (low === high) {
      return low;
    }
    const key: number | string =
      this.maxNodes <= 65536
        ? varId * 4294967296 + low * 65536 + high
        : `${varId}:${low}:${high}`;
    const existing = this.uniqueTable.get(key);
    if (existing !== undefined) {
      return existing;
    }
    if (this.nodeVar.length >= this.maxNodes) {
      return BDD_UNKNOWN;
    }
    const id = this.nodeVar.length;
    this.nodeVar.push(varId);
    this.nodeLow.push(low);
    this.nodeHigh.push(high);
    this.uniqueTable.set(key, id);
    return id;
  }

  public not(a: number): number {
    if (a === BDD_FALSE) {
      return BDD_TRUE;
    }
    if (a === BDD_TRUE) {
      return BDD_FALSE;
    }
    if (a === BDD_UNKNOWN) {
      return BDD_UNKNOWN;
    }
    const cached = this.notCache.get(a);
    if (cached !== undefined) {
      return cached;
    }
    const res = this.mk(
      this.nodeVar[a],
      this.not(this.nodeLow[a]),
      this.not(this.nodeHigh[a])
    );
    if (res !== BDD_UNKNOWN) {
      this.notCache.set(a, res);
    }
    return res;
  }

  private apply(op: 0 | 1 | 2, a: number, b: number): number {
    if (op === 0) {
      // AND
      if (a === BDD_FALSE || b === BDD_FALSE) {
        return BDD_FALSE;
      }
      if (a === BDD_TRUE) {
        return b;
      }
      if (b === BDD_TRUE) {
        return a;
      }
      if (a === BDD_UNKNOWN || b === BDD_UNKNOWN) {
        return BDD_UNKNOWN;
      }
      if (a === b) {
        return a;
      }
    } else if (op === 1) {
      // OR
      if (a === BDD_TRUE || b === BDD_TRUE) {
        return BDD_TRUE;
      }
      if (a === BDD_FALSE) {
        return b;
      }
      if (b === BDD_FALSE) {
        return a;
      }
      if (a === BDD_UNKNOWN || b === BDD_UNKNOWN) {
        return BDD_UNKNOWN;
      }
      if (a === b) {
        return a;
      }
    } else {
      // XOR
      if (a === BDD_UNKNOWN || b === BDD_UNKNOWN) {
        return BDD_UNKNOWN;
      }
      if (a === BDD_FALSE) {
        return b;
      }
      if (b === BDD_FALSE) {
        return a;
      }
      if (a === BDD_TRUE) {
        return this.not(b);
      }
      if (b === BDD_TRUE) {
        return this.not(a);
      }
      if (a === b) {
        return BDD_FALSE;
      }
    }

    let left = a;
    let right = b;
    if (left > right) {
      left = b;
      right = a;
    }

    const cacheKey: number | string =
      this.maxNodes <= 32768
        ? op * 1073741824 + left * 32768 + right
        : `${op}:${left}:${right}`;
    const cached = this.applyCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const va = this.nodeVar[left];
    const vb = this.nodeVar[right];
    const topVar = va < vb ? va : vb;
    const aLo = va === topVar ? this.nodeLow[left] : left;
    const aHi = va === topVar ? this.nodeHigh[left] : left;
    const bLo = vb === topVar ? this.nodeLow[right] : right;
    const bHi = vb === topVar ? this.nodeHigh[right] : right;

    const lo = this.apply(op, aLo, bLo);
    const hi = this.apply(op, aHi, bHi);
    const res = this.mk(topVar, lo, hi);
    if (res !== BDD_UNKNOWN) {
      this.applyCache.set(cacheKey, res);
    }
    return res;
  }

  public and(a: number, b: number): number {
    return this.apply(0, a, b);
  }

  public or(a: number, b: number): number {
    return this.apply(1, a, b);
  }

  public xor(a: number, b: number): number {
    return this.apply(2, a, b);
  }

  public zeroFlag(word: SymWord): number {
    if (word.concrete !== null) {
      return word.concrete === 0 ? BDD_TRUE : BDD_FALSE;
    }
    let anyOne = BDD_FALSE;
    for (let i = 0; i < 16; i += 1) {
      const bit = getBit(word, i);
      if (bit === BDD_TRUE) {
        return BDD_FALSE;
      }
      anyOne = this.or(anyOne, bit);
    }
    return this.not(anyOne);
  }

  public signFlag(word: SymWord): number {
    return getBit(word, 15);
  }

  public wordAnd(a: SymWord, b: SymWord): SymWord {
    if (a.concrete !== null && b.concrete !== null) {
      return concreteWord(a.concrete & b.concrete);
    }
    const bits: number[] = new Array<number>(16);
    for (let i = 0; i < 16; i += 1) {
      bits[i] = this.and(getBit(a, i), getBit(b, i));
    }
    return this.makeWord(bits);
  }

  public wordOr(a: SymWord, b: SymWord): SymWord {
    if (a.concrete !== null && b.concrete !== null) {
      return concreteWord(a.concrete | b.concrete);
    }
    const bits: number[] = new Array<number>(16);
    for (let i = 0; i < 16; i += 1) {
      bits[i] = this.or(getBit(a, i), getBit(b, i));
    }
    return this.makeWord(bits);
  }

  public wordXor(a: SymWord, b: SymWord): SymWord {
    if (a.concrete !== null && b.concrete !== null) {
      return concreteWord(a.concrete ^ b.concrete);
    }
    const bits: number[] = new Array<number>(16);
    for (let i = 0; i < 16; i += 1) {
      bits[i] = this.xor(getBit(a, i), getBit(b, i));
    }
    return this.makeWord(bits);
  }

  public wordAddWrap(a: SymWord, b: SymWord): SymWord {
    if (a.concrete !== null && b.concrete !== null) {
      return concreteWord(a.concrete + b.concrete);
    }
    const bits: number[] = new Array<number>(16);
    let carry = BDD_FALSE;
    for (let i = 0; i < 16; i += 1) {
      const ai = getBit(a, i);
      const bi = getBit(b, i);
      const axb = this.xor(ai, bi);
      bits[i] = this.xor(axb, carry);
      if (i < 15) {
        carry = this.or(this.and(ai, bi), this.and(carry, axb));
      }
    }
    return this.makeWord(bits);
  }

  public wordAdd(
    a: SymWord,
    b: SymWord,
    mode: 'adda' | 'addl'
  ): { readonly result: SymWord; readonly flags: SymFlagRegister } {
    if (a.concrete !== null && b.concrete !== null) {
      const raw =
        mode === 'adda'
          ? toSigned16(a.concrete) + toSigned16(b.concrete)
          : a.concrete + b.concrete;
      const res16 = raw & 0xffff;
      const of =
        mode === 'adda'
          ? raw < -32768 || raw > 32767
            ? BDD_TRUE
            : BDD_FALSE
          : raw > 65535
            ? BDD_TRUE
            : BDD_FALSE;
      return {
        result: concreteWord(res16),
        flags: {
          of,
          sf: (res16 & 0x8000) !== 0 ? BDD_TRUE : BDD_FALSE,
          zf: res16 === 0 ? BDD_TRUE : BDD_FALSE,
        },
      };
    }

    const bits: number[] = new Array<number>(16);
    let carry = BDD_FALSE;
    let carryInto15 = BDD_FALSE;
    for (let i = 0; i < 16; i += 1) {
      if (i === 15) {
        carryInto15 = carry;
      }
      const ai = getBit(a, i);
      const bi = getBit(b, i);
      const axb = this.xor(ai, bi);
      bits[i] = this.xor(axb, carry);
      carry = this.or(this.and(ai, bi), this.and(carry, axb));
    }

    const result = this.makeWord(bits);
    const of = mode === 'adda' ? this.xor(carryInto15, carry) : carry;
    return {
      result,
      flags: {
        of,
        sf: this.signFlag(result),
        zf: this.zeroFlag(result),
      },
    };
  }

  public wordSub(
    a: SymWord,
    b: SymWord,
    mode: 'suba' | 'subl'
  ): { readonly result: SymWord; readonly flags: SymFlagRegister } {
    if (a.concrete !== null && b.concrete !== null) {
      const raw =
        mode === 'suba'
          ? toSigned16(a.concrete) - toSigned16(b.concrete)
          : a.concrete - b.concrete;
      const res16 = raw & 0xffff;
      const of =
        mode === 'suba'
          ? raw < -32768 || raw > 32767
            ? BDD_TRUE
            : BDD_FALSE
          : raw < 0
            ? BDD_TRUE
            : BDD_FALSE;
      return {
        result: concreteWord(res16),
        flags: {
          of,
          sf: (res16 & 0x8000) !== 0 ? BDD_TRUE : BDD_FALSE,
          zf: res16 === 0 ? BDD_TRUE : BDD_FALSE,
        },
      };
    }

    const bits: number[] = new Array<number>(16);
    let carry = BDD_TRUE; // a + ~b + 1
    let carryInto15 = BDD_FALSE;
    for (let i = 0; i < 16; i += 1) {
      if (i === 15) {
        carryInto15 = carry;
      }
      const ai = getBit(a, i);
      const bi = this.not(getBit(b, i));
      const axb = this.xor(ai, bi);
      bits[i] = this.xor(axb, carry);
      carry = this.or(this.and(ai, bi), this.and(carry, axb));
    }

    const result = this.makeWord(bits);
    const of = mode === 'suba' ? this.xor(carryInto15, carry) : this.not(carry);
    return {
      result,
      flags: {
        of,
        sf: this.signFlag(result),
        zf: this.zeroFlag(result),
      },
    };
  }

  public wordCompare(
    a: SymWord,
    b: SymWord,
    mode: 'cpa' | 'cpl'
  ): SymFlagRegister {
    if (a.concrete !== null && b.concrete !== null) {
      const diff =
        mode === 'cpa'
          ? toSigned16(a.concrete) - toSigned16(b.concrete)
          : a.concrete - b.concrete;
      return {
        of: BDD_FALSE,
        sf: diff < 0 ? BDD_TRUE : BDD_FALSE,
        zf: diff === 0 ? BDD_TRUE : BDD_FALSE,
      };
    }

    let eq = BDD_TRUE;
    let lt15 = BDD_FALSE;
    for (let i = 0; i < 15; i += 1) {
      const ai = getBit(a, i);
      const bi = getBit(b, i);
      const bitEq = this.not(this.xor(ai, bi));
      const aLtB = this.and(this.not(ai), bi);
      eq = this.and(eq, bitEq);
      lt15 = this.or(aLtB, this.and(bitEq, lt15));
    }

    const a15 = getBit(a, 15);
    const b15 = getBit(b, 15);
    const signEq = this.not(this.xor(a15, b15));
    const zf = this.and(eq, signEq);
    const sf =
      mode === 'cpl'
        ? this.or(this.and(this.not(a15), b15), this.and(signEq, lt15))
        : this.or(this.and(a15, this.not(b15)), this.and(signEq, lt15));

    return { of: BDD_FALSE, sf, zf };
  }

  public wordShift(
    op: 'SLA' | 'SRA' | 'SLL' | 'SRL',
    val: SymWord,
    shiftCount: SymWord
  ): { readonly result: SymWord; readonly flags: SymFlagRegister } {
    if (shiftCount.concrete === null) {
      if (val.concrete === 0) {
        return {
          result: concreteWord(0),
          flags: { of: BDD_FALSE, sf: BDD_FALSE, zf: BDD_TRUE },
        };
      }
      const bits: number[] = new Array<number>(16).fill(BDD_UNKNOWN);
      if (op === 'SLA' || op === 'SRA') {
        bits[15] = getBit(val, 15);
      }
      const result = this.makeWord(bits);
      return {
        result,
        flags: {
          of: BDD_UNKNOWN,
          sf: this.signFlag(result),
          zf: this.zeroFlag(result),
        },
      };
    }

    const count = shiftCount.concrete;
    if (count === 0) {
      return {
        result: val,
        flags: {
          of: BDD_FALSE,
          sf: this.signFlag(val),
          zf: this.zeroFlag(val),
        },
      };
    }

    const steps = Math.min(count, 17);
    const bits: number[] = Array.from({ length: 16 }, (_, i) => getBit(val, i));
    const signBit = bits[15];
    let lastOut = BDD_FALSE;

    for (let s = 0; s < steps; s += 1) {
      if (op === 'SLA') {
        lastOut = bits[14];
        for (let i = 14; i >= 1; i -= 1) {
          bits[i] = bits[i - 1];
        }
        bits[0] = BDD_FALSE;
        bits[15] = signBit;
      } else if (op === 'SRA') {
        lastOut = bits[0];
        for (let i = 0; i <= 13; i += 1) {
          bits[i] = bits[i + 1];
        }
        bits[14] = signBit;
        bits[15] = signBit;
      } else if (op === 'SLL') {
        lastOut = bits[15];
        for (let i = 15; i >= 1; i -= 1) {
          bits[i] = bits[i - 1];
        }
        bits[0] = BDD_FALSE;
      } else {
        // SRL
        lastOut = bits[0];
        for (let i = 0; i <= 14; i += 1) {
          bits[i] = bits[i + 1];
        }
        bits[15] = BDD_FALSE;
      }
    }

    const result = this.makeWord(bits);
    return {
      result,
      flags: {
        of: lastOut,
        sf: this.signFlag(result),
        zf: this.zeroFlag(result),
      },
    };
  }
}
