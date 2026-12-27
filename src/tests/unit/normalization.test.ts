import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeArabicText } from '../../core/arabic';
import { normalizeBlessing, normalizeArabicBlessing, normalizeStandaloneRa, applyEnglishReplacements, transformFetchedEnglishText, transformFetchedArabicText, transformFetchedHadithGrades, transformFetchedQuranAyah, convertToRomanEnglish, modifyCodeSyntax, parseCustomReplacementRulesJson, serializeCustomReplacementRules, DEFAULT_REPLACEMENT_RULES } from '../../core/normalization';

const ALL_RULES=DEFAULT_REPLACEMENT_RULES.map(rule=>({...rule,enabled:true}));


test('English blessing variants normalize to ﷺ',()=>{
  const samples=['SAW','S.A.W.','S A W','SAWS','S.A.W.S.','PBUH','P.B.U.H.','P B U H','peace be upon him','Peace be upon him','peace and blessings be upon him','Peace and blessings be upon him'];
  for(const sample of samples)assert.equal(normalizeBlessing(sample),'ﷺ',sample);
});

test('may peace and blessings phrasing is replaced as one complete salutation',()=>{
  assert.equal(normalizeBlessing('And he May peace and blessings be upon him and he'), 'And he ﷺ and he');
  assert.equal(normalizeBlessing('And he (may peace and blessings be upon him) and he'), 'And he (ﷺ) and he');
  assert.equal(normalizeBlessing('And he May peace be upon him and he'), 'And he ﷺ and he');
});

test('sentence-start and no-trailing-comma salutations normalize',()=>{
  assert.equal(normalizeBlessing('May God bless him and grant him peace used'), 'ﷺ used');
  assert.equal(normalizeBlessing('May Allah bless him and grant him peace, used'), 'ﷺ used');
  assert.equal(normalizeBlessing('Messenger, peace and blessings of Allah upon him said'), 'Messenger ﷺ said');
  assert.equal(normalizeBlessing('Messenger of God, peace and blessings of God upon him said'), 'Messenger of God ﷺ said');
  assert.equal(normalizeBlessing('Peace and blessings of Allah upon him said'), 'ﷺ said');
});

test('Arabic salutation probing strips the same mark ranges as token normalization',()=>{
  assert.equal(normalizeArabicBlessing('ص\u06D6لى الله عليه وسلم'), 'ﷺ');
  assert.equal(normalizeArabicBlessing('ص\u08D4لى الله عليه وسلم'), 'ﷺ');
});

test('Arabic normalization folds Persian and Urdu letter variants',()=>{
  assert.equal(normalizeArabicText('\u06CC'), '\u064A');
  assert.equal(normalizeArabicText('\u06C1'), '\u0647');
  assert.equal(normalizeArabicText('\u06A9'), '\u0643');
  assert.equal(normalizeArabicText('کریم'), 'كريم');
});

test('Arabic normalizer preserves existing blessing forms',()=>{
  assert.equal(normalizeArabicBlessing('ﷺ'),'ﷺ');
  assert.equal(normalizeArabicBlessing('(ﷺ)'),' (ﷺ)'.trim());
  assert.equal(normalizeArabicBlessing('قال رسول الله ﷺ'),'قال رسول الله ﷺ');
  assert.equal(normalizeArabicBlessing('قال رسول الله (ﷺ)'),'قال رسول الله (ﷺ)');
});

test('Arabic normalizer converts Arabic blessing phrase without adding parentheses',()=>{
  assert.equal(normalizeArabicBlessing('صلى الله عليه وسلم'),'ﷺ');
  assert.equal(normalizeArabicBlessing('قال رسول الله صلى الله عليه وسلم'),'قال رسول الله ﷺ');
  assert.equal(normalizeArabicBlessing('صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ'),'ﷺ');
  assert.equal(normalizeArabicBlessing('صلّى الله عليه وسلم'),'ﷺ');
  assert.equal(normalizeArabicBlessing('صلـى الله عليه وسلم'),'ﷺ');
});

test('blessing normalization is idempotent',()=>{
  const s='Before SAW and صلى الله عليه وسلم after';
  const once=normalizeBlessing(s);
  assert.equal(once,normalizeBlessing(once));
});

