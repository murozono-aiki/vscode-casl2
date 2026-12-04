import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateCasl2Document } from '../../casl2/validator';

describe('validator (IPA FE CASL2 仕様準拠の静的検証)', () => {
  it('標準的な IPA CASL2 プログラムに対して診断エラー・警告が 0 件であること', () => {
    const validProgram = [
      'MAIN    START   BEGIN       ; 開始',
      'BEGIN   RPUSH',
      '        LD      GR1,VAL1',
      '        LAD     GR2,-1,GR1',
      '        ADDA    GR1,=10',
      '        ADDL    GR1,=#00FF',
      "        LD      GR3,='A'",
      '        PUSH    0,GR1',
      '        POP     GR4',
      '        CALL    SUB1',
      '        IN      IBUF,ILEN',
      '        OUT     OBUF,OLEN',
      '        RPOP',
      '        RET',
      'VAL1    DC      100,-1,#00FF',
      "MSG     DC      'IT''S, OK'",
      'GROUP   DC      BEGIN',
      'IBUF    DS      256',
      'ILEN    DS      1',
      'OBUF    DS      0',
      'OLEN    DS      1',
      '        END',
      '',
      'SUB1    START',
      '        LD      GR0,GR1',
      '        LD      GR1,GROUP',
      '        NOP',
      '        RET',
      '        END',
    ].join('\n');

    const diags = validateCasl2Document(validProgram);
    assert.deepEqual(diags, []);
  });

  it('ラベル仕様違反（数字開始・9文字以上・小文字・記号・予約レジスタ名・重複）を検出すること', () => {
    const source = [
      'MAIN    START',
      '1BAD    NOP',
      'TOOLONGLB NOP',
      'lower   NOP',
      'GR1     NOP',
      'DUP     NOP',
      'DUP     RET',
      '        END',
    ].join('\n');

    const diags = validateCasl2Document(source);
    const codes = diags.map((d) => d.code);
    assert.ok(codes.includes('CASL2-E011')); // 1BAD, lower
    assert.ok(codes.includes('CASL2-E012')); // TOOLONGLB (9文字)
    assert.ok(codes.includes('CASL2-E010')); // GR1
    assert.ok(codes.includes('CASL2-E015')); // DUP 重複
  });

  it('命令コード違反（JMP 等の未定義命令・小文字命令・単独ラベル）を検出すること', () => {
    const source = [
      'MAIN    START',
      '        JMP     MAIN',
      '        ld      GR1,GR2',
      'ONLYLBL',
      '        END',
    ].join('\n');

    const diags = validateCasl2Document(source);
    assert.ok(diags.some((d) => d.code === 'CASL2-E020' && d.message.includes('JUMP')));
    assert.ok(diags.some((d) => d.code === 'CASL2-E021'));
    assert.ok(diags.some((d) => d.code === 'CASL2-E003'));
  });

  it('レジスタ違反（GR8・小文字・GR0 指標レジスタ・ST の第2オペランドレジスタ・PUSH GR1）を検出すること', () => {
    const source = [
      'MAIN    START',
      '        LD      GR8,GR0',
      '        LD      gr1,GR0',
      '        LD      GR1,VAL,GR0',
      '        ST      GR1,GR2',
      '        ST      GR1,=1',
      '        PUSH    GR1',
      'VAL     DC      1',
      '        END',
    ].join('\n');

    const diags = validateCasl2Document(source);
    const codes = diags.map((d) => d.code);
    assert.ok(codes.includes('CASL2-E031')); // GR8
    assert.ok(codes.includes('CASL2-E032')); // gr1
    assert.ok(codes.includes('CASL2-E034')); // GR0 as index register
    assert.ok(codes.includes('CASL2-E039')); // ST GR1,GR2 / PUSH GR1
    assert.ok(codes.includes('CASL2-E038')); // ST GR1,=1
  });

  it('オペランド個数・定数・リテラル・未閉じ文字定数・カンマ不正を検出すること', () => {
    const source = [
      'MAIN    START',
      '        RET     GR1',
      '        DS      -1',
      '        DC      =1',
      "        DC      ''",
      "        DC      'ABC",
      '        DC      40000',
      '        DC      #GGGG',
      '        DC      #ff',
      '        LD      GR1,',
      '        LD      GR1 GR2',
      '        END',
    ].join('\n');

    const diags = validateCasl2Document(source);
    const codes = diags.map((d) => d.code);
    assert.ok(codes.includes('CASL2-E050')); // RET GR1
    assert.ok(codes.includes('CASL2-E037')); // DS -1, DC 40000
    assert.ok(codes.includes('CASL2-E038')); // DC =1
    assert.ok(codes.includes('CASL2-E036')); // DC ''
    assert.ok(codes.includes('CASL2-E001')); // 'ABC
    assert.ok(codes.includes('CASL2-E035')); // #GGGG
    assert.ok(codes.includes('CASL2-W001')); // #ff warning
    assert.ok(codes.includes('CASL2-E030')); // trailing comma / missing comma
  });

  it('START / END 構造不整合を検出すること', () => {
    const noStartEnd = validateCasl2Document('        END');
    assert.ok(noStartEnd.some((d) => d.code === 'CASL2-E061'));

    const missingEnd = validateCasl2Document('MAIN    START   MISSING\n        RET');
    assert.ok(missingEnd.some((d) => d.code === 'CASL2-W003'));

    const undefEntry = validateCasl2Document('MAIN    START   NOPE\n        RET\n        END');
    assert.ok(undefEntry.some((d) => d.code === 'CASL2-W002'));

    const noStartLabel = validateCasl2Document('        START\nL1      END');
    assert.ok(noStartLabel.some((d) => d.code === 'CASL2-E013'));
    assert.ok(noStartLabel.some((d) => d.code === 'CASL2-E014'));
  });

  it('labelScope: "global" (既定) と "local" で複数単位間の同名ラベル判定を切り替えること', () => {
    const multiUnit = [
      'PROG1   START',
      'LOOP    NOP',
      '        RET',
      '        END',
      'PROG2   START',
      'LOOP    NOP',
      '        RET',
      '        END',
    ].join('\n');

    const globalDiags = validateCasl2Document(multiUnit, { labelScope: 'global' });
    assert.ok(globalDiags.some((d) => d.code === 'CASL2-E015'));

    const localDiags = validateCasl2Document(multiUnit, { labelScope: 'local' });
    assert.deepEqual(localDiags, []);
  });

  it('ラベルなし行の先頭空白欠如を CASL2-E004 として検出すること', () => {
    const missingLeadingSpace = [
      'MAIN    START',
      'LD      GR1,GR2',
      'RET',
      'END',
    ].join('\n');

    const diags = validateCasl2Document(missingLeadingSpace);
    const e004Lines = diags.filter((d) => d.code === 'CASL2-E004').map((d) => d.line);
    assert.deepEqual(e004Lines, [1, 2, 3]);

    // 0列目 START はラベル欠如 (CASL2-E013) のみで CASL2-E004 は出さないこと
    const col0Start = validateCasl2Document('START\n        RET\n        END');
    assert.equal(col0Start.some((d) => d.code === 'CASL2-E004'), false);
    assert.ok(col0Start.some((d) => d.code === 'CASL2-E013'));
  });

  it('数千行規模の検証でも高速に完了すること', () => {
    const lines = ['MAIN    START'];
    for (let i = 0; i < 3000; i += 1) {
      lines.push('        LD      GR1,VAL');
    }
    lines.push('VAL     DC      1');
    lines.push('        END');

    const start = performance.now();
    const diags = validateCasl2Document(lines.join('\n'));
    const elapsedMs = performance.now() - start;

    assert.deepEqual(diags, []);
    assert.ok(elapsedMs < 300, `Expected < 300ms, got ${elapsedMs.toFixed(1)}ms`);
  });
});
