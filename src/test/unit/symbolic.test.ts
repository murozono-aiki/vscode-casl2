import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assembleCasl2 } from '../../comet2/assembler';
import {
  BDD_FALSE,
  BDD_TRUE,
  BDD_UNKNOWN,
  BddManager,
  concreteWord,
  formatSymWordHex,
} from '../../comet2/symbolic';
import { UninitializedFill } from '../../casl2/types';
import { Comet2IO, UndefinedBranchContext } from '../../comet2/types';
import { Comet2VM, DEFAULT_STACK_BASE } from '../../comet2/vm';

function createTestIO(options?: {
  inputs?: Array<string | null>;
  branchDecision?: (ctx: UndefinedBranchContext) => 'jump' | 'fallthrough' | 'stop';
}): {
  io: Comet2IO;
  outputs: string[];
  warnings: string[];
  branchPrompts: UndefinedBranchContext[];
} {
  let idx = 0;
  const inputs = options?.inputs ?? [];
  const outputs: string[] = [];
  const warnings: string[] = [];
  const branchPrompts: UndefinedBranchContext[] = [];
  return {
    io: {
      readLine: async () => (idx < inputs.length ? inputs[idx++] : null),
      writeLine: (text) => outputs.push(text),
      writeWarning: (text) => warnings.push(text),
      resolveUndefinedBranch: async (ctx) => {
        branchPrompts.push(ctx);
        return options?.branchDecision ? options.branchDecision(ctx) : 'stop';
      },
    },
    outputs,
    warnings,
    branchPrompts,
  };
}