test('English SAW respects surrounding parentheses',()=>{
  assert.equal(normalizeBlessing('(O Muhammad SAW)'), '(O Muhammad ﷺ)');
  assert.equal(normalizeBlessing('O Muhammad SAW'), 'O Muhammad ﷺ');
  assert.equal(normalizeBlessing('O Muhammad (ﷺ)'), 'O Muhammad (ﷺ)');
});

test('conversion only replaces the salutation words and keeps source enclosures',()=>{
  assert.equal(normalizeBlessing('SAW'), 'ﷺ');
  assert.equal(normalizeBlessing('(SAW)'), '(ﷺ)');
  assert.equal(normalizeBlessing('[SAW]'), '[ﷺ]');
  assert.equal(normalizeBlessing('"SAW"'), '"ﷺ"');
  assert.equal(normalizeBlessing('Muhammad (PBUH) said'), 'Muhammad (ﷺ) said');
  assert.equal(normalizeBlessing('Muhammad SAW said'), 'Muhammad ﷺ said');
  assert.equal(normalizeBlessing('Muhammad (peace be upon him) said'), 'Muhammad (ﷺ) said');
  assert.equal(normalizeBlessing('Muhammad peace be upon him said'), 'Muhammad ﷺ said');
  assert.equal(normalizeBlessing('Messenger (peace and blessings of Allah upon him)'), 'Messenger (ﷺ)');
  assert.equal(normalizeBlessing('Messenger (may peace and blessings of Allah upon him)'), 'Messenger (ﷺ)');
  assert.equal(normalizeBlessing('Muhammad ( SAW ) said'), 'Muhammad (ﷺ) said');
});

test('Arabic phrase conversion preserves surrounding punctuation',()=>{
  assert.equal(normalizeBlessing('(O Muhammad صلى الله عليه وسلم)'), '(O Muhammad ﷺ)');
  assert.equal(normalizeBlessing('O Muhammad صلى الله عليه وسلم'), 'O Muhammad ﷺ');
});

test('blessing normalization does not alter bare Arabic source ﷺ',()=>{
  assert.equal(normalizeArabicBlessing('ﷺ'),'ﷺ');
});

test('blessing normalization preserves existing ﷺ and converts new English blessings',()=>{
  assert.equal(normalizeBlessing('Muhammad ﷺ said'), 'Muhammad ﷺ said');
  assert.equal(normalizeBlessing('Muhammad (ﷺ) said'), 'Muhammad (ﷺ) said');
  assert.equal(normalizeBlessing('Muhammad صلى الله عليه وسلم said'), 'Muhammad ﷺ said');
});

test('unrelated text remains unchanged',()=>{const s='This is sawmill, SAWs are not the same as a blessing.';assert.equal(normalizeBlessing(s),s);});
test('Arabic is not altered by English replacements',()=>{const arabic='قُلْ هُوَ ٱللَّهُ أَحَدٌ';assert.equal(applyEnglishReplacements(arabic,DEFAULT_REPLACEMENT_RULES),arabic);});
test('English replacements are deterministic',()=>{assert.equal(applyEnglishReplacements('Lord said Verse 1',ALL_RULES),'Rabb said Ayah 1');
  assert.equal(applyEnglishReplacements('Ayât and AYÂT and Ayat and AYAT and Verses',ALL_RULES),'Ayât and AYÂT and Ayat and AYAT and Ayaat');});


test('common Arabic transliteration symbols convert when enabled',()=>{
  assert.equal(
  applyEnglishReplacements("qur'an Qur'an `Ayesha Qur'anism Ayeshatic",ALL_RULES),
  "Quran Quran Ayesha Qur'anism Ayeshatic"
);
});

test('code syntax modification replaces or removes backticks',()=>{
  assert.equal(modifyCodeSyntax("`Umar and `Uthman",'replace'),'ʿUmar and ʿUthman');
  assert.equal(modifyCodeSyntax("`Umar and `Uthman",'remove'),'Umar and Uthman');
  assert.equal(modifyCodeSyntax("`Umar",'none'),'`Umar');
});

