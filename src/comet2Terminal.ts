import * as vscode from 'vscode';
import { UninitializedFill } from './casl2/types';
import { Comet2Repl } from './comet2/repl';
import { formatSymWordHex } from './comet2/symbolic';
import {
  AssembledProgram,
  Comet2IO,
  UndefinedBranchChoice,
  UndefinedBranchContext,
} from './comet2/types';
import { Comet2VM } from './comet2/vm';

export type Comet2TerminalMode = 'run' | 'interactive';

export interface Comet2TerminalOptions {
  readonly fileName: string;
  readonly program: AssembledProgram;
  readonly mode: Comet2TerminalMode;
  readonly uninitializedFill: UninitializedFill;
  readonly maxSteps: number;
  readonly dumpLines?: number;
}

function isFullWidth(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  );
}

/**
 * VS Code 統合ターミナル上で COMET2 実行・対話シミュレータ（comet>）を提供する Pseudoterminal
 */
export class Comet2Pseudoterminal implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<number | void>();

  public readonly onDidWrite: vscode.Event<string> = this.writeEmitter.event;
  public readonly onDidClose: vscode.Event<number | void> = this.closeEmitter.event;

  private lineBuffer: string[] = [];
  private pendingInputResolve: ((value: string | null) => void) | null = null;
  private abortRequested = false;
  private closed = false;

  constructor(private readonly options: Comet2TerminalOptions) {}

  private write(text: string): void {
    if (!this.closed) {
      this.writeEmitter.fire(text);
    }
  }

  private writeLine(line = ''): void {
    this.write(`${line}\r\n`);
  }

  private readLineFromTerminal(promptText: string): Promise<string | null> {
    this.write(promptText);
    this.lineBuffer = [];
    return new Promise<string | null>((resolve) => {
      this.pendingInputResolve = resolve;
    });
  }

  public open(): void {
    void this.startSession();
  }

  public close(): void {
    this.closed = true;
    this.abortRequested = true;
    if (this.pendingInputResolve) {
      const resolve = this.pendingInputResolve;
      this.pendingInputResolve = null;
      resolve(null);
    }
    this.writeEmitter.dispose();
    this.closeEmitter.dispose();
  }

  public handleInput(data: string): void {
    if (this.closed) {
      return;
    }

    for (const ch of data) {
      if (ch === '\x03') {
        // Ctrl+C
        this.abortRequested = true;
        this.write('^C\r\n');
        this.lineBuffer = [];
        if (this.pendingInputResolve) {
          const resolve = this.pendingInputResolve;
          this.pendingInputResolve = null;
          resolve(null);
        }
        continue;
      }

      if (ch === '\x04') {
        // Ctrl+D (EOF)
        this.write('^D\r\n');
        this.lineBuffer = [];
        if (this.pendingInputResolve) {
          const resolve = this.pendingInputResolve;
          this.pendingInputResolve = null;
          resolve(null);
        }
        continue;
      }

      if (ch === '\r' || ch === '\n') {
        if (!this.pendingInputResolve) {
          continue;
        }
        this.write('\r\n');
        const line = this.lineBuffer.join('');
        this.lineBuffer = [];
        const resolve = this.pendingInputResolve;
        this.pendingInputResolve = null;
        resolve(line);
        continue;
      }

      if (ch === '\x7f' || ch === '\b') {
        if (this.pendingInputResolve && this.lineBuffer.length > 0) {
          const removed = this.lineBuffer.pop()!;
          this.write(isFullWidth(removed) ? '\b\b  \b\b' : '\b \b');
        }
        continue;
      }

      const cp = ch.codePointAt(0) ?? 0;
      if (cp >= 0x20 && this.pendingInputResolve) {
        this.lineBuffer.push(ch);
        this.write(ch);
      }
    }
  }

  private async resolveUndefinedBranchFromTerminal(
    ctx: UndefinedBranchContext
  ): Promise<UndefinedBranchChoice> {
    this.writeLine(
      `分岐先: #${formatSymWordHex(ctx.targetAddress)} (j: ジャンプして続行 / n: ジャンプせず続行 / s: 停止)`
    );
    while (!this.closed && !this.abortRequested) {
      const answer = await this.readLineFromTerminal('選択 [j/n/s]> ');
      if (answer === null) {
        return 'stop';
      }
      const norm = answer.trim().toLowerCase();
      if (norm === 'j' || norm === 'jump') {
        return 'jump';
      }
      if (norm === 'n' || norm === 'no' || norm === 'next' || norm === 'continue') {
        return 'fallthrough';
      }
      if (norm === 's' || norm === 'stop' || norm === 'q' || norm === 'quit') {
        return 'stop';
      }
      this.writeLine('j（ジャンプ）、n（ジャンプせず続行）、s（停止）のいずれかを入力してください。');
    }
    return 'stop';
  }

  private createIo(): Comet2IO {
    return {
      readLine: () => this.readLineFromTerminal('IN> '),
      writeLine: (text: string) => this.writeLine(text),
      writeWarning: (text: string) => this.writeLine(text),
      resolveUndefinedBranch: (ctx) => this.resolveUndefinedBranchFromTerminal(ctx),
    };
  }

  private async startSession(): Promise<void> {
    const vm = new Comet2VM(this.options.program, {
      uninitializedFill: this.options.uninitializedFill,
      maxSteps: this.options.maxSteps,
    });
    const io = this.createIo();

    if (this.options.mode === 'run') {
      this.writeLine(
        `COMET2 実行開始: ${this.options.fileName} (未指定初期値: ${this.options.uninitializedFill})`
      );
      this.writeLine('----------------------------------------');
      const stopReason = await vm.run(io, () => this.abortRequested);
      this.writeLine('----------------------------------------');

      if (stopReason === 'halted') {
        this.writeLine(`実行完了 (実行ステップ数: ${vm.stepCount})`);
      } else if (stopReason === 'maxSteps') {
        this.writeLine(
          `最大ステップ数 (${this.options.maxSteps}) に達したため停止しました。`
        );
      } else if (stopReason === 'illegalInstruction') {
        this.writeLine('不正な命令語のため停止しました。');
      } else if (
        stopReason === 'undefinedInstruction' ||
        stopReason === 'undefinedJump' ||
        stopReason === 'undefinedBranchStopped'
      ) {
        this.writeLine(vm.lastStopDetail || '不定値参照のため停止しました。');
      } else if (stopReason === 'interrupted') {
        this.writeLine('実行が中断されました。');
      }

      this.writeLine('Enter キーを押すとターミナルを閉じます...');
      await this.readLineFromTerminal('');
      this.closeEmitter.fire(0);
      return;
    }

    // 対話型モード (comet>)
    const repl = new Comet2Repl(vm, this.options.program, {
      defaultDumpLines: this.options.dumpLines,
    });
    this.writeLine(`COMET2 対話型シミュレータ (${this.options.fileName})`);
    this.writeLine('"h" でコマンド一覧、"r" で連続実行、"s" でステップ実行、"q" で終了します。');
    for (const line of vm.formatRegisters()) {
      this.writeLine(line);
    }

    while (!this.closed) {
      this.abortRequested = false;
      const cmdLine = await this.readLineFromTerminal('comet> ');
      if (cmdLine === null) {
        if (this.abortRequested) {
          continue;
        }
        break;
      }
      const res = await repl.executeCommand(cmdLine, io, () => this.abortRequested);
      for (const line of res.outputLines) {
        this.writeLine(line);
      }
      if (res.shouldQuit) {
        break;
      }
    }

    this.closeEmitter.fire(0);
  }
}
