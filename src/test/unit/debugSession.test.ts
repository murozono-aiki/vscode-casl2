import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  Casl2DebugSession,
  DapEvent,
  DapProtocolMessage,
  DapRequest,
  DapResponse,
} from '../../comet2/debugSession';

class DebugTestHarness {
  public readonly messages: DapProtocolMessage[] = [];
  public readonly session: Casl2DebugSession;
  private seq = 1;

  constructor(
    private readonly files: Record<string, string>,
    private readonly inputs: string[] = []
  ) {
    this.session = new Casl2DebugSession({
      readSourceFile: async (programPath: string) => {
        if (!(programPath in this.files)) {
          throw new Error(`Not found: ${programPath}`);
        }
        return this.files[programPath];
      },
      requestInput: async () => this.inputs.shift() ?? null,
      sendMessage: (msg) => {
        this.messages.push(msg);
      },
    });
  }

  public async request(
    command: string,
    args?: Record<string, unknown>
  ): Promise<DapResponse> {
    const req: DapRequest = {
      seq: this.seq++,
      type: 'request',
      command,
      arguments: args,
    };
    const startIdx = this.messages.length;
    await this.session.handleRequest(req);
    const resp = this.messages
      .slice(startIdx)
      .find(
        (m): m is DapResponse => m.type === 'response' && m.request_seq === req.seq
      );
    if (!resp) {
      throw new Error(`No response for ${command}`);
    }
    return resp;
  }