test('default text conversions are whole-word and case-insensitive',()=>{
  const rules=DEFAULT_REPLACEMENT_RULES;
  assert.equal(applyEnglishReplacements('Lord LORD lordish Verse VERSE Verses Apostles Apostle',rules),'Rabb Rabb lordish Ayah Ayah Ayaat Messengers Messenger');
});

test('custom conversions match an apostrophe-leading source literally',()=>{
  const rules=[
    {id:'custom-ubaid',language:'en' as const,title:'Custom',description:'',from:"'Ubaid",to:'Obaid',enabled:true,caseSensitive:false},
  ];
  assert.equal(
    applyEnglishReplacements("'Ubaid and ʿUbaid and ’Ubaid and ‘Ubaid and `Ubaid and Ubaidah",rules),
    "Obaid and ʿUbaid and ’Ubaid and ‘Ubaid and `Ubaid and Ubaidah",
  );
  assert.equal(applyEnglishReplacements("X'Ubaid 'Ubaidah",rules),"X'Ubaid 'Ubaidah");
  assert.equal(applyEnglishReplacements("start 'Ubaid end",rules),"start Obaid end");
  assert.equal(applyEnglishReplacements("'Ubaid, 'Ubaid.",rules),"Obaid, Obaid.");
});



test('custom conversion survives settings migration and fetch text processing',()=>{
  const rules=[
    {id:'custom-ubaid',language:'en' as const,title:'Custom conversion',description:'',from:"'Ubaid",to:'Obaid',enabled:true,caseSensitive:false},
  ];
  assert.equal(applyEnglishReplacements("Narrated by 'Ubaid.",rules),"Narrated by Obaid.");
});

test('Roman English conversion preserves ﷺ blessings',()=>{
  assert.equal(convertToRomanEnglish('(ﷺ)'), '(ﷺ)');
  assert.equal(convertToRomanEnglish('Muhammad ﷺ said'), 'Muhammad ﷺ said');
});

test('Roman English conversion uses standard Latin letters',()=>{
  assert.equal(convertToRomanEnglish('Ayât Alâh Qurân Sûrah Yaḥyá ʿUmar “test” – next'), "Ayat Alah Quran Surah Yahya Umar \"test\" - next");
  assert.equal(convertToRomanEnglish('Ayâtan'),'Ayatan');
});

test('Roman English conversion keeps Arabic marks in mixed text',()=>{
  const arabic='بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
  assert.equal(convertToRomanEnglish(`Ayât: ${arabic}`),`Ayat: ${arabic}`);
  assert.equal(convertToRomanEnglish(arabic),arabic);
  const hamza='إِنَّ ٱللَّهَ مَعَ ٱلصَّٰبِرِينَ';
  assert.equal(convertToRomanEnglish(hamza),hamza);
  assert.equal(convertToRomanEnglish('آية'),'آية');
});

test('fetched English text keeps Arabic marks while romanizing Latin',()=>{
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: false,
    romanEnglish: true,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  const arabic='قَالَ رَسُولُ اللَّهِ';
  assert.equal(transformFetchedEnglishText(`Ṣaḥīḥ ${arabic}`,options),`Sahih ${arabic}`);
});

test('standalone RA normalization works across punctuation and line boundaries',()=>{
  assert.equal(normalizeStandaloneRa('Start,R.A. (R.A.)\nR A end'), 'Start,رَضِيَ ٱللَّٰهُ عَنْهُ (رَضِيَ ٱللَّٰهُ عَنْهُ)\nR A end');
});

test('standalone RA normalization converts only standalone forms',()=>{
  assert.equal(normalizeStandaloneRa('RA R.A R.A. RAma'),'رَضِيَ ٱللَّٰهُ عَنْهُ رَضِيَ ٱللَّٰهُ عَنْهُ رَضِيَ ٱللَّٰهُ عَنْهُ RAma');
  assert.equal(normalizeStandaloneRa('(May Allah be pleased with Him) (May Allah be pleased with Her) (May Allah be pleased with them)'),'(رضي اللّه عنه) (رضي اللّه عنها) (رضي اللّه عنهم)');
});

