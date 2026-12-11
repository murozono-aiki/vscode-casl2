import { disassembleRange } from './disassembler';
import { formatHex4 } from './opcodes';
import { AssembledProgram, Comet2IO } from './types';
import { Comet2VM } from './vm';

export interface ReplCommandResult {
  readonly outputLines: string[];
  readonly shouldQuit: boolean;
}

export const DEFAULT_DUMP_LINES = 5;

export interface ReplOptions {
  readonly defaultDumpLines?: number;
}

/**
 * 対話型 COMET2 シミュレータ (`comet>`) のコマンド処理
 */
export class Comet2Repl {
  private readonly symbolMap = new Map<string, number>();
  private readonly defaultDumpWords: number;

  constructor(
    public readonly vm: Comet2VM,
    program?: AssembledProgram,
    options?: ReplOptions
  ) {
    const rawLines = options?.defaultDumpLines;
    const dumpLines =
      rawLines !== undefined && Number.isInteger(rawLines) && rawLines >= 1
        ? rawLines
        : DEFAULT_DUMP_LINES;
    this.defaultDumpWords = dumpLines * 8;

    if (program) {
      for (const sym of program.symbols) {
        if (!this.symbolMap.has(sym.name)) {
          this.symbolMap.set(sym.name, sym.address);
        }
      }
    }
  }

  private resolveWordCount(token: string): number | null {
    const trimmed = token.trim();
    if (!trimmed) {
      return null;
    }
    let count: number | null = null;
    if (/^[0-9]+$/.test(trimmed)) {
      count = Number.parseInt(trimmed, 10);
    } else if (/^#[0-9A-Fa-f]{1,4}$/.test(trimmed)) {
      count = Number.parseInt(trimmed.slice(1), 16);
    } else if (/^0x[0-9A-Fa-f]{1,4}$/i.test(trimmed)) {
      count = Number.parseInt(trimmed.slice(2), 16);
    }
    if (count === null || !Number.isInteger(count) || count < 1 || count > 65536) {
      return null;
    }
    return count;
  }

  public resolveAddress(token: string): number | null {
    const trimmed = token.trim();
    if (!trimmed) {
      return null;
    }
    if (trimmed.startsWith('#') && /^#[0-9A-Fa-f]{1,4}$/.test(trimmed)) {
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
      return null;
    }
    const symAddr = this.symbolMap.get(trimmed.toUpperCase());
    return symAddr !== undefined ? symAddr : null;
  }

