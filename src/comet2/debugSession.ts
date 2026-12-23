import { LabelScope, UninitializedFill } from '../casl2/types';
import { assembleCasl2 } from './assembler';
import { disassembleInstruction } from './disassembler';
import { COMET2_OPCODES, formatHex4 } from './opcodes';
import { Comet2Repl } from './repl';
import {
  BDD_FALSE,
  BDD_TRUE,
  SymWord,
  concreteWord,
  formatSymFlagBit,
  formatSymWordHex,
  toSigned16,
} from './symbolic';
import {
  AssembledProgram,
  Comet2IO,
  UndefinedBranchChoice,
  UndefinedBranchContext,
} from './types';
import {
  Comet2VM,
  DEFAULT_MAX_STEPS,
  DEFAULT_UNINITIALIZED_FILL,
} from './vm';

export interface DapBaseMessage {
  readonly seq: number;
}

export interface DapRequest extends DapBaseMessage {
  readonly type: 'request';
  readonly command: string;
  readonly arguments?: Record<string, unknown>;
}

export interface DapResponse extends DapBaseMessage {
  readonly type: 'response';
  readonly request_seq: number;
  readonly success: boolean;
  readonly command: string;
  readonly message?: string;
  readonly body?: Record<string, unknown>;
}

export interface DapEvent extends DapBaseMessage {
  readonly type: 'event';
  readonly event: string;
  readonly body?: Record<string, unknown>;
}

export type DapProtocolMessage = DapRequest | DapResponse | DapEvent;

export interface Casl2LaunchArguments {
  readonly program: string;
  readonly stopOnEntry?: boolean;
  readonly labelScope?: LabelScope;
  readonly uninitializedFill?: UninitializedFill;
  readonly maxSteps?: number;
  readonly dumpLines?: number;
}

export interface Casl2DebugHost {
  readonly readSourceFile: (programPath: string) => Promise<string>;
  readonly requestInput: (prompt: string) => Promise<string | null>;
  readonly sendMessage: (message: DapProtocolMessage) => void;
  readonly resolveUndefinedBranch?: (
    ctx: UndefinedBranchContext
  ) => Promise<UndefinedBranchChoice>;
}

interface CallFrameRecord {
  readonly name: string;
  readonly entryAddress: number;
  readonly callSitePr?: number;
}

interface PendingBreakpointSpec {
  readonly sourcePath: string;
  readonly lines: readonly number[];
}

const THREAD_ID = 1;
const SCOPE_REGISTERS = 1;
const SCOPE_LABELS = 2;
const SCOPE_STACK = 3;

export function normalizePathKey(filePath: string): string {
  let candidate = filePath.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const afterScheme = candidate.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
    const slashIdx = afterScheme.indexOf('/');
    candidate = slashIdx >= 0 ? afterScheme.slice(slashIdx) : afterScheme;
  }
  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    // デコード不能な場合は元の文字列を維持する
  }
  const unified = candidate.replace(/\\/g, '/').replace(/^\/+([A-Za-z]:\/)/, '$1');
  return /^[A-Za-z]:\//.test(unified) ? unified.toLowerCase() : unified;
}