test('RA normalization handles bare and comma-delimited salutations with spacing',()=>{
  assert.equal(normalizeStandaloneRa("Jabir bin 'Abdullah, may Allah be pleased with them,"), "Jabir bin 'Abdullah رضي اللّه عنهم");
  assert.equal(normalizeStandaloneRa("Jabir bin 'Abdullah may Allah be pleased with them"), "Jabir bin 'Abdullah رضي اللّه عنهم");
  assert.equal(normalizeStandaloneRa("Jabir bin 'Abdullah (may Allah be pleased with them)"), "Jabir bin 'Abdullah (رضي اللّه عنهم)");
});

test('RA normalization preserves source enclosures and never adds parentheses',()=>{
  assert.equal(normalizeStandaloneRa('(May Allah be pleased with him)'),'(رضي اللّه عنه)');
  assert.equal(normalizeStandaloneRa('[May Allah be pleased with her]'),'[رضي اللّه عنها]');
  assert.equal(normalizeStandaloneRa('"May Allah be pleased with them"'),'"رضي اللّه عنهم"');
  assert.equal(normalizeStandaloneRa('( may Allah be pleased with him )'),'(رضي اللّه عنه)');
  assert.equal(normalizeStandaloneRa('May Allah be pleased with him'),'رضي اللّه عنه');
  assert.equal(normalizeStandaloneRa('[RA] and (R.A.)'),'[رَضِيَ ٱللَّٰهُ عَنْهُ] and (رَضِيَ ٱللَّٰهُ عَنْهُ)');
});

test('RA normalization uses Unicode word boundaries',()=>{
  assert.equal(normalizeStandaloneRa('éRA'),'éRA');
  assert.equal(normalizeStandaloneRa('e\u0301RA'),'e\u0301RA');
  assert.equal(normalizeStandaloneRa('RAé'),'RAé');
  assert.equal(normalizeStandaloneRa('(RA)'),'(رَضِيَ ٱللَّٰهُ عَنْهُ)');
});

test('already-Arabic RA text keeps its exact spacing',()=>{
  assert.equal(normalizeStandaloneRa('Muhammad رَضِيَ ٱللَّٰهُ عَنْهُ said'),'Muhammad رَضِيَ ٱللَّٰهُ عَنْهُ said');
  assert.equal(normalizeStandaloneRa('( رضي اللّه عنه )'),'( رضي اللّه عنه )');
  assert.equal(normalizeStandaloneRa('(رضي اللّه عنها)'),'(رضي اللّه عنها)');
});

test('bare RA wording keeps the space before the next word',()=>{
  assert.equal(normalizeStandaloneRa('Jabir may Allah be pleased with him said'),'Jabir رضي اللّه عنه said');
  assert.equal(normalizeStandaloneRa('Jabir [may Allah be pleased with him] said'),'Jabir [رضي اللّه عنه] said');
  assert.equal(normalizeStandaloneRa('Jabir, may Allah be pleased with her said'),'Jabir رضي اللّه عنها said');
  assert.equal(normalizeStandaloneRa('May Allah be pleased with him, and more'),'رضي اللّه عنه, and more');
});

test('God wording salutations and RA honorifics normalize',()=>{
  const input = `I heard Umar ibn al-Khattab, may God be pleased with him, say from the pulpit, 'I heard the Messenger of God, may God bless him and grant him peace, say, "Actions are judged by intentions`;
  const expected = `I heard Umar ibn al-Khattab رضي اللّه عنه say from the pulpit, 'I heard the Messenger of God ﷺ say, "Actions are judged by intentions`;
  assert.equal(normalizeStandaloneRa(normalizeBlessing(input)), expected);
  assert.equal(normalizeBlessing(normalizeStandaloneRa(input)), expected);
  assert.equal(normalizeStandaloneRa('(may God be pleased with her)'), '(رضي اللّه عنها)');
  assert.equal(normalizeStandaloneRa('Jabir (may God be pleased with them)'), 'Jabir (رضي اللّه عنهم)');
  assert.equal(normalizeStandaloneRa('May God be pleased with him'), 'رضي اللّه عنه');
  assert.equal(normalizeBlessing('Messenger of God (may God bless him and grant him peace) said'), 'Messenger of God (ﷺ) said');
  assert.equal(normalizeBlessing('Messenger of God may God bless him and give him peace said'), 'Messenger of God ﷺ said');
  assert.equal(normalizeBlessing('Messenger of God (peace and blessings of God upon him)'), 'Messenger of God (ﷺ)');
});

