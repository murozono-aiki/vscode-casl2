import { UninitializedFill } from '../casl2/types';
import { disassembleInstruction } from './disassembler';
import { decodeJisX0201Byte, encodeJisX0201String } from './jisx0201';
import { COMET2_OPCODES, formatHex4 } from './opcodes';
import {
  ALL_UNKNOWN_WORD,
  BDD_FALSE,
  BDD_TRUE,
  BddManager,
  OS_RETURN_HEX,
  SymFlagRegister,
  SymWord,
  concreteWord,
  formatSymAsciiByte,
  formatSymFlagBit,
  formatSymWordHex,
  formatSymWordSigned,
  getKnownMaskAndValue,
  symWordCacheKey,
  toSigned16,
} from './symbolic';
import {
  AssembledProgram,
  BreakpointInfo,
  Comet2IO,
  CpuState,
  FlagRegister,
  VmOptions,
  VmStopReason,
} from './types';

export const DEFAULT_STACK_BASE = 0xff00;
export const DEFAULT_MAX_STEPS = 100_000;
export const DEFAULT_UNINITIALIZED_FILL: UninitializedFill = 'undefined';

class SimplePrng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x6d2b79f5;
  }

  nextUint16(): number {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state & 0xffff;
  }
}

/**
 * IPA 基本情報技術者試験 COMET II 仮想マシン
 */
export class Comet2VM {
  public readonly memory = new Uint16Array(65536);
  private readonly memoryInitialized = new Uint8Array(65536);
  private readonly symMemory = new Map<number, SymWord>();
  private readonly symReadCache = new Map<string, SymWord>();

  private readonly rawGr = new Uint16Array(8);
  private readonly symGr: SymWord[] = Array.from({ length: 8 }, () => concreteWord(0));
  public readonly gr: Uint16Array;

  public sp = DEFAULT_STACK_BASE;
  public pr = 0;
  private symFr: SymFlagRegister = { of: BDD_FALSE, sf: BDD_FALSE, zf: BDD_TRUE };
  public stepCount = 0;
  public status: VmStopReason = 'halted';
  public lastStopDetail = '';

  private bdd = new BddManager();
  private osReturnWord: SymWord = ALL_UNKNOWN_WORD;
  private prIsOsReturn = false;
  private uninitializedFill: UninitializedFill = DEFAULT_UNINITIALIZED_FILL;
  private maxSteps = DEFAULT_MAX_STEPS;
  private stackBase = DEFAULT_STACK_BASE;
  private prng: SimplePrng | null = null;
  private readonly breakpoints = new Map<number, number>();
  private nextBreakpointId = 1;

  constructor(program?: AssembledProgram, options?: VmOptions) {
    this.gr = new Proxy(this.rawGr, {
      get: (target, prop) => {
        const val = Reflect.get(target, prop, target);
        return typeof val === 'function' ? val.bind(target) : val;
      },
      set: (target, prop, value) => {
        if (typeof prop === 'string' && /^[0-7]$/.test(prop)) {
          const idx = Number.parseInt(prop, 10);
          const u16 = Number(value) & 0xffff;
          target[idx] = u16;
          this.symGr[idx] = concreteWord(u16);
          return true;
        }
        return Reflect.set(target, prop, value, target);
      },
    });

    if (program) {
      this.load(program, options);
    } else {
      this.resetStateOnly(options);
    }
  }

  public get fr(): FlagRegister {
    return {
      of: this.symFr.of === BDD_TRUE ? 1 : 0,
      sf: this.symFr.sf === BDD_TRUE ? 1 : 0,
      zf: this.symFr.zf === BDD_TRUE ? 1 : 0,
    };
  }

  public set fr(value: FlagRegister) {
    this.symFr = {
      of: value.of ? BDD_TRUE : BDD_FALSE,
      sf: value.sf ? BDD_TRUE : BDD_FALSE,
      zf: value.zf ? BDD_TRUE : BDD_FALSE,
    };
  }

  private nextRandomUint16(): number {
    if (this.prng) {
      return this.prng.nextUint16();
    }
    return Math.floor(Math.random() * 65536) & 0xffff;
  }

  private nextFillWord(): number {
    if (this.uninitializedFill === 'zero') {
      return 0x0000;
    }
    if (this.uninitializedFill === 'ones') {
      return 0xffff;
    }
    if (this.uninitializedFill === 'randomNonZero') {
      let val = 0;
      while (val === 0) {
        val = this.nextRandomUint16();
      }
      return val;
    }
    return this.nextRandomUint16();
  }

