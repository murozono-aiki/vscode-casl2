import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assembleCasl2 } from '../../comet2/assembler';
import { formatSymWordHex } from '../../comet2/symbolic';
import { Comet2IO } from '../../comet2/types';
import { Comet2VM, DEFAULT_STACK_BASE } from '../../comet2/vm';

function createBufferIO(inputs: Array<string | null> = []): {
  io: Comet2IO;
  outputs: string[];
} {
  let idx = 0;
  const outputs: string[] = [];
  return {
    io: {
      readLine: async () => (idx < inputs.length ? inputs[idx++] : null),
      writeLine: (text: string) => outputs.push(text),
    },
    outputs,
  };
}

describe('Comet2VM (IPA COMET II 仮想マシン)', () => {
  it('IPA PDF 参考資料4「COUNT1」プログラムを正しく実行しビット数を数えられること', async () => {
    const count1 = [
      'COUNT1  START',
      '        PUSH    0,GR1',
      '        PUSH    0,GR2',
      '        SUBA    GR2,GR2',
      '        AND     GR1,GR1',
      '        JZE     RETURN',
      'MORE    LAD     GR2,1,GR2',
      '        LAD     GR0,-1,GR1',
      '        AND     GR1,GR0',
      '        JNZ     MORE',
      'RETURN  LD      GR0,GR2',
      '        POP     GR2',
      '        POP     GR1',
      '        RET',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(count1);
    assert.deepEqual(prog.errors, []);

    const vm = new Comet2VM(prog);
    vm.gr[1] = 0b10110100_00010011; // '1' ビットが 7 個
    vm.gr[2] = 0x1234;
    const { io } = createBufferIO();

    const reason = await vm.run(io);
    assert.equal(reason, 'halted');
    assert.equal(vm.gr[0], 7);
    assert.equal(vm.gr[1], 0b10110100_00010011);
    assert.equal(vm.gr[2], 0x1234);
  });

  it('IN / OUT マクロおよび EOF (-1) と上位8ビット無視仕様が正しく動作すること', async () => {
    const src = [
      'MAIN    START',
      '        IN      IBUF,ILEN',
      '        LD      GR1,ILEN',
      '        JMI     ISEOF',
      '        OUT     IBUF,ILEN',
      '        JUMP    DONE',
      'ISEOF   OUT     EOFMSG,EOFLEN',
      'DONE    RET',
      'IBUF    DS      256',
      'ILEN    DS      1',
      "EOFMSG  DC      'EOF'",
      'EOFLEN  DC      3',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    const vm1 = new Comet2VM(prog);
    const io1 = createBufferIO(['HELLO ｱｲｳ']);
    assert.equal(await vm1.run(io1.io), 'halted');
    assert.deepEqual(io1.outputs, ['HELLO ｱｲｳ']);

    const vm2 = new Comet2VM(prog);
    const io2 = createBufferIO([null]);
    assert.equal(await vm2.run(io2.io), 'halted');
    assert.deepEqual(io2.outputs, ['EOF']);
  });

  it('シフト演算 (SLA/SRA/SLL/SRL) の符号保存・OFビット設定が IPA 仕様どおりであること', async () => {
    const src = [
      'MAIN    START',
      '        LD      GR1,=#C001',
      '        SLA     GR1,1', // 符号1維持、bit14(=1)がOFへ -> #8002, OF=1, SF=1
      '        LD      GR2,=#8001',
      '        SRA     GR2,1', // 符号1維持、bit0(=1)がOFへ -> #C000, OF=1, SF=1
      '        LD      GR3,=#8001',
      '        SLL     GR3,1', // 論理左シフト -> #0002, OF=1
      '        LD      GR4,=#8001',
      '        SRL     GR4,1', // 論理右シフト -> #4000, OF=1
      '        RET',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const { io } = createBufferIO();

    await vm.step(io); // LD GR1
    await vm.step(io); // SLA
    assert.equal(vm.gr[1], 0x8002);
    assert.deepEqual(vm.fr, { of: 1, sf: 1, zf: 0 });

    await vm.step(io); // LD GR2
    await vm.step(io); // SRA
    assert.equal(vm.gr[2], 0xc000);
    assert.deepEqual(vm.fr, { of: 1, sf: 1, zf: 0 });

    await vm.step(io); // LD GR3
    await vm.step(io); // SLL
    assert.equal(vm.gr[3], 0x0002);
    assert.deepEqual(vm.fr, { of: 1, sf: 0, zf: 0 });

    await vm.step(io); // LD GR4
    await vm.step(io); // SRL
    assert.equal(vm.gr[4], 0x4000);
    assert.deepEqual(vm.fr, { of: 1, sf: 0, zf: 0 });
  });

  it('uninitializedFill 設定 ("zero" / "ones" / "random") が未指定レジスタ・DS 領域・未使用メモリへ反映されること', () => {
    const src = [
      'MAIN    START',
      '        RET',
      'BUF     DS      4',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);
    const bufSym = prog.symbols.find((s) => s.name === 'BUF')!;

    const vmZero = new Comet2VM(prog, { uninitializedFill: 'zero' });
    assert.equal(vmZero.gr[0], 0x0000);
    assert.equal(vmZero.memory[bufSym.address], 0x0000);
    assert.equal(vmZero.memory[0x1000], 0x0000);

    const vmOnes = new Comet2VM(prog, { uninitializedFill: 'ones' });
    assert.equal(vmOnes.gr[0], 0xffff);
    assert.equal(vmOnes.memory[bufSym.address], 0xffff);
    assert.equal(vmOnes.memory[0x1000], 0xffff);
    assert.deepEqual(vmOnes.fr, { of: 1, sf: 1, zf: 1 });

    const vmRand = new Comet2VM(prog, { uninitializedFill: 'random', randomSeed: 12345 });
    const distinctRegs = new Set(Array.from(vmRand.gr));
    assert.ok(distinctRegs.size > 1);
    assert.notEqual(vmRand.memory[bufSym.address], vmRand.memory[bufSym.address + 1]);

    const vmControlled = new Comet2VM(undefined, {
      uninitializedFill: 'randomNonZero',
      randomSeed: 42,
    });
    assert.equal(vmControlled.fr.of, 1);
    for (let addr = 0; addr < vmControlled.memory.length; addr += 1) {
      if (addr === DEFAULT_STACK_BASE) {
        const osWord = vmControlled.peekMemoryWord(DEFAULT_STACK_BASE);
        assert.equal(osWord.isOsReturn, true);
        assert.equal(formatSymWordHex(osWord), '====');
      } else {
        assert.notEqual(vmControlled.memory[addr], 0x0000);
      }
    }
    for (let r = 0; r < 8; r += 1) {
      assert.notEqual(vmControlled.gr[r], 0x0000);
    }
    assert.ok(new Set(Array.from(vmControlled.gr)).size > 1);

    const vmLoadedControlled = new Comet2VM(prog, {
      uninitializedFill: 'randomNonZero',
      randomSeed: 99,
    });
    assert.equal(vmLoadedControlled.fr.of, 1);
    assert.equal(vmLoadedControlled.memory[0x0000], 0x8100); // RET 命令自体は維持されること
    for (let offset = 0; offset < 4; offset += 1) {
      assert.notEqual(vmLoadedControlled.memory[bufSym.address + offset], 0x0000);
    }
    assert.notEqual(vmLoadedControlled.memory[0x1000], 0x0000);

    const sfValues = new Set<number>();
    const zfValues = new Set<number>();
    for (let seed = 1; seed <= 30; seed += 1) {
      const trial = new Comet2VM(prog, {
        uninitializedFill: 'randomNonZero',
        randomSeed: seed,
      });
      assert.equal(trial.fr.of, 1);
      sfValues.add(trial.fr.sf);
      zfValues.add(trial.fr.zf);
    }
    assert.deepEqual(sfValues, new Set([0, 1]));
    assert.deepEqual(zfValues, new Set([0, 1]));
  });

  it('maxSteps 上限により無限ループを安全に停止できること', async () => {
    const src = [
      'MAIN    START',
      'LOOP    JUMP    LOOP',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog, { maxSteps: 50 });
    const { io } = createBufferIO();

    const reason = await vm.run(io);
    assert.equal(reason, 'maxSteps');
    assert.equal(vm.stepCount, 50);
  });

  it('formatRegisters が FR に <OSZ> 表記を付与し、部分行のダンプ列が整列されること', async () => {
    const src = [
      'MAIN    START',
      '        LAD     GR1,-1',
      '        RET',
      '        END',
    ].join('\n');
    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);
    const { io } = createBufferIO();

    vm.fr = { of: 1, sf: 0, zf: 1 };

    const regLines = vm.formatRegisters();
    const frLine = regLines.find((l) => l.includes('FR'));
    assert.ok(frLine);
    assert.ok(frLine.includes('FR  101  (    5) <OSZ>'), `Got: ${frLine}`);

    const partialDump = vm.formatMemoryDump(0x0000, 10);
    assert.equal(partialDump.length, 2);
    // 1行目 (8語) と 2行目 (2語) の ASCII 列開始位置 (index 45) が揃うこと
    assert.equal(partialDump[0].length, 55);
    assert.equal(partialDump[1].slice(0, 6), '0008: ');
    assert.equal(partialDump[1].slice(45, 47), '  ');
    assert.equal(partialDump[1].length, 49);

    await vm.run(io);
  });
});