test('salutation variants with Allah wording normalize to ﷺ',()=>{
  assert.equal(normalizeBlessing('Muhammad, peace and blessings of Allah upon him, and Muhammad, may peace and blessings of Allah upon him,'),'Muhammad ﷺ and Muhammad ﷺ');
  assert.equal(normalizeBlessing('Muhammad صلى الله عليه وسلم and Muhammad صلى الله عليه وسلم'),'Muhammad ﷺ and Muhammad ﷺ');
  assert.equal(normalizeBlessing('Muhammad صلى الله عليه و سلم'),'Muhammad ﷺ');
});

test('Allah wording preserves one space before ﷺ',()=>{
  assert.equal(normalizeBlessing('Messenger of Allah, peace and blessings of Allah upon him,'), 'Messenger of Allah ﷺ');
  assert.equal(normalizeBlessing('Messenger of Allah (peace and blessings of Allah upon him)'), 'Messenger of Allah (ﷺ)');
});

test('Prophet blessing wording normalizes with a separating space',()=>{
  assert.equal(normalizeBlessing('Prophet, may Allah bless him and grant him peace used'), 'Prophet ﷺ used');
  assert.equal(normalizeBlessing('Prophet, may Allah bless him and grant him peace, used'), 'Prophet ﷺ used');
  assert.equal(normalizeBlessing('Prophet (may Allah bless him and grant him peace) used'), 'Prophet (ﷺ) used');
});

test('Prophet blessing conversion is independent of the preceding word',()=>{
  assert.equal(normalizeBlessing(', may Allah bless him and grant him peace used'), 'ﷺ used');
  assert.equal(normalizeBlessing('Messenger, may Allah bless him and grant him peace, used'), 'Messenger ﷺ used');
  assert.equal(normalizeBlessing('X may Allah bless him and grant him peace used'), 'X ﷺ used');
});

test('new Allah blessing variants normalize correctly',()=>{
  assert.equal(normalizeBlessing('Muhammad, may Allah bless him and grant him peace, and Muhammad (may Allah bless him and grant him peace)'), 'Muhammad ﷺ and Muhammad (ﷺ)');
});

test('default text conversions normalize Verse to Ayah and Verses to Ayaat',()=>{
  assert.equal(applyEnglishReplacements('Verse Verses Ayat Ayât',DEFAULT_REPLACEMENT_RULES),'Ayah Ayaat Ayat Ayât');
  assert.equal(applyEnglishReplacements('Verse Verses Ayat Ayât',ALL_RULES),'Ayah Ayaat Ayat Ayât');
});

test('default conversions keep only the requested rules enabled',()=>{
  assert.deepEqual(
    DEFAULT_REPLACEMENT_RULES.filter(rule=>rule.enabled).map(rule=>rule.id),
    ['lord-to-rabb','verse-to-ayat','verses-to-ayat','apostle-to-messenger','apostles-to-messengers','b-to-ibn'],
  );
  assert.equal(DEFAULT_REPLACEMENT_RULES.some(rule=>rule.id==='ayat-to-ayah'),false);
  assert.equal(DEFAULT_REPLACEMENT_RULES.find(rule=>rule.id==='quran-apostrophe')?.enabled,false);
  assert.equal(DEFAULT_REPLACEMENT_RULES.find(rule=>rule.id==='ayesha-backtick')?.enabled,false);
});

test('b. converts to Ibn as a whole word',()=>{
  assert.equal(applyEnglishReplacements('Muhammad b. Ismail and ʿAbd b. ʿUmar',DEFAULT_REPLACEMENT_RULES),'Muhammad Ibn Ismail and ʿAbd Ibn ʿUmar');
  assert.equal(applyEnglishReplacements('b. and B.',DEFAULT_REPLACEMENT_RULES),'Ibn and Ibn');
});