  private nextFillFlags(): FlagRegister {
    if (this.uninitializedFill === 'zero') {
      return { of: 0, sf: 0, zf: 0 };
    }
    if (this.uninitializedFill === 'ones') {
      return { of: 1, sf: 1, zf: 1 };
    }
    const bits = this.nextRandomUint16();
    if (this.uninitializedFill === 'randomNonZero') {
      return {
        of: 1,
        sf: (bits & 0x02) !== 0 ? 1 : 0,
        zf: (bits & 0x01) !== 0 ? 1 : 0,
      };
    }
    return {
      of: (bits & 0x04) !== 0 ? 1 : 0,
      sf: (bits & 0x02) !== 0 ? 1 : 0,
      zf: (bits & 0x01) !== 0 ? 1 : 0,
    };
  }

  private nextFillSymWord(): SymWord {
    if (this.uninitializedFill === 'undefined') {
      return this.bdd.freshWord();
    }
    return concreteWord(this.nextFillWord());
  }

  private nextFillSymFlags(): SymFlagRegister {
    if (this.uninitializedFill === 'undefined') {
      return this.bdd.freshFlags();
    }
    const f = this.nextFillFlags();
    return {
      of: f.of ? BDD_TRUE : BDD_FALSE,
      sf: f.sf ? BDD_TRUE : BDD_FALSE,
      zf: f.zf ? BDD_TRUE : BDD_FALSE,
    };
  }

  private resetStateOnly(options?: VmOptions): void {
    this.uninitializedFill = options?.uninitializedFill ?? DEFAULT_UNINITIALIZED_FILL;
    this.maxSteps = Math.max(1, options?.maxSteps ?? DEFAULT_MAX_STEPS);
    this.stackBase = (options?.stackBase ?? DEFAULT_STACK_BASE) & 0xffff;
    this.prng = options?.randomSeed !== undefined ? new SimplePrng(options.randomSeed) : null;

    this.bdd = new BddManager();
    this.osReturnWord = this.bdd.freshOsReturnWord();
    this.prIsOsReturn = false;
    this.symMemory.clear();
    this.symReadCache.clear();
    this.lastStopDetail = '';

    if (this.uninitializedFill === 'undefined') {
      this.memory.fill(0);
      this.memoryInitialized.fill(0);
      for (let r = 0; r < 8; r += 1) {
        this.setGrWord(r, this.bdd.freshWord());
      }
      this.symFr = this.bdd.freshFlags();
    } else {
      for (let i = 0; i < this.memory.length; i += 1) {
        this.memory[i] = this.nextFillWord();
      }
      this.memoryInitialized.fill(1);
      for (let r = 0; r < 8; r += 1) {
        this.setGrWord(r, concreteWord(this.nextFillWord()));
      }
      const f = this.nextFillFlags();
      this.symFr = {
        of: f.of ? BDD_TRUE : BDD_FALSE,
        sf: f.sf ? BDD_TRUE : BDD_FALSE,
        zf: f.zf ? BDD_TRUE : BDD_FALSE,
      };
    }

    this.sp = this.stackBase;
    this.writeMemoryWord(this.stackBase, this.osReturnWord);
    this.pr = 0;
    this.stepCount = 0;
    this.status = 'running';
  }

  /**
   * アセンブル済みプログラムを主記憶へロードし、CPU 状態を初期化する。
   * DS 領域や未使用メモリ／汎用レジスタは uninitializedFill 設定に従って初期化される。
   */
  public load(program: AssembledProgram, options?: VmOptions): void {
    this.resetStateOnly(options);
    for (let i = 0; i < program.words.length; i += 1) {
      if (program.initializedMask[i] === 1) {
        const addr = (program.loadAddress + i) & 0xffff;
        this.writeMemoryWord(addr, concreteWord(program.words[i]));
      }
    }
    this.pr = program.entryAddress & 0xffff;
    this.prIsOsReturn = false;
    this.status = 'running';
  }

  public getOsReturnWord(): SymWord {
    return this.osReturnWord;
  }

  public getPrWord(): SymWord {
    return this.prIsOsReturn ? this.osReturnWord : concreteWord(this.pr);
  }

  public getGrWord(r: number): SymWord {
    return this.symGr[r & 7];
  }

