import { UninitializedFill } from '../casl2/types';
import { disassembleInstruction } from './disassembler';
import { decodeJisX0201Byte, decodeJisX0201Words, encodeJisX0201String } from './jisx0201';
import { COMET2_OPCODES, formatHex4 } from './opcodes';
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
export const OS_HALT_ADDRESS = 0xffff;
export const DEFAULT_MAX_STEPS = 100_000;

function toSigned16(u16: number): number {
  const v = u16 & 0xffff;
  return (v & 0x8000) !== 0 ? v - 0x10000 : v;
}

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
  public readonly gr = new Uint16Array(8);
  public sp = DEFAULT_STACK_BASE;
  public pr = 0;
  public fr: FlagRegister = { of: 0, sf: 0, zf: 1 };
  public stepCount = 0;
  public status: VmStopReason = 'halted';

  private uninitializedFill: UninitializedFill = 'zero';
  private maxSteps = DEFAULT_MAX_STEPS;
  private stackBase = DEFAULT_STACK_BASE;
  private prng: SimplePrng | null = null;
  private readonly breakpoints = new Map<number, number>();
  private nextBreakpointId = 1;

  constructor(program?: AssembledProgram, options?: VmOptions) {
    if (program) {
      this.load(program, options);
    } else {
      this.resetStateOnly(options);
    }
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

  private resetStateOnly(options?: VmOptions): void {
    this.uninitializedFill = options?.uninitializedFill ?? 'zero';
    this.maxSteps = Math.max(1, options?.maxSteps ?? DEFAULT_MAX_STEPS);
    this.stackBase = (options?.stackBase ?? DEFAULT_STACK_BASE) & 0xffff;
    this.prng = options?.randomSeed !== undefined ? new SimplePrng(options.randomSeed) : null;

    for (let i = 0; i < this.memory.length; i += 1) {
      this.memory[i] = this.nextFillWord();
    }
    for (let r = 0; r < 8; r += 1) {
      this.gr[r] = this.nextFillWord();
    }
    this.fr = this.nextFillFlags();
    this.sp = this.stackBase;
    this.memory[this.stackBase] = OS_HALT_ADDRESS;
    this.pr = 0;
    this.stepCount = 0;
    this.status = 'running';
  }

  /**
   * アセンブル済みプログラムを主記憶へロードし、CPU 状態を初期化する。
   * DS 領域や未使用メモリ／汎用レジスタは uninitializedFill 設定に従って埋められる。
   */
  public load(program: AssembledProgram, options?: VmOptions): void {
    this.resetStateOnly(options);
    for (let i = 0; i < program.words.length; i += 1) {
      if (program.initializedMask[i] === 1) {
        const addr = (program.loadAddress + i) & 0xffff;
        this.memory[addr] = program.words[i];
      }
    }
    this.pr = program.entryAddress & 0xffff;
    this.status = 'running';
  }

  public getState(): CpuState {
    return {
      gr: Array.from(this.gr),
      sp: this.sp,
      pr: this.pr,
      fr: { ...this.fr },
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
    this.memory[address & 0xffff] = value & 0xffff;
  }

  public setPR(address: number): void {
    this.pr = address & 0xffff;
    if (this.status === 'halted' || this.status === 'maxSteps' || this.status === 'illegalInstruction') {
      this.status = 'running';
    }
  }

  private setArithmeticFlags(signedResult: number): number {
    const res16 = signedResult & 0xffff;
    this.fr = {
      of: signedResult < -32768 || signedResult > 32767 ? 1 : 0,
      sf: (res16 & 0x8000) !== 0 ? 1 : 0,
      zf: res16 === 0 ? 1 : 0,
    };
    return res16;
  }

  private setLogicalFlags(unsignedResult: number): number {
    const res16 = unsignedResult & 0xffff;
    this.fr = {
      of: unsignedResult < 0 || unsignedResult > 65535 ? 1 : 0,
      sf: (res16 & 0x8000) !== 0 ? 1 : 0,
      zf: res16 === 0 ? 1 : 0,
    };
    return res16;
  }

  private setZeroOverflowFlags(res16: number): number {
    const masked = res16 & 0xffff;
    this.fr = {
      of: 0,
      sf: (masked & 0x8000) !== 0 ? 1 : 0,
      zf: masked === 0 ? 1 : 0,
    };
    return masked;
  }

  private executeShift(
    op: number,
    r: number,
    shiftCount: number
  ): void {
    let val = this.gr[r];
    if (shiftCount === 0) {
      this.fr = {
        of: 0,
        sf: (val & 0x8000) !== 0 ? 1 : 0,
        zf: val === 0 ? 1 : 0,
      };
      return;
    }

    const steps = Math.min(shiftCount, 17);
    const signBit = val & 0x8000;
    let lastOut: 0 | 1 = 0;

    for (let i = 0; i < steps; i += 1) {
      if (op === COMET2_OPCODES.SLA) {
        lastOut = (val & 0x4000) !== 0 ? 1 : 0;
        val = signBit | ((val << 1) & 0x7ffe);
      } else if (op === COMET2_OPCODES.SRA) {
        lastOut = (val & 0x0001) !== 0 ? 1 : 0;
        val = signBit | ((val >> 1) & 0x3fff) | (signBit !== 0 ? 0x4000 : 0);
      } else if (op === COMET2_OPCODES.SLL) {
        lastOut = (val & 0x8000) !== 0 ? 1 : 0;
        val = (val << 1) & 0xffff;
      } else {
        // SRL
        lastOut = (val & 0x0001) !== 0 ? 1 : 0;
        val = (val >> 1) & 0x7fff;
      }
    }

    this.gr[r] = val;
    this.fr = {
      of: lastOut,
      sf: (val & 0x8000) !== 0 ? 1 : 0,
      zf: val === 0 ? 1 : 0,
    };
  }

  /**
   * 1 命令フェッチ・実行する。
   */
  public async step(io: Comet2IO): Promise<VmStopReason> {
    if (this.status === 'halted') {
      return 'halted';
    }

    const fetchWord = (): number => {
      const w = this.memory[this.pr];
      this.pr = (this.pr + 1) & 0xffff;
      return w;
    };

    const word1 = fetchWord();
    const op = (word1 >> 8) & 0xff;
    const r = (word1 >> 4) & 0x0f;
    const x = word1 & 0x0f;

    const getEffectiveAddress = (): number => {
      const adr = fetchWord();
      return x >= 1 && x <= 7 ? (adr + this.gr[x]) & 0xffff : adr;
    };

    this.stepCount += 1;

    switch (op) {
      case COMET2_OPCODES.NOP:
        break;

      case COMET2_OPCODES.LD_R:
        this.gr[r] = this.setZeroOverflowFlags(this.gr[x]);
        break;
      case COMET2_OPCODES.LD_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setZeroOverflowFlags(this.memory[ea]);
        break;
      }
      case COMET2_OPCODES.ST: {
        const ea = getEffectiveAddress();
        this.memory[ea] = this.gr[r];
        break;
      }
      case COMET2_OPCODES.LAD: {
        const ea = getEffectiveAddress();
        this.gr[r] = ea;
        break;
      }

      case COMET2_OPCODES.ADDA_R:
        this.gr[r] = this.setArithmeticFlags(toSigned16(this.gr[r]) + toSigned16(this.gr[x]));
        break;
      case COMET2_OPCODES.ADDA_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setArithmeticFlags(
          toSigned16(this.gr[r]) + toSigned16(this.memory[ea])
        );
        break;
      }
      case COMET2_OPCODES.SUBA_R:
        this.gr[r] = this.setArithmeticFlags(toSigned16(this.gr[r]) - toSigned16(this.gr[x]));
        break;
      case COMET2_OPCODES.SUBA_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setArithmeticFlags(
          toSigned16(this.gr[r]) - toSigned16(this.memory[ea])
        );
        break;
      }
      case COMET2_OPCODES.ADDL_R:
        this.gr[r] = this.setLogicalFlags(this.gr[r] + this.gr[x]);
        break;
      case COMET2_OPCODES.ADDL_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setLogicalFlags(this.gr[r] + this.memory[ea]);
        break;
      }
      case COMET2_OPCODES.SUBL_R:
        this.gr[r] = this.setLogicalFlags(this.gr[r] - this.gr[x]);
        break;
      case COMET2_OPCODES.SUBL_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setLogicalFlags(this.gr[r] - this.memory[ea]);
        break;
      }

      case COMET2_OPCODES.AND_R:
        this.gr[r] = this.setZeroOverflowFlags(this.gr[r] & this.gr[x]);
        break;
      case COMET2_OPCODES.AND_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setZeroOverflowFlags(this.gr[r] & this.memory[ea]);
        break;
      }
      case COMET2_OPCODES.OR_R:
        this.gr[r] = this.setZeroOverflowFlags(this.gr[r] | this.gr[x]);
        break;
      case COMET2_OPCODES.OR_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setZeroOverflowFlags(this.gr[r] | this.memory[ea]);
        break;
      }
      case COMET2_OPCODES.XOR_R:
        this.gr[r] = this.setZeroOverflowFlags(this.gr[r] ^ this.gr[x]);
        break;
      case COMET2_OPCODES.XOR_M: {
        const ea = getEffectiveAddress();
        this.gr[r] = this.setZeroOverflowFlags(this.gr[r] ^ this.memory[ea]);
        break;
      }

      case COMET2_OPCODES.CPA_R: {
        const diff = toSigned16(this.gr[r]) - toSigned16(this.gr[x]);
        this.fr = { of: 0, sf: diff < 0 ? 1 : 0, zf: diff === 0 ? 1 : 0 };
        break;
      }
      case COMET2_OPCODES.CPA_M: {
        const ea = getEffectiveAddress();
        const diff = toSigned16(this.gr[r]) - toSigned16(this.memory[ea]);
        this.fr = { of: 0, sf: diff < 0 ? 1 : 0, zf: diff === 0 ? 1 : 0 };
        break;
      }
      case COMET2_OPCODES.CPL_R: {
        const diff = this.gr[r] - this.gr[x];
        this.fr = { of: 0, sf: diff < 0 ? 1 : 0, zf: diff === 0 ? 1 : 0 };
        break;
      }
      case COMET2_OPCODES.CPL_M: {
        const ea = getEffectiveAddress();
        const diff = this.gr[r] - this.memory[ea];
        this.fr = { of: 0, sf: diff < 0 ? 1 : 0, zf: diff === 0 ? 1 : 0 };
        break;
      }

      case COMET2_OPCODES.SLA:
      case COMET2_OPCODES.SRA:
      case COMET2_OPCODES.SLL:
      case COMET2_OPCODES.SRL: {
        const ea = getEffectiveAddress();
        this.executeShift(op, r, ea);
        break;
      }

      case COMET2_OPCODES.JMI: {
        const ea = getEffectiveAddress();
        if (this.fr.sf === 1) {
          this.pr = ea;
        }
        break;
      }
      case COMET2_OPCODES.JNZ: {
        const ea = getEffectiveAddress();
        if (this.fr.zf === 0) {
          this.pr = ea;
        }
        break;
      }
      case COMET2_OPCODES.JZE: {
        const ea = getEffectiveAddress();
        if (this.fr.zf === 1) {
          this.pr = ea;
        }
        break;
      }
      case COMET2_OPCODES.JUMP: {
        const ea = getEffectiveAddress();
        this.pr = ea;
        break;
      }
      case COMET2_OPCODES.JPL: {
        const ea = getEffectiveAddress();
        if (this.fr.sf === 0 && this.fr.zf === 0) {
          this.pr = ea;
        }
        break;
      }
      case COMET2_OPCODES.JOV: {
        const ea = getEffectiveAddress();
        if (this.fr.of === 1) {
          this.pr = ea;
        }
        break;
      }

      case COMET2_OPCODES.PUSH: {
        const ea = getEffectiveAddress();
        this.sp = (this.sp - 1) & 0xffff;
        this.memory[this.sp] = ea;
        break;
      }
      case COMET2_OPCODES.POP: {
        this.gr[r] = this.memory[this.sp];
        this.sp = (this.sp + 1) & 0xffff;
        break;
      }
      case COMET2_OPCODES.CALL: {
        const ea = getEffectiveAddress();
        this.sp = (this.sp - 1) & 0xffff;
        this.memory[this.sp] = this.pr;
        this.pr = ea;
        break;
      }
      case COMET2_OPCODES.RET: {
        const retAddr = this.memory[this.sp];
        this.sp = (this.sp + 1) & 0xffff;
        this.pr = retAddr;
        if (retAddr === OS_HALT_ADDRESS && this.sp === ((this.stackBase + 1) & 0xffff)) {
          this.status = 'halted';
          return 'halted';
        }
        break;
      }
      case COMET2_OPCODES.SVC: {
        const ea = getEffectiveAddress();
        if (ea === 1) {
          // IN: GR1=入力領域先頭, GR2=文字数格納領域
          const input = await io.readLine();
          const bufAddr = this.gr[1];
          const lenAddr = this.gr[2];
          if (input === null) {
            this.memory[lenAddr] = 0xffff; // EOF (-1)
          } else {
            const bytes = encodeJisX0201String(input).slice(0, 256);
            for (let k = 0; k < bytes.length; k += 1) {
              this.memory[(bufAddr + k) & 0xffff] = bytes[k];
            }
            this.memory[lenAddr] = bytes.length;
          }
          this.fr = this.nextFillFlags();
        } else if (ea === 2) {
          // OUT: GR1=出力領域先頭, GR2=文字数格納領域
          const bufAddr = this.gr[1];
          const lenAddr = this.gr[2];
          const rawLen = toSigned16(this.memory[lenAddr]);
          const len = Math.max(0, Math.min(rawLen, 256));
          const words: number[] = [];
          for (let k = 0; k < len; k += 1) {
            words.push(this.memory[(bufAddr + k) & 0xffff]);
          }
          io.writeLine(decodeJisX0201Words(words));
          this.fr = this.nextFillFlags();
        } else {
          for (let g = 0; g < 8; g += 1) {
            this.gr[g] = this.nextFillWord();
          }
          this.fr = this.nextFillFlags();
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
    const dis = disassembleInstruction(this.memory, this.pr);
    const frBits = `${this.fr.of}${this.fr.sf}${this.fr.zf}`;
    const frVal = (this.fr.of << 2) | (this.fr.sf << 1) | this.fr.zf;

    const fmtReg = (name: string, u16: number): string => {
      const signed = String(toSigned16(u16)).padStart(6, ' ');
      return `${name} #${formatHex4(u16)}(${signed})`;
    };

    const lines: string[] = [
      `PR  #${formatHex4(this.pr)} [ ${dis.text.padEnd(20, ' ')} ]`,
      `SP  #${formatHex4(this.sp)}(${String(toSigned16(this.sp)).padStart(6, ' ')})  FR  ${frBits}  (${String(frVal).padStart(5, ' ')}) <OSZ>`,
      `${fmtReg('GR0', this.gr[0])}  ${fmtReg('GR1', this.gr[1])}  ${fmtReg('GR2', this.gr[2])}  ${fmtReg('GR3', this.gr[3])}`,
      `${fmtReg('GR4', this.gr[4])}  ${fmtReg('GR5', this.gr[5])}  ${fmtReg('GR6', this.gr[6])}  ${fmtReg('GR7', this.gr[7])}`,
    ];
    return lines;
  }

  /**
   * `du` / `st` コマンド向けのメモリダンプ文字列を生成する（1行8語）。
   */
  public formatMemoryDump(startAddress: number, wordCount = 128): string[] {
    const lines: string[] = [];
    const base = startAddress & 0xffff;
    const cols = 8;

    for (let offset = 0; offset < wordCount; offset += cols) {
      const rowAddr = (base + offset) & 0xffff;
      const hexParts: string[] = [];
      let asciiPart = '';

      for (let c = 0; c < cols && offset + c < wordCount; c += 1) {
        const val = this.memory[(rowAddr + c) & 0xffff];
        hexParts.push(formatHex4(val));
        asciiPart += decodeJisX0201Byte(val & 0xff, '.');
      }

      lines.push(`${formatHex4(rowAddr)}: ${hexParts.join(' ').padEnd(39, ' ')}  ${asciiPart}`);
    }

    return lines;
  }
}