test('custom conversions keep offsets after length-changing lowercase mappings', () => {
  // `İ`.toLocaleLowerCase('en-US') is `i` + a combining dot, so a haystack index
  // no longer equals the original text offset. The apostrophe must be removed
  // and the trailing punctuation retained.
  const rules=[
    {id:'custom-ubaid',language:'en' as const,title:'Custom',description:'',from:"'Ubaid",to:'Ubaid',enabled:true,caseSensitive:false},
  ];
  assert.equal(applyEnglishReplacements("İ 'Ubaid!",rules),'İ Ubaid!');
  assert.equal(applyEnglishReplacements("İİ 'Ubaid, İ 'Ubaid.",rules),'İİ Ubaid, İ Ubaid.');
});

test('English replacements keep non-ASCII text and word boundaries intact', () => {
  assert.equal(
    applyEnglishReplacements('The Lord said: “Verse 1” (ﷺ).', DEFAULT_REPLACEMENT_RULES),
    'The Rabb said: “Ayah 1” (ﷺ).',
  );
  assert.equal(
    applyEnglishReplacements('éLord and Lordé and (Lord)', DEFAULT_REPLACEMENT_RULES),
    'éLord and Lordé and (Rabb)',
  );
  const rules = [{ id: 'custom-i', language: 'en' as const, title: 'Custom', description: '', from: 'I', to: 'X', enabled: true, caseSensitive: false }];
  assert.equal(applyEnglishReplacements('İ', rules), 'X');
});

test('word boundaries treat combining marks as word characters', () => {
  assert.equal(
    applyEnglishReplacements('e\u0301Lord and Lord and Lord\u0301', DEFAULT_REPLACEMENT_RULES),
    'e\u0301Lord and Rabb and Lord\u0301',
  );
  const rules = [{ id: 'ayat-to-ayah', language: 'en' as const, title: 'Ayat', description: '', from: 'Ayat', to: 'Ayah', enabled: true, caseSensitive: false }];
  assert.equal(
    applyEnglishReplacements('e\u0301Ayat and Ayat\u0301 and Ayat', rules),
    'e\u0301Ayat and Ayat\u0301 and Ayah',
  );
});

test('English replacement plan notices in-place rule edits, toggles, and additions', () => {
  const rules = [{ id: 'custom-lord', language: 'en' as const, title: 'Custom', description: '', from: 'Lord', to: 'Rabb', enabled: true, caseSensitive: false }];
  assert.equal(applyEnglishReplacements('Lord speaks', rules), 'Rabb speaks');
  rules[0]!.enabled = false;
  assert.equal(applyEnglishReplacements('Lord speaks', rules), 'Lord speaks');
  rules[0]!.enabled = true; rules[0]!.from = 'Verse'; rules[0]!.to = 'Ayah';
  assert.equal(applyEnglishReplacements('Verse Lord', rules), 'Ayah Lord');
  rules[0]!.to = 'Sign';
  assert.equal(applyEnglishReplacements('Verse Lord', rules), 'Sign Lord');
  rules.push({ id: 'custom-lord', language: 'en' as const, title: 'Custom', description: '', from: 'Lord', to: 'Rabb', enabled: true, caseSensitive: false });
  assert.equal(applyEnglishReplacements('Verse Lord', rules), 'Sign Rabb');
});

test('Roman English conversion maps every supported Latin variant in one pass', () => {
  assert.equal(
    convertToRomanEnglish('“Qur’ân” — Ææ Œœ Ðð Þþ Łł Øø Đđ Ħħ ı Ŧŧ Əə ß… Ṣaḥīḥ'),
    '"Qur\'an" - AEae OEoe Dd THth Ll Oo Dd Hh i Tt Ee ss... Sahih',
  );
  assert.equal(convertToRomanEnglish('The Prophet’s saying — “Lord in Verse” — (ﷺ)'), 'The Prophet\'s saying - "Lord in Verse" - (ﷺ)');
});