  public async waitForEvent(
    eventName: string,
    fromIndex: number
  ): Promise<DapEvent> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const found = this.messages
        .slice(fromIndex)
        .find((m): m is DapEvent => m.type === 'event' && m.event === eventName);
      if (found) {
        return found;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Timed out waiting for event "${eventName}"`);
  }
}

describe('Phase 2B: Casl2DebugSession (DAP)', () => {
  it('initialize / launch / setBreakpoints (スナップ) / ステップ実行 / 変数変更 / REPL 評価ができること', async () => {
    const src = [
      'MAIN    START           ; 1行目',
      '        LAD     GR1,5   ; 2行目',
      '        CALL    ADD2    ; 3行目',
      '        OUT     BUF,LEN ; 4行目',
      '        RET             ; 5行目',
      'ADD2    RPUSH           ; 6行目 (マクロ)',
      '        LD      GR0,GR1 ; 7行目',
      '        ADDA    GR0,=2  ; 8行目',
      '        RPOP            ; 9行目',
      '        RET             ; 10行目',
      'BUF     DC      \'OK\'    ; 11行目',
      'LEN     DC      2       ; 12行目',
      '        END             ; 13行目',
    ].join('\n');

    const harness = new DebugTestHarness({ 'C:\\test\\sample.cas': src });

    const initResp = await harness.request('initialize', { linesStartAt1: true });
    assert.equal(initResp.success, true);
    assert.equal(initResp.body?.supportsReadMemoryRequest, true);
    assert.equal(initResp.body?.supportsWriteMemoryRequest, true);

    const launchResp = await harness.request('launch', {
      program: 'C:\\test\\sample.cas',
      stopOnEntry: true,
    });
    assert.equal(launchResp.success, true);
    assert.ok(
      harness.messages.some((m) => m.type === 'event' && (m as DapEvent).event === 'initialized')
    );

    // 1行目(START)は2行目へスナップ、13行目(END)は未検証、3行目(CALL ADD2)は3行目
    const bpResp = await harness.request('setBreakpoints', {
      source: { path: 'C:\\test\\sample.cas' },
      breakpoints: [{ line: 1 }, { line: 3 }, { line: 13 }],
    });
    assert.equal(bpResp.success, true);
    const bps = bpResp.body?.breakpoints as Array<{ verified: boolean; line: number }>;
    assert.equal(bps[0].verified, true);
    assert.equal(bps[0].line, 2);
    assert.equal(bps[1].verified, true);
    assert.equal(bps[1].line, 3);
    assert.equal(bps[2].verified, false);

    let mark = harness.messages.length;
    await harness.request('configurationDone');
    const entryEv = await harness.waitForEvent('stopped', mark);
    assert.equal(entryEv.body?.reason, 'entry');

    // next (2行目 LAD GR1,5 -> 3行目 CALL ADD2)
    mark = harness.messages.length;
    await harness.request('next', { threadId: 1 });
    const bpHit = await harness.waitForEvent('stopped', mark);
    assert.equal(bpHit.body?.reason, 'breakpoint');

    // stepIn で ADD2 (6行目 RPUSH) に入る -> コールスタックが2段になること
    mark = harness.messages.length;
    await harness.request('stepIn', { threadId: 1 });
    await harness.waitForEvent('stopped', mark);

    const stackResp = await harness.request('stackTrace', { threadId: 1 });
    const frames = stackResp.body?.stackFrames as Array<{
      id: number;
      name: string;
      line: number;
    }>;
    assert.equal(frames.length, 2);
    assert.ok(frames[0].name.startsWith('ADD2'));
    assert.equal(frames[0].line, 6);
    assert.ok(frames[1].name.startsWith('MAIN'));
    assert.equal(frames[1].line, 3);

    // stepIn で RPUSH (複数ワード) を1ソース行として一気に抜けて7行目へ
    mark = harness.messages.length;
    await harness.request('stepIn', { threadId: 1 });
    await harness.waitForEvent('stopped', mark);
    const afterRpush = await harness.request('stackTrace', { threadId: 1 });
    assert.equal((afterRpush.body?.stackFrames as Array<{ line: number }>)[0].line, 7);

    // stepOut で MAIN の4行目へ戻る
    mark = harness.messages.length;
    await harness.request('stepOut', { threadId: 1 });
    await harness.waitForEvent('stopped', mark);
    const afterOut = await harness.request('stackTrace', { threadId: 1 });
    const framesOut = afterOut.body?.stackFrames as Array<{ line: number }>;
    assert.equal(framesOut.length, 1);
    assert.equal(framesOut[0].line, 4);

    // variables 取得: GR0 は 5 + 2 = 7、FR に <OSZ> が含まれること
    const scopesResp = await harness.request('scopes', { frameId: 1 });
    assert.equal((scopesResp.body?.scopes as unknown[]).length, 3);

    const regVarsResp = await harness.request('variables', { variablesReference: 1 });
    const regVars = regVarsResp.body?.variables as Array<{ name: string; value: string }>;
    assert.ok(regVars.find((v) => v.name === 'GR0')?.value.includes('(7)'));
    assert.ok(regVars.find((v) => v.name === 'FR')?.value.includes('<OSZ>'));

    // setVariable で GR2 を #001A (26) に書き換える
    const setVarResp = await harness.request('setVariable', {
      variablesReference: 1,
      name: 'GR2',
      value: '#001A',
    });
    assert.equal(setVarResp.success, true);
    assert.ok((setVarResp.body?.value as string).includes('#001A (26)'));

    // evaluate (hover / REPL)
    const evalReg = await harness.request('evaluate', {
      expression: 'GR2',
      context: 'hover',
    });
    assert.ok((evalReg.body?.result as string).includes('#001A'));

    const evalRepl = await harness.request('evaluate', {
      expression: 'du #0000 8',
      context: 'repl',
    });
    assert.ok((evalRepl.body?.result as string).startsWith('0000: '));

    // readMemory / writeMemory
    const writeMemResp = await harness.request('writeMemory', {
      memoryReference: '0x0200',
      offset: 0,
      data: Buffer.from([0x12, 0x34]).toString('base64'),
    });
    assert.equal(writeMemResp.success, true);

    const readMemResp = await harness.request('readMemory', {
      memoryReference: '0x0200',
      offset: 0,
      count: 2,
    });
    assert.equal(
      Buffer.from(readMemResp.body?.data as string, 'base64').toString('hex'),
      '1234'
    );

    // continue で OUT 実行・RET 終了
    mark = harness.messages.length;
    await harness.request('continue', { threadId: 1 });
    await harness.waitForEvent('terminated', mark);

    const stdoutEvents = harness.messages
      .filter(
        (m): m is DapEvent =>
          m.type === 'event' &&
          m.event === 'output' &&
          m.body?.category === 'stdout'
      )
      .map((e) => String(e.body?.output).trim());
    assert.deepEqual(stdoutEvents, ['OK']);
  });

  it('IN 命令の入力受付と RET 終了が DAP 経由で動作すること', async () => {
    const src = [
      'MAIN    START',
      '        IN      BUF,LEN',
      '        OUT     BUF,LEN',
      '        RET',
      'BUF     DS      16',
      'LEN     DS      1',
      '        END',
    ].join('\n');

    const harness = new DebugTestHarness({ '/tmp/io.cas': src }, ['CASL2']);
    await harness.request('initialize');
    await harness.request('launch', { program: '/tmp/io.cas', stopOnEntry: false });
    const mark = harness.messages.length;
    await harness.request('configurationDone');
    await harness.waitForEvent('terminated', mark);

    const stdoutEvents = harness.messages
      .filter(
        (m): m is DapEvent =>
          m.type === 'event' &&
          m.event === 'output' &&
          m.body?.category === 'stdout'
      )
      .map((e) => String(e.body?.output).trim());
    assert.deepEqual(stdoutEvents, ['CASL2']);
  });

  it('既定 undefined モードの不定レジスタ表示・不定分岐コールバック・WSL リモート URI パス照合が動作すること', async () => {
    const src = [
      'MAIN    START',
      '        LD      GR1,BUF',
      '        JZE     TAKEN',
      '        LAD     GR2,10',
      '        JUMP    DONE',
      'TAKEN   LAD     GR2,20',
      'DONE    RET',
      'BUF     DS      1',
      '        END',
    ].join('\n');

    let branchCalled = 0;
    const messages: DapProtocolMessage[] = [];
    let seq = 1;
    const session = new Casl2DebugSession({
      readSourceFile: async () => src,
      requestInput: async () => null,
      resolveUndefinedBranch: async () => {
        branchCalled += 1;
        return 'jump';
      },
      sendMessage: (m) => messages.push(m),
    });

    const send = async (command: string, args?: Record<string, unknown>): Promise<DapResponse> => {
      const mySeq = seq++;
      const start = messages.length;
      await session.handleRequest({ seq: mySeq, type: 'request', command, arguments: args });
      return messages
        .slice(start)
        .find((m): m is DapResponse => m.type === 'response' && m.request_seq === mySeq)!;
    };

    await send('initialize', { linesStartAt1: true });
    await send('launch', {
      program: 'vscode-remote://wsl+Ubuntu-26.04/home/user/sample.cas',
      stopOnEntry: true,
    });

    // WSL の POSIX パスでブレークポイント設定しても URI と一致して verified になること
    const bpResp = await send('setBreakpoints', {
      source: { path: '/home/user/sample.cas' },
      breakpoints: [{ line: 6 }],
    });
    const bps = bpResp.body?.breakpoints as Array<{ verified: boolean; line: number }>;
    assert.equal(bps[0].verified, true);
    assert.equal(bps[0].line, 6);

    await send('configurationDone');

    // 初期状態は不定表示 (#---- (不定), --- <OSZ>, OF='-')
    const vars = (await send('variables', { variablesReference: 1 })).body?.variables as Array<{
      name: string;
      value: string;
    }>;
    assert.equal(vars.find((v) => v.name === 'GR1')?.value, '#---- (不定)');
    assert.equal(vars.find((v) => v.name === 'FR')?.value, '--- <OSZ>');
    assert.equal(vars.find((v) => v.name === 'OF')?.value, '-');

    const evalRes = await send('evaluate', { expression: 'GR1', context: 'hover' });
    assert.equal(evalRes.body?.result, '#---- (不定)');

    const stackVars = (await send('variables', { variablesReference: 3 })).body
      ?.variables as Array<{ name: string; value: string }>;
    assert.equal(stackVars[0]?.name, 'SP+0 (#FF00)');
    assert.equal(stackVars[0]?.value, '#==== (OS復帰番地)');

    const mark = messages.length;
    await send('continue', { threadId: 1 });
    for (let i = 0; i < 200; i += 1) {
      if (
        messages
          .slice(mark)
          .some((m) => m.type === 'event' && (m as DapEvent).event === 'stopped')
      ) {
        break;
      }
      await new Promise<void>((r) => setTimeout(r, 5));
    }

    assert.equal(branchCalled, 1);
    const stackResp = await send('stackTrace', { threadId: 1 });
    assert.equal((stackResp.body?.stackFrames as Array<{ line: number }>)[0].line, 6);
  });

  it('SUB START BEGIN 形式のサブルーチンをステップオーバーおよび連続実行でき、DS 突入や無限ループも安全に停止できること', async () => {
    const okSrc = [
      'MAIN    START',
      '        LAD     GR1,10',
      '        CALL    SUB',
      '        RET',
      '        END',
      'SUB     START   BEGIN',
      'WORK    DS      2',
      'BEGIN   ADDA    GR1,=5',
      '        RET',
      '        END',
    ].join('\n');

    const harnessOk = new DebugTestHarness({ '/sub.cas': okSrc });
    await harnessOk.request('initialize', { linesStartAt1: true, columnsStartAt1: true });
    await harnessOk.request('launch', {
      program: '/sub.cas',
      stopOnEntry: true,
      uninitializedFill: 'undefined',
    });
    await harnessOk.request('configurationDone');

    let mark = harnessOk.messages.length;
    await harnessOk.request('next', { threadId: 1 }); // LAD GR1,10 -> CALL SUB
    await harnessOk.waitForEvent('stopped', mark);

    mark = harnessOk.messages.length;
    await harnessOk.request('next', { threadId: 1 }); // CALL SUB を stepOver で完了
    await harnessOk.waitForEvent('stopped', mark);

    const vars = (await harnessOk.request('variables', { variablesReference: 1 })).body
      ?.variables as Array<{ name: string; value: string }>;
    assert.equal(vars.find((v) => v.name === 'GR1')?.value, '#000F (15)');

    mark = harnessOk.messages.length;
    await harnessOk.request('continue', { threadId: 1 });
    await harnessOk.waitForEvent('terminated', mark);

    // DS 領域へ直接ジャンプした場合は undefinedInstruction で停止し、DS 行そのものを stackTrace で指すこと
    const dsJumpSrc = [
      'MAIN    START',
      '        CALL    BUF',
      '        RET',
      'BUF     DS      1',
      '        END',
    ].join('\n');
    const harnessDs = new DebugTestHarness({ '/ds.cas': dsJumpSrc });
    await harnessDs.request('initialize', { linesStartAt1: true, columnsStartAt1: true });
    await harnessDs.request('launch', {
      program: '/ds.cas',
      stopOnEntry: false,
      uninitializedFill: 'undefined',
    });
    mark = harnessDs.messages.length;
    await harnessDs.request('configurationDone');
    const dsStop = await harnessDs.waitForEvent('stopped', mark);
    assert.equal(dsStop.body?.reason, 'exception');

    const dsStack = (await harnessDs.request('stackTrace', { threadId: 1 })).body
      ?.stackFrames as Array<{ name: string; line: number }>;
    assert.equal(dsStack[0].line, 4); // BUF DS 1 の行

    // 無限ループが continue 時に maxSteps で停止すること
    const loopSrc = [
      'MAIN    START',
      'LOOP    JUMP    LOOP',
      '        END',
    ].join('\n');
    const harnessLoop = new DebugTestHarness({ '/loop.cas': loopSrc });
    await harnessLoop.request('initialize', { linesStartAt1: true, columnsStartAt1: true });
    await harnessLoop.request('launch', {
      program: '/loop.cas',
      stopOnEntry: false,
      maxSteps: 10,
    });
    mark = harnessLoop.messages.length;
    await harnessLoop.request('configurationDone');
    const maxStop = await harnessLoop.waitForEvent('stopped', mark);
    assert.equal(maxStop.body?.reason, 'pause');
    assert.equal(maxStop.body?.description, '最大ステップ数到達');
  });
});