  public setGrWord(r: number, word: SymWord): void {
    const idx = r & 7;
    this.symGr[idx] = word;
    this.rawGr[idx] = word.concrete !== null ? word.concrete : getKnownMaskAndValue(word).knownValue;
  }

  public getSymFlags(): SymFlagRegister {
    return { ...this.symFr };
  }

  public setSymFlags(flags: SymFlagRegister): void {
    this.symFr = { ...flags };
  }

  /**
   * 副作用なしでメモリ内容を取得する（表示・逆アセンブル・変数インスペクタ用）。
   */
  public peekMemoryWord(address: number): SymWord {
    const addr = address & 0xffff;
    if (this.memoryInitialized[addr] === 1) {
      return concreteWord(this.memory[addr]);
    }
    const existing = this.symMemory.get(addr);
    if (existing) {
      return existing;
    }
    return ALL_UNKNOWN_WORD;
  }

  /**
   * メモリを読み込む。'undefined' モードで未参照番地の場合は初回アクセス時に記号ビット列を遅延割当する。
   */
  public readMemoryWord(address: number): SymWord {
    const addr = address & 0xffff;
    if (this.memoryInitialized[addr] === 1) {
      return concreteWord(this.memory[addr]);
    }
    const existing = this.symMemory.get(addr);
    if (existing) {
      return existing;
    }
    if (this.uninitializedFill === 'undefined') {
      const w = this.bdd.freshWord();
      this.symMemory.set(addr, w);
      this.memory[addr] = getKnownMaskAndValue(w).knownValue;
      return w;
    }
    return concreteWord(this.memory[addr]);
  }

  public writeMemoryWord(address: number, word: SymWord): void {
    const addr = address & 0xffff;
    this.symReadCache.clear();
    if (word.concrete !== null) {
      this.memory[addr] = word.concrete;
      this.memoryInitialized[addr] = 1;
      this.symMemory.delete(addr);
    } else {
      this.memory[addr] = getKnownMaskAndValue(word).knownValue;
      this.memoryInitialized[addr] = 0;
      this.symMemory.set(addr, word);
    }
  }

  public getState(): CpuState {
    return {
      gr: Array.from(this.rawGr),
      sp: this.sp,
      pr: this.pr,
      fr: this.fr,
    };
  }

  public addBreakpoint(address: number): BreakpointInfo {
    const addr = address & 0xffff;
    for (const [id, existing] of this.breakpoints.entries()) {
      if (existing === addr) {
        return { id, address: addr };
      }
    }
    const id = this.nextBreakpointId;
    this.nextBreakpointId += 1;
    this.breakpoints.set(id, addr);
    return { id, address: addr };
  }

  public removeBreakpoint(id: number): boolean {
    return this.breakpoints.delete(id);
  }

  public clearBreakpoints(): void {
    this.breakpoints.clear();
  }

  public listBreakpoints(): BreakpointInfo[] {
    return Array.from(this.breakpoints.entries()).map(([id, address]) => ({ id, address }));
  }

  public hasBreakpointAt(address: number): boolean {
    const addr = address & 0xffff;
    for (const bp of this.breakpoints.values()) {
      if (bp === addr) {
        return true;
      }
    }
    return false;
  }

  public writeMemory(address: number, value: number): void {
    this.writeMemoryWord(address, concreteWord(value));
  }

  public setPR(address: number): void {
    this.pr = address & 0xffff;
    this.prIsOsReturn = false;
    if (this.status !== 'halted') {
      this.status = 'running';
      this.lastStopDetail = '';
    }
  }

  private haltToOs(): 'halted' {
    this.prIsOsReturn = true;
    this.status = 'halted';
    return 'halted';
  }

  public resume(): void {
    if (this.status !== 'halted') {
      this.status = 'running';
      this.lastStopDetail = '';
    }
  }

  private setZeroOverflowFlags(word: SymWord): SymWord {
    this.symFr = {
      of: BDD_FALSE,
      sf: this.bdd.signFlag(word),
      zf: this.bdd.zeroFlag(word),
    };
    return word;
  }

  private readMemoryAtEa(ea: SymWord, prevPr: number, mnemonic: string, io: Comet2IO): SymWord {
    if (ea.concrete !== null) {
      return this.readMemoryWord(ea.concrete);
    }
    io.writeWarning?.(
      `[警告] #${formatHex4(prevPr)} の ${mnemonic} 命令で実効アドレスが不定 (#${formatSymWordHex(ea)}) のため、読込値を不定として続行します。`
    );
    const key = symWordCacheKey(ea);
    if (key !== null) {
      const cached = this.symReadCache.get(key);
      if (cached) {
        return cached;
      }
    }
    const w = this.bdd.freshWord();
    if (key !== null) {
      this.symReadCache.set(key, w);
    }
    return w;
  }