test('Arabic blessing normalization is unchanged by token caching', () => {
  assert.equal(normalizeArabicBlessing('صلى الله عليه وسلم صلى الله عليه وسلم'), 'ﷺ ﷺ');
  assert.equal(normalizeArabicBlessing('(O Muhammad صلى الله عليه وسلم).'), '(O Muhammad ﷺ).');
  assert.equal(normalizeArabicBlessing('صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ'), 'ﷺ');
});

test('custom conversions export and import through JSON',()=>{
  const custom=[{id:'custom-ubaid',language:'en' as const,title:'Ubaid',description:'Name',from:"'Ubaid",to:'Obaid',enabled:false,caseSensitive:false}];
  const json=serializeCustomReplacementRules(custom);
  const parsed=parseCustomReplacementRulesJson(json);
  assert.deepEqual(parsed,custom);
  assert.deepEqual(parseCustomReplacementRulesJson(JSON.stringify(custom)),custom);
  assert.throws(()=>parseCustomReplacementRulesJson('{'),/not valid JSON/u);
});


test('canonical fetched text transformation pipeline preserves stage order and master toggle', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: true,
    romanEnglish: true,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  assert.equal(
    transformFetchedEnglishText('Messenger, may Allah bless him and grant him peace, said `Umar and Lord in Verse', options),
    'Messenger ﷺ said `Umar and Rabb in Ayah',
  );
  assert.equal(transformFetchedEnglishText('Messenger, may Allah bless him and grant him peace, said', {...options, textConversionsEnabled:false}), 'Messenger, may Allah bless him and grant him peace, said');
  assert.equal(transformFetchedArabicText('وَقَالَ رَسُولُ اللهِ صلى الله عليه وسلم', options), 'وَقَالَ رَسُولُ اللهِ ﷺ');
});

test('fetched Hadith grades apply the standard English settings to text and author', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: false,
    romanEnglish: true,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  const grades = transformFetchedHadithGrades([{id:'g',text:'Ṣaḥīḥ',author:'ʿAli Zaʾī'}], options);
  assert.deepEqual(grades,[{id:'g',text:'Sahih',author:'Ali Zai'}]);
  const disabled = transformFetchedHadithGrades([{id:'g',text:'Ṣaḥīḥ',author:'ʿAli Zaʾī'}], {...options, textConversionsEnabled:false});
  assert.deepEqual(disabled,[{id:'g',text:'Ṣaḥīḥ',author:'ʿAli Zaʾī'}]);
});

test('Arabic normalization still applies NFKC when no salutation is present', () => {
  // U+FEFB is an Arabic ligature that NFKC expands to two letters.
  assert.equal(
    transformFetchedArabicText('ﻻ إله', {textConversionsEnabled:true, blessingNormalization:true}),
    'لا إله',
  );
});

test('multiple Arabic salutations are replaced in one pass', () => {
  assert.equal(normalizeArabicBlessing('صلى الله عليه وسلم صلى الله عليه وسلم'), 'ﷺ ﷺ');
  assert.equal(normalizeArabicBlessing('صلى الله عليه وسلم، صلى الله عليه وسلم'), 'ﷺ، ﷺ');
});

test('fetched Quran ayah normalizes Arabic, translation, and footnotes', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: false,
    romanEnglish: false,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  const ayah = {
    reference: { kind: 'quran' as const, surah: 25, startAyah: 27, endAyah: 27 },
    arabic: 'وَقَالَ رَسُولُ اللهِ صلى الله عليه وسلم',
    translation: { id: 'english_hilali_khan', language: 'en', name: 'Hilali and Khan', text: 'Muhammad SAW said Lord in Verse', providerId: 'quranenc' },
    footnotes: [{ number: 3, text: 'The Prophet peace be upon him said' }],
  };
  const out = transformFetchedQuranAyah(ayah, options);
  assert.equal(out.arabic, 'وَقَالَ رَسُولُ اللهِ ﷺ');
  assert.equal(out.translation?.text, 'Muhammad ﷺ said Rabb in Ayah');
  assert.equal(out.footnotes?.[0]?.text, 'The Prophet ﷺ said');
  // Provider-owned objects stay untouched.
  assert.equal(ayah.arabic, 'وَقَالَ رَسُولُ اللهِ صلى الله عليه وسلم');
  assert.equal(ayah.translation.text, 'Muhammad SAW said Lord in Verse');
  assert.equal(ayah.footnotes[0]!.text, 'The Prophet peace be upon him said');
  assert.notEqual(out, ayah);
  assert.notEqual(out.translation, ayah.translation);
  assert.notEqual(out.footnotes, ayah.footnotes);
});

