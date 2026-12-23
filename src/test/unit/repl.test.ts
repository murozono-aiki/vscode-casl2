import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assembleCasl2 } from '../../comet2/assembler';
import { Comet2Repl } from '../../comet2/repl';
import { Comet2IO } from '../../comet2/types';
import { Comet2VM } from '../../comet2/vm';

describe('Comet2Repl (対話型 COMET2 コマンド)', () => {
  it('b / i / r / s / p / du / st / m / j / di / d / h / q がすべて仕様どおり動作すること', async () => {
    const src = [
      'TEST    START',
      '        LAD     GR1,10',
      '        LAD     GR2,20',
      '        ADDA    GR1,GR2',
      '        RET',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const repl = new Comet2Repl(vm, prog);
    const io: Comet2IO = {
      readLine: async () => null,
      writeLine: () => undefined,
    };

    // s (step 1) -> 空行＋レジスタ出力付き
    const initSt = await repl.executeCommand('st 1', io);
    assert.ok(initSt.outputLines[0].includes('FF00: ===='));

    const s1 = await repl.executeCommand('s', io);
    assert.equal(vm.gr[1], 10);
    assert.equal(s1.outputLines[0], '');
    assert.ok(s1.outputLines[1].startsWith('PR  #0002'));

    // b #0004 (ADDA の位置) & i
    const b1 = await repl.executeCommand('b #0004', io);
    assert.ok(b1.outputLines[0].includes('#0004'));
    const info = await repl.executeCommand('i', io);
    assert.ok(info.outputLines[0].includes('#1: #0004'));

    // r -> ブレークポイント #0004 で停止（停止メッセージ後に空行＋レジスタ表示）
    const run1 = await repl.executeCommand('r', io);
    assert.ok(run1.outputLines[0].includes('#0004'));
    assert.equal(run1.outputLines[1], '');
    assert.ok(run1.outputLines[2].startsWith('PR  #0004'));
    assert.equal(vm.gr[2], 20);

    // d (全削除) & r -> 最後まで完了
    await repl.executeCommand('d', io);
    const run2 = await repl.executeCommand('r', io);
    assert.ok(run2.outputLines[0].includes('正常終了'));
    assert.equal(vm.gr[1], 30);

    // m / du / st / di / j / p / h / q
    await repl.executeCommand('m #0100 #ABCD', io);
    const du = await repl.executeCommand('du #0100', io);
    assert.ok(du.outputLines[0].includes('0100: ABCD'));
    assert.equal(du.outputLines.length, 5); // 既定 5行 * 8語 = 40語

    const st = await repl.executeCommand('st', io);
    assert.equal(st.outputLines.length, 5);

    const di = await repl.executeCommand('di #0000', io);
    assert.ok(di.outputLines[0].includes('LAD'));

    const j = await repl.executeCommand('j #0000', io);
    assert.ok(j.outputLines[0].includes('#0000'));

    const p = await repl.executeCommand('p', io);
    assert.ok(p.outputLines[0].startsWith('PR  '));
    assert.ok(p.outputLines.some((l) => l.startsWith('GR0')));
    assert.ok(p.outputLines.some((l) => l.includes('<OSZ>')));

    const duDefault = await repl.executeCommand('du', io);
    assert.equal(duDefault.outputLines.length, 5);

    const duExplicit = await repl.executeCommand('du #0010 10', io);
    assert.equal(duExplicit.outputLines.length, 2);
    assert.ok(duExplicit.outputLines[0].startsWith('0010:'));

    const du128 = await repl.executeCommand('du #0010 128', io);
    assert.equal(du128.outputLines.length, 16);

    const st64 = await repl.executeCommand('st 64', io);
    assert.equal(st64.outputLines.length, 8);

    const badDu = await repl.executeCommand('du #0010 abc', io);
    assert.ok(badDu.outputLines[0].includes('語数'));

    const customRepl = new Comet2Repl(vm, prog, { defaultDumpLines: 4 });
    const duCustom = await customRepl.executeCommand('du #0000', io);
    assert.equal(duCustom.outputLines.length, 4);
    const stCustom = await customRepl.executeCommand('st', io);
    assert.equal(stCustom.outputLines.length, 4);

    const h = await repl.executeCommand('h', io);
    assert.ok(h.outputLines.some((l) => l.includes('disasm')));
    assert.ok(h.outputLines.some((l) => l.includes('du (dump) [ADDR [N]]')));

    const q = await repl.executeCommand('q', io);
    assert.equal(q.shouldQuit, true);
  });

  it('s / r の print (レジスタ表示) の直前に空行が挿入されること', async () => {
    const outSrc = [
      'MAIN    START',
      '        OUT     MSG,LEN',
      '        RET',
      "MSG     DC      'HI'",
      'LEN     DC      2',
      '        END',
    ].join('\n');

    const outProg = assembleCasl2(outSrc);
    const outVm = new Comet2VM(outProg);
    const outRepl = new Comet2Repl(outVm, outProg);
    const outputs: string[] = [];
    const io: Comet2IO = {
      readLine: async () => null,
      writeLine: (text) => outputs.push(text),
    };

    // OUT (マクロ展開で7命令: PUSH, PUSH, LAD, LAD, SVC, POP, POP) を含むステップ実行後のレジスタ表示前に空行があること
    const sOut = await outRepl.executeCommand('s 7', io);
    assert.deepEqual(outputs, ['HI']);
    assert.equal(sOut.outputLines[0], '');
    assert.ok(sOut.outputLines[1].startsWith('PR  '));

    // RET により halted 到達時も完了メッセージとレジスタ表示の間に空行があり、PR は #==== [ (OS) ] 表示であること
    const sHalt = await outRepl.executeCommand('s', io);
    assert.ok(sHalt.outputLines[0].includes('正常終了'));
    assert.equal(sHalt.outputLines[1], '');
    assert.ok(sHalt.outputLines[2].startsWith('PR  #==== [ (OS)'));
    assert.ok(!sHalt.outputLines.some((l) => l.includes('#FFFF')));

    // r で maxSteps 停止した場合もレジスタ表示前に空行があること
    const loopSrc = ['MAIN    START', 'LOOP    JUMP    LOOP', '        END'].join('\n');
    const loopProg = assembleCasl2(loopSrc);
    const loopVm = new Comet2VM(loopProg, { maxSteps: 10 });
    const loopRepl = new Comet2Repl(loopVm, loopProg);
    const rMax = await loopRepl.executeCommand('r', io);
    assert.ok(rMax.outputLines[0].includes('最大実行ステップ数'));
    assert.equal(rMax.outputLines[1], '');
    assert.ok(rMax.outputLines[2].startsWith('PR  '));
  });
});