  private writeMemoryAtEa(
    ea: SymWord,
    value: SymWord,
    prevPr: number,
    mnemonic: string,
    io: Comet2IO
  ): void {
    if (ea.concrete !== null) {
      this.writeMemoryWord(ea.concrete, value);
      return;
    }
    this.symReadCache.clear();
    io.writeWarning?.(
      `[警告] #${formatHex4(prevPr)} の ${mnemonic} 命令で実効アドレスが不定 (#${formatSymWordHex(ea)}) のため、メモリ書込をスキップして続行します。`
    );
  }

  private async handleConditionalJump(
    mnemonic: 'JMI' | 'JNZ' | 'JZE' | 'JPL' | 'JOV',
    condBit: number,
    flagDesc: string,
    ea: SymWord,
    prevPr: number,
    io: Comet2IO
  ): Promise<VmStopReason> {
    let shouldJump: boolean;
    if (condBit === BDD_TRUE) {
      shouldJump = true;
    } else if (condBit === BDD_FALSE) {
      shouldJump = false;
    } else {
      io.writeWarning?.(
        `[警告] #${formatHex4(prevPr)} の ${mnemonic} 命令は参照フラグが不定です (${flagDesc})。分岐先: #${formatSymWordHex(ea)}`
      );
      if (io.resolveUndefinedBranch) {
        const choice = await io.resolveUndefinedBranch({
          mnemonic,
          instructionAddress: prevPr,
          targetAddress: ea,
          flagDescription: flagDesc,
        });
        if (choice === 'stop') {
          this.pr = prevPr;
          this.stepCount -= 1;
          this.status = 'undefinedBranchStopped';
          this.lastStopDetail = `#${formatHex4(prevPr)} の ${mnemonic} 命令（不定フラグ: ${flagDesc}）でユーザーにより停止されました。`;
          return 'undefinedBranchStopped';
        }
        shouldJump = choice === 'jump';
      } else {
        this.pr = prevPr;
        this.stepCount -= 1;
        this.status = 'undefinedBranchStopped';
        this.lastStopDetail = `#${formatHex4(prevPr)} の ${mnemonic} 命令で参照フラグが不定 (${flagDesc}) のため停止しました。`;
        return 'undefinedBranchStopped';
      }
    }

    if (shouldJump) {
      if (ea.isOsReturn) {
        return this.haltToOs();
      }
      if (ea.concrete === null) {
        this.pr = prevPr;
        this.stepCount -= 1;
        this.status = 'undefinedJump';
        this.lastStopDetail = `#${formatHex4(prevPr)} の ${mnemonic} 命令で分岐先アドレスが不定 (#${formatSymWordHex(ea)}) のため停止しました。`;
        io.writeWarning?.(`[警告] ${this.lastStopDetail}`);
        return 'undefinedJump';
      }
      this.pr = ea.concrete;
    }

    return 'running';
  }