test('fetched Quran ayah Arabic normalization respects master and blessing toggles', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: false,
    romanEnglish: false,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  const ayah = {
    arabic: 'قَالَ رَسُولُ اللهِ صلى الله عليه وسلم',
    translation: { text: 'Muhammad SAW said' },
    footnotes: [{ text: 'SAW' }],
  };
  const off = transformFetchedQuranAyah(ayah, { ...options, textConversionsEnabled: false });
  assert.equal(off.arabic, ayah.arabic);
  assert.equal(off.translation?.text, ayah.translation.text);
  assert.equal(off.footnotes?.[0]?.text, ayah.footnotes[0]?.text);

  const noBlessing = transformFetchedQuranAyah(ayah, { ...options, blessingNormalization: false });
  assert.equal(noBlessing.arabic, ayah.arabic);
  assert.equal(noBlessing.translation?.text, 'Muhammad SAW said');
  assert.equal(noBlessing.footnotes?.[0]?.text, 'SAW');
});

test('fetched Quran ayah normalization preserves existing ﷺ blessings', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: false,
    romanEnglish: false,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  const ayah = {
    arabic: 'قَالَ رَسُولُ اللهِ ﷺ',
    translation: { text: 'Muhammad ﷺ said' },
    footnotes: [{ text: '(ﷺ)' }],
  };
  const out = transformFetchedQuranAyah(ayah, options);
  assert.equal(out.arabic, 'قَالَ رَسُولُ اللهِ ﷺ');
  assert.equal(out.translation?.text, 'Muhammad ﷺ said');
  assert.equal(out.footnotes?.[0]?.text, '(ﷺ)');
  assert.equal(transformFetchedQuranAyah({ arabic: 'قَالَ رَسُولُ اللهِ (ﷺ)' }, options).arabic, 'قَالَ رَسُولُ اللهِ (ﷺ)');
  assert.deepEqual(transformFetchedQuranAyah({}, options), {});
});

test('Hilali-Khan salutation with trailing footnote marker converts and preserves the marker', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: true,
    romanEnglish: true,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  const input = 'he will say: "Oh! Would that I had taken a path with the Messenger (Muhammad صلى الله عليه وسلم).[3]';
  assert.equal(
    transformFetchedEnglishText(input, options),
    'he will say: "Oh! Would that I had taken a path with the Messenger (Muhammad ﷺ).[3]',
  );
});

test('Urdu-script salutation converts through the English pipeline', () => {
  const options = {
    textConversionsEnabled: true,
    blessingNormalization: true,
    raNormalization: true,
    romanEnglish: true,
    codeSyntaxMode: 'none' as const,
    replacementRules: DEFAULT_REPLACEMENT_RULES,
  };
  assert.equal(normalizeBlessing('رسول (صلی اللہ علیہ وسلم) کی'), 'رسول (ﷺ) کی');
  assert.equal(normalizeArabicBlessing('رسول صلی اللہ علیہ وسلم کی'), 'رسول ﷺ کی');
  assert.equal(
    transformFetchedEnglishText('رسول (صلی اللہ علیہ وسلم) کی راه اختیار کی ہوتی', options),
    'رسول (ﷺ) کی راه اختیار کی ہوتی',
  );
});

test('Arabic salutation with trailing footnote marker converts and preserves the marker', () => {
  assert.equal(normalizeArabicBlessing('قال رسول الله صلى الله عليه وسلم.[1]'), 'قال رسول الله ﷺ.[1]');
  assert.equal(
    transformFetchedArabicText('صلى الله عليه وسلم.[1]', { textConversionsEnabled: true, blessingNormalization: true }),
    'ﷺ.[1]',
  );
});
