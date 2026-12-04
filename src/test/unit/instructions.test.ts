import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASL2_INDEX_REGISTERS,
  CASL2_INSTRUCTIONS,
  CASL2_REGISTERS,
  getInstructionSpec,
  isKnownMnemonic,
  isRegister,
} from '../../casl2/instructions';

describe('instructions (IPA FE CASL2 仕様準拠チェック)', () => {
  it('機械語28命令・擬似命令4命令・マクロ4命令の合計36命令を定義していること', () => {
    const machine = CASL2_INSTRUCTIONS.filter((i) => i.category === 'machine');
    const directive = CASL2_INSTRUCTIONS.filter((i) => i.category === 'directive');
    const macro = CASL2_INSTRUCTIONS.filter((i) => i.category === 'macro');

    assert.equal(machine.length, 28);
    assert.equal(directive.length, 4);
    assert.equal(macro.length, 4);
    assert.equal(CASL2_INSTRUCTIONS.length, 36);
  });

  it('汎用レジスタ GR0〜GR7 を認識し、非標準の GR8 や特殊レジスタ名は汎用レジスタ扱いしないこと', () => {
    assert.equal(CASL2_REGISTERS.length, 8);
    assert.equal(CASL2_INDEX_REGISTERS.length, 7);
    assert.equal(CASL2_INDEX_REGISTERS.includes('GR0'), false);

    for (let i = 0; i <= 7; i += 1) {
      assert.equal(isRegister(`GR${i}`), true);
      assert.equal(isRegister(`gr${i}`), true);
    }
    assert.equal(isRegister('GR8'), false);
    assert.equal(isRegister('PR'), false);
    assert.equal(isRegister('SP'), false);
    assert.equal(isRegister('FR'), false);
  });

  it('主要命令のカテゴリ判定と非標準命令 (JMP 等) の除外が正しいこと', () => {
    assert.equal(isKnownMnemonic('LD'), true);
    assert.equal(isKnownMnemonic('adda'), true);
    assert.equal(isKnownMnemonic('START'), true);
    assert.equal(isKnownMnemonic('RPUSH'), true);

    // FE CASL2 仕様の無条件分岐は JUMP であり JMP ではない
    assert.equal(isKnownMnemonic('JUMP'), true);
    assert.equal(isKnownMnemonic('JMP'), false);

    assert.equal(getInstructionSpec('DC')?.category, 'directive');
    assert.equal(getInstructionSpec('IN')?.category, 'macro');
    assert.equal(getInstructionSpec('CALL')?.category, 'machine');
    assert.equal(getInstructionSpec('UNKNOWN'), undefined);
  });
});