  public async executeCommand(
    rawLine: string,
    io: Comet2IO,
    shouldAbort?: () => boolean
  ): Promise<ReplCommandResult> {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      return { outputLines: [], shouldQuit: false };
    }

    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);

    switch (cmd) {
      case 'r':
      case 'run': {
        const stopReason = await this.vm.run(io, shouldAbort);
        const lines: string[] = [];
        if (stopReason === 'halted') {
          lines.push(`プログラムは正常終了しました (総実行ステップ数: ${this.vm.stepCount})。`);
        } else if (stopReason === 'breakpoint') {
          lines.push(`ブレークポイント #${formatHex4(this.vm.pr)} で停止しました。`);
          lines.push('');
          lines.push(...this.vm.formatRegisters());
        } else if (stopReason === 'maxSteps') {
          lines.push(
            `最大実行ステップ数に達したため停止しました (ステップ数: ${this.vm.stepCount})。`
          );
          lines.push('');
          lines.push(...this.vm.formatRegisters());
        } else if (stopReason === 'illegalInstruction') {
          lines.push(`不正な命令語が検出されたため停止しました (PR=#${formatHex4(this.vm.pr)})。`);
          lines.push('');
          lines.push(...this.vm.formatRegisters());
        } else if (
          stopReason === 'undefinedInstruction' ||
          stopReason === 'undefinedJump' ||
          stopReason === 'undefinedBranchStopped'
        ) {
          lines.push(
            this.vm.lastStopDetail ||
              `不定値のため停止しました (PR=#${formatHex4(this.vm.pr)})。`
          );
          lines.push('');
          lines.push(...this.vm.formatRegisters());
        } else if (stopReason === 'interrupted') {
          lines.push(`実行が中断されました (PR=#${formatHex4(this.vm.pr)})。`);
          lines.push('');
          lines.push(...this.vm.formatRegisters());
        }
        return { outputLines: lines, shouldQuit: false };
      }

      case 's':
      case 'step': {
        let count = 1;
        if (args.length >= 1) {
          if (!/^[1-9][0-9]*$/.test(args[0])) {
            return {
              outputLines: ['step の引数は 1 以上の整数を指定してください（例: s 10）。'],
              shouldQuit: false,
            };
          }
          count = Number.parseInt(args[0], 10);
        }

        const lines: string[] = [];
        for (let i = 0; i < count; i += 1) {
          if (shouldAbort?.()) {
            lines.push('ステップ実行が中断されました。');
            break;
          }
          const res = await this.vm.step(io);
          if (res === 'halted') {
            lines.push(`プログラムは正常終了しました (総実行ステップ数: ${this.vm.stepCount})。`);
            break;
          }
          if (res === 'illegalInstruction') {
            lines.push(
              `不正な命令語が検出されたため停止しました (PR=#${formatHex4(this.vm.pr)})。`
            );
            break;
          }
          if (
            res === 'undefinedInstruction' ||
            res === 'undefinedJump' ||
            res === 'undefinedBranchStopped'
          ) {
            lines.push(
              this.vm.lastStopDetail ||
                `不定値のため停止しました (PR=#${formatHex4(this.vm.pr)})。`
            );
            break;
          }
        }
        lines.push('');
        lines.push(...this.vm.formatRegisters());
        return { outputLines: lines, shouldQuit: false };
      }

      case 'b':
      case 'break': {
        if (args.length !== 1) {
          return {
            outputLines: ['使い方: b <アドレスまたはラベル> （例: b #0010）'],
            shouldQuit: false,
          };
        }
        const addr = this.resolveAddress(args[0]);
        if (addr === null) {
          return {
            outputLines: [`アドレスまたはラベル "${args[0]}" を解釈できません。`],
            shouldQuit: false,
          };
        }
        const bp = this.vm.addBreakpoint(addr);
        return {
          outputLines: [`ブレークポイント #${bp.id} を #${formatHex4(bp.address)} に設定しました。`],
          shouldQuit: false,
        };
      }

      case 'i':
      case 'info': {
        const bps = this.vm.listBreakpoints();
        if (bps.length === 0) {
          return { outputLines: ['設定されているブレークポイントはありません。'], shouldQuit: false };
        }
        return {
          outputLines: bps.map((bp) => `#${bp.id}: #${formatHex4(bp.address)}`),
          shouldQuit: false,
        };
      }

      case 'd':
      case 'delete': {
        if (args.length === 0) {
          this.vm.clearBreakpoints();
          return {
            outputLines: ['すべてのブレークポイントを削除しました。'],
            shouldQuit: false,
          };
        }
        const id = Number.parseInt(args[0], 10);
        if (!Number.isInteger(id) || !this.vm.removeBreakpoint(id)) {
          return {
            outputLines: [`ブレークポイント番号 "${args[0]}" が見つかりません。`],
            shouldQuit: false,
          };
        }
        return {
          outputLines: [`ブレークポイント #${id} を削除しました。`],
          shouldQuit: false,
        };
      }

      case 'p':
      case 'print':
        return { outputLines: this.vm.formatRegisters(), shouldQuit: false };

      case 'du':
      case 'dump': {
        if (args.length > 2) {
          return {
            outputLines: ['使い方: du [アドレスまたはラベル [語数]] （例: du #0010 128）'],
            shouldQuit: false,
          };
        }
        const addr = args.length >= 1 ? this.resolveAddress(args[0]) : this.vm.pr;
        if (addr === null) {
          return {
            outputLines: [`アドレスまたはラベル "${args[0]}" を解釈できません。`],
            shouldQuit: false,
          };
        }
        let wordCount = this.defaultDumpWords;
        if (args.length === 2) {
          const parsedCount = this.resolveWordCount(args[1]);
          if (parsedCount === null) {
            return {
              outputLines: [`語数 "${args[1]}" が不正です（1〜65536 の整数を指定してください）。`],
              shouldQuit: false,
            };
          }
          wordCount = parsedCount;
        }
        return { outputLines: this.vm.formatMemoryDump(addr, wordCount), shouldQuit: false };
      }

      case 'st':
      case 'stack': {
        if (args.length > 1) {
          return {
            outputLines: ['使い方: st [語数] （例: st 64）'],
            shouldQuit: false,
          };
        }
        let wordCount = this.defaultDumpWords;
        if (args.length === 1) {
          const parsedCount = this.resolveWordCount(args[0]);
          if (parsedCount === null) {
            return {
              outputLines: [`語数 "${args[0]}" が不正です（1〜65536 の整数を指定してください）。`],
              shouldQuit: false,
            };
          }
          wordCount = parsedCount;
        }
        return { outputLines: this.vm.formatMemoryDump(this.vm.sp, wordCount), shouldQuit: false };
      }

      case 'j':
      case 'jump': {
        if (args.length !== 1) {
          return {
            outputLines: ['使い方: j <アドレスまたはラベル> （例: j #0000）'],
            shouldQuit: false,
          };
        }
        const addr = this.resolveAddress(args[0]);
        if (addr === null) {
          return {
            outputLines: [`アドレスまたはラベル "${args[0]}" を解釈できません。`],
            shouldQuit: false,
          };
        }
        this.vm.setPR(addr);
        return {
          outputLines: [`PR を #${formatHex4(addr)} に変更しました。`, ...this.vm.formatRegisters()],
          shouldQuit: false,
        };
      }

      case 'm':
      case 'memory': {
        if (args.length !== 2) {
          return {
            outputLines: ['使い方: m <アドレスまたはラベル> <値> （例: m #0010 123）'],
            shouldQuit: false,
          };
        }
        const addr = this.resolveAddress(args[0]);
        const val = this.resolveAddress(args[1]);
        if (addr === null || val === null) {
          return {
            outputLines: ['アドレスまたは値の指定が不正です。'],
            shouldQuit: false,
          };
        }
        this.vm.writeMemory(addr, val);
        return {
          outputLines: [`#${formatHex4(addr)} に #${formatHex4(val)} を書き込みました。`],
          shouldQuit: false,
        };
      }

      case 'di':
      case 'disasm': {
        const addr = args.length >= 1 ? this.resolveAddress(args[0]) : this.vm.pr;
        if (addr === null) {
          return {
            outputLines: [`アドレスまたはラベル "${args[0]}" を解釈できません。`],
            shouldQuit: false,
          };
        }
        return {
          outputLines: disassembleRange(this.vm.memory, addr, 32, (a) =>
            this.vm.peekMemoryWord(a)
          ),
          shouldQuit: false,
        };
      }

      case 'h':
      case 'help':
        return {
          outputLines: [
            'COMET2 シミュレータ コマンド一覧:',
            '  r  (run)              プログラムを連続実行',
            '  s  (step) [N]         1命令（または N 命令）ステップ実行しレジスタ表示',
            '  b  (break) <ADDR>     ブレークポイント設定（10進 / #16進 / ラベル）',
            '  i  (info)             ブレークポイント一覧表示',
            '  d  (delete) [ID]      ブレークポイント削除（省略時は全削除）',
            '  p  (print)            PR / SP / FR / GR0〜GR7 を表示',
            '  du (dump) [ADDR [N]]  指定番地（省略時は PR）から N 語（省略時は規定値）ダンプ',
            '  st (stack) [N]        SP から N 語（省略時は規定値）スタックダンプ',
            '  j  (jump) <ADDR>      PR を指定番地へ変更',
            '  m  (memory) <A> <V>   番地 A の内容を値 V に書換え',
            '  di (disasm) [ADDR]    指定番地（省略時は PR）から 32 語逆アセンブル',
            '  h  (help)             このヘルプを表示',
            '  q  (quit)             シミュレータを終了',
          ],
          shouldQuit: false,
        };

      case 'q':
      case 'quit':
        return { outputLines: ['COMET2 シミュレータを終了します。'], shouldQuit: true };

      default:
        return {
          outputLines: [`未知のコマンド "${parts[0]}" です。"h" でヘルプを確認できます。`],
          shouldQuit: false,
        };
    }
  }
}
