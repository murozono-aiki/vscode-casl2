import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assembleCasl2, formatAssembleListing } from '../../comet2/assembler';
import { formatHex4 } from '../../comet2/opcodes';
import { Comet2VM } from '../../comet2/vm';

describe('assembler (IPA FE CASL2 2パスアセンブラ)', () => {
  it('基本的なロード・加算・定数定義の正確な機械語ワードとアセンブルリストを生成すること', () => {
    const src = [
      'TEST    START',
      '        LAD     GR1,#000f',
      '        LD      GR2,LAB1',
      '        ADDA    GR1,GR2',
      '        RET',
      'LAB1    DC      245',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    assert.deepEqual(prog.errors, []);
    assert.equal(prog.entryAddress, 0x0000);
    assert.deepEqual(
      Array.from(prog.words).map((w) => formatHex4(w)),
      ['1210', '000F', '1020', '0006', '2412', '8100', '00F5']
    );

    const listing = formatAssembleListing(prog, 'test.cas');
    assert.ok(listing.includes('CASL LISTING test.cas'));
    assert.ok(listing.includes('0000 1210 000F'));
    assert.ok(listing.includes('DEFINED SYMBOLS'));
    assert.ok(listing.includes('0006    LAB1'));
  });

  it('JUMP 命令等の未定義 r/r1 や x/r2 フィールドが 0 で埋められること', () => {
    const src = [
      'MAIN    START',
      '        NOP',
      '        JUMP    NEXT',
      'NEXT    PUSH    0,GR1',
      '        POP     GR3',
      '        SVC     1',
      '        RET',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    assert.deepEqual(prog.errors, []);
    // NOP=0000, JUMP NEXT=6400 0003, PUSH 0,GR1=7001 0000, POP GR3=7130, SVC 1=F000 0001, RET=8100
    assert.deepEqual(
      Array.from(prog.words).map((w) => formatHex4(w)),
      ['0000', '6400', '0003', '7001', '0000', '7130', 'F000', '0001', '8100']
    );
  });

  it('リテラル (=10進, =#16進, =文字列) を重複排除しつつ END 直前に配置すること', () => {
    const src = [
      'MAIN    START',
      '        LD      GR1,=10',
      '        LD      GR2,=10',
      '        LD      GR3,=#00FF',
      "        LAD     GR4,='A''B'",
      '        RET',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    assert.deepEqual(prog.errors, []);
    // 4 * 2語 + RET(1) = 9語 -> リテラルは 0009 から: 000A, 00FF, 0041, 0027, 0042 (計14語)
    assert.equal(prog.words.length, 14);
    assert.equal(prog.words[1], 0x0009); // =10
    assert.equal(prog.words[3], 0x0009); // 重複排除で同一アドレス
    assert.equal(prog.words[5], 0x000a); // =#00FF
    assert.equal(prog.words[7], 0x000b); // ='A''B'
    assert.equal(prog.words[9], 10);
    assert.equal(prog.words[10], 0x00ff);
    assert.deepEqual(Array.from(prog.words.slice(11, 14)), [0x0041, 0x0027, 0x0042]);
  });

  it('DS 領域は initializedMask=0 としてマークされ、未初期化扱いにできること', () => {
    const src = [
      'MAIN    START',
      '        RET',
      'BUF     DS      3',
      'VAL     DC      42',
      '        END',
    ].join('\n');

    const prog = assembleCasl2(src);
    assert.deepEqual(prog.errors, []);
    assert.deepEqual(Array.from(prog.initializedMask), [1, 0, 0, 0, 1]);
  });

  it('labelScope: "global" (既定) と "local" の切り替えが仕様どおりに動作すること', () => {
    const crossRef = [
      'MAIN    START',
      '        LD      GR1,SUBVAL',
      '        RET',
      '        END',
      'SUB     START',
      '        RET',
      'SUBVAL  DC      99',
      '        END',
    ].join('\n');

    // global では別 START〜END 内の SUBVAL を参照できる
    const globalOk = assembleCasl2(crossRef, { labelScope: 'global' });
    assert.deepEqual(globalOk.errors, []);

    // local では別 START〜END 内の非 START ラベル SUBVAL は未定義エラーになる
    const localErr = assembleCasl2(crossRef, { labelScope: 'local' });
    assert.ok(localErr.errors.length > 0);
    assert.ok(localErr.errors[0].message.includes('SUBVAL'));

    const sameLocalName = [
      'MAIN    START',
      'LOOP    CALL    SUB',
      '        RET',
      '        END',
      'SUB     START',
      'LOOP    NOP',
      '        RET',
      '        END',
    ].join('\n');

    // global では別単位でも LOOP の重複はエラー
    const globalDup = assembleCasl2(sameLocalName, { labelScope: 'global' });
    assert.ok(globalDup.errors.length > 0);

    // local では別単位の LOOP 同士が衝突せず、START ラベル SUB への CALL も成功する
    const localOk = assembleCasl2(sameLocalName, { labelScope: 'local' });
    assert.deepEqual(localOk.errors, []);
  });

  it('サブルーチン START の実行開始番地オペランド解決・DS 行マッピング・不定回避を検証すること', async () => {
    const src = [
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

    for (const labelScope of ['global', 'local'] as const) {
      const prog = assembleCasl2(src, { labelScope });
      assert.deepEqual(prog.errors, []);

      const subSym = prog.symbols.find((s) => s.name === 'SUB');
      const beginSym = prog.symbols.find((s) => s.name === 'BEGIN');
      const workSym = prog.symbols.find((s) => s.name === 'WORK');
      assert.ok(subSym && beginSym && workSym);
      assert.equal(subSym.address, beginSym.address);
      assert.notEqual(subSym.address, workSym.address);

      // DS 領域 (WORK) は initializedMask=0 かつ executableLineToAddress 対象外だが、addressToLine には登録される
      assert.equal(prog.initializedMask[workSym.address - prog.loadAddress], 0);
      assert.equal(prog.initializedMask[workSym.address - prog.loadAddress + 1], 0);
      assert.equal(prog.addressToLine.get(workSym.address), 6);
      assert.equal(prog.addressToLine.get(workSym.address + 1), 6);
      assert.equal(prog.executableLineToAddress.has(6), false);

      // 既定の undefined モードで CALL SUB が DS を踏まず BEGIN へ分岐して正常終了する
      const vm = new Comet2VM(prog, { uninitializedFill: 'undefined' });
      const stopReason = await vm.run({ readLine: async () => null, writeLine: () => undefined });
      assert.equal(stopReason, 'halted');
      assert.equal(vm.gr[1], 15);
    }
  });

  it('アセンブル詳細リストでヘッダ付与・タブ展開・長いコメントの列揃い折り返しが行われること', () => {
    const src = [
      'MAIN\tSTART',
      '\tLAD\tGR1,=#000F\t; 非常に長い日本語コメントが続いて折り返される場合でもセミコロン開始列で揃うことを確認するテスト文字列',
      'MSG\tDC\t\'ABCDEFGHIJ\'\t; Very long English comment that should wrap cleanly across multiple listing rows without distortion',
      '\tRET',
      '\tEND',
    ].join('\n');

    const prog = assembleCasl2(src);
    assert.deepEqual(prog.errors, []);

    const listing = formatAssembleListing(prog, 'sample.cas', { maxLineWidth: 80 });
    assert.equal(listing.includes('\t'), false, 'リスト出力にタブ文字が残らないこと');

    const lines = listing.split('\n');
    assert.equal(lines[0], 'CASL LISTING sample.cas');
    assert.equal(lines[1], 'LINE ADDR WORDS      SOURCE');

    const ladIdx = lines.findIndex((l) => l.includes('LAD'));
    assert.ok(ladIdx >= 2);
    const ladCommentCol = lines[ladIdx].indexOf(';');
    assert.ok(ladCommentCol > 21);
    assert.ok(lines[ladIdx + 1].trimStart().startsWith('; '));
    assert.equal(
      lines[ladIdx + 1].indexOf(';'),
      ladCommentCol,
      '日本語コメント折り返し行のセミコロン開始位置が揃うこと'
    );

    const dcIdx = lines.findIndex((l) => l.includes("DC"));
    assert.ok(dcIdx >= 2);
    const dcCommentCol = lines[dcIdx].indexOf(';');
    assert.equal(lines[dcIdx + 1].indexOf(';'), dcCommentCol);
  });
});
