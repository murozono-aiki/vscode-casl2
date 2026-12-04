import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assembleCasl2 } from '../../comet2/assembler';
import { disassembleInstruction, disassembleRange } from '../../comet2/disassembler';
import { Comet2VM } from '../../comet2/vm';

describe('disassembler (COMET II 逆アセンブラ)', () => {
  it('各種命令形式を正しく逆アセンブルできること', () => {
    const src = [
      'MAIN    START',
      '        LAD     GR1,#000F',
      '        ADDA    GR1,GR2',
      '        LD      GR3,VAL,GR1',
      '        JUMP    MAIN',
      '        POP     GR4',
      '        RET',
      'VAL     DC      #9999',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    const vm = new Comet2VM(prog);

    assert.equal(disassembleInstruction(vm.memory, 0x0000).text, 'LAD     GR1, #000F');
    assert.equal(disassembleInstruction(vm.memory, 0x0002).text, 'ADDA    GR1, GR2');
    assert.equal(disassembleInstruction(vm.memory, 0x0003).text, 'LD      GR3, #0009, GR1');
    assert.equal(disassembleInstruction(vm.memory, 0x0005).text, 'JUMP    #0000');
    assert.equal(disassembleInstruction(vm.memory, 0x0007).text, 'POP     GR4');
    assert.equal(disassembleInstruction(vm.memory, 0x0008).text, 'RET');
    assert.equal(disassembleInstruction(vm.memory, 0x0009).text, 'DC      #9999');

    const rangeLines = disassembleRange(vm.memory, 0x0000, 10);
    assert.ok(rangeLines[0].startsWith('0000: 1210 000F'));
  });
});
