import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

interface TmPattern {
  name?: string;
  match?: string;
  captures?: Record<string, { name: string }>;
  include?: string;
  patterns?: TmPattern[];
}

interface TmGrammar {
  scopeName: string;
  patterns: TmPattern[];
  repository: Record<string, TmPattern>;
}

const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

function collectLeafRules(grammar: TmGrammar): TmPattern[] {
  const rules: TmPattern[] = [];
  const visit = (p: TmPattern) => {
    if (p.include && p.include.startsWith('#')) {
      const target = grammar.repository[p.include.slice(1)];
      if (target) {
        visit(target);
      }
      return;
    }
    if (p.patterns) {
      for (const child of p.patterns) {
        visit(child);
      }
    }
    if (p.match) {
      rules.push(p);
    }
  };
  for (const p of grammar.patterns) {
    visit(p);
  }
  return rules;
}

function tokenizeLineWithRules(
  line: string,
  rules: TmPattern[]
): Array<{ text: string; scope: string }> {
  const tokens: Array<{ text: string; scope: string }> = [];
  let pos = 0;

  while (pos < line.length) {
    let bestStart = line.length;
    let bestText = '';
    let bestScope = '';

    for (const rule of rules) {
      if (!rule.match) {
        continue;
      }
      const re = new RegExp(rule.match, 'g');
      re.lastIndex = pos;
      const m = re.exec(line);
      if (!m) {
        continue;
      }
      // ^ アンカーが lastIndex > 0 で誤動作しないよう index === 0 チェックを補強
      if (rule.match.startsWith('^') && m.index !== 0) {
        continue;
      }
      const hasCapture1 = Boolean(rule.captures?.['1'] && m[1]);
      const matchStart = hasCapture1 ? line.indexOf(m[1], m.index) : m.index;
      const matchText = hasCapture1 ? m[1] : m[0];
      const matchScope = hasCapture1 ? rule.captures!['1'].name : (rule.name ?? '');

      if (matchText.length === 0) {
        continue;
      }
      if (matchStart < bestStart) {
        bestStart = matchStart;
        bestText = matchText;
        bestScope = matchScope;
      }
    }

    if (bestStart >= line.length || bestText.length === 0) {
      break;
    }
    tokens.push({ text: bestText, scope: bestScope });
    pos = bestStart + bestText.length;
  }

  return tokens;
}

