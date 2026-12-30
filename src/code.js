"use strict";

/* Éditeur de code de Notes : coloration syntaxique et comportement d'IDE
   (numéros de ligne, indentation, parenthèses, commentaires, recherche…).
   Pas de compilateur : on écrit et on enregistre, c'est tout.

   Principe : un <textarea> transparent (qui gère la saisie, la sélection et
   Ctrl+Z) est posé exactement sur un <pre> qui affiche le texte coloré. */

const NotesCode = (() => {
  const esc = (t) => t.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
  const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const kw = (list, flags = "") => new RegExp("\\b(?:" + list.trim().split(/\s+/).map(escRe).join("|") + ")\\b", "y" + flags);

  /* ---------- Morceaux communs ---------- */
  const DQ = /"(?:\\[\s\S]|[^"\\\n])*"?/y;
  const DQ_ML = /"(?:\\[\s\S]|[^"\\])*"?/y;
  const SQ = /'(?:\\[\s\S]|[^'\\\n])*'?/y;
  const BT = /`(?:\\[\s\S]|[^`\\])*`?/y;
  const NUM = /\b(?:0x[\da-f_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d+)?)[a-z]*\b|\.\d+\b/iy;
  const LINE_C = /\/\/.*/y;
  const BLOCK_C = /\/\*[\s\S]*?(?:\*\/|(?![\s\S]))/y;
  const HASH_C = /#.*/y;
  const FN = /[A-Za-z_$][\w$]*(?=\s*\()/y;
  const TYPE = /\b[A-Z][A-Za-z0-9_]*\b/y;
  const OP = /[+\-*/%=!<>&|^~?:]+/y;
  const PUNC = /[{}()[\];,.]/y;

  const clike = (keywords, literals, types, extra = []) => [
    [LINE_C, "com"], [BLOCK_C, "com"], ...extra, [DQ, "str"], [SQ, "str"], [NUM, "num"],
    [kw(keywords), "kw"], [kw(literals), "lit"], ...(types ? [[kw(types), "type"]] : []),
    [FN, "fn"], [TYPE, "type"], [OP, "op"], [PUNC, "punc"],
  ];

  const JS_KW = "break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return super switch this throw try typeof var void while with yield async await static get set as";
  const JS_LIT = "true false null undefined NaN Infinity";
  /** Expression régulière /…/g : seulement là où une valeur est attendue (pas après un nombre ou un nom). */
  const JS_RE = /(?<=(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn|\btypeof|\bcase|\byield)[ \t]*)\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[dgimsuyv]*/my;
  const jsRules = (extraKw = "", types = null) => [
    [LINE_C, "com"], [BLOCK_C, "com"], [JS_RE, "str"], [BT, "str"], [DQ, "str"], [SQ, "str"], [NUM, "num"],
    [kw(JS_KW + " " + extraKw), "kw"], [kw(JS_LIT), "lit"], ...(types ? [[kw(types), "type"]] : []),
    [kw("console window document Math JSON Object Array String Number Promise require module exports process"), "bi"],
    [FN, "fn"], [TYPE, "type"], [OP, "op"], [PUNC, "punc"],
  ];

  /* ---------- HTML / XML ---------- */
  const TAG_RULES = [
    [/<\/?[\w:.-]+/y, "tag"], [/\/?>/y, "tag"], [/[\w:@.#-]+(?=\s*=)/y, "attr"],
    [/"[^"]*"?|'[^']*'?/y, "str"], [/=/y, "punc"], [/[\w:@.#-]+/y, "attr"],
  ];
  const TAG_LANG = { rules: TAG_RULES };
  const tagTokens = (t) => tokens(t, TAG_LANG);
  const markupRules = (embed) => [
    [/<!--[\s\S]*?(?:-->|(?![\s\S]))/y, "com"],
    [/<!\[CDATA\[[\s\S]*?(?:\]\]>|(?![\s\S]))/y, "str"],
    [/<![^>]*>?|<\?[\s\S]*?(?:\?>|(?![\s\S]))/y, "meta"],
    ...(embed ? [
      [/(<script\b[^>]*>)([\s\S]*?)(?=<\/script>|(?![\s\S]))/iy, (m) => [...tagTokens(m[1]), ...tokens(m[2], "js")]],
      [/(<style\b[^>]*>)([\s\S]*?)(?=<\/style>|(?![\s\S]))/iy, (m) => [...tagTokens(m[1]), ...tokens(m[2], "css")]],
    ] : []),
    [/<\/?[\w:.-]+(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"?|'[^']*'?|[^\s>]+))?)*\s*\/?>?/y, (m) => tagTokens(m[0])],
    [/&[#\w]+;/y, "num"],
  ];

  /* ---------- Markdown ---------- */
  const mdFence = (m) => {
    const lang = LANG_BY_EXT[(m[1] || "").toLowerCase()];
    if (!lang || !m[2]) return [["str", m[0]]];
    return [["meta", m[0].slice(0, m[0].length - m[2].length - m[3].length)], ...tokens(m[2], lang), ["meta", m[3]]];
  };

  /* ---------- CSV : une couleur par colonne ---------- */
  function csvScan(text, from, emit, stop) {
    const head = text.slice(0, 2000), count = (re) => (head.match(re) || []).length;
    const sep = count(/\t/g) > 2 ? "\t" : count(/;/g) > count(/,/g) ? ";" : ",";
    let col = 0, quoted = false, field = from;
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text[i];
      if (c === '"') quoted = !quoted;
      if (quoted || (c !== sep && c !== "\n")) continue;
      if (i > field) emit(`c${col % 6}`, field, i);
      if (c === "\n") {
        emit("", i, i + 1);
        col = 0;
        if (i + 1 < n && stop && stop(i + 1)) return;
      } else { emit("punc", i, i + 1); col++; }
      field = i + 1;
    }
    if (n > field) emit(`c${col % 6}`, field, n);
  }

  /* ---------- Langages ---------- */
  const C_KW = "if else for while do switch case default break continue return goto sizeof typedef struct union enum const static extern volatile register inline auto signed unsigned void";
  const C_TYPES = "int char short long float double bool size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t FILE";
  const CPP_KW = C_KW + " class namespace template typename public private protected virtual override new delete this using try catch throw operator friend explicit constexpr noexcept mutable final concept requires co_await co_return";
  const PRE = [[/#\s*include\s*(?:<[^>\n]*>?|"[^"\n]*"?)/y, "meta"], [/#\s*[a-z]+/y, "meta"]];

  const L = {
    js: { name: "JavaScript", rules: jsRules(), comment: "//", quotes: "\"'`" },
    ts: { name: "TypeScript", rules: jsRules("interface type enum implements private public protected readonly declare namespace abstract keyof infer is satisfies", "string number boolean any unknown never object void"), comment: "//", quotes: "\"'`" },
    json: { name: "JSON", rules: [[LINE_C, "com"], [BLOCK_C, "com"], [/"(?:\\.|[^"\\\n])*"(?=\s*:)/y, "key"], [DQ, "str"], [NUM, "num"], [kw("true false null"), "lit"], [PUNC, "punc"]], comment: "//", quotes: "\"", indent: 2 },
    python: { name: "Python", rules: [
      [HASH_C, "com"],
      [/[rbuf]{0,2}("""|''')[\s\S]*?(?:\1|(?![\s\S]))/iy, "str"],
      [/[rbuf]{0,2}"(?:\\.|[^"\\\n])*"?/iy, "str"], [/[rbuf]{0,2}'(?:\\.|[^'\\\n])*'?/iy, "str"],
      [/@[\w.]+/y, "meta"], [NUM, "num"],
      [kw("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case"), "kw"],
      [kw("True False None self cls"), "lit"],
      [kw("print len range int str float list dict set tuple open input type isinstance enumerate zip map filter sorted sum min max abs round super object bool bytes format repr iter next any all reversed Exception ValueError TypeError KeyError"), "bi"],
      [FN, "fn"], [TYPE, "type"], [OP, "op"], [PUNC, "punc"]], comment: "#", colon: true, indent: 4 },
    rust: { name: "Rust", rules: [
      [LINE_C, "com"], [BLOCK_C, "com"], [/b?r(#*)"[\s\S]*?(?:"\1|(?![\s\S]))/y, "str"], [/b?"(?:\\[\s\S]|[^"\\])*"?/y, "str"],
      [/b?'(?:\\(?:u\{[\da-fA-F_]{1,8}\}|x[\da-fA-F]{2}|.)|[^\\'\n])'/y, "str"], [/'[a-z_]\w*/y, "meta"], [/#!?\[[^\]\n]*\]?/y, "meta"], [/[a-z_]\w*!/y, "fn"], [NUM, "num"],
      [kw("as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self static struct super trait type unsafe use where while"), "kw"],
      [kw("true false None Some Ok Err Self"), "lit"],
      [kw("i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box HashMap"), "type"],
      [FN, "fn"], [TYPE, "type"], [OP, "op"], [PUNC, "punc"]], comment: "//", quotes: "\"" },
    c: { name: "C", rules: clike(C_KW, "true false NULL", C_TYPES, PRE), comment: "//" },
    cpp: { name: "C++", rules: clike(CPP_KW, "true false NULL nullptr", C_TYPES + " std string vector map set auto unique_ptr shared_ptr", PRE), comment: "//" },
    cs: { name: "C#", rules: clike("abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while var async await get set value yield record init", "true false null", "bool byte char decimal double float int long object sbyte short string uint ulong ushort void dynamic", [[/\$*"""[\s\S]*?(?:"""|(?![\s\S]))/y, "str"], [/(?:@\$?|\$@)"(?:""|[^"])*"?/y, "str"], [/\$"(?:\\.|[^"\\\n])*"?/y, "str"], [/#\s*[a-z]+/y, "meta"]]), comment: "//" },
    java: { name: "Java", rules: clike("abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while var record sealed permits yield", "true false null", "boolean byte char double float int long short void String", [[/"""[\s\S]*?(?:"""|(?![\s\S]))/y, "str"], [/@\w+/y, "meta"]]), comment: "//" },
    kotlin: { name: "Kotlin", rules: clike("as break class continue do else for fun if in interface is object package return super this throw try typealias typeof val var when while by catch constructor finally get import init set where data sealed open override private protected public internal companion lateinit suspend", "true false null", "Int Long Double Float Boolean String Char Unit Any", [[/@\w+/y, "meta"], [/"""[\s\S]*?(?:"""|(?![\s\S]))/y, "str"]]), comment: "//", quotes: "\"" },
    swift: { name: "Swift", rules: clike("associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch is super self throw throws try async await", "true false nil", "Int Double Float Bool String Character Array Dictionary", [[/@\w+/y, "meta"]]), comment: "//", quotes: "\"" },
    dart: { name: "Dart", rules: clike("abstract as assert async await break case catch class const continue default do else enum export extends extension external factory final finally for get if implements import in is late library mixin new on operator part required rethrow return set static super switch this throw try typedef var while with yield", "true false null", "int double num bool String List Map Set void dynamic Future", [[/@\w+/y, "meta"]]), comment: "//" },
    go: { name: "Go", rules: clike("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var", "true false nil iota", "int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 string error byte rune bool any", [[BT, "str"]]), comment: "//", tabs: true, quotes: "\"`" },
    php: { name: "PHP", rules: [[/<\?php|<\?=?|\?>/y, "meta"], [HASH_C, "com"], ...clike("abstract and as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield", "true false null TRUE FALSE NULL", "int float string bool array object mixed void", [[/\$\w+/y, "var"]])], comment: "//" },
    html: { name: "HTML", rules: markupRules(true), block: ["<!--", "-->"], indent: 2, tags: true, quotes: "\"'" },
    xml: { name: "XML", rules: markupRules(false), block: ["<!--", "-->"], indent: 2, tags: true, quotes: "\"'" },
    css: { name: "CSS", rules: [
      [BLOCK_C, "com"], [DQ, "str"], [SQ, "str"], [/@[\w-]+/y, "kw"], [/#[\da-f]{3,8}\b/iy, "num"],
      [/--[\w-]+|\$[\w-]+/y, "var"], [/[\w-]+(?=\()/y, "fn"],
      [/[\w-]+(?=\s*:(?!:)[^;{}]*(?:;|}|(?![\s\S])))/y, "attr"],
      [/-?(?:\d+\.?\d*|\.\d+)(?:[a-z]+|%)?/iy, "num"], [/!important/y, "kw"],
      [/[.#][\w-]+/y, "type"], [/::?[\w-]+/y, "fn"], [/[\w-]+/y, "tag"], [PUNC, "punc"]], block: ["/*", "*/"], indent: 2, quotes: "\"'" },
    yaml: { name: "YAML", rules: [
      [HASH_C, "com"], [/[\w.\-]+(?=[ \t]*:(?:[ \t]|$))/my, "key"], [DQ, "str"], [SQ, "str"],
      [/[&*][\w-]+/y, "var"], [kw("true false null yes no on off"), "lit"], [NUM, "num"], [/^-{3}|[-|>]/my, "punc"]], comment: "#", colon: true, indent: 2, quotes: "\"'" },
    ini: { name: "Configuration", rules: [
      [/(?<=^[ \t]*)[#;].*/my, "com"], [/(?<=^[ \t]*)\[[^\]\n]*\]?/my, "head"], [/[\w.\-]+(?=[ \t]*[=:])/y, "key"],
      [/"""[\s\S]*?(?:"""|(?![\s\S]))/y, "str"], [DQ, "str"], [SQ, "str"], [/\$\{?\w+\}?|%\w+%/y, "var"],
      [kw("true false yes no on off null"), "lit"], [NUM, "num"], [/[=:]/y, "punc"]], comment: "#", quotes: "\"'" },
    sql: { name: "SQL", rules: [
      [/--.*/y, "com"], [BLOCK_C, "com"], [/'(?:''|[^'])*'?/y, "str"], [/"[^"\n]*"?|`[^`\n]*`?/y, "attr"], [NUM, "num"],
      [kw("select from where insert into values update set delete create table drop alter add column index view primary key foreign references not null unique default and or in is like between join left right inner outer full cross on as order by group having limit offset distinct union all case when then else end exists if begin commit rollback transaction database schema grant revoke asc desc returning with recursive trigger procedure function declare cascade constraint check", "i"), "kw"],
      [kw("int integer bigint smallint serial varchar char text boolean bool date datetime timestamp decimal numeric float real double blob json uuid", "i"), "type"],
      [kw("true false null", "i"), "lit"], [FN, "fn"], [OP, "op"], [PUNC, "punc"]], comment: "--", quotes: "'" },
    sh: { name: "Shell", rules: [
      [/(?<=^|\s)#.*/my, "com"], [DQ_ML, "str"], [/'[^']*'?/y, "str"], [/\$(?:\{[^}\n]*\}?|\w+|[@#?$!*0-9])/y, "var"],
      [kw("if then else elif fi for while until do done case esac in function return local export readonly declare select time"), "kw"],
      [kw("echo printf cd ls cp mv rm mkdir cat grep sed awk exit read source alias unset shift set test sudo chmod chown curl wget git"), "bi"],
      [NUM, "num"], [/[|&;<>]+/y, "op"]], comment: "#", quotes: "\"'" },
    ps1: { name: "PowerShell", rules: [
      [/<#[\s\S]*?(?:#>|(?![\s\S]))/y, "com"], [HASH_C, "com"], [DQ_ML, "str"], [/'(?:''|[^'])*'?/y, "str"],
      [/\$[\w:]+|\$\{[^}]*\}/y, "var"], [/\b[A-Za-z]+-[A-Za-z]+\b/y, "fn"], [/-[A-Za-z]+\b/y, "attr"],
      [kw("begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while", "i"), "kw"],
      [kw("true false null", "i"), "lit"], [/\[[\w.]+\]/y, "type"], [NUM, "num"], [PUNC, "punc"]], comment: "#", quotes: "\"'" },
    bat: { name: "Batch", rules: [
      [/(?<=^[ \t@]*)(?:rem\b|::).*/imy, "com"], [/(?<=^[ \t]*):\w+/my, "meta"], [/%~?[\w]*%|%%~?\w|!\w+!|%\d/y, "var"], [DQ, "str"],
      [kw("echo set if else goto call exit for in do not exist defined errorlevel setlocal endlocal enabledelayedexpansion pause cls start cd md mkdir rd del copy move ren type shift pushd popd title color off on equ neq lss leq gtr geq nul", "i"), "kw"],
      [NUM, "num"], [/[@|&<>()]/y, "punc"]], comment: "REM" },
    lua: { name: "Lua", rules: [
      [/--\[(=*)\[[\s\S]*?(?:\]\1\]|(?![\s\S]))/y, "com"], [/--.*/y, "com"], [/\[(=*)\[[\s\S]*?(?:\]\1\]|(?![\s\S]))/y, "str"], [DQ, "str"], [SQ, "str"], [NUM, "num"],
      [kw("and break do else elseif end for function goto if in local not or repeat return then until while"), "kw"],
      [kw("true false nil self"), "lit"], [kw("print pairs ipairs require tostring tonumber type table string math os io"), "bi"],
      [FN, "fn"], [OP, "op"], [PUNC, "punc"]], comment: "--", quotes: "\"'" },
    ruby: { name: "Ruby", rules: [
      [/^=begin[\s\S]*?(?:^=end|(?![\s\S]))/my, "com"], [HASH_C, "com"], [DQ_ML, "str"], [SQ, "str"], [/:\w+[?!]?/y, "var"], [/@{1,2}\w+|\$\w+/y, "var"], [NUM, "num"],
      [kw("alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return super then undef unless until when while yield require require_relative attr_accessor attr_reader private protected public"), "kw"],
      [kw("true false nil self"), "lit"], [kw("puts print p raise lambda proc"), "bi"],
      [FN, "fn"], [TYPE, "type"], [OP, "op"], [PUNC, "punc"]], comment: "#", quotes: "\"'" },
    md: { name: "Markdown", rules: [
      [/(?<=^[ \t]*)```[ \t]*([\w+#-]*)[^\n]*\n([\s\S]*?)((?:\n[ \t]*```)|(?![\s\S]))/my, mdFence],
      [/(?<=^[ \t]*)```[^\n]*/my, "meta"],
      [/(?<=^)#{1,6}[ \t].*/my, "head"], [/(?<=^[ \t]*)>.*/my, "com"], [/`[^`\n]+`/y, "str"],
      [/\*\*[^*\n]+\*\*|__[^_\n]+__/y, "bold"], [/(?<![\w*])\*[^*\s][^*\n]*\*(?!\*)|(?<!\w)_[^_\s][^_\n]*_(?!\w)/y, "em"],
      [/!?\[[^\]\n]*\]\([^)\n]*\)?/y, "fn"], [/https?:\/\/\S+/y, "fn"],
      [/(?<=^[ \t]*)(?:[-*+]|\d+[.)])(?=[ \t])/my, "kw"], [/(?<=^)(?:-{3,}|\*{3,}|_{3,})[ \t]*$/my, "punc"],
      [/<\/?[\w-]+[^>\n]*>?/y, "tag"]], prose: true },
    log: { name: "Journal", rules: [
      [/\b(?:ERROR|ERR|FATAL|CRITICAL|SEVERE|FAIL(?:ED|URE)?|EXCEPTION|PANIC)\b/iy, "err"],
      [/\b(?:WARN(?:ING)?)\b/iy, "warn"], [/\b(?:INFO|NOTICE|OK|SUCCESS)\b/iy, "fn"], [/\b(?:DEBUG|TRACE|VERBOSE)\b/iy, "com"],
      [/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/y, "num"],
      [/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/y, "num"], [/\[[^\]\n]*\]/y, "meta"], [DQ, "str"],
      [/\b(?:https?:\/\/|www\.)\S+/y, "fn"], [/\b\d+(?:\.\d+)*\b/y, "num"]], prose: true },
    csv: { name: "CSV", scan: csvScan, prose: true },
    make: { name: "Makefile", rules: [
      [HASH_C, "com"], [/(?<=^)[\w.%/$() -]+(?=:(?!=))/my, "fn"], [/(?<=^[ \t]*)[\w.]+(?=[ \t]*[:+?]?=)/my, "var"],
      [/\$[@<^?*%]|\$\([^)\n]*\)?|\$\{[^}\n]*\}?/y, "var"], [DQ, "str"], [SQ, "str"],
      [kw("ifeq ifneq ifdef ifndef else endif include define endef export override"), "kw"], [/[:+?]?=/y, "op"]], comment: "#", tabs: true },
    diff: { name: "Diff", rules: [
      [/(?<=^)(?:\+\+\+|---|diff |index ).*/my, "head"], [/(?<=^)@@.*/my, "meta"], [/(?<=^)\+.*/my, "str"], [/(?<=^)-.*/my, "var"]], prose: true },
    r: { name: "R", rules: [
      [HASH_C, "com"], [DQ_ML, "str"], [/'(?:\\[\s\S]|[^'\\])*'?/y, "str"], [NUM, "num"],
      [kw("if else repeat while function for in next break return library require switch"), "kw"],
      [kw("TRUE FALSE NULL NA NaN Inf T F"), "lit"], [/<<?-|->>?/y, "op"], [FN, "fn"], [OP, "op"], [PUNC, "punc"]], comment: "#" },
    perl: { name: "Perl", rules: [
      [/(?<=^)=[a-z][\s\S]*?(?:^=cut\b.*|(?![\s\S]))/my, "com"], [HASH_C, "com"], [DQ_ML, "str"], [/'(?:\\[\s\S]|[^'\\])*'?/y, "str"],
      [/[$@%][\w:]+|\$\{[^}\n]*\}/y, "var"], [NUM, "num"],
      [kw("my our local sub if elsif else unless while until for foreach do last next redo return use require package and or not eq ne lt gt le ge cmp"), "kw"],
      [kw("print printf say chomp split join push pop shift unshift keys values open close die warn"), "bi"], [FN, "fn"], [OP, "op"], [PUNC, "punc"]], comment: "#" },
    vb: { name: "Visual Basic", rules: [
      [/(?:'|\bREM\b).*/iy, "com"], [/"(?:""|[^"\n])*"?/y, "str"], [NUM, "num"],
      [kw("and as boolean byref byte byval call case catch class const dim do double each else elseif end enum exit false for function get goto handles if imports in inherits integer is let long loop me mod module new next not nothing of on option or private property protected public redim return select set shared short single static step string structure sub then throw to true try until using wend while with xor", "i"), "kw"],
      [FN, "fn"], [OP, "op"], [PUNC, "punc"]], comment: "'", quotes: "\"" },
    scala: { name: "Scala", rules: clike("abstract case catch class def do else extends final finally for forSome if implicit import lazy match new object override package private protected return sealed super this throw trait try type val var while with yield given using enum then", "true false null", "Int Long Double Float Boolean String Char Unit Any Nothing", [[/"""[\s\S]*?(?:"""|(?![\s\S]))/y, "str"], [/@\w+/y, "meta"]]), comment: "//", quotes: "\"" },
    groovy: { name: "Groovy", rules: clike("abstract as assert break case catch class def default do else enum extends final finally for if implements import in instanceof interface new package private protected public return static super switch this throw throws trait try var while", "true false null", "int long double float boolean String void", [[/"""[\s\S]*?(?:"""|(?![\s\S]))/y, "str"], [/'''[\s\S]*?(?:'''|(?![\s\S]))/y, "str"], [/@\w+/y, "meta"]]), comment: "//" },
    zig: { name: "Zig", rules: clike("addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline noalias noinline nosuspend opaque or orelse packed pub resume return linksection struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while", "true false null undefined", "i8 i16 i32 i64 u8 u16 u32 u64 usize isize f32 f64 bool void type anyerror", [[/@\w+/y, "fn"], [/\\\\.*/y, "str"]]), comment: "//", quotes: "\"" },
    haskell: { name: "Haskell", rules: [
      [/\{-[\s\S]*?(?:-\}|(?![\s\S]))/y, "com"], [/--.*/y, "com"], [DQ, "str"], [/'(?:\\.|[^\\'\n])'/y, "str"], [NUM, "num"],
      [kw("case class data default deriving do else if import in infix infixl infixr instance let module newtype of then type where"), "kw"],
      [kw("True False Nothing Just"), "lit"], [TYPE, "type"], [OP, "op"], [PUNC, "punc"]], comment: "--", quotes: "\"" },
    text: { name: "Texte brut", rules: [], prose: true },
  };
  for (const [id, l] of Object.entries(L)) {
    l.id = id;
    if (l.quotes === undefined) l.quotes = l.prose ? "" : "\"'";
    if (l.indent === undefined) l.indent = 4;
  }

  const LANG_BY_EXT = {
    js: "js", mjs: "js", cjs: "js", jsx: "js", javascript: "js",
    ts: "ts", tsx: "ts", mts: "ts", cts: "ts", typescript: "ts",
    json: "json", jsonc: "json", json5: "json", webmanifest: "json",
    py: "python", pyw: "python", python: "python",
    rs: "rust", rust: "rust", c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", ino: "cpp",
    cs: "cs", csharp: "cs", java: "java", kt: "kotlin", kts: "kotlin", kotlin: "kotlin", swift: "swift", dart: "dart", go: "go", php: "php",
    html: "html", htm: "html", xhtml: "html", vue: "html", svelte: "html",
    xml: "xml", svg: "xml", xaml: "xml", csproj: "xml", plist: "xml", config: "xml",
    css: "css", scss: "css", sass: "css", less: "css",
    yml: "yaml", yaml: "yaml",
    toml: "ini", ini: "ini", cfg: "ini", conf: "ini", properties: "ini", env: "ini", gitconfig: "ini", editorconfig: "ini", inf: "ini", reg: "ini", gitignore: "ini",
    sql: "sql", sh: "sh", bash: "sh", zsh: "sh", ps1: "ps1", psm1: "ps1", psd1: "ps1", bat: "bat", cmd: "bat",
    lua: "lua", rb: "ruby", ruby: "ruby", md: "md", markdown: "md", log: "log", csv: "csv", tsv: "csv",
    mk: "make", mak: "make", make: "make", makefile: "make", diff: "diff", patch: "diff", r: "r", pl: "perl", pm: "perl", perl: "perl",
    vb: "vb", vbs: "vb", bas: "vb", scala: "scala", sc: "scala", groovy: "groovy", gradle: "groovy", zig: "zig", hs: "haskell", haskell: "haskell",
    gemspec: "ruby", rake: "ruby", cmake: "sh", dockerfile: "sh",
  };
  const BY_NAME = {
    makefile: "make", gnumakefile: "make", dockerfile: "sh", "cmakelists.txt": "sh", gemfile: "ruby", rakefile: "ruby", jenkinsfile: "groovy",
    ".gitignore": "ini", ".gitattributes": "ini", ".env": "ini", ".editorconfig": "ini", ".npmrc": "ini", ".bashrc": "sh", ".profile": "sh",
  };

  /** Langage d'un fichier d'après son nom ou son extension. */
  function langFor(name) {
    const base = (name || "").split(/[\\/]/).pop().toLowerCase();
    if (BY_NAME[base]) return L[BY_NAME[base]];
    const m = base.match(/\.([^.]+)$/);
    return L[LANG_BY_EXT[m ? m[1] : base]] || L.text;
  }

  /** Langages proposés pour une nouvelle note de code : [extension, nom]. */
  const PICK = [
    ["py", "Python"], ["js", "JavaScript"], ["ts", "TypeScript"], ["html", "HTML"], ["css", "CSS"], ["json", "JSON"],
    ["java", "Java"], ["c", "C"], ["cpp", "C++"], ["cs", "C#"], ["rs", "Rust"], ["go", "Go"], ["php", "PHP"], ["kt", "Kotlin"],
    ["swift", "Swift"], ["lua", "Lua"], ["rb", "Ruby"], ["sql", "SQL"], ["sh", "Bash"], ["ps1", "PowerShell"], ["bat", "Batch"],
    ["md", "Markdown"], ["yaml", "YAML"], ["toml", "TOML"], ["xml", "XML"], ["ini", "INI"],
  ];

  /* ---------- Suggestions (auto-complétion) ---------- */
  /** Mots-clés d'un langage, lus dans ses règles de coloration. */
  const wordsCache = new Map();
  function langWords(l) {
    if (wordsCache.has(l.id)) return wordsCache.get(l.id);
    const out = new Map();
    for (const [re, cls] of l.rules || []) {
      if (!["kw", "lit", "bi", "type"].includes(cls) || !(re instanceof RegExp)) continue;
      const m = re.source.match(/^\\b\(\?:(.*)\)\\b$/);
      if (m) for (const w of m[1].split("|")) if (/^[\w$]+$/.test(w)) out.set(w, cls === "kw" ? "mot-clé" : cls === "type" ? "type" : cls === "bi" ? "fonction" : "valeur");
    }
    wordsCache.set(l.id, out);
    return out;
  }
  /** Modèles : « $0 » est la place du curseur, « \n » garde l'indentation de la ligne. */
  const C_SNIPS = { for: "for (int i = 0; i < n; i++) {\n\t$0\n}", if: "if ($0) {\n\t\n}", while: "while ($0) {\n\t\n}", else: "else {\n\t$0\n}" };
  const SNIPPETS = {
    python: { def: "def $0():\n\tpass", for: "for i in range($0):\n\t", if: "if $0:\n\t", while: "while $0:\n\t", class: "class $0:\n\tdef __init__(self):\n\t\tpass", main: "if __name__ == \"__main__\":\n\tmain()", print: "print($0)", try: "try:\n\t$0\nexcept Exception as e:\n\tprint(e)" },
    js: { function: "function $0() {\n\t\n}", for: "for (let i = 0; i < $0; i++) {\n\t\n}", if: "if ($0) {\n\t\n}", log: "console.log($0);", while: "while ($0) {\n\t\n}" },
    c: { ...C_SNIPS, main: "int main(void) {\n\t$0\n\treturn 0;\n}", printf: "printf(\"$0\\n\");", include: "#include <$0>" },
    cpp: { ...C_SNIPS, main: "int main() {\n\t$0\n\treturn 0;\n}", cout: "std::cout << $0 << std::endl;", include: "#include <$0>" },
    cs: { ...C_SNIPS, foreach: "foreach (var item in $0) {\n\t\n}", cw: "Console.WriteLine($0);", class: "class $0 {\n\t\n}" },
    java: { ...C_SNIPS, main: "public static void main(String[] args) {\n\t$0\n}", sout: "System.out.println($0);", class: "public class $0 {\n\t\n}" },
    go: { func: "func $0() {\n\t\n}", for: "for i := 0; i < $0; i++ {\n\t\n}", if: "if $0 {\n\t\n}", print: "fmt.Println($0)" },
    rust: { fn: "fn $0() {\n\t\n}", for: "for i in 0..$0 {\n\t\n}", if: "if $0 {\n\t\n}", print: "println!(\"{}\", $0);" },
    html: { html: "<!DOCTYPE html>\n<html lang=\"fr\">\n<head>\n\t<meta charset=\"utf-8\">\n\t<title>$0</title>\n</head>\n<body>\n\t\n</body>\n</html>", div: "<div>$0</div>", a: "<a href=\"$0\"></a>", script: "<script>\n\t$0\n</script>" },
  };
  SNIPPETS.ts = SNIPPETS.js;

  /* ---------- Coloration ----------
     `scan` découpe le texte en morceaux colorés à partir d'une position ; il s'arrête
     de lui-même (`stop`) quand la suite est identique à la coloration précédente :
     après une frappe, seules quelques lignes sont recolorées. */
  const CHUNK = /[A-Za-z_$\u00C0-\uFFFF][\w$\u00C0-\uFFFF]*|[ \t]+|\n|[\s\S]/y;
  /** Texte brut (ou trop gros pour être coloré) : une ligne = un morceau. */
  function plainScan(text, from, emit, stop) {
    const n = text.length;
    for (let i = from; i < n;) {
      if (i > from && stop && stop(i)) return;
      let j = text.indexOf("\n", i);
      j = j < 0 ? n : j + 1;
      emit("", i, j);
      i = j;
    }
  }
  /** Parcourt `text` depuis `from` : emit(classe, début, fin) ("" = sans couleur).
      `stop(i)` est appelé à chaque début de ligne qui n'est pas au milieu d'un morceau. */
  function scan(text, from, l, emit, stop) {
    if (l.scan) return l.scan(text, from, emit, stop);
    const rules = l.rules || [];
    if (!rules.length) return plainScan(text, from, emit, stop);
    const n = text.length;
    let i = from, plain = -1;
    outer: while (i < n) {
      if (i > from && text.charCodeAt(i - 1) === 10) {
        if (plain >= 0) { emit("", plain, i); plain = -1; }
        if (stop && stop(i)) return;
      }
      for (const [re, cls] of rules) {
        re.lastIndex = i;
        const m = re.exec(text);
        if (m && m[0].length) {
          if (plain >= 0) { emit("", plain, i); plain = -1; }
          if (typeof cls === "function") {
            let p = i;
            for (const [c, t] of cls(m)) { if (t) emit(c, p, p + t.length); p += t.length; }
          } else emit(cls, i, i + m[0].length);
          i += m[0].length;
          continue outer;
        }
      }
      CHUNK.lastIndex = i;
      if (plain < 0) plain = i;
      i += CHUNK.exec(text)[0].length;
    }
    if (plain >= 0) emit("", plain, n);
  }
  /** Morceaux [classe, texte] (pour les langages inclus : script dans du HTML, bloc de code Markdown…). */
  function tokens(text, lang) {
    const l = typeof lang === "string" ? L[lang] : lang;
    if (!l) return [["", text]];
    const out = [];
    scan(text, 0, l, (c, s, e) => out.push([c, text.slice(s, e)]));
    return out;
  }
  /** Construit le HTML ligne par ligne. `lines`/`clean` peuvent déjà contenir le début. */
  function lineBuilder(text, lines, clean) {
    let cur = "";
    return {
      emit(cls, s, e) {
        let a = s;
        for (;;) {
          const nl = text.indexOf("\n", a);
          const b = nl < 0 || nl >= e ? e : nl;
          if (b > a) cur += cls ? `<span class="t-${cls}">${esc(text.slice(a, b))}</span>` : esc(text.slice(a, b));
          if (b === e) break;
          lines.push(cur);
          cur = "";
          a = b + 1;
          if (a >= e) break;
        }
      },
      /** Début de ligne propre (aucun morceau à cheval) : la ligne `lines.length` commence ici. */
      mark() { clean[lines.length] = true; },
      end() { lines.push(cur); },
    };
  }
  function highlight(text, lang) {
    const l = typeof lang === "string" ? L[lang] : lang;
    if (!l) return esc(text);
    const lines = [], b = lineBuilder(text, lines, []);
    scan(text, 0, l, b.emit, null);
    b.end();
    return lines.join("\n");
  }

  /* ================== L'éditeur ================== */
  const HL_LIMIT = 1000000; // au-delà, pas de couleurs (le texte reste éditable)
  const PLAIN = { id: "plain", rules: [] };
  /** Ligne contenant la position `pos` (recherche dans les débuts de ligne). */
  const lineIn = (st, pos) => {
    let lo = 0, hi = st.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (st[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const prefs = (() => { try { return JSON.parse(localStorage.getItem("notes.code") || "{}") || {}; } catch { return {}; } })();
  const savePrefs = () => { try { localStorage.setItem("notes.code", JSON.stringify(prefs)); } catch { /* stockage plein */ } };
  const PAIRS = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
  const CLOSERS = new Set([")", "]", "}", '"', "'", "`"]);
  const VOID_TAGS = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

  function create(host, { onInput, onStatus, onSave }) {
    host.classList.add("code-host");
    host.innerHTML = `
      <div class="code-scroll">
        <div class="code-gutter" aria-hidden="true"></div>
        <div class="code-area">
          <div class="code-curline"></div>
          <div class="code-marks"></div>
          <pre class="code-hl" aria-hidden="true"></pre>
          <textarea class="code-input" spellcheck="false" wrap="off" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="Code"></textarea>
          <span class="code-measure">0000000000</span>
        </div>
      </div>
      <div class="ac" hidden></div>
      <div class="find" hidden>
        <div class="find-row">
          <input class="f-q" type="text" placeholder="Rechercher" spellcheck="false">
          <span class="f-count"></span>
          <button class="f-btn" data-f="case" data-tip="Respecter les majuscules">Aa</button>
          <button class="f-btn" data-f="prev" data-tip="Précédent (Maj + Entrée)"><svg class="ic" viewBox="0 0 24 24"><path d="m18 15-6-6-6 6"/></svg></button>
          <button class="f-btn" data-f="next" data-tip="Suivant (Entrée)"><svg class="ic" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>
          <button class="f-btn" data-f="rep" data-tip="Remplacer (Ctrl+H)"><svg class="ic" viewBox="0 0 24 24"><path d="M4 7h11l-3-3M20 17H9l3 3"/></svg></button>
          <button class="f-btn" data-f="close" data-tip="Fermer (Échap)"><svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <div class="find-row f-reprow" hidden>
          <input class="f-r" type="text" placeholder="Remplacer par" spellcheck="false">
          <button class="f-btn wide" data-f="one">Remplacer</button>
          <button class="f-btn wide" data-f="all">Tout</button>
        </div>
      </div>`;
    const $ = (s) => host.querySelector(s);
    const scroll = $(".code-scroll"), gutter = $(".code-gutter"), area = $(".code-area"), hl = $(".code-hl"),
      ta = $(".code-input"), cur = $(".code-curline"), marks = $(".code-marks"), measureEl = $(".code-measure"),
      find = $(".find"), fq = $(".f-q"), fr = $(".f-r"), fcount = $(".f-count"), ac = $(".ac");

    let lang = L.text, unit = "    ", tabs = false;
    let starts = [0];            // début de chaque ligne
    let lh = 20, cw = 8, padT = 12, padL = 16, padR = 18, tabSize = 4;
    // coloration ligne par ligne (HTML de chaque ligne, et lignes qui ne commencent pas au milieu d'un commentaire…)
    let hlText = null, hlLang = null, hlLines = [""], hlClean = [true];
    let win = { a: 0, b: 0 };    // lignes affichées (seules les lignes visibles sont dans la page)
    let errLines = new Map();     // erreurs signalées par la console : ligne -> message
    let wrap = false;             // retour à la ligne automatique
    let activeLine = -1;
    let matches = [], mIdx = -1, caseSens = false;
    let acOn = true, acItems = [], acIdx = 0, acStart = 0;

    function measure() {
      // hauteur de ligne en pixels entiers : sinon les lignes du texte et du calque se décalent sur les longs fichiers
      const fs = parseFloat(getComputedStyle(hl).fontSize) || 14;
      host.style.setProperty("--code-lh", Math.round(fs * 1.6) + "px");
      const cs = getComputedStyle(hl);
      lh = parseFloat(cs.lineHeight) || 20;
      padT = parseFloat(cs.paddingTop) || 0;
      padL = parseFloat(cs.paddingLeft) || 0;
      padR = parseFloat(cs.paddingRight) || 0;
      tabSize = parseInt(cs.tabSize, 10) || 4;
      cw = measureEl.getBoundingClientRect().width / 10 || 8;
    }

    /* --- positions --- */
    const lineOf = (pos) => lineIn(starts, pos);
    const vcol = (from, to) => {
      const v = ta.value;
      let c = 0;
      for (let i = from; i < to; i++) c = v[i] === "\t" ? c + tabSize - (c % tabSize) : c + 1;
      return c;
    };
    const xy = (pos) => {
      const l = lineOf(pos), col = vcol(starts[l], pos);
      if (wrap) return xyWrap(pos, l, col);
      return { line: l, col, x: padL + col * cw, y: padT + l * lh };
    };
    /** Retour à la ligne automatique : chaque ligne est un bloc, les positions sont mesurées dans la page. */
    function rangeAt(div, a, b = a) {
      const r = document.createRange();
      const walk = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
      let n = 0, node, startSet = false;
      while ((node = walk.nextNode())) {
        const len = node.data.length;
        if (!startSet && a <= n + len) { r.setStart(node, a - n); startSet = true; }
        if (startSet && b <= n + len) { r.setEnd(node, b - n); return r; }
        n += len;
      }
      if (!startSet) { r.setStart(div, 0); r.setEnd(div, 0); } else r.setEnd(div, div.childNodes.length);
      return r;
    }
    function xyWrap(pos, l, col) {
      const div = hl.children[l];
      if (!div) return { line: l, col, x: padL, y: padT + l * lh };
      const top = hl.offsetTop + div.offsetTop;
      if (pos === starts[l]) return { line: l, col, x: padL, y: top };
      const rr = rangeAt(div, pos - starts[l]).getClientRects();
      const rect = rr[rr.length - 1], base = div.getBoundingClientRect();
      if (!rect) return { line: l, col, x: padL, y: top };
      const row = Math.max(0, Math.floor((rect.top + rect.height / 2 - base.top) / lh));
      return { line: l, col, x: padL + (rect.left - base.left), y: top + row * lh };
    }
    const lineStart = (pos) => ta.value.lastIndexOf("\n", pos - 1) + 1;
    const lineEnd = (pos) => { const i = ta.value.indexOf("\n", pos); return i < 0 ? ta.value.length : i; };
    const caretPos = () => (ta.selectionDirection === "backward" ? ta.selectionStart : ta.selectionEnd);

    /* --- coloration --- */
    function recolor(v, oldStarts) {
      const l = v.length <= HL_LIMIT ? lang : PLAIN;
      if (hlText === v && hlLang === l) return;
      if (hlText == null || hlLang !== l) {
        const lines = [], clean = [true], b = lineBuilder(v, lines, clean);
        scan(v, 0, l, b.emit, () => { b.mark(); return false; });
        b.end();
        hlText = v; hlLang = l; hlLines = lines; hlClean = clean;
        return;
      }
      // partie modifiée : entre le début commun et la fin commune
      const old = hlText, n0 = old.length, n1 = v.length, max = Math.min(n0, n1);
      let a = 0;
      while (a < max && old.charCodeAt(a) === v.charCodeAt(a)) a++;
      let z = 0;
      while (z < max - a && old.charCodeAt(n0 - 1 - z) === v.charCodeAt(n1 - 1 - z)) z++;
      const delta = n1 - n0, changeEnd = n1 - z;
      // on repart du début d'une ligne « propre » (pas au milieu d'un commentaire sur plusieurs lignes)
      let r = lineIn(oldStarts, a);
      while (r > 0 && !hlClean[r]) r--;
      const oldLines = hlLines, oldClean = hlClean;
      const lines = oldLines.slice(0, r), clean = oldClean.slice(0, r + 1);
      const b = lineBuilder(v, lines, clean);
      let joined = false;
      scan(v, oldStarts[r], l, b.emit, (i) => {
        b.mark();
        if (i < changeEnd) return false;
        // après la modification : si l'ancienne coloration repartait aussi d'ici, la suite est identique
        const oi = i - delta, ol = lineIn(oldStarts, oi);
        if (oldStarts[ol] !== oi || !oldClean[ol]) return false;
        const k = lines.length;
        for (let j = ol; j < oldLines.length; j++) { lines.push(oldLines[j]); if (oldClean[j]) clean[k + j - ol] = true; }
        joined = true;
        return true;
      });
      if (!joined) b.end();
      hlText = v; hlLines = lines; hlClean = clean;
    }

    /* --- affichage --- */
    function render() {
      const v = ta.value;
      const oldStarts = starts;
      starts = [0];
      for (let i = v.indexOf("\n"); i >= 0; i = v.indexOf("\n", i + 1)) starts.push(i + 1);
      recolor(v, oldStarts);
      if (oldStarts.length !== starts.length) gutter.style.minWidth = String(starts.length).length + 2.2 + "ch";
      layoutSize();
      paint(true);
      if (!find.hidden) runFind(false);
      updateCaret();
    }
    /** Taille du contenu : la page ne contient que les lignes visibles, la zone garde la taille de tout le texte. */
    function layoutSize() {
      if (wrap) { area.style.height = area.style.width = ""; return; }
      const v = ta.value, n = starts.length, tabbed = v.includes("\t");
      let cols = 0;
      for (let i = 0; i < n; i++) {
        const a = starts[i], b = i + 1 < n ? starts[i + 1] - 1 : v.length;
        if (b - a > cols) cols = b - a;
        if (tabbed && (b - a) * tabSize > cols) cols = Math.max(cols, vcol(a, b));
      }
      area.style.height = Math.ceil(padT + n * lh + innerHeight * 0.45) + "px";
      area.style.width = Math.ceil(padL + (cols + 2) * cw + padR) + "px";
    }
    /** Affiche les lignes visibles (et un peu autour) ; `force` : le texte a changé. */
    function paint(force) {
      if (wrap) return force && paintWrap();
      const total = hlLines.length;
      const top = scroll.scrollTop, h = scroll.clientHeight || 900;
      const first = Math.max(0, Math.floor((top - padT) / lh)), last = Math.min(total, Math.ceil((top + h - padT) / lh) + 1);
      if (!force && first >= win.a && last <= win.b) return;
      const a = Math.max(0, first - 60), b = Math.min(total, last + 60);
      win = { a, b };
      hl.innerHTML = hlLines.slice(a, b).join("\n") + "\n";
      hl.style.transform = a ? `translateY(${a * lh}px)` : "";
      let g = "";
      for (let i = a; i < b; i++) {
        const e = errLines.get(i + 1);
        g += `<span${i === activeLine ? ' class="on' + (e ? ' err"' : '"') : e ? ' class="err"' : ""}${e ? ` data-tip="${esc(e).replace(/"/g, "&quot;")}"` : ""}>${i + 1}</span>`;
      }
      gutter.innerHTML = g;
      gutter.style.paddingTop = padT + a * lh + "px";
    }
    /** Retour à la ligne : toutes les lignes sont dans la page (une par bloc), on ne remplace que celles qui ont changé. */
    let shown = [];
    function paintWrap() {
      if (hl.dataset.mode !== "wrap") { hl.dataset.mode = "wrap"; hl.textContent = ""; shown = []; hl.style.transform = ""; }
      const next = hlLines, n0 = shown.length, n1 = next.length, max = Math.min(n0, n1);
      let a = 0;
      while (a < max && shown[a] === next[a]) a++;
      let z = 0;
      while (z < max - a && shown[n0 - 1 - z] === next[n1 - 1 - z]) z++;
      const before = hl.children[n0 - z] || null;
      for (let i = a; i < n0 - z; i++) hl.children[a].remove();
      if (n1 - z > a) {
        const tpl = document.createElement("template");
        tpl.innerHTML = next.slice(a, n1 - z).map((h) => `<div class="ln">${h}</div>`).join("");
        hl.insertBefore(tpl.content, before);
      }
      shown = next.slice();
      win = { a: 0, b: n1 };
      // numéros de ligne à la hauteur de chaque ligne (une ligne longue occupe plusieurs rangées)
      let g = "";
      for (let i = 0; i < n1; i++) {
        const h = hl.children[i].offsetHeight || lh, e = errLines.get(i + 1);
        g += `<span style="height:${h}px"${i === activeLine ? ' class="on' + (e ? ' err"' : '"') : e ? ' class="err"' : ""}${e ? ` data-tip="${esc(e).replace(/"/g, "&quot;")}"` : ""}>${i + 1}</span>`;
      }
      gutter.innerHTML = g;
      gutter.style.paddingTop = padT + "px";
    }
    function setWrap(on) {
      on = !!on;
      if (on === wrap) return;
      wrap = on;
      host.classList.toggle("wrap", wrap);
      ta.setAttribute("wrap", wrap ? "soft" : "off");
      hl.textContent = "";
      delete hl.dataset.mode;
      shown = [];
      measure();
      render();
      reveal();
    }
    let caretQueued = false;
    function updateCaretSoon() {
      if (caretQueued) return;
      caretQueued = true;
      requestAnimationFrame(() => { caretQueued = false; updateCaret(); });
    }
    function updateCaret() {
      const p = xy(caretPos());
      const div = wrap && hl.children[p.line];
      cur.style.top = (div ? hl.offsetTop + div.offsetTop : p.y) + "px";
      cur.style.height = (div ? div.offsetHeight || lh : lh) + "px";
      if (activeLine !== p.line) {
        const old = gutter.children[activeLine - win.a], now = gutter.children[p.line - win.a];
        if (old) old.classList.remove("on");
        if (now) now.classList.add("on");
        activeLine = p.line;
      }
      drawMarks();
      onStatus && onStatus({
        line: p.line + 1, col: p.col + 1, lines: starts.length,
        sel: Math.abs(ta.selectionEnd - ta.selectionStart), lang: lang.name, indent: tabs ? "Tabulations" : `Espaces : ${unit.length}`,
      });
    }
    function box(pos, len, cls) {
      if (wrap) {
        const l = lineOf(pos), div = hl.children[l];
        if (!div) return;
        const base = div.getBoundingClientRect(), top = hl.offsetTop + div.offsetTop;
        const end = Math.min(pos + len, l + 1 < starts.length ? starts[l + 1] - 1 : ta.value.length);
        for (const r of rangeAt(div, pos - starts[l], Math.max(pos, end) - starts[l]).getClientRects()) {
          const row = Math.max(0, Math.floor((r.top + r.height / 2 - base.top) / lh));
          const d = document.createElement("div");
          d.className = cls;
          d.style.cssText = `top:${top + row * lh}px;left:${padL + r.left - base.left}px;height:${lh}px;width:${Math.max(2, r.width)}px`;
          marks.appendChild(d);
        }
        return;
      }
      const a = xy(pos);
      const d = document.createElement("div");
      d.className = cls;
      d.style.cssText = `top:${a.y}px;left:${a.x}px;height:${lh}px;width:${Math.max(2, vcol(pos, pos + len)) * cw}px`;
      if (pos + len > starts[a.line + 1]) d.style.width = Math.max(cw, (vcol(pos, lineEnd(pos))) * cw) + "px";
      marks.appendChild(d);
    }
    function drawMarks() {
      marks.textContent = "";
      // parenthèse correspondante
      const v = ta.value, s = ta.selectionStart;
      if (s === ta.selectionEnd && v.length < 2000000) {
        let at = -1;
        if ("()[]{}".includes(v[s - 1] || "x")) at = s - 1;
        else if ("()[]{}".includes(v[s] || "x")) at = s;
        if (at >= 0) {
          const m = matchBracket(v, at);
          if (m >= 0) { box(at, 1, "mk-br"); box(m, 1, "mk-br"); }
        }
      }
      // résultats de recherche visibles
      if (!find.hidden && matches.length) {
        const top = scroll.scrollTop - 200, bottom = scroll.scrollTop + scroll.clientHeight + 200;
        const len = fq.value.length;
        let drawn = 0;
        const vis = wrap ? null : [Math.floor((top - padT) / lh), Math.ceil((bottom - padT) / lh)];
        for (let i = 0; i < matches.length && drawn < 600; i++) {
          if (vis) { const l = lineOf(matches[i]); if (l < vis[0] || l > vis[1]) continue; }
          else { const y = xy(matches[i]).y; if (y < top || y > bottom) continue; }
          box(matches[i], len, i === mIdx ? "mk-find cur" : "mk-find");
          drawn++;
        }
      }
    }
    function matchBracket(v, at) {
      const c = v[at], open = "([{", close = ")]}";
      const oi = open.indexOf(c), ci = close.indexOf(c);
      const dir = oi >= 0 ? 1 : -1, want = oi >= 0 ? close[oi] : open[ci];
      let depth = 0;
      for (let i = at, n = 0; i >= 0 && i < v.length && n < 50000; i += dir, n++) {
        if (v[i] === c) depth++;
        else if (v[i] === want && --depth === 0) return i;
      }
      return -1;
    }
    /** Garde le curseur visible quand on tape ou qu'on se déplace au clavier. */
    function reveal(pos = caretPos()) {
      const p = xy(pos);
      const gw = gutter.offsetWidth;
      if (p.y < scroll.scrollTop + lh * 0.5) scroll.scrollTop = Math.max(0, p.y - lh * 2);
      else if (p.y + lh > scroll.scrollTop + scroll.clientHeight - lh * 0.5) scroll.scrollTop = p.y + lh * 3 - scroll.clientHeight;
      const x = gw + p.x;
      if (x < scroll.scrollLeft + gw + cw * 2) scroll.scrollLeft = Math.max(0, x - gw - cw * 8);
      else if (x > scroll.scrollLeft + scroll.clientWidth - cw * 4) scroll.scrollLeft = x - scroll.clientWidth + cw * 12;
    }

    /* --- modifications (passent par execCommand pour garder Ctrl+Z) --- */
    function replace(s, e, str, selS = null, selE = null) {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(s, e);
      const ok = str ? document.execCommand("insertText", false, str) : document.execCommand("delete");
      if (!ok) {
        ta.setRangeText(str, s, e, "end");
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (selS != null) ta.setSelectionRange(selS, selE ?? selS);
      reveal();
      updateCaret();
    }
    function selLines() {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const ls = lineStart(s);
      const le = lineEnd(e > s && v[e - 1] === "\n" ? e - 1 : e);
      return { s, e, ls, le, lines: v.slice(ls, le).split("\n") };
    }
    function indentLines(dir) {
      const L0 = selLines();
      let firstDelta = 0, total = 0;
      const out = L0.lines.map((l, i) => {
        let n;
        if (dir > 0) n = l.length ? unit + l : l;
        else n = l.startsWith("\t") ? l.slice(1) : l.replace(new RegExp(`^ {1,${unit.length}}`), "");
        if (i === 0) firstDelta = n.length - l.length;
        total += n.length - l.length;
        return n;
      });
      const collapsed = L0.s === L0.e;
      replace(L0.ls, L0.le, out.join("\n"));
      const ns = Math.max(L0.ls, L0.s + firstDelta);
      ta.setSelectionRange(ns, collapsed ? ns : L0.e + total);
      updateCaret();
    }
    function toggleComment() {
      const L0 = selLines();
      const nonEmpty = L0.lines.filter((l) => l.trim());
      if (!nonEmpty.length) return;
      let out;
      if (lang.comment) {
        const pre = lang.comment;
        const re = new RegExp(`^([ \\t]*)${escRe(pre)} ?`, pre === "REM" ? "i" : "");
        const all = nonEmpty.every((l) => re.test(l));
        const min = Math.min(...nonEmpty.map((l) => l.match(/^[ \t]*/)[0].length));
        out = L0.lines.map((l) => (!l.trim() ? l : all ? l.replace(re, "$1") : l.slice(0, min) + pre + " " + l.slice(min)));
      } else if (lang.block) {
        const [a, b] = lang.block;
        const all = nonEmpty.every((l) => l.trim().startsWith(a) && l.trim().endsWith(b));
        out = L0.lines.map((l) => {
          if (!l.trim()) return l;
          const ind = l.match(/^[ \t]*/)[0], body = l.trim();
          return all ? ind + body.slice(a.length, body.length - b.length).trim() : `${ind}${a} ${body} ${b}`;
        });
      } else return;
      const text = out.join("\n");
      const collapsed = L0.s === L0.e;
      replace(L0.ls, L0.le, text);
      if (collapsed) { const p = Math.max(L0.ls, Math.min(L0.ls + text.length, L0.s + text.length - (L0.le - L0.ls))); ta.setSelectionRange(p, p); }
      else ta.setSelectionRange(L0.ls, L0.ls + text.length);
      updateCaret();
    }
    function moveLines(dir) {
      const v = ta.value, L0 = selLines(), block = L0.lines.join("\n");
      if (dir < 0) {
        if (L0.ls === 0) return;
        const ps = lineStart(L0.ls - 1), prev = v.slice(ps, L0.ls - 1);
        replace(ps, L0.le, block + "\n" + prev);
        ta.setSelectionRange(L0.s - prev.length - 1, L0.e - prev.length - 1);
      } else {
        if (L0.le >= v.length) return;
        const ne = lineEnd(L0.le + 1), next = v.slice(L0.le + 1, ne);
        replace(L0.ls, ne, next + "\n" + block);
        ta.setSelectionRange(L0.s + next.length + 1, L0.e + next.length + 1);
      }
      reveal();
      updateCaret();
    }
    /** Copie les lignes sélectionnées en dessous (ou au-dessus : la sélection reste sur l'original). */
    function duplicate(up = false) {
      const L0 = selLines(), block = L0.lines.join("\n");
      replace(L0.le, L0.le, "\n" + block);
      if (up) ta.setSelectionRange(L0.s, L0.e);
      else ta.setSelectionRange(L0.s + block.length + 1, L0.e + block.length + 1);
      reveal();
      updateCaret();
    }
    /** Ctrl+Entrée : nouvelle ligne en dessous (Ctrl+Maj+Entrée : au-dessus), avec l'indentation de la ligne. */
    function lineAround(dir) {
      const v = ta.value, s = ta.selectionStart, ls = lineStart(s), le = lineEnd(s);
      const indent = v.slice(ls).match(/^[ \t]*/)[0];
      if (dir > 0) replace(le, le, "\n" + indent, le + 1 + indent.length);
      else replace(ls, ls, indent + "\n", ls + indent.length);
    }
    function deleteLines() {
      const v = ta.value, L0 = selLines();
      if (L0.le < v.length) replace(L0.ls, L0.le + 1, "", L0.ls);
      else if (L0.ls > 0) replace(L0.ls - 1, L0.le, "", lineStart(L0.ls - 1));
      else replace(0, L0.le, "", 0);
    }
    function newline() {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
      const ls = lineStart(s), before = v.slice(ls, s);
      let indent = before.match(/^[ \t]*/)[0];
      const t = before.trimEnd(), last = t.slice(-1), next = v[e];
      // Markdown : on continue la liste
      if (lang.id === "md") {
        const m = before.match(/^([ \t]*)([-*+]|(\d+)[.)])([ \t]+)/);
        if (m) {
          if (before.trim() === m[2]) { replace(ls, s, "", ls); return; } // élément vide : fin de la liste
          const marker = m[3] ? `${+m[3] + 1}${m[2].slice(-1)}` : m[2];
          const str = "\n" + m[1] + marker + m[4];
          replace(s, e, str, s + str.length);
          return;
        }
      }
      let extra = "";
      if (!lang.prose && "{[(".includes(last) && last) extra = unit;
      else if (lang.colon && last === ":") extra = unit;
      else if (lang.tags) {
        const m = t.match(/<([\w:-]+)(?:\s[^<>]*)?>$/);
        if (m && !VOID_TAGS.test(m[1]) && !t.endsWith("/>")) extra = unit;
      }
      let str = "\n" + indent + extra;
      const caret = s + str.length;
      if (extra && ((PAIRS[last] && PAIRS[last] === next) || (lang.tags && v.startsWith("</", e)))) str += "\n" + indent;
      replace(s, e, str, caret);
    }

    ta.addEventListener("keydown", (e) => {
      const k = e.key, ctrl = e.ctrlKey || e.metaKey;
      const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
      if (!ac.hidden) {
        if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); acIdx = (acIdx + (k === "ArrowDown" ? 1 : -1) + acItems.length) % acItems.length; drawAc(); return; }
        if (k === "Enter" || k === "Tab") { e.preventDefault(); acceptAc(); return; }
        if (k === "Escape") { e.preventDefault(); hideAc(); return; }
        if (k === "ArrowLeft" || k === "ArrowRight" || k === "Home" || k === "End" || k === "PageUp" || k === "PageDown") hideAc();
      }
      if (ctrl && (k === " " || e.code === "Space")) { e.preventDefault(); suggest(true); return; }
      if (ctrl && !e.altKey) {
        const lk = k.toLowerCase();
        if (lk === "f" || lk === "h") { e.preventDefault(); openFind(lk === "h"); }
        else if (k === "/" || k === ":" || e.code === "Slash") { e.preventDefault(); toggleComment(); }
        else if (lk === "d") { e.preventDefault(); duplicate(); }
        else if (lk === "k" && e.shiftKey) { e.preventDefault(); deleteLines(); }
        else if (k === "Enter") { e.preventDefault(); lineAround(e.shiftKey ? -1 : 1); }
        else if (lk === "l" && !e.shiftKey) { e.preventDefault(); const L0 = selLines(); ta.setSelectionRange(L0.ls, Math.min(v.length, L0.le + 1)); updateCaret(); }
        else if (k === "+" || k === "=" || e.code === "NumpadAdd") { e.preventDefault(); api.zoom(1); }
        else if (k === "-" || e.code === "NumpadSubtract") { e.preventDefault(); api.zoom(-1); }
        else if (k === "0" || e.code === "Numpad0") { e.preventDefault(); api.zoom(0); }
        else if (k === "]") { e.preventDefault(); indentLines(1); }
        else if (k === "[") { e.preventDefault(); indentLines(-1); }
        else if (lk === "s") { onSave && onSave(); }
        return;
      }
      if (e.altKey && !e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) { e.preventDefault(); moveLines(k === "ArrowUp" ? -1 : 1); return; }
      if (e.altKey && e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) { e.preventDefault(); duplicate(k === "ArrowUp"); return; }
      if (e.altKey && !ctrl && (k === "z" || k === "Z")) { e.preventDefault(); api.setWrap(!wrap, true); return; }
      if (e.altKey) return;
      if (k === "Escape" && !find.hidden) { e.preventDefault(); closeFind(); return; }
      if (k === "Tab") {
        e.preventDefault();
        if (e.shiftKey) indentLines(-1);
        else if (v.slice(s, en).includes("\n")) indentLines(1);
        else replace(s, en, tabs ? "\t" : " ".repeat(unit.length - (vcol(lineStart(s), s) % unit.length)));
        return;
      }
      if (k === "Enter" && !e.shiftKey) { e.preventDefault(); newline(); return; }
      if (k === "Backspace" && s === en && s > 0) {
        if (!lang.prose && PAIRS[v[s - 1]] && PAIRS[v[s - 1]] === v[s]) { e.preventDefault(); replace(s - 1, s + 1, "", s - 1); return; }
        const before = v.slice(lineStart(s), s);
        if (!tabs && before.length && /^ +$/.test(before)) {
          const n = ((before.length - 1) % unit.length) + 1;
          if (n > 1) { e.preventDefault(); replace(s - n, s, "", s - n); }
        }
        return;
      }
      if (k === "Home" && !e.shiftKey && s === en) {
        // Début : d'abord après l'indentation, puis vraiment au début
        const ls = lineStart(s), ind = v.slice(ls).match(/^[ \t]*/)[0].length;
        const target = s === ls + ind ? ls : ls + ind;
        e.preventDefault();
        ta.setSelectionRange(target, target);
        reveal();
        updateCaret();
        return;
      }
      // texte brut, Markdown, journaux : pas de fermeture automatique
      if (k.length !== 1 || lang.prose) return;
      // on « saute » par-dessus une fermeture déjà présente
      if (CLOSERS.has(k) && s === en && v[s] === k && (PAIRS[k] !== k || lang.quotes.includes(k))) {
        e.preventDefault();
        ta.setSelectionRange(s + 1, s + 1);
        updateCaret();
        return;
      }
      if (!PAIRS[k]) return;
      const quote = PAIRS[k] === k;
      if (quote && !lang.quotes.includes(k)) return;
      if (s !== en) {
        // entoure la sélection
        e.preventDefault();
        replace(s, en, k + v.slice(s, en) + PAIRS[k], s + 1, en + 1);
        return;
      }
      const next = v[s] || "", prev = v[s - 1] || "";
      if (next && !/[\s)\]},;:]/.test(next)) return;
      if (quote && /[\w\\]/.test(prev)) return;
      e.preventDefault();
      replace(s, s, k + PAIRS[k], s + 1);
    });

    ta.addEventListener("input", (e) => {
      render(); reveal(); onInput && onInput();
      if (acOn && e.inputType === "insertText" && /^[\w$]$/.test(e.data || "")) suggest(false);
      else if (!ac.hidden && e.inputType === "deleteContentBackward") suggest(false);
      else hideAc();
    });
    ta.addEventListener("blur", () => setTimeout(hideAc, 120));
    ta.addEventListener("mousedown", hideAc);
    ta.addEventListener("scroll", () => { ta.scrollTop = 0; ta.scrollLeft = 0; });
    document.addEventListener("selectionchange", () => { if (document.activeElement === ta) updateCaretSoon(); });
    ta.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow") || e.key === "PageUp" || e.key === "PageDown" || e.key === "End") { reveal(); updateCaretSoon(); } });
    scroll.addEventListener("scroll", () => { paint(false); if (!find.hidden) drawMarks(); }, { passive: true });
    if (typeof ResizeObserver === "function") new ResizeObserver(() => paint(false)).observe(scroll);
    gutter.addEventListener("mousedown", (e) => {
      const span = e.target.closest("span");
      if (!span) return;
      e.preventDefault();
      const i = +span.textContent - 1;
      const a = starts[i], b = i + 1 < starts.length ? starts[i + 1] : ta.value.length;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(a, b);
      updateCaret();
    });
    // clic dans la zone vide sous le texte : curseur à la fin
    scroll.addEventListener("mousedown", (e) => {
      if (e.target === scroll || e.target === area) {
        e.preventDefault();
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(ta.value.length, ta.value.length);
        updateCaret();
      }
    });

    /* --- suggestions --- */
    function suggest(force) {
      const v = ta.value, s = ta.selectionStart;
      if (s !== ta.selectionEnd || v.length > 1500000) return hideAc();
      let a = s;
      while (a > 0 && /[\w$]/.test(v[a - 1])) a--;
      const prefix = v.slice(a, s);
      if (!force && prefix.length < 2) return hideAc();
      if (/^\d/.test(prefix)) return hideAc();
      const low = prefix.toLowerCase();
      const seen = new Set([prefix]);
      const items = [];
      const add = (label, kind, snip) => {
        if (seen.has(label)) return; // un modèle du même nom suffit
        if (low && !label.toLowerCase().startsWith(low)) return;
        seen.add(label);
        items.push({ label, kind, snip });
      };
      for (const [w, snip] of Object.entries(SNIPPETS[lang.id] || {})) add(w, "modèle", snip);
      for (const [w, kind] of langWords(lang)) add(w, kind);
      // mots déjà écrits dans le fichier (le plus proche du curseur d'abord)
      const re = /[A-Za-z_$\u00C0-\u017F][\w$\u00C0-\u017F]{2,}/g;
      const words = new Map();
      const from = Math.max(0, s - 60000), to = Math.min(v.length, s + 60000);
      for (let m; (m = re.exec(v.slice(from, to)));) {
        const pos = from + m.index;
        if (pos === a) continue;
        const d = Math.abs(pos - s);
        if (!words.has(m[0]) || words.get(m[0]) > d) words.set(m[0], d);
      }
      [...words].sort((x, y) => x[1] - y[1]).forEach(([w]) => add(w, "mot"));
      acItems = items.slice(0, 40);
      if (!acItems.length) return hideAc();
      acStart = a;
      acIdx = 0;
      ac.hidden = false;
      drawAc();
    }
    function drawAc() {
      ac.innerHTML = acItems.map((it, i) => `<div class="ac-item${i === acIdx ? " on" : ""}" data-i="${i}"><span class="ac-k ${it.snip ? "snip" : ""}">${it.snip ? "⌁" : it.kind === "mot" ? "abc" : it.kind[0]}</span><span class="ac-l">${esc(it.label)}</span><small>${esc(it.kind)}</small></div>`).join("");
      const p = xy(acStart);
      const gw = gutter.offsetWidth;
      let top = p.y + lh + 2;
      const visibleBottom = scroll.scrollTop + scroll.clientHeight;
      if (top + 230 > visibleBottom && p.y - scroll.scrollTop > 240) top = p.y - Math.min(230, acItems.length * 26 + 8) - 2;
      ac.style.top = top - scroll.scrollTop + "px";
      ac.style.left = Math.max(4, gw + p.x - scroll.scrollLeft - 30) + "px";
      const on = ac.querySelector(".on");
      if (on) on.scrollIntoView({ block: "nearest" });
    }
    function hideAc() { ac.hidden = true; acItems = []; }
    function acceptAc(i = acIdx) {
      const it = acItems[i];
      hideAc();
      if (!it) return;
      const s = ta.selectionStart;
      if (!it.snip) { replace(acStart, s, it.label, acStart + it.label.length); return; }
      const ls = lineStart(acStart);
      const indent = ta.value.slice(ls, acStart).match(/^[ \t]*/)[0];
      const body = it.snip.replace(/\t/g, unit).replace(/\n/g, "\n" + indent);
      const caret = body.indexOf("$0");
      const text = body.replace("$0", "");
      replace(acStart, s, text, acStart + (caret < 0 ? text.length : caret));
    }
    ac.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const it = e.target.closest(".ac-item");
      if (it) acceptAc(+it.dataset.i);
    });

    /* --- recherche / remplacement --- */
    function runFind(select) {
      const q = fq.value;
      matches = [];
      if (q) {
        const hay = caseSens ? ta.value : ta.value.toLowerCase();
        const needle = caseSens ? q : q.toLowerCase();
        for (let i = hay.indexOf(needle); i >= 0 && matches.length < 20000; i = hay.indexOf(needle, i + needle.length)) matches.push(i);
      }
      const from = ta.selectionStart;
      mIdx = matches.length ? Math.max(0, matches.findIndex((m) => m >= from)) : -1;
      if (mIdx < 0 && matches.length) mIdx = 0;
      fcount.textContent = q ? (matches.length ? `${mIdx + 1} sur ${matches.length}` : "Aucun résultat") : "";
      fcount.classList.toggle("none", !!q && !matches.length);
      if (select) goMatch(0);
      else drawMarks();
    }
    function goMatch(d) {
      if (!matches.length) { drawMarks(); return; }
      mIdx = (mIdx + d + matches.length) % matches.length;
      const p = matches[mIdx];
      ta.setSelectionRange(p, p + fq.value.length);
      fcount.textContent = `${mIdx + 1} sur ${matches.length}`;
      reveal(p);
      updateCaret();
    }
    function openFind(rep) {
      find.hidden = false;
      $(".f-reprow").hidden = !rep && $(".f-reprow").hidden;
      if (rep) $(".f-reprow").hidden = false;
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if (sel && !sel.includes("\n")) fq.value = sel;
      (rep && fq.value ? fr : fq).focus();
      (rep && fq.value ? fr : fq).select();
      runFind(false);
    }
    function closeFind() {
      find.hidden = true;
      matches = [];
      drawMarks();
      ta.focus({ preventScroll: true });
    }
    fq.addEventListener("input", () => runFind(true));
    const findKeys = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFind(); }
      else if (e.key === "Enter" && e.target === fq) { e.preventDefault(); goMatch(e.shiftKey ? -1 : 1); }
      else if (e.key === "Enter" && e.target === fr) { e.preventDefault(); replaceOne(); }
    };
    fq.addEventListener("keydown", findKeys);
    fr.addEventListener("keydown", findKeys);
    function replaceOne() {
      if (mIdx < 0 || !matches.length) return;
      const p = matches[mIdx];
      replace(p, p + fq.value.length, fr.value, p + fr.value.length);
      runFind(false);
      if (matches.length) goMatch(0);
      fr.focus();
    }
    function replaceAll() {
      if (!fq.value || !matches.length) return 0;
      const n = matches.length;
      const re = new RegExp(escRe(fq.value), caseSens ? "g" : "gi");
      replace(0, ta.value.length, ta.value.replace(re, () => fr.value), 0);
      runFind(false);
      fr.focus();
      return n;
    }
    find.addEventListener("mousedown", (e) => { if (e.target.closest(".f-btn")) e.preventDefault(); });
    find.addEventListener("click", (e) => {
      const b = e.target.closest("[data-f]");
      if (!b) return;
      switch (b.dataset.f) {
        case "case": caseSens = !caseSens; b.classList.toggle("on", caseSens); runFind(false); break;
        case "prev": goMatch(-1); break;
        case "next": goMatch(1); break;
        case "rep": $(".f-reprow").hidden = !$(".f-reprow").hidden; break;
        case "close": closeFind(); break;
        case "one": replaceOne(); break;
        case "all": { const n = replaceAll(); if (n && api.onReplaced) api.onReplaced(n); break; }
      }
    });

    /* --- indentation du fichier --- */
    function detectIndent(text) {
      const lines = text.split("\n", 400);
      let tabLines = 0, spaceLines = 0, minSp = 99;
      for (const l of lines) {
        if (l[0] === "\t") tabLines++;
        else if (l.startsWith("  ")) {
          const n = l.match(/^ +/)[0].length;
          if (l.trim()) { spaceLines++; if (n >= 2 && n < minSp) minSp = n; }
        }
      }
      if (tabLines > spaceLines) { tabs = true; unit = "\t"; }
      else if (spaceLines) { tabs = false; unit = " ".repeat(minSp === 99 ? lang.indent : Math.min(8, minSp)); }
      else { tabs = !!lang.tabs; unit = tabs ? "\t" : " ".repeat(lang.indent); }
    }

    /* --- zoom (Ctrl + molette, Ctrl + / Ctrl -) --- */
    function applyZoom() {
      host.style.setProperty("--code-zoom", prefs.zoom || 1);
      const keep = scroll.scrollTop / Math.max(1, lh);
      measure();
      render();
      scroll.scrollTop = keep * lh;
    }
    let badgeTimer = 0;
    function badge(text) {
      let b = host.querySelector(".code-badge");
      if (!b) { b = document.createElement("div"); b.className = "code-badge"; host.appendChild(b); }
      b.textContent = text;
      b.classList.add("show");
      clearTimeout(badgeTimer);
      badgeTimer = setTimeout(() => b.classList.remove("show"), 1100);
    }
    scroll.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      api.zoom(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    if (prefs.zoom && prefs.zoom !== 1) host.style.setProperty("--code-zoom", prefs.zoom);
    if (prefs.wrap) { wrap = true; host.classList.add("wrap"); ta.setAttribute("wrap", "soft"); }

    const api = {
      el: ta,
      setText(text, langObj) {
        hideAc();
        lang = langObj || L.text;
        host.dataset.lang = lang.id;
        ta.value = text;
        detectIndent(text);
        measure();
        starts = [0];
        hlText = null;
        errLines = new Map();
        gutter.textContent = "";
        gutter.style.minWidth = "";
        render();
        scroll.scrollTop = 0;
        scroll.scrollLeft = 0;
        ta.setSelectionRange(0, 0);
        if (!find.hidden) closeFind();
      },
      setLang(langObj) { lang = langObj || L.text; host.dataset.lang = lang.id; render(); },
      setAutocomplete(on) { acOn = !!on; if (!on) hideAc(); },
      /** Va à la ligne `n` (et à la colonne `col`, comptée à partir de 1). */
      gotoLine(n, col = 1) {
        const i = Math.max(0, Math.min(starts.length - 1, n - 1));
        const end = i + 1 < starts.length ? starts[i + 1] - 1 : ta.value.length;
        const p = Math.min(end, starts[i] + Math.max(0, (col | 0) - 1));
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(p, p);
        paint(false);
        scroll.scrollTop = Math.max(0, xy(p).y - scroll.clientHeight / 3);
        reveal(p);
        updateCaret();
      },
      /** Lignes en erreur (sortie de la console) : [{ line, msg }] ; liste vide pour effacer. */
      setErrors(list) {
        errLines = new Map();
        for (const e of list || []) if (e.line > 0 && !errLines.has(e.line)) errLines.set(e.line, e.msg || "Erreur");
        paint(true);
      },
      setWrap(on, tell = false) {
        prefs.wrap = !!on;
        savePrefs();
        setWrap(on);
        if (tell) badge(on ? "Retour à la ligne : activé" : "Retour à la ligne : désactivé");
      },
      get wrap() { return wrap; },
      get zoomLevel() { return prefs.zoom || 1; },
      /** Zoom du code : +1, -1, ou 0 pour revenir à 100 %. */
      zoom(d) {
        const z = d === 0 ? 1 : Math.round(Math.min(3, Math.max(0.5, (prefs.zoom || 1) + d * 0.1)) * 10) / 10;
        prefs.zoom = z;
        savePrefs();
        applyZoom();
        badge(`Zoom ${Math.round(z * 100)} %`);
      },
      getText: () => ta.value,
      /** Texte changé par quelqu'un d'autre (ensemble.js) : `list` = [{ s, e, t }] de la fin vers le début ; ni le curseur ni la page ne bougent. */
      patch(list, sel) {
        const top = scroll.scrollTop, seen = wrap ? 0 : starts[Math.max(0, Math.min(starts.length - 1, Math.floor((top - padT) / lh)))] || 0;
        const lines = (t) => t.split("\n").length - 1;
        let shift = 0;
        for (const { s, e, t } of list) {
          if (e < seen) shift += lines(t) - lines(ta.value.slice(s, e));
          ta.setRangeText(t, s, e, "preserve");
        }
        if (sel) ta.setSelectionRange(sel[0], sel[1], sel[2] || "none");
        hideAc();
        render();
        if (shift) scroll.scrollTop = top + shift * lh;
      },
      /** Place d'un caractère dans `layer` (curseur de quelqu'un d'autre). */
      at: (pos) => ({ ...xy(pos), h: lh }),
      layer: area,
      /** Remplace la sélection par `t` (extensions). */
      insert(t) { ta.focus({ preventScroll: true }); const s0 = ta.selectionStart, e0 = ta.selectionEnd; replace(s0, e0, t, s0 + t.length); },
      focus() { ta.focus({ preventScroll: true }); updateCaret(); },
      refresh() { measure(); hl.textContent = ""; delete hl.dataset.mode; shown = []; hlText = null; render(); },
      openFind,
      onReplaced: null,
    };
    return api;
  }

  return { create, langFor, highlight, LANGS: L, PICK, SNIPPETS, byExt: (ext) => L[LANG_BY_EXT[(ext || "").toLowerCase()]] || L.text };
})();