  /**
   * 1 命令フェッチ・実行する。
   */
  public async step(io: Comet2IO): Promise<VmStopReason> {
    if (this.status === 'halted') {
      return 'halted';
    }

    const prevPr = this.pr;
    const word1Sym = this.readMemoryWord(this.pr);
    this.pr = (this.pr + 1) & 0xffff;

    if (word1Sym.concrete === null) {
      this.pr = prevPr;
      this.status = 'undefinedInstruction';
      this.lastStopDetail = `命令語が不定 (#${formatSymWordHex(word1Sym)}) のため停止しました (PR=#${formatHex4(prevPr)})。`;
      io.writeWarning?.(`[警告] ${this.lastStopDetail}`);
      return 'undefinedInstruction';
    }

    const word1 = word1Sym.concrete;
    const op = (word1 >> 8) & 0xff;
    const r = (word1 >> 4) & 0x0f;
    const x = word1 & 0x0f;

    const getEffectiveAddressWord = (): SymWord => {
      const adrWord = this.readMemoryWord(this.pr);
      this.pr = (this.pr + 1) & 0xffff;
      return x >= 1 && x <= 7 ? this.bdd.wordAddWrap(adrWord, this.symGr[x]) : adrWord;
    };

    this.stepCount += 1;
    this.lastStopDetail = '';

    switch (op) {
      case COMET2_OPCODES.NOP:
        break;

      case COMET2_OPCODES.LD_R:
        this.setGrWord(r, this.setZeroOverflowFlags(this.symGr[x]));
        break;
      case COMET2_OPCODES.LD_M: {
        const ea = getEffectiveAddressWord();
        const val = this.readMemoryAtEa(ea, prevPr, 'LD', io);
        this.setGrWord(r, this.setZeroOverflowFlags(val));
        break;
      }
      case COMET2_OPCODES.ST: {
        const ea = getEffectiveAddressWord();
        this.writeMemoryAtEa(ea, this.symGr[r], prevPr, 'ST', io);
        break;
      }
      case COMET2_OPCODES.LAD: {
        const ea = getEffectiveAddressWord();
        this.setGrWord(r, ea);
        break;
      }

      case COMET2_OPCODES.ADDA_R: {
        const res = this.bdd.wordAdd(this.symGr[r], this.symGr[x], 'adda');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.ADDA_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'ADDA', io);
        const res = this.bdd.wordAdd(this.symGr[r], memVal, 'adda');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.SUBA_R: {
        const res = this.bdd.wordSub(this.symGr[r], this.symGr[x], 'suba');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.SUBA_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'SUBA', io);
        const res = this.bdd.wordSub(this.symGr[r], memVal, 'suba');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.ADDL_R: {
        const res = this.bdd.wordAdd(this.symGr[r], this.symGr[x], 'addl');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.ADDL_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'ADDL', io);
        const res = this.bdd.wordAdd(this.symGr[r], memVal, 'addl');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.SUBL_R: {
        const res = this.bdd.wordSub(this.symGr[r], this.symGr[x], 'subl');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }
      case COMET2_OPCODES.SUBL_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'SUBL', io);
        const res = this.bdd.wordSub(this.symGr[r], memVal, 'subl');
        this.setGrWord(r, res.result);
        this.symFr = res.flags;
        break;
      }