describe('TextMate 文法・スニペット・マニフェスト検証', () => {
  it('[正常系-01] TextMate 文法が標準 CASL2 構文要素を正しいスコープに分類し、GR8 をレジスタ扱いしないこと', () => {
    const grammarPath = path.join(ROOT_DIR, 'syntaxes', 'casl2.tmLanguage.json');
    const grammar = JSON.parse(fs.readFileSync(grammarPath, 'utf8')) as TmGrammar;
    assert.equal(grammar.scopeName, 'source.casl2');

    const rules = collectLeafRules(grammar);
    assert.ok(rules.length >= 10);

    // 全正規表現が有効にコンパイルできること
    for (const rule of rules) {
      assert.doesNotThrow(() => new RegExp(rule.match!));
    }

    const line1 = tokenizeLineWithRules("MAIN    LD      GR1,=#00FF ; 'quoted' comment", rules);
    assert.deepEqual(
      line1.map((t) => [t.text, t.scope]),
      [
        ['MAIN', 'entity.name.function.label.casl2'],
        ['LD', 'keyword.mnemonic.casl2'],
        ['GR1', 'variable.language.register.casl2'],
        [',', 'punctuation.separator.operand.casl2'],
        ['=', 'keyword.operator.literal.casl2'],
        ['#00FF', 'constant.numeric.hex.casl2'],
        ["; 'quoted' comment", 'comment.line.semicolon.casl2'],
      ]
    );

    const line2 = tokenizeLineWithRules("MSG     DC      'IT''S ; OK' ; note", rules);
    assert.ok(line2.some((t) => t.text === 'DC' && t.scope === 'keyword.control.directive.casl2'));
    assert.ok(line2.some((t) => t.text === "'IT''S ; OK'" && t.scope === 'string.quoted.single.casl2'));
    assert.ok(line2.some((t) => t.text === '; note' && t.scope === 'comment.line.semicolon.casl2'));

    const line3 = tokenizeLineWithRules('        CALL    SUB', rules);
    assert.ok(line3.some((t) => t.text === 'CALL' && t.scope === 'keyword.control.casl2'));
    assert.ok(line3.some((t) => t.text === 'SUB' && t.scope === 'variable.other.label.casl2'));

    const line4 = tokenizeLineWithRules('        RPUSH', rules);
    assert.ok(line4.some((t) => t.text === 'RPUSH' && t.scope === 'support.function.macro.casl2'));

    const unclosed = tokenizeLineWithRules("        DC      'ABC", rules);
    assert.ok(
      unclosed.some((t) => t.text === "'ABC" && t.scope === 'invalid.illegal.unclosed-string.casl2')
    );

    const nonStandardReg = tokenizeLineWithRules('        LD      GR8,GR0', rules);
    const gr8Token = nonStandardReg.find((t) => t.text === 'GR8');
    assert.notEqual(gr8Token?.scope, 'variable.language.register.casl2');
    assert.equal(
      nonStandardReg.find((t) => t.text === 'GR0')?.scope,
      'variable.language.register.casl2'
    );
  });

  it('[正常系-04] スニペット JSON が有効で、主要パターンと Tab ストップを含むこと', () => {
    const snippetsPath = path.join(ROOT_DIR, 'snippets', 'casl2.json');
    const snippets = JSON.parse(fs.readFileSync(snippetsPath, 'utf8')) as Record<
      string,
      { prefix: string; body: string[]; description: string }
    >;

    const prefixes = new Set(Object.values(snippets).map((s) => s.prefix));
    for (const required of ['start', 'sub', 'rpush', 'in', 'out', 'dc', 'ds', 'cmp']) {
      assert.equal(prefixes.has(required), true, `Missing snippet prefix: ${required}`);
    }

    for (const [name, entry] of Object.entries(snippets)) {
      const joined = entry.body.join('\n');
      assert.ok(
        /\$\{?[0-9]+/.test(joined),
        `Snippet "${name}" should define at least one Tab stop`
      );
      assert.ok(entry.description.length > 0, `Snippet "${name}" should have description`);
    }
  });

  it('language-configuration.json と package.json が仕様どおりの制約を満たすこと', () => {
    const langCfgPath = path.join(ROOT_DIR, 'language-configuration.json');
    const langCfg = JSON.parse(fs.readFileSync(langCfgPath, 'utf8')) as {
      comments: { lineComment: string };
    };
    assert.equal(langCfg.comments.lineComment, ';');

    const pkgPath = path.join(ROOT_DIR, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      displayName: string;
      version: string;
      publisher: string;
      icon: string;
      browser?: string;
      extensionKind?: string[];
      capabilities?: {
        virtualWorkspaces?: boolean;
        untrustedWorkspaces?: { supported?: boolean };
      };
      galleryBanner: { color: string; theme: string };
      dependencies: Record<string, string>;
      contributes: {
        languages?: Array<{ id: string; extensions: string[] }>;
        grammars?: Array<{ language: string; scopeName: string; path: string }>;
        breakpoints?: Array<{ language: string }>;
        debuggers?: Array<{ type: string; languages: string[] }>;
        commands: Array<{ command: string; title: string }>;
        keybindings: Array<{ command: string; when: string }>;
        configuration: {
          properties: Record<string, { default: unknown; enum?: unknown[] }>;
        };
        configurationDefaults?: Record<string, Record<string, unknown>>;
      };
    };
    assert.equal(pkg.displayName, 'IPA CASL2 & COMET2 Studio');
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    assert.equal(pkg.publisher, 'riyoddoo');
    assert.equal(pkg.icon, 'images/icon.png');
    assert.equal(pkg.browser, './dist/web/extension.js');
    assert.deepEqual(pkg.extensionKind, ['ui', 'workspace']);
    assert.equal(pkg.capabilities?.virtualWorkspaces, true);
    assert.equal(pkg.capabilities?.untrustedWorkspaces?.supported, true);
    assert.equal(pkg.galleryBanner.theme, 'dark');
    assert.equal(pkg.contributes.configuration.properties['casl2.alignment.commentColumn'].default, 32);
    assert.equal(pkg.contributes.configuration.properties['casl2.alignment.indentStyle'], undefined);
    assert.equal(pkg.contributes.configuration.properties['casl2.alignment.tabSize'], undefined);
    assert.equal(pkg.contributes.configuration.properties['casl2.diagnostics.enabled'].default, true);
    assert.equal(pkg.contributes.configuration.properties['casl2.hover.enabled'].default, true);
    assert.equal(
      pkg.contributes.configuration.properties['casl2.assembler.labelScope'].default,
      'global'
    );
    assert.equal(
      pkg.contributes.configuration.properties['casl2.tabAlignment.acceptSuggestionAndAlign']
        .default,
      true
    );
    assert.equal(
      pkg.contributes.configuration.properties['casl2.comet2.uninitializedFill'].default,
      'undefined'
    );
    assert.deepEqual(
      pkg.contributes.configuration.properties['casl2.comet2.uninitializedFill'].enum,
      ['undefined', 'zero', 'ones', 'random', 'randomNonZero']
    );
    assert.equal(
      pkg.contributes.configuration.properties['casl2.comet2.maxSteps'].default,
      100000
    );
    assert.equal(
      pkg.contributes.configuration.properties['casl2.comet2.dumpLines'].default,
      5
    );
    assert.equal(
      pkg.contributes.configurationDefaults?.['[casl2]']?.['editor.colorDecorators'],
      false
    );
    assert.equal(
      pkg.contributes.configurationDefaults?.['[casl2]']?.['editor.defaultColorDecorators'],
      'never'
    );
    assert.equal(
      pkg.contributes.configuration.properties['casl2.debug.showAssembleListingOnStart'].default,
      true
    );
    assert.ok(
      pkg.contributes.languages?.some(
        (l) => l.id === 'casl2-listing' && l.extensions.includes('.casl2lst') && l.extensions.includes('.caslst')
      )
    );
    assert.ok(
      pkg.contributes.grammars?.some(
        (g) => g.language === 'casl2-listing' && g.scopeName === 'source.casl2-listing'
      )
    );
    const listingDefaults = pkg.contributes.configurationDefaults?.['[casl2-listing]'];
    assert.equal(listingDefaults?.['editor.colorDecorators'], false);
    assert.equal(listingDefaults?.['editor.defaultColorDecorators'], 'never');
    assert.equal(listingDefaults?.['editor.wordWrap'], 'off');
    assert.equal(listingDefaults?.['editor.tabSize'], 8);
    assert.equal(listingDefaults?.['editor.insertSpaces'], true);

    const listingGrammarPath = path.join(ROOT_DIR, 'syntaxes', 'casl2-listing.tmLanguage.json');
    const listingGrammar = JSON.parse(fs.readFileSync(listingGrammarPath, 'utf8')) as TmGrammar;
    assert.equal(listingGrammar.scopeName, 'source.casl2-listing');
    const listingRules = collectLeafRules(listingGrammar);
    for (const rule of listingRules) {
      assert.doesNotThrow(() => new RegExp(rule.match!));
    }
    const listingRowRegex = new RegExp(listingGrammar.repository['listing-row'].match!);
    assert.ok(listingRowRegex.test('   2 0000 1210 000F          LAD     GR1,#000F'));
    assert.ok(listingRowRegex.test('   5 0004 8100               RET'));
    assert.ok(listingRowRegex.test('   6 0006 004F'));
    assert.ok(listingRowRegex.test('   1 0000            TEST    START'));
    assert.ok(pkg.contributes.commands.some((c) => c.command === 'casl2.acceptSuggestionAndAlign'));
    assert.ok(pkg.contributes.commands.some((c) => c.command === 'casl2.run'));
    assert.ok(pkg.contributes.commands.some((c) => c.command === 'casl2.runInteractive'));
    assert.ok(pkg.contributes.commands.some((c) => c.command === 'casl2.debug'));
    assert.ok(pkg.contributes.commands.some((c) => c.command === 'casl2.assembleListing'));
    assert.equal(fs.existsSync(path.join(ROOT_DIR, 'images', 'icon.png')), true);
    const changelogPath = path.join(ROOT_DIR, 'CHANGELOG.md');
    assert.equal(fs.existsSync(changelogPath), true);
    const changelogText = fs.readFileSync(changelogPath, 'utf8');
    assert.ok(
      changelogText.includes(`## [${pkg.version}]`),
      `CHANGELOG.md must contain section "## [${pkg.version}]"`
    );
    assert.deepEqual(pkg.dependencies, {});
    assert.ok(pkg.contributes.breakpoints?.some((b) => b.language === 'casl2'));
    assert.ok(
      pkg.contributes.debuggers?.some(
        (d) => d.type === 'casl2' && d.languages.includes('casl2')
      )
    );

    const tabKb = pkg.contributes.keybindings.find((k) => k.command === 'casl2.tabAlign');
    assert.ok(tabKb);
    assert.ok(tabKb.when.includes('!inSnippetMode'));
    assert.ok(tabKb.when.includes('!suggestWidgetVisible'));
    assert.ok(tabKb.when.includes('!editorTabMovesFocus'));

    const acceptAlignKb = pkg.contributes.keybindings.find(
      (k) => k.command === 'casl2.acceptSuggestionAndAlign'
    );
    assert.ok(acceptAlignKb);
    assert.ok(acceptAlignKb.when.includes('suggestWidgetVisible'));
    assert.ok(acceptAlignKb.when.includes('config.casl2.tabAlignment.acceptSuggestionAndAlign'));
  });
});