function parseNumericInput(token: string): number | null {
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }
  if (/^#[0-9A-Fa-f]{1,4}$/.test(trimmed)) {
    return Number.parseInt(trimmed.slice(1), 16) & 0xffff;
  }
  if (/^0x[0-9A-Fa-f]{1,4}$/i.test(trimmed)) {
    return Number.parseInt(trimmed.slice(2), 16) & 0xffff;
  }
  if (/^[+-]?[0-9]+$/.test(trimmed)) {
    const val = Number.parseInt(trimmed, 10);
    if (val >= -32768 && val <= 65535) {
      return val & 0xffff;
    }
  }
  return null;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;

    out += BASE64_CHARS[(triplet >> 18) & 0x3f];
    out += BASE64_CHARS[(triplet >> 12) & 0x3f];
    out += hasB1 ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += hasB2 ? BASE64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  if (clean.length === 0) {
    return new Uint8Array(0);
  }
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i] ?? 'A');
    const c1 = BASE64_CHARS.indexOf(clean[i + 1] ?? 'A');
    const ch2 = clean[i + 2] ?? '=';
    const ch3 = clean[i + 3] ?? '=';
    const c2 = ch2 === '=' ? 0 : BASE64_CHARS.indexOf(ch2);
    const c3 = ch3 === '=' ? 0 : BASE64_CHARS.indexOf(ch3);
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;

    out.push((triplet >> 16) & 0xff);
    if (ch2 !== '=') {
      out.push((triplet >> 8) & 0xff);
    }
    if (ch3 !== '=') {
      out.push(triplet & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/**
 * 純粋 TypeScript 製の Debug Adapter Protocol (DAP) デバッグセッション。
 * VS Code API に直接依存せず、Casl2DebugHost 経由で入出力・メッセージ送受信を行う。
 */
export class Casl2DebugSession {
  private seq = 1;
  private linesStartAt1 = true;
  private columnsStartAt1 = true;

  private programPath = '';
  private programName = 'program.cas';
  private program: AssembledProgram | null = null;
  private vm: Comet2VM | null = null;
  private repl: Comet2Repl | null = null;
  private stopOnEntry = true;
  private maxSteps = DEFAULT_MAX_STEPS;

  private readonly pendingBreakpoints = new Map<string, PendingBreakpointSpec>();
  private nextBreakpointId = 1;

  private callFrames: CallFrameRecord[] = [];
  private isRunning = false;
  private pauseRequested = false;
  private terminated = false;

  constructor(private readonly host: Casl2DebugHost) {}

  private sendResponse(
    request: DapRequest,
    success: boolean,
    body?: Record<string, unknown>,
    message?: string
  ): void {
    const resp: DapResponse = {
      seq: this.seq++,
      type: 'response',
      request_seq: request.seq,
      command: request.command,
      success,
      ...(message !== undefined ? { message } : {}),
      ...(body !== undefined ? { body } : {}),
    };
    this.host.sendMessage(resp);
  }

  private sendEvent(event: string, body?: Record<string, unknown>): void {
    const ev: DapEvent = {
      seq: this.seq++,
      type: 'event',
      event,
      ...(body !== undefined ? { body } : {}),
    };
    this.host.sendMessage(ev);
  }

  private sendOutput(category: 'console' | 'stdout' | 'stderr', output: string): void {
    this.sendEvent('output', {
      category,
      output: output.endsWith('\n') ? output : `${output}\n`,
    });
  }

  private toDapLine(zeroBasedLine: number): number {
    return this.linesStartAt1 ? zeroBasedLine + 1 : zeroBasedLine;
  }

  private fromDapLine(dapLine: number): number {
    return this.linesStartAt1 ? Math.max(0, dapLine - 1) : Math.max(0, dapLine);
  }

  private findSymbolNameAt(address: number): string | undefined {
    if (!this.program) {
      return undefined;
    }
    const target = address & 0xffff;
    const exactEntry = this.program.symbols.find((s) => s.address === target && s.isEntry);
    if (exactEntry) {
      return exactEntry.name;
    }
    return this.program.symbols.find((s) => s.address === target)?.name;
  }

  private createIo(): Comet2IO {
    return {
      readLine: async () => {
        if (this.terminated || this.pauseRequested) {
          return null;
        }
        return this.host.requestInput('IN 命令の入力文字列を入力してください:');
      },
      writeLine: (text: string) => {
        this.sendOutput('stdout', text);
      },
      writeWarning: (text: string) => {
        this.sendOutput('stderr', text);
      },
      resolveUndefinedBranch: (ctx) => {
        if (this.terminated || this.pauseRequested) {
          return Promise.resolve('stop');
        }
        if (this.host.resolveUndefinedBranch) {
          return this.host.resolveUndefinedBranch(ctx);
        }
        return Promise.resolve('stop');
      },
    };
  }

  public async handleRequest(request: DapRequest): Promise<void> {
    const args = request.arguments ?? {};

    switch (request.command) {
      case 'initialize': {
        this.linesStartAt1 = args.linesStartAt1 !== false;
        this.columnsStartAt1 = args.columnsStartAt1 !== false;
        this.sendResponse(request, true, {
          supportsConfigurationDoneRequest: true,
          supportsSetVariable: true,
          supportsEvaluateForHovers: true,
          supportsReadMemoryRequest: true,
          supportsWriteMemoryRequest: true,
          supportsTerminateRequest: true,
        });
        return;
      }

      case 'launch': {
        await this.handleLaunch(request, args as unknown as Casl2LaunchArguments);
        return;
      }

      case 'setBreakpoints': {
        this.handleSetBreakpoints(request, args);
        return;
      }

      case 'setExceptionBreakpoints': {
        this.sendResponse(request, true, { breakpoints: [] });
        return;
      }

      case 'configurationDone': {
        this.sendResponse(request, true);
        if (!this.vm || !this.program) {
          return;
        }
        if (this.stopOnEntry) {
          this.sendEvent('stopped', {
            reason: 'entry',
            threadId: THREAD_ID,
            allThreadsStopped: true,
          });
        } else {
          void this.runUntilStop('continue');
        }
        return;
      }

      case 'threads': {
        this.sendResponse(request, true, {
          threads: [{ id: THREAD_ID, name: 'COMET2 CPU' }],
        });
        return;
      }

      case 'stackTrace': {
        this.handleStackTrace(request);
        return;
      }

      case 'scopes': {
        this.handleScopes(request);
        return;
      }

      case 'variables': {
        this.handleVariables(request, args);
        return;
      }

      case 'setVariable': {
        this.handleSetVariable(request, args);
        return;
      }

      case 'continue': {
        this.sendResponse(request, true, { allThreadsContinued: true });
        void this.runUntilStop('continue');
        return;
      }

      case 'next': {
        this.sendResponse(request, true);
        void this.stepOver();
        return;
      }

      case 'stepIn': {
        this.sendResponse(request, true);
        void this.stepInto();
        return;
      }

      case 'stepOut': {
        this.sendResponse(request, true);
        void this.stepOutOf();
        return;
      }

      case 'pause': {
        this.pauseRequested = true;
        this.sendResponse(request, true);
        return;
      }

      case 'evaluate': {
        await this.handleEvaluate(request, args);
        return;
      }

      case 'readMemory': {
        this.handleReadMemory(request, args);
        return;
      }

      case 'writeMemory': {
        this.handleWriteMemory(request, args);
        return;
      }

      case 'terminate': {
        const wasTerminated = this.terminated;
        this.pauseRequested = true;
        this.terminated = true;
        this.sendResponse(request, true);
        if (!wasTerminated) {
          this.sendEvent('terminated');
        }
        return;
      }

      case 'disconnect': {
        this.pauseRequested = true;
        this.terminated = true;
        this.sendResponse(request, true);
        return;
      }

      default:
        this.sendResponse(
          request,
          false,
          undefined,
          `未対応のデバッグコマンドです: ${request.command}`
        );
    }
  }

  private async handleLaunch(request: DapRequest, args: Casl2LaunchArguments): Promise<void> {
    const programPath = typeof args.program === 'string' ? args.program : '';
    if (!programPath) {
      this.sendResponse(request, false, undefined, 'デバッグ対象の program パスが指定されていません。');
      return;
    }

    let source: string;
    try {
      source = await this.host.readSourceFile(programPath);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.sendResponse(request, false, undefined, `ソースファイルの読み込みに失敗しました: ${reason}`);
      return;
    }

    const labelScope: LabelScope = args.labelScope === 'local' ? 'local' : 'global';
    const uninitializedFill: UninitializedFill =
      args.uninitializedFill === 'undefined' ||
      args.uninitializedFill === 'zero' ||
      args.uninitializedFill === 'ones' ||
      args.uninitializedFill === 'random' ||
      args.uninitializedFill === 'randomNonZero'
        ? args.uninitializedFill
        : DEFAULT_UNINITIALIZED_FILL;
    const maxSteps =
      typeof args.maxSteps === 'number' && Number.isInteger(args.maxSteps) && args.maxSteps >= 1
        ? args.maxSteps
        : DEFAULT_MAX_STEPS;

    const assembled = assembleCasl2(source, { labelScope });
    if (assembled.errors.length > 0) {
      for (const err of assembled.errors) {
        this.sendOutput('stderr', `[アセンブルエラー] ${err.message}`);
      }
      this.sendResponse(
        request,
        false,
        undefined,
        `アセンブルエラーが ${assembled.errors.length} 件あります。`
      );
      return;
    }

    this.programPath = programPath;
    const parts = programPath.split(/[\\/]/);
    this.programName = parts[parts.length - 1] || programPath;
    this.program = assembled;
    this.maxSteps = maxSteps;
    this.vm = new Comet2VM(assembled, { uninitializedFill, maxSteps });
    this.repl = new Comet2Repl(this.vm, assembled, { defaultDumpLines: args.dumpLines });
    this.stopOnEntry = args.stopOnEntry !== false;
    this.terminated = false;
    this.pauseRequested = false;

    const entryName = this.findSymbolNameAt(assembled.entryAddress) ?? 'MAIN';
    this.callFrames = [{ name: entryName, entryAddress: assembled.entryAddress }];

    // launch 前に届いたブレークポイントがあれば反映する
    this.reapplyStoredBreakpoints();

    this.sendOutput(
      'console',
      `COMET2 デバッガを起動しました: ${this.programName} (開始番地 #${formatHex4(assembled.entryAddress)})`
    );
    this.sendResponse(request, true);
    this.sendEvent('initialized');
  }

  private reapplyStoredBreakpoints(): void {
    if (!this.vm || !this.program) {
      return;
    }
    this.vm.clearBreakpoints();
    const targetSpec = this.pendingBreakpoints.get(normalizePathKey(this.programPath));
    if (!targetSpec) {
      return;
    }
    for (const dapLine of targetSpec.lines) {
      const resolved = this.resolveExecutableAddressForLine(this.fromDapLine(dapLine));
      if (resolved) {
        this.vm.addBreakpoint(resolved.address);
      }
    }
  }

  private resolveExecutableAddressForLine(
    requestedZeroLine: number
  ): { readonly line: number; readonly address: number } | null {
    if (!this.program) {
      return null;
    }
    const entries = Array.from(this.program.executableLineToAddress.entries()).sort(
      (a, b) => a[0] - b[0]
    );
    for (const [line, address] of entries) {
      if (line >= requestedZeroLine) {
        return { line, address };
      }
    }
    return null;
  }

  private handleSetBreakpoints(request: DapRequest, args: Record<string, unknown>): void {
    const sourceObj = (args.source ?? {}) as Record<string, unknown>;
    const sourcePath = typeof sourceObj.path === 'string' ? sourceObj.path : this.programPath;
    const rawBreakpoints = Array.isArray(args.breakpoints)
      ? (args.breakpoints as Array<Record<string, unknown>>)
      : [];
    const requestedLines = rawBreakpoints
      .map((bp) => (typeof bp.line === 'number' ? bp.line : 1))
      .filter((line) => Number.isInteger(line));

    const pathKey = normalizePathKey(sourcePath);
    this.pendingBreakpoints.set(pathKey, { sourcePath, lines: requestedLines });

    const matchesProgram =
      this.program !== null &&
      this.vm !== null &&
      normalizePathKey(this.programPath) === pathKey;

    if (matchesProgram && this.vm) {
      this.vm.clearBreakpoints();
    }

    const resultBreakpoints = requestedLines.map((dapLine) => {
      const id = this.nextBreakpointId++;
      if (!matchesProgram || !this.vm) {
        return {
          id,
          verified: false,
          line: dapLine,
        };
      }
      const resolved = this.resolveExecutableAddressForLine(this.fromDapLine(dapLine));
      if (!resolved) {
        return {
          id,
          verified: false,
          line: dapLine,
          message: 'この行以降に実行可能な CASL2 命令がありません。',
        };
      }
      this.vm.addBreakpoint(resolved.address);
      return {
        id,
        verified: true,
        line: this.toDapLine(resolved.line),
        instructionReference: `0x${formatHex4(resolved.address)}`,
      };
    });

    this.sendResponse(request, true, { breakpoints: resultBreakpoints });
  }

  private handleStackTrace(request: DapRequest): void {
    if (!this.vm || !this.program) {
      this.sendResponse(request, true, { stackFrames: [], totalFrames: 0 });
      return;
    }

    const total = this.callFrames.length;
    const frames: Array<Record<string, unknown>> = [];

    for (let idx = total - 1; idx >= 0; idx -= 1) {
      const frame = this.callFrames[idx];
      const isTop = idx === total - 1;
      const addr = isTop
        ? this.vm.pr
        : this.callFrames[idx + 1]?.callSitePr ?? frame.entryAddress;
      const zeroLine = this.program.addressToLine.get(addr);

      frames.push({
        id: idx + 1,
        name: `${frame.name} (#${formatHex4(addr)})`,
        ...(zeroLine !== undefined
          ? {
              source: { name: this.programName, path: this.programPath },
              line: this.toDapLine(zeroLine),
              column: this.columnsStartAt1 ? 1 : 0,
            }
          : { line: 0, column: 0 }),
        instructionPointerReference: `0x${formatHex4(addr)}`,
      });
    }

    this.sendResponse(request, true, {
      stackFrames: frames,
      totalFrames: frames.length,
    });
  }

  private handleScopes(request: DapRequest): void {
    const scopes: Array<Record<string, unknown>> = [
      {
        name: 'レジスタ (CPU)',
        variablesReference: SCOPE_REGISTERS,
        expensive: false,
      },
      {
        name: 'ラベル / メモリ',
        variablesReference: SCOPE_LABELS,
        expensive: false,
      },
      {
        name: 'スタック (SP)',
        variablesReference: SCOPE_STACK,
        expensive: true,
      },
    ];
    this.sendResponse(request, true, { scopes });
  }

  private formatRegisterValue(u16: number): string {
    return `#${formatHex4(u16)} (${toSigned16(u16)})`;
  }

  private formatSymRegisterValue(word: SymWord): string {
    if (word.concrete !== null) {
      return `#${formatHex4(word.concrete)} (${toSigned16(word.concrete)})`;
    }
    if (word.isOsReturn) {
      return '#==== (OS復帰番地)';
    }
    return `#${formatSymWordHex(word)} (不定)`;
  }

  private handleVariables(request: DapRequest, args: Record<string, unknown>): void {
    if (!this.vm || !this.program) {
      this.sendResponse(request, true, { variables: [] });
      return;
    }

    const ref = typeof args.variablesReference === 'number' ? args.variablesReference : 0;
    const variables: Array<Record<string, unknown>> = [];

    if (ref === SCOPE_REGISTERS) {
      for (let i = 0; i < 8; i += 1) {
        variables.push({
          name: `GR${i}`,
          value: this.formatSymRegisterValue(this.vm.getGrWord(i)),
          type: 'WORD',
          variablesReference: 0,
        });
      }
      if (this.vm.getPrWord().isOsReturn) {
        variables.push({
          name: 'PR',
          value: '#==== [(OS)]',
          type: 'ADDR',
          variablesReference: 0,
        });
      } else {
        const dis = disassembleInstruction(this.vm.memory, this.vm.pr, (a) =>
          this.vm!.peekMemoryWord(a)
        );
        variables.push({
          name: 'PR',
          value: `#${formatHex4(this.vm.pr)} [${dis.text}]`,
          type: 'ADDR',
          memoryReference: `0x${formatHex4(this.vm.pr)}`,
          variablesReference: 0,
        });
      }
      variables.push({
        name: 'SP',
        value: this.formatRegisterValue(this.vm.sp),
        type: 'ADDR',
        memoryReference: `0x${formatHex4(this.vm.sp)}`,
        variablesReference: 0,
      });
      const symFr = this.vm.getSymFlags();
      const frBits = `${formatSymFlagBit(symFr.of)}${formatSymFlagBit(symFr.sf)}${formatSymFlagBit(symFr.zf)}`;
      variables.push({
        name: 'FR',
        value: `${frBits} <OSZ>`,
        type: 'FLAGS',
        variablesReference: 0,
      });
      variables.push({
        name: 'OF',
        value: formatSymFlagBit(symFr.of),
        type: 'BIT',
        variablesReference: 0,
      });
      variables.push({
        name: 'SF',
        value: formatSymFlagBit(symFr.sf),
        type: 'BIT',
        variablesReference: 0,
      });
      variables.push({
        name: 'ZF',
        value: formatSymFlagBit(symFr.zf),
        type: 'BIT',
        variablesReference: 0,
      });
    } else if (ref === SCOPE_LABELS) {
      for (const sym of this.program.symbols) {
        const val = this.vm.peekMemoryWord(sym.address);
        variables.push({
          name: sym.name,
          value: `${this.formatSymRegisterValue(val)} @#${formatHex4(sym.address)}`,
          type: 'WORD',
          memoryReference: `0x${formatHex4(sym.address)}`,
          variablesReference: 0,
        });
      }
    } else if (ref === SCOPE_STACK) {
      for (let offset = 0; offset < 16; offset += 1) {
        const addr = (this.vm.sp + offset) & 0xffff;
        const val = this.vm.peekMemoryWord(addr);
        variables.push({
          name: `SP+${offset} (#${formatHex4(addr)})`,
          value: this.formatSymRegisterValue(val),
          type: 'WORD',
          memoryReference: `0x${formatHex4(addr)}`,
          variablesReference: 0,
        });
      }
    }

    this.sendResponse(request, true, { variables });
  }

  private handleSetVariable(request: DapRequest, args: Record<string, unknown>): void {
    if (!this.vm || !this.program) {
      this.sendResponse(request, false, undefined, 'VM が初期化されていません。');
      return;
    }

    const ref = typeof args.variablesReference === 'number' ? args.variablesReference : 0;
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    const rawValue = typeof args.value === 'string' ? args.value.trim() : '';
    const parsed = parseNumericInput(rawValue);

    if (parsed === null) {
      this.sendResponse(
        request,
        false,
        undefined,
        `値 "${rawValue}" を 16bit 数値（10進数 / #16進数 / 0x16進数）として解釈できません。`
      );
      return;
    }

    if (ref === SCOPE_REGISTERS) {
      const upper = name.toUpperCase();
      if (/^GR[0-7]$/.test(upper)) {
        const idx = Number.parseInt(upper.slice(2), 10);
        this.vm.setGrWord(idx, concreteWord(parsed));
        this.sendResponse(request, true, {
          value: this.formatSymRegisterValue(this.vm.getGrWord(idx)),
        });
        return;
      }
      if (upper === 'PR') {
        this.vm.setPR(parsed);
        const dis = disassembleInstruction(this.vm.memory, this.vm.pr, (a) =>
          this.vm!.peekMemoryWord(a)
        );
        this.sendResponse(request, true, {
          value: `#${formatHex4(this.vm.pr)} [${dis.text}]`,
        });
        return;
      }
      if (upper === 'SP') {
        this.vm.sp = parsed;
        this.sendResponse(request, true, {
          value: this.formatRegisterValue(this.vm.sp),
        });
        return;
      }
      if (upper === 'OF' || upper === 'SF' || upper === 'ZF') {
        const bit = parsed !== 0 ? BDD_TRUE : BDD_FALSE;
        const cur = this.vm.getSymFlags();
        if (upper === 'OF') {
          this.vm.setSymFlags({ ...cur, of: bit });
        } else if (upper === 'SF') {
          this.vm.setSymFlags({ ...cur, sf: bit });
        } else {
          this.vm.setSymFlags({ ...cur, zf: bit });
        }
        this.sendResponse(request, true, { value: String(bit) });
        return;
      }
      this.sendResponse(request, false, undefined, `変更できないレジスタです: ${name}`);
      return;
    }

    if (ref === SCOPE_LABELS) {
      const sym = this.program.symbols.find((s) => s.name === name.toUpperCase());
      if (!sym) {
        this.sendResponse(request, false, undefined, `ラベル "${name}" が見つかりません。`);
        return;
      }
      this.vm.writeMemory(sym.address, parsed);
      const written = this.vm.peekMemoryWord(sym.address);
      this.sendResponse(request, true, {
        value: `${this.formatSymRegisterValue(written)} @#${formatHex4(sym.address)}`,
      });
      return;
    }

    this.sendResponse(request, false, undefined, 'このスコープの変数は変更できません。');
  }

  private async handleEvaluate(request: DapRequest, args: Record<string, unknown>): Promise<void> {
    if (!this.vm || !this.program || !this.repl) {
      this.sendResponse(request, false, undefined, 'デバッグセッションが開始されていません。');
      return;
    }

    const expr = typeof args.expression === 'string' ? args.expression.trim() : '';
    const context = typeof args.context === 'string' ? args.context : 'repl';
    if (!expr) {
      this.sendResponse(request, true, { result: '', variablesReference: 0 });
      return;
    }

    const upper = expr.toUpperCase();
    if (/^GR[0-7]$/.test(upper)) {
      const idx = Number.parseInt(upper.slice(2), 10);
      this.sendResponse(request, true, {
        result: this.formatSymRegisterValue(this.vm.getGrWord(idx)),
        variablesReference: 0,
      });
      return;
    }
    if (upper === 'PR') {
      if (this.vm.getPrWord().isOsReturn) {
        this.sendResponse(request, true, {
          result: '#==== [(OS)]',
          variablesReference: 0,
        });
        return;
      }
      const dis = disassembleInstruction(this.vm.memory, this.vm.pr, (a) =>
        this.vm!.peekMemoryWord(a)
      );
      this.sendResponse(request, true, {
        result: `#${formatHex4(this.vm.pr)} [${dis.text}]`,
        variablesReference: 0,
      });
      return;
    }
    if (upper === 'SP') {
      this.sendResponse(request, true, {
        result: this.formatRegisterValue(this.vm.sp),
        variablesReference: 0,
      });
      return;
    }
    if (upper === 'FR') {
      const symFr = this.vm.getSymFlags();
      this.sendResponse(request, true, {
        result: `${formatSymFlagBit(symFr.of)}${formatSymFlagBit(symFr.sf)}${formatSymFlagBit(symFr.zf)} <OSZ>`,
        variablesReference: 0,
      });
      return;
    }

    const sym = this.program.symbols.find((s) => s.name === upper);
    if (sym) {
      const val = this.vm.peekMemoryWord(sym.address);
      this.sendResponse(request, true, {
        result: `${this.formatSymRegisterValue(val)} @#${formatHex4(sym.address)}`,
        memoryReference: `0x${formatHex4(sym.address)}`,
        variablesReference: 0,
      });
      return;
    }

    if (context === 'hover') {
      const addr = parseNumericInput(expr);
      if (addr !== null) {
        const val = this.vm.peekMemoryWord(addr);
        this.sendResponse(request, true, {
          result: `[#${formatHex4(addr)}] = ${this.formatSymRegisterValue(val)}`,
          variablesReference: 0,
        });
        return;
      }
      this.sendResponse(request, false, undefined, `評価できない式です: ${expr}`);
      return;
    }

    // Debug Console (REPL) では comet> コマンド（du / st / p / di / m / j / h 等）を実行
    const cmdName = expr.split(/\s+/)[0].toLowerCase();
    if (['r', 'run', 's', 'step', 'q', 'quit'].includes(cmdName)) {
      this.sendResponse(request, true, {
        result: '実行制御（続行 / ステップ実行 / 停止）はデバッグツールバーから操作してください。',
        variablesReference: 0,
      });
      return;
    }

    const res = await this.repl.executeCommand(expr, this.createIo());
    this.sendResponse(request, true, {
      result: res.outputLines.join('\n'),
      variablesReference: 0,
    });
  }

  private handleReadMemory(request: DapRequest, args: Record<string, unknown>): void {
    if (!this.vm) {
      this.sendResponse(request, false, undefined, 'VM が初期化されていません。');
      return;
    }
    const memRef = typeof args.memoryReference === 'string' ? args.memoryReference : '0x0000';
    const baseWord = parseNumericInput(memRef);
    if (baseWord === null) {
      this.sendResponse(request, false, undefined, `不正なメモリアドレス参照です: ${memRef}`);
      return;
    }
    const byteOffset = typeof args.offset === 'number' ? Math.trunc(args.offset) : 0;
    const byteCount = typeof args.count === 'number' ? Math.max(0, Math.trunc(args.count)) : 0;

    const baseByteAddr = (baseWord * 2 + byteOffset) & 0x1ffff;
    const buf = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i += 1) {
      const byteAddr = (baseByteAddr + i) & 0x1ffff;
      const wordAddr = (byteAddr >> 1) & 0xffff;
      const word = this.vm.memory[wordAddr];
      buf[i] = (byteAddr & 1) === 0 ? (word >> 8) & 0xff : word & 0xff;
    }

    this.sendResponse(request, true, {
      address: `0x${formatHex4((baseByteAddr >> 1) & 0xffff)}`,
      unreadableBytes: 0,
      data: bytesToBase64(buf),
    });
  }

  private handleWriteMemory(request: DapRequest, args: Record<string, unknown>): void {
    if (!this.vm) {
      this.sendResponse(request, false, undefined, 'VM が初期化されていません。');
      return;
    }
    const memRef = typeof args.memoryReference === 'string' ? args.memoryReference : '0x0000';
    const baseWord = parseNumericInput(memRef);
    if (baseWord === null) {
      this.sendResponse(request, false, undefined, `不正なメモリアドレス参照です: ${memRef}`);
      return;
    }
    const byteOffset = typeof args.offset === 'number' ? Math.trunc(args.offset) : 0;
    const rawData = typeof args.data === 'string' ? args.data : '';
    const buf = base64ToBytes(rawData);

    const baseByteAddr = (baseWord * 2 + byteOffset) & 0x1ffff;
    for (let i = 0; i < buf.length; i += 1) {
      const byteAddr = (baseByteAddr + i) & 0x1ffff;
      const wordAddr = (byteAddr >> 1) & 0xffff;
      const current = this.vm.memory[wordAddr];
      const updated =
        (byteAddr & 1) === 0
          ? ((buf[i] << 8) | (current & 0xff)) & 0xffff
          : ((current & 0xff00) | buf[i]) & 0xffff;
      this.vm.writeMemory(wordAddr, updated);
    }

    this.sendResponse(request, true, {
      offset: byteOffset,
      bytesWritten: buf.length,
    });
  }

  private async executeOneMachineStep(io: Comet2IO): Promise<boolean> {
    if (!this.vm) {
      return false;
    }

    const prevPr = this.vm.pr;
    const firstWord = this.vm.peekMemoryWord(prevPr);
    const opcode = firstWord.concrete !== null ? (firstWord.concrete >> 8) & 0xff : -1;

    await this.vm.step(io);

    if (opcode === COMET2_OPCODES.CALL) {
      if (this.vm.status === 'running') {
        const calleeName = this.findSymbolNameAt(this.vm.pr) ?? `#${formatHex4(this.vm.pr)}`;
        this.callFrames.push({
          name: calleeName,
          entryAddress: this.vm.pr,
          callSitePr: prevPr,
        });
      }
    } else if (opcode === COMET2_OPCODES.RET) {
      if (this.vm.status === 'running' && this.callFrames.length > 1) {
        this.callFrames.pop();
      }
    }

    return true;
  }

  private finishWithVmStatus(fallbackReason: 'step' | 'pause' | 'breakpoint'): void {
    if (!this.vm || this.terminated) {
      return;
    }

    if (this.vm.status === 'halted') {
      this.sendOutput(
        'console',
        `プログラムは正常終了しました（実行ステップ数: ${this.vm.stepCount}）。`
      );
      this.terminated = true;
      this.sendEvent('exited', { exitCode: 0 });
      this.sendEvent('terminated');
      return;
    }

    if (this.vm.status === 'illegalInstruction') {
      this.sendOutput(
        'stderr',
        `未定義命令を検出したため停止しました (PR=#${formatHex4(this.vm.pr)})。`
      );
      this.sendEvent('stopped', {
        reason: 'exception',
        description: '未定義命令の実行',
        text: `PR=#${formatHex4(this.vm.pr)}`,
        threadId: THREAD_ID,
        allThreadsStopped: true,
      });
      return;
    }

    if (
      this.vm.status === 'undefinedInstruction' ||
      this.vm.status === 'undefinedJump'
    ) {
      this.sendOutput(
        'stderr',
        this.vm.lastStopDetail || `不定値のため停止しました (PR=#${formatHex4(this.vm.pr)})。`
      );
      this.sendEvent('stopped', {
        reason: 'exception',
        description:
          this.vm.status === 'undefinedInstruction' ? '不定命令語の実行' : '不定アドレスへの分岐',
        text: this.vm.lastStopDetail || `PR=#${formatHex4(this.vm.pr)}`,
        threadId: THREAD_ID,
        allThreadsStopped: true,
      });
      return;
    }

    if (this.vm.status === 'undefinedBranchStopped') {
      this.sendOutput(
        'stderr',
        this.vm.lastStopDetail ||
          `不定フラグでの条件分岐により停止しました (PR=#${formatHex4(this.vm.pr)})。`
      );
      this.sendEvent('stopped', {
        reason: 'pause',
        description: '不定フラグでの条件分岐停止',
        text: this.vm.lastStopDetail || `PR=#${formatHex4(this.vm.pr)}`,
        threadId: THREAD_ID,
        allThreadsStopped: true,
      });
      return;
    }

    if (this.vm.status === 'maxSteps') {
      this.sendOutput(
        'stderr',
        `最大ステップ数 (${this.maxSteps}) に達したため実行を中断しました。`
      );
      this.sendEvent('stopped', {
        reason: 'pause',
        description: '最大ステップ数到達',
        threadId: THREAD_ID,
        allThreadsStopped: true,
      });
      return;
    }

    if (this.vm.status === 'interrupted') {
      this.sendEvent('stopped', {
        reason: 'pause',
        threadId: THREAD_ID,
        allThreadsStopped: true,
      });
      return;
    }

    this.sendEvent('stopped', {
      reason: fallbackReason,
      threadId: THREAD_ID,
      allThreadsStopped: true,
    });
  }

  private async stepInto(): Promise<void> {
    if (!this.vm || !this.program || this.isRunning || this.terminated) {
      return;
    }
    this.isRunning = true;
    this.pauseRequested = false;
    this.vm.resume();
    const io = this.createIo();

    try {
      const startPr = this.vm.pr;
      const startLine = this.program.addressToLine.get(startPr);
      await this.executeOneMachineStep(io);

      // IN / OUT / RPUSH / RPOP 等の複数ワード展開マクロ命令を1ソース行単位で進める
      while (
        !this.pauseRequested &&
        this.vm.status === 'running' &&
        !this.vm.hasBreakpointAt(this.vm.pr) &&
        startLine !== undefined &&
        this.vm.pr > startPr &&
        this.program.addressToLine.get(this.vm.pr) === startLine
      ) {
        await this.executeOneMachineStep(io);
      }

      if (this.vm.status === 'running' && this.vm.hasBreakpointAt(this.vm.pr)) {
        this.finishWithVmStatus('breakpoint');
      } else {
        this.finishWithVmStatus(this.pauseRequested ? 'pause' : 'step');
      }
    } finally {
      this.isRunning = false;
    }
  }

  private async stepOver(): Promise<void> {
    if (!this.vm || !this.program || this.isRunning || this.terminated) {
      return;
    }
    this.isRunning = true;
    this.pauseRequested = false;
    this.vm.resume();
    const io = this.createIo();

    try {
      const targetDepth = this.callFrames.length;
      const startPr = this.vm.pr;
      const startLine = this.program.addressToLine.get(startPr);
      let iter = 0;

      await this.executeOneMachineStep(io);

      while (!this.pauseRequested && this.vm.status === 'running') {
        if (this.vm.hasBreakpointAt(this.vm.pr)) {
          this.finishWithVmStatus('breakpoint');
          return;
        }

        const inSameMacroLine =
          this.callFrames.length === targetDepth &&
          startLine !== undefined &&
          this.vm.pr > startPr &&
          this.program.addressToLine.get(this.vm.pr) === startLine;

        if (this.callFrames.length <= targetDepth && !inSameMacroLine) {
          break;
        }

        if (this.vm.stepCount >= this.maxSteps) {
          this.vm.status = 'maxSteps';
          break;
        }

        await this.executeOneMachineStep(io);
        iter += 1;
        if ((iter & 0xff) === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      this.finishWithVmStatus(this.pauseRequested ? 'pause' : 'step');
    } finally {
      this.isRunning = false;
    }
  }

  private async stepOutOf(): Promise<void> {
    if (!this.vm || !this.program || this.isRunning || this.terminated) {
      return;
    }
    if (this.callFrames.length <= 1) {
      await this.runUntilStop('continue');
      return;
    }

    this.isRunning = true;
    this.pauseRequested = false;
    this.vm.resume();
    const io = this.createIo();

    try {
      const targetDepth = this.callFrames.length - 1;
      let iter = 0;

      while (!this.pauseRequested && this.vm.status === 'running') {
        await this.executeOneMachineStep(io);
        if (this.vm.status !== 'running') {
          break;
        }
        if (this.vm.hasBreakpointAt(this.vm.pr)) {
          this.finishWithVmStatus('breakpoint');
          return;
        }
        if (this.callFrames.length <= targetDepth) {
          break;
        }
        if (this.vm.stepCount >= this.maxSteps) {
          this.vm.status = 'maxSteps';
          break;
        }
        iter += 1;
        if ((iter & 0xff) === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      this.finishWithVmStatus(this.pauseRequested ? 'pause' : 'step');
    } finally {
      this.isRunning = false;
    }
  }

  private async runUntilStop(mode: 'continue'): Promise<void> {
    void mode;
    if (!this.vm || !this.program || this.isRunning || this.terminated) {
      return;
    }
    this.isRunning = true;
    this.pauseRequested = false;
    this.vm.resume();
    const io = this.createIo();

    try {
      let iter = 0;
      while (!this.pauseRequested && this.vm.status === 'running') {
        await this.executeOneMachineStep(io);
        if (this.vm.status !== 'running') {
          break;
        }
        if (this.vm.hasBreakpointAt(this.vm.pr)) {
          this.finishWithVmStatus('breakpoint');
          return;
        }
        if (this.vm.stepCount >= this.maxSteps) {
          this.vm.status = 'maxSteps';
          break;
        }
        iter += 1;
        if ((iter & 0xff) === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      this.finishWithVmStatus('pause');
    } finally {
      this.isRunning = false;
    }
  }
}