      case COMET2_OPCODES.AND_R:
        this.setGrWord(r, this.setZeroOverflowFlags(this.bdd.wordAnd(this.symGr[r], this.symGr[x])));
        break;
      case COMET2_OPCODES.AND_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'AND', io);
        this.setGrWord(r, this.setZeroOverflowFlags(this.bdd.wordAnd(this.symGr[r], memVal)));
        break;
      }
      case COMET2_OPCODES.OR_R:
        this.setGrWord(r, this.setZeroOverflowFlags(this.bdd.wordOr(this.symGr[r], this.symGr[x])));
        break;
      case COMET2_OPCODES.OR_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'OR', io);
        this.setGrWord(r, this.setZeroOverflowFlags(this.bdd.wordOr(this.symGr[r], memVal)));
        break;
      }
      case COMET2_OPCODES.XOR_R:
        this.setGrWord(r, this.setZeroOverflowFlags(this.bdd.wordXor(this.symGr[r], this.symGr[x])));
        break;
      case COMET2_OPCODES.XOR_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'XOR', io);
        this.setGrWord(r, this.setZeroOverflowFlags(this.bdd.wordXor(this.symGr[r], memVal)));
        break;
      }

      case COMET2_OPCODES.CPA_R:
        this.symFr = this.bdd.wordCompare(this.symGr[r], this.symGr[x], 'cpa');
        break;
      case COMET2_OPCODES.CPA_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'CPA', io);
        this.symFr = this.bdd.wordCompare(this.symGr[r], memVal, 'cpa');
        break;
      }
      case COMET2_OPCODES.CPL_R:
        this.symFr = this.bdd.wordCompare(this.symGr[r], this.symGr[x], 'cpl');
        break;
      case COMET2_OPCODES.CPL_M: {
        const ea = getEffectiveAddressWord();
        const memVal = this.readMemoryAtEa(ea, prevPr, 'CPL', io);
        this.symFr = this.bdd.wordCompare(this.symGr[r], memVal, 'cpl');
        break;
      }

      case COMET2_OPCODES.SLA:
      case COMET2_OPCODES.SRA:
      case COMET2_OPCODES.SLL:
      case COMET2_OPCODES.SRL: {
        const ea = getEffectiveAddressWord();
        const shiftName =
          op === COMET2_OPCODES.SLA
            ? 'SLA'
            : op === COMET2_OPCODES.SRA
              ? 'SRA'
              : op === COMET2_OPCODES.SLL
                ? 'SLL'
                : 'SRL';
        if (ea.concrete === null) {
          io.writeWarning?.(
            `[警告] #${formatHex4(prevPr)} の ${shiftName} 命令でシフト量 (#${formatSymWordHex(ea)}) が不定のため、シフト後のビットを不定として続行します。`
          );
        }
        const shifted = this.bdd.wordShift(shiftName, this.symGr[r], ea);
        this.setGrWord(r, shifted.result);
        this.symFr = shifted.flags;
        break;
      }

      case COMET2_OPCODES.JMI: {
        const ea = getEffectiveAddressWord();
        const reason = await this.handleConditionalJump(
          'JMI',
          this.symFr.sf,
          `SF=${formatSymFlagBit(this.symFr.sf)}`,
          ea,
          prevPr,
          io
        );
        if (reason !== 'running') {
          return reason;
        }
        break;
      }
      case COMET2_OPCODES.JNZ: {
        const ea = getEffectiveAddressWord();
        const reason = await this.handleConditionalJump(
          'JNZ',
          this.bdd.not(this.symFr.zf),
          `ZF=${formatSymFlagBit(this.symFr.zf)}`,
          ea,
          prevPr,
          io
        );
        if (reason !== 'running') {
          return reason;
        }
        break;
      }
      case COMET2_OPCODES.JZE: {
        const ea = getEffectiveAddressWord();
        const reason = await this.handleConditionalJump(
          'JZE',
          this.symFr.zf,
          `ZF=${formatSymFlagBit(this.symFr.zf)}`,
          ea,
          prevPr,
          io
        );
        if (reason !== 'running') {
          return reason;
        }
        break;
      }
      case COMET2_OPCODES.JUMP: {
        const ea = getEffectiveAddressWord();
        if (ea.isOsReturn) {
          return this.haltToOs();
        }
        if (ea.concrete === null) {
          this.pr = prevPr;
          this.stepCount -= 1;
          this.status = 'undefinedJump';
          this.lastStopDetail = `#${formatHex4(prevPr)} の JUMP 命令で分岐先アドレスが不定 (#${formatSymWordHex(ea)}) のため停止しました。`;
          io.writeWarning?.(`[警告] ${this.lastStopDetail}`);
          return 'undefinedJump';
        }
        this.pr = ea.concrete;
        break;
      }
      case COMET2_OPCODES.JPL: {
        const ea = getEffectiveAddressWord();
        const cond = this.bdd.and(this.bdd.not(this.symFr.sf), this.bdd.not(this.symFr.zf));
        const reason = await this.handleConditionalJump(
          'JPL',
          cond,
          `SF=${formatSymFlagBit(this.symFr.sf)}, ZF=${formatSymFlagBit(this.symFr.zf)}`,
          ea,
          prevPr,
          io
        );
        if (reason !== 'running') {
          return reason;
        }
        break;
      }
      case COMET2_OPCODES.JOV: {
        const ea = getEffectiveAddressWord();
        const reason = await this.handleConditionalJump(
          'JOV',
          this.symFr.of,
          `OF=${formatSymFlagBit(this.symFr.of)}`,
          ea,
          prevPr,
          io
        );
        if (reason !== 'running') {
          return reason;
        }
        break;
      }

      case COMET2_OPCODES.PUSH: {
        const ea = getEffectiveAddressWord();
        this.sp = (this.sp - 1) & 0xffff;
        this.writeMemoryWord(this.sp, ea);
        break;
      }
      case COMET2_OPCODES.POP: {
        this.setGrWord(r, this.readMemoryWord(this.sp));
        this.sp = (this.sp + 1) & 0xffff;
        break;
      }
      case COMET2_OPCODES.CALL: {
        const ea = getEffectiveAddressWord();
        if (ea.isOsReturn) {
          this.sp = (this.sp - 1) & 0xffff;
          this.writeMemoryWord(this.sp, concreteWord(this.pr));
          return this.haltToOs();
        }
        if (ea.concrete === null) {
          this.pr = prevPr;
          this.stepCount -= 1;
          this.status = 'undefinedJump';
          this.lastStopDetail = `#${formatHex4(prevPr)} の CALL 命令で呼出先アドレスが不定 (#${formatSymWordHex(ea)}) のため停止しました。`;
          io.writeWarning?.(`[警告] ${this.lastStopDetail}`);
          return 'undefinedJump';
        }
        this.sp = (this.sp - 1) & 0xffff;
        this.writeMemoryWord(this.sp, concreteWord(this.pr));
        this.pr = ea.concrete;
        break;
      }
      case COMET2_OPCODES.RET: {
        const retWord = this.readMemoryWord(this.sp);
        if (retWord.isOsReturn) {
          this.sp = (this.sp + 1) & 0xffff;
          return this.haltToOs();
        }
        if (retWord.concrete === null) {
          this.pr = prevPr;
          this.stepCount -= 1;
          this.status = 'undefinedJump';
          this.lastStopDetail = `#${formatHex4(prevPr)} の RET 命令で戻り先アドレスが不定 (#${formatSymWordHex(retWord)}) のため停止しました。`;
          io.writeWarning?.(`[警告] ${this.lastStopDetail}`);
          return 'undefinedJump';
        }
        const retAddr = retWord.concrete;
        this.sp = (this.sp + 1) & 0xffff;
        this.pr = retAddr;
        break;
      }
      case COMET2_OPCODES.SVC: {
        const ea = getEffectiveAddressWord();
        if (ea.concrete === 1) {
          // IN: GR1=入力領域先頭, GR2=文字数格納領域
          const bufWord = this.symGr[1];
          const lenWord = this.symGr[2];
          if (bufWord.concrete === null || lenWord.concrete === null) {
            io.writeWarning?.(
              `[警告] #${formatHex4(prevPr)} の IN 命令で領域アドレス (GR1/GR2) が不定のため入力処理をスキップしました。`
            );
            this.symFr = this.nextFillSymFlags();
            break;
          }
          const input = await io.readLine();
          const bufAddr = bufWord.concrete;
          const lenAddr = lenWord.concrete;
          if (input === null) {
            this.writeMemoryWord(lenAddr, concreteWord(0xffff)); // EOF (-1)
          } else {
            const bytes = encodeJisX0201String(input).slice(0, 256);
            for (let k = 0; k < bytes.length; k += 1) {
              this.writeMemoryWord((bufAddr + k) & 0xffff, concreteWord(bytes[k]));
            }
            this.writeMemoryWord(lenAddr, concreteWord(bytes.length));
          }
          this.symFr = this.nextFillSymFlags();
        } else if (ea.concrete === 2) {
          // OUT: GR1=出力領域先頭, GR2=文字数格納領域
          const bufWord = this.symGr[1];
          const lenWord = this.symGr[2];
          if (bufWord.concrete === null || lenWord.concrete === null) {
            io.writeWarning?.(
              `[警告] #${formatHex4(prevPr)} の OUT 命令で領域アドレス (GR1/GR2) が不定のため出力処理をスキップしました。`
            );
            this.symFr = this.nextFillSymFlags();
            break;
          }
          const bufAddr = bufWord.concrete;
          const lenAddr = lenWord.concrete;
          const lenValWord = this.readMemoryWord(lenAddr);
          if (lenValWord.concrete === null) {
            io.writeWarning?.(
              `[警告] #${formatHex4(prevPr)} の OUT 命令で出力文字数 (#${formatHex4(lenAddr)}) が不定のため出力処理をスキップしました。`
            );
            this.symFr = this.nextFillSymFlags();
            break;
          }
          const rawLen = toSigned16(lenValWord.concrete);
          const len = Math.max(0, Math.min(rawLen, 256));
          let outText = '';
          let hasUndefinedChar = false;
          for (let k = 0; k < len; k += 1) {
            const w = this.readMemoryWord((bufAddr + k) & 0xffff);
            const { knownMask, knownValue } = getKnownMaskAndValue(w);
            if ((knownMask & 0xff) === 0xff) {
              outText += decodeJisX0201Byte(knownValue & 0xff, ' ');
            } else {
              outText += '-';
              hasUndefinedChar = true;
            }
          }
          if (hasUndefinedChar) {
            io.writeWarning?.(
              `[警告] #${formatHex4(prevPr)} の OUT 命令の出力領域に不定値が含まれています（'-' で表示）。`
            );
          }
          io.writeLine(outText);
          this.symFr = this.nextFillSymFlags();
        } else {
          if (ea.concrete === null) {
            io.writeWarning?.(
              `[警告] #${formatHex4(prevPr)} の SVC 命令で呼出番号 (#${formatSymWordHex(ea)}) が不定です。`
            );
          }
          for (let g = 0; g < 8; g += 1) {
            this.setGrWord(g, this.nextFillSymWord());
          }
          this.symFr = this.nextFillSymFlags();
        }
        break;
      }

      default:
        this.status = 'illegalInstruction';
        return 'illegalInstruction';
    }

    this.status = 'running';
    return 'running';
  }

  /**
   * プログラム終了・ブレークポイント到達・最大ステップ数超過・中断のいずれかまで連続実行する。
   */
  public async run(io: Comet2IO, shouldAbort?: () => boolean): Promise<VmStopReason> {
    if (this.status === 'halted') {
      return 'halted';
    }
    this.status = 'running';
    let executedThisRun = 0;

    while (this.status === 'running') {
      if (shouldAbort?.()) {
        this.status = 'interrupted';
        return 'interrupted';
      }
      if (executedThisRun > 0 && this.hasBreakpointAt(this.pr)) {
        this.status = 'breakpoint';
        return 'breakpoint';
      }
      if (this.stepCount >= this.maxSteps) {
        this.status = 'maxSteps';
        return 'maxSteps';
      }

      const reason = await this.step(io);
      executedThisRun += 1;
      if (reason !== 'running') {
        return reason;
      }

      if (executedThisRun % 1000 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    return this.status;
  }

  /**
   * 対話型シミュレータ向けのレジスタ表示文字列を生成する。
   */
  public formatRegisters(): string[] {
    const prLine = this.prIsOsReturn
      ? `PR  #${OS_RETURN_HEX} [ ${'(OS)'.padEnd(20, ' ')} ]`
      : `PR  #${formatHex4(this.pr)} [ ${disassembleInstruction(this.memory, this.pr, (a) => this.peekMemoryWord(a)).text.padEnd(20, ' ')} ]`;
    const frBits = `${formatSymFlagBit(this.symFr.of)}${formatSymFlagBit(this.symFr.sf)}${formatSymFlagBit(this.symFr.zf)}`;
    const frConcrete =
      (this.symFr.of === BDD_FALSE || this.symFr.of === BDD_TRUE) &&
      (this.symFr.sf === BDD_FALSE || this.symFr.sf === BDD_TRUE) &&
      (this.symFr.zf === BDD_FALSE || this.symFr.zf === BDD_TRUE);
    const frVal = frConcrete
      ? String((this.symFr.of << 2) | (this.symFr.sf << 1) | this.symFr.zf).padStart(5, ' ')
      : ' ----';

    const fmtReg = (name: string, word: SymWord): string => {
      const signed = formatSymWordSigned(word).padStart(6, ' ');
      return `${name} #${formatSymWordHex(word)}(${signed})`;
    };

    const lines: string[] = [
      prLine,
      `SP  #${formatHex4(this.sp)}(${String(toSigned16(this.sp)).padStart(6, ' ')})  FR  ${frBits}  (${frVal}) <OSZ>`,
      `${fmtReg('GR0', this.symGr[0])}  ${fmtReg('GR1', this.symGr[1])}  ${fmtReg('GR2', this.symGr[2])}  ${fmtReg('GR3', this.symGr[3])}`,
      `${fmtReg('GR4', this.symGr[4])}  ${fmtReg('GR5', this.symGr[5])}  ${fmtReg('GR6', this.symGr[6])}  ${fmtReg('GR7', this.symGr[7])}`,
    ];
    return lines;
  }

  /**
   * `du` / `st` コマンド向けのメモリダンプ文字列を生成する（1行8語）。
   */
  public formatMemoryDump(startAddress: number, wordCount = 40): string[] {
    const lines: string[] = [];
    const base = startAddress & 0xffff;
    const cols = 8;

    for (let offset = 0; offset < wordCount; offset += cols) {
      const rowAddr = (base + offset) & 0xffff;
      const hexParts: string[] = [];
      let asciiPart = '';

      for (let c = 0; c < cols && offset + c < wordCount; c += 1) {
        const w = this.peekMemoryWord((rowAddr + c) & 0xffff);
        hexParts.push(formatSymWordHex(w));
        asciiPart += formatSymAsciiByte(w);
      }

      lines.push(`${formatHex4(rowAddr)}: ${hexParts.join(' ').padEnd(39, ' ')}  ${asciiPart}`);
    }

    return lines;
  }
}