describe('Symbolic COMET2 (ROBDD 不定値追跡・既定 undefined モード)', () => {
  it('既定の undefined モードでは未初期化レジスタ・FR・DS 領域・未使用メモリをハイフンで表示すること', () => {
    const src = ['MAIN    START', '        RET', 'BUF     DS      2', '        END'].join('\n');
    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const bufSym = prog.symbols.find((s) => s.name === 'BUF')!;

    assert.equal(formatSymWordHex(vm.getGrWord(0)), '----');
    assert.equal(formatSymWordHex(vm.peekMemoryWord(bufSym.address)), '----');
    assert.equal(formatSymWordHex(vm.peekMemoryWord(0x1000)), '----');

    const regs = vm.formatRegisters();
    assert.ok(regs.some((l) => l.includes('GR0 #----(  ----)')));
    assert.ok(regs.some((l) => l.includes('FR  ---  ( ----) <OSZ>')));

    const dump = vm.formatMemoryDump(bufSym.address, 4);
    assert.ok(dump[0].includes('---- ---- ---- ----'));
    assert.ok(dump[0].endsWith('  ----'));
  });

  it('XOR GR1,GR1 / SUBA GR1,GR1 / SUBL GR1,GR1 で不定レジスタが確実に 0 (#0000) へ確定すること', async () => {
    const src = [
      'MAIN    START',
      '        XOR     GR1,GR1',
      '        SUBA    GR2,GR2',
      '        SUBL    GR3,GR3',
      '        RET',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const { io, warnings } = createTestIO();

    await vm.step(io); // XOR GR1,GR1
    assert.equal(vm.getGrWord(1).concrete, 0x0000);
    assert.deepEqual(vm.fr, { of: 0, sf: 0, zf: 1 });

    await vm.step(io); // SUBA GR2,GR2
    assert.equal(vm.getGrWord(2).concrete, 0x0000);
    assert.deepEqual(vm.fr, { of: 0, sf: 0, zf: 1 });

    await vm.step(io); // SUBL GR3,GR3
    assert.equal(vm.getGrWord(3).concrete, 0x0000);
    assert.deepEqual(vm.fr, { of: 0, sf: 0, zf: 1 });
    assert.equal(warnings.length, 0);
  });

  it('AND #03FF で #0--- と部分確定表示され、AND #FF00 後に AND #00FF で #0000 へ確定すること', async () => {
    const src = [
      'MAIN    START',
      '        AND     GR1,=#03FF',
      '        AND     GR2,=#FF00',
      '        AND     GR2,=#00FF',
      '        RET',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const { io } = createTestIO();

    await vm.step(io); // AND GR1,=#03FF
    assert.equal(formatSymWordHex(vm.getGrWord(1)), '0---');

    await vm.step(io); // AND GR2,=#FF00
    assert.equal(formatSymWordHex(vm.getGrWord(2)), '--00');

    await vm.step(io); // AND GR2,=#00FF
    assert.equal(vm.getGrWord(2).concrete, 0x0000);
    assert.equal(formatSymWordHex(vm.getGrWord(2)), '0000');
    assert.deepEqual(vm.fr, { of: 0, sf: 0, zf: 1 });
  });

  it('同一アドレスからの LD 後に XOR / SUBA / CPA / x OR ~x を実行しても数学的恒等式が保証されること', async () => {
    const src = [
      'MAIN    START',
      '        LD      GR1,BUF',
      '        LD      GR2,BUF',
      '        XOR     GR1,GR2', // 同一アドレス読込の XOR -> #0000
      '        LD      GR3,BUF',
      '        ST      GR3,TMP',
      '        LD      GR4,TMP',
      '        SUBA    GR3,GR4', // 別メモリ経由コピー後の減算 -> #0000
      '        LD      GR5,BUF',
      '        PUSH    0,GR5',
      '        POP     GR6',
      '        CPA     GR5,GR6', // スタック経由コピー後の比較 -> ZF=1
      '        JZE     OK',
      '        LAD     GR7,99',
      '        JUMP    DONE',
      'OK      LAD     GR7,42',
      '        LD      GR5,BUF',
      '        LD      GR6,GR5',
      '        XOR     GR5,=#FFFF',
      '        OR      GR5,GR6', // x OR ~x -> #FFFF
      'DONE    RET',
      'BUF     DS      1',
      'TMP     DS      1',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const { io, branchPrompts, warnings } = createTestIO();

    const reason = await vm.run(io);
    assert.equal(reason, 'halted');
    assert.equal(branchPrompts.length, 0); // ZF=1 が確定しているためプロンプト不要
    assert.equal(warnings.length, 0);
    assert.equal(vm.getGrWord(1).concrete, 0x0000);
    assert.equal(vm.getGrWord(3).concrete, 0x0000);
    assert.equal(vm.getGrWord(7).concrete, 42);
    assert.equal(vm.getGrWord(5).concrete, 0xffff);
  });

  it('不定フラグでの条件分岐は警告し、ユーザー選択 (jump / fallthrough / stop) に従って動作すること', async () => {
    const src = [
      'MAIN    START',
      '        LD      GR1,BUF',
      '        JZE     TAKEN',
      '        LAD     GR2,1',
      '        JUMP    DONE',
      'TAKEN   LAD     GR2,2',
      'DONE    RET',
      'BUF     DS      1',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);

    // 1. jump 選択
    const vmJump = new Comet2VM(prog);
    const ioJump = createTestIO({ branchDecision: () => 'jump' });
    assert.equal(await vmJump.run(ioJump.io), 'halted');
    assert.equal(ioJump.branchPrompts.length, 1);
    assert.equal(ioJump.branchPrompts[0].mnemonic, 'JZE');
    assert.ok(ioJump.warnings.some((w) => w.includes('JZE') && w.includes('不定')));
    assert.equal(vmJump.getGrWord(2).concrete, 2);

    // 2. fallthrough 選択
    const vmFall = new Comet2VM(prog);
    const ioFall = createTestIO({ branchDecision: () => 'fallthrough' });
    assert.equal(await vmFall.run(ioFall.io), 'halted');
    assert.equal(ioFall.branchPrompts.length, 1);
    assert.equal(vmFall.getGrWord(2).concrete, 1);

    // 3. stop 選択
    const vmStop = new Comet2VM(prog);
    const ioStop = createTestIO({ branchDecision: () => 'stop' });
    assert.equal(await vmStop.run(ioStop.io), 'undefinedBranchStopped');
    assert.equal(ioStop.branchPrompts.length, 1);
    assert.equal(vmStop.pr, 0x0002); // JZE 命令位置に留まること
  });

  it('不定アドレスへのメモリアクセスは警告付きで続行し、不定アドレスジャンプ・不定命令フェッチは停止すること', async () => {
    // 不定アドレスへの LD / ST は続行
    const memSrc = [
      'MAIN    START',
      '        LD      GR1,0,GR2',
      '        ST      GR1,0,GR3',
      '        LAD     GR4,7',
      '        RET',
      '        END',
    ].join('\n');
    const memProg = assembleCasl2(memSrc);
    const memVm = new Comet2VM(memProg);
    const memIo = createTestIO();
    assert.equal(await memVm.run(memIo.io), 'halted');
    assert.equal(memVm.getGrWord(4).concrete, 7);
    assert.equal(memIo.warnings.length, 2);

    // 不定アドレスへの JUMP / CALL / RET は停止
    const jmpSrc = ['MAIN    START', '        JUMP    0,GR2', '        END'].join('\n');
    const jmpVm = new Comet2VM(assembleCasl2(jmpSrc));
    const jmpIo = createTestIO();
    assert.equal(await jmpVm.run(jmpIo.io), 'undefinedJump');
    assert.equal(jmpVm.pr, 0x0000);
    assert.ok(jmpIo.warnings.some((w) => w.includes('JUMP')));

    const callSrc = ['MAIN    START', '        CALL    0,GR2', '        END'].join('\n');
    const callVm = new Comet2VM(assembleCasl2(callSrc));
    const callIo = createTestIO();
    assert.equal(await callVm.run(callIo.io), 'undefinedJump');
    assert.equal(callVm.sp, 0xff00); // CALL 失敗時に SP を壊さないこと

    const retSrc = [
      'MAIN    START',
      '        POP     GR0',
      '        PUSH    0,GR2',
      '        RET',
      '        END',
    ].join('\n');
    const retVm = new Comet2VM(assembleCasl2(retSrc));
    const retIo = createTestIO();
    assert.equal(await retVm.run(retIo.io), 'undefinedJump');

    // 不定命令フェッチ（DS 領域へジャンプ）は停止
    const fetchSrc = [
      'MAIN    START',
      '        JUMP    UNINIT',
      'UNINIT  DS      1',
      '        END',
    ].join('\n');
    const fetchVm = new Comet2VM(assembleCasl2(fetchSrc));
    const fetchIo = createTestIO();
    assert.equal(await fetchVm.run(fetchIo.io), 'undefinedInstruction');
    assert.equal(fetchVm.pr, 0x0002);
  });

  it('BddManager のノード上限超過時も例外を出さず BDD_UNKNOWN へ安全にフォールバックすること', () => {
    const bdd = new BddManager(8);
    const w1 = bdd.freshWord();
    const w2 = bdd.freshWord();
    // 上限 (8ノード) を超えているため、これ以降の複合演算は BDD_UNKNOWN になりつつ Known-Bits は維持する
    const added = bdd.wordAdd(w1, w2, 'addl');
    const masked = bdd.wordAnd(added.result, concreteWord(0x00ff));
    assert.equal(formatSymWordHex(masked), '00--');
    assert.equal(bdd.and(BDD_UNKNOWN, BDD_FALSE), BDD_FALSE);
    assert.equal(bdd.or(BDD_UNKNOWN, BDD_TRUE), BDD_TRUE);
  });

  it('全 uninitializedFill モードでスタック底が #==== となり、通常 RET で OS 復帰すること', async () => {
    const modes: UninitializedFill[] = ['undefined', 'zero', 'ones', 'random', 'randomNonZero'];
    const src = ['MAIN    START', '        RET', '        END'].join('\n');
    const prog = assembleCasl2(src);

    for (const mode of modes) {
      const vm = new Comet2VM(prog, { uninitializedFill: mode, randomSeed: 7 });
      const osWord = vm.peekMemoryWord(DEFAULT_STACK_BASE);
      assert.equal(osWord.isOsReturn, true, `mode=${mode}`);
      assert.equal(formatSymWordHex(osWord), '====', `mode=${mode}`);

      const dump = vm.formatMemoryDump(DEFAULT_STACK_BASE, 1);
      assert.ok(dump[0].includes('FF00: ===='), `mode=${mode}, dump=${dump[0]}`);
      assert.ok(dump[0].endsWith('  ='), `mode=${mode}, dump=${dump[0]}`);

      const { io } = createTestIO();
      const reason = await vm.run(io);
      assert.equal(reason, 'halted', `mode=${mode}`);
      assert.equal(vm.status, 'halted', `mode=${mode}`);
      assert.equal(vm.getPrWord().isOsReturn, true, `mode=${mode}`);
      const regs = vm.formatRegisters();
      assert.ok(
        regs.some((l) => l.startsWith('PR  #==== [ (OS)')),
        `mode=${mode}, regs=${regs[0]}`
      );
    }
  });

  it('SP の位置に関わらず #==== への RET / JUMP / CALL / 条件分岐で OS 復帰すること', async () => {
    const modes: UninitializedFill[] = ['undefined', 'zero'];

    for (const mode of modes) {
      // 1. SP をずらして #==== を再 PUSH し RET
      const shiftedRetSrc = [
        'MAIN    START',
        '        POP     GR1',
        '        PUSH    #1234',
        '        PUSH    0,GR1',
        '        RET',
        '        END',
      ].join('\n');
      const vmRet = new Comet2VM(assembleCasl2(shiftedRetSrc), { uninitializedFill: mode });
      assert.equal(await vmRet.run(createTestIO().io), 'halted', `RET mode=${mode}`);
      assert.equal(vmRet.sp, DEFAULT_STACK_BASE);
      assert.equal(vmRet.getPrWord().isOsReturn, true);

      // 2. メモリ (ST/LD) 経由で #==== を GR2 に載せて JUMP 0,GR2
      const jumpSrc = [
        'MAIN    START',
        '        POP     GR1',
        '        ST      GR1,SAVED',
        '        LD      GR2,SAVED',
        '        JUMP    0,GR2',
        'SAVED   DS      1',
        '        END',
      ].join('\n');
      const vmJump = new Comet2VM(assembleCasl2(jumpSrc), { uninitializedFill: mode });
      assert.equal(await vmJump.run(createTestIO().io), 'halted', `JUMP mode=${mode}`);
      assert.equal(vmJump.getPrWord().isOsReturn, true);

      // 3. #==== を CALL 0,GR2（戻り番地がスタックに積まれて OS 復帰）
      const callSrc = [
        'MAIN    START',
        '        LD      GR2,0,GR7',
        '        POP     GR2',
        '        CALL    0,GR2',
        '        END',
      ].join('\n');
      const callProg = assembleCasl2(callSrc);
      const vmCall = new Comet2VM(callProg, { uninitializedFill: mode });
      const { io: callIo } = createTestIO();
      vmCall.gr[7] = 0x0000;
      const callReason = await vmCall.run(callIo);
      assert.equal(callReason, 'halted', `CALL mode=${mode}`);
      assert.equal(vmCall.sp, DEFAULT_STACK_BASE);
      // CALL の次の番地 (LD=2, POP=1, CALL=2 -> #0005) がスタックに積まれていること
      assert.equal(vmCall.peekMemoryWord(DEFAULT_STACK_BASE).concrete, 0x0005);
      assert.equal(vmCall.getPrWord().isOsReturn, true);

      // 4. 条件分岐 JZE 0,GR2（成立時）で OS 復帰
      const jzeSrc = [
        'MAIN    START',
        '        POP     GR2',
        '        XOR     GR1,GR1',
        '        JZE     0,GR2',
        '        END',
      ].join('\n');
      const vmJze = new Comet2VM(assembleCasl2(jzeSrc), { uninitializedFill: mode });
      assert.equal(await vmJze.run(createTestIO().io), 'halted', `JZE mode=${mode}`);
      assert.equal(vmJze.getPrWord().isOsReturn, true);
    }
  });

  it('全 uninitializedFill モードで #==== 同士の XOR / SUBA / SUBL が 0 に確定し CPA で ZF=1 となること', async () => {
    const modes: UninitializedFill[] = ['undefined', 'zero', 'ones', 'random', 'randomNonZero'];
    const src = [
      'MAIN    START',
      '        POP     GR1',
      '        PUSH    0,GR1',
      '        LD      GR2,GR1',
      '        XOR     GR2,GR1',
      '        LD      GR3,GR1',
      '        SUBA    GR3,GR1',
      '        LD      GR4,GR1',
      '        SUBL    GR4,GR1',
      '        CPA     GR1,GR1',
      '        JZE     OK',
      '        LAD     GR5,99',
      '        JUMP    DONE',
      'OK      LAD     GR5,42',
      'DONE    RET',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);

    for (const mode of modes) {
      const vm = new Comet2VM(prog, { uninitializedFill: mode, randomSeed: 11 });
      const { io, branchPrompts } = createTestIO();
      const reason = await vm.run(io);
      assert.equal(reason, 'halted', `mode=${mode}`);
      assert.equal(branchPrompts.length, 0, `mode=${mode}`);
      assert.equal(vm.getGrWord(2).concrete, 0x0000, `XOR mode=${mode}`);
      assert.equal(vm.getGrWord(3).concrete, 0x0000, `SUBA mode=${mode}`);
      assert.equal(vm.getGrWord(4).concrete, 0x0000, `SUBL mode=${mode}`);
      assert.equal(vm.getGrWord(5).concrete, 42, `CPA mode=${mode}`);
    }
  });

  it('#==== の可逆演算後は OS 復帰し、変質後は undefinedJump で停止すること', async () => {
    // 可逆: +1 -> -1 で #==== に戻る
    const addSubSrc = [
      'MAIN    START',
      '        POP     GR1',
      '        LAD     GR1,1,GR1',
      '        LAD     GR1,-1,GR1',
      '        JUMP    0,GR1',
      '        END',
    ].join('\n');
    const vmAddSub = new Comet2VM(assembleCasl2(addSubSrc));
    assert.equal(await vmAddSub.run(createTestIO().io), 'halted');
    assert.equal(vmAddSub.getPrWord().isOsReturn, true);

    // 可逆: XOR #FFFF を 2 回で #==== に戻る
    const xorTwiceSrc = [
      'MAIN    START',
      '        POP     GR1',
      '        XOR     GR1,=#FFFF',
      '        XOR     GR1,=#FFFF',
      '        JUMP    0,GR1',
      '        END',
    ].join('\n');
    const vmXorTwice = new Comet2VM(assembleCasl2(xorTwiceSrc));
    assert.equal(await vmXorTwice.run(createTestIO().io), 'halted');
    assert.equal(vmXorTwice.getPrWord().isOsReturn, true);

    // 変質: #==== + 1 は OS 復帰しない
    const plusOneSrc = [
      'MAIN    START',
      '        POP     GR1',
      '        LAD     GR1,1,GR1',
      '        JUMP    0,GR1',
      '        END',
    ].join('\n');
    const vmPlusOne = new Comet2VM(assembleCasl2(plusOneSrc));
    assert.equal(await vmPlusOne.run(createTestIO().io), 'undefinedJump');

    // 変質: AND #00FF を RET に渡しても OS 復帰しない
    const maskSrc = [
      'MAIN    START',
      '        POP     GR1',
      '        AND     GR1,=#00FF',
      '        PUSH    0,GR1',
      '        RET',
      '        END',
    ].join('\n');
    const vmMask = new Comet2VM(assembleCasl2(maskSrc));
    assert.equal(await vmMask.run(createTestIO().io), 'undefinedJump');
  });
});
