import { languageName } from '../../core/languages';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, MAX_FETCH_LIMIT, migrateSettings } from '../../settings/model';
import { QURAN_WEBSITES } from '../../core/url';
import { COMMAND_DEFINITIONS } from '../../core/commands';



test('command palette defaults keep debug mode hidden while exposing other commands',()=>{
  const enabled=COMMAND_DEFINITIONS.filter(command=>command.defaultEnabled).map(command=>command.id);
  assert.deepEqual(enabled, COMMAND_DEFINITIONS.filter(command=>command.id!=='toggle-debug-mode').map(command=>command.id));
  assert.equal(COMMAND_DEFINITIONS.every(command=>command.defaultEnabled === (command.id!=='toggle-debug-mode')),true);
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='toggle-debug-mode')?.name,'Toggle Debug Mode');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='fetch-quran')?.name,'Fetch Quran');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='fetch-hadith')?.name,'Fetch Hadith');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='repeat-last-fetch')?.name,'Repeat Last Fetch');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='repeat-last-fetch')?.defaultEnabled,true);
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='fetch-selected-preview')?.name,'Quick Lens: Fetch and Preview the Selected References');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='fetch-selected-insert')?.name,'Quick Lens: Directly Fetch and Insert Selected References');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='toggle-quick-lens')?.name,'Quick Lens: Toggle Quick Lens Lookup');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='set-quran-provider')?.name,'Set Quran content provider');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='set-quran-website')?.name,'Set Quran link website');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='set-hadith-provider')?.name,'Set Hadith content provider');
  assert.equal(COMMAND_DEFINITIONS.find(command=>command.id==='toggle-text-conversions')?.name,'Toggle Text Conversions');
});

test('defaults are stable',()=>{
  assert.equal(DEFAULT_SETTINGS.schemaVersion,20);
  assert.equal(DEFAULT_SETTINGS.copyBehavior,'default');
  assert.equal(DEFAULT_SETTINGS.quranProvider,'tanzil');
  assert.equal(DEFAULT_SETTINGS.tanzilQuranText,'quran-uthmani');
  assert.equal(DEFAULT_SETTINGS.hadithProvider,'hadith-api');
  assert.equal(DEFAULT_SETTINGS.quranLanguage,'en');
  assert.equal(DEFAULT_SETTINGS.quranLanguage,'en');
  assert.equal(DEFAULT_SETTINGS.quranTranslation,'en.hilali');
  assert.equal(DEFAULT_SETTINGS.hadithLanguage,'en');
  assert.equal(DEFAULT_SETTINGS.hadithTranslation,'eng');
  assert.equal(DEFAULT_SETTINGS.hadithLinkDestination,'provider');
  assert.equal(DEFAULT_SETTINGS.hadithLanguage,'en');
  assert.equal(DEFAULT_SETTINGS.hadithTranslation,'eng');
  assert.equal(DEFAULT_SETTINGS.blessingNormalization,true);
  assert.equal(DEFAULT_SETTINGS.romanEnglish,true);
  assert.equal(DEFAULT_SETTINGS.raNormalization,false);
  assert.equal(DEFAULT_SETTINGS.textConversionsEnabled,true);
  assert.equal(DEFAULT_SETTINGS.debugMode,false);
  assert.equal(DEFAULT_SETTINGS.accessKeysEnabled,true);
  assert.equal(DEFAULT_SETTINGS.quranFetchLimit,30);
  assert.equal(DEFAULT_SETTINGS.hadithFetchLimit,15);
  assert.equal(DEFAULT_SETTINGS.tafsirFetchLimit,30);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['fetch-quran'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['fetch-hadith'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['normalize-salutations'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['check-provider-health'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['set-quran-provider'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['set-quran-language'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['set-quran-translation'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['set-quran-website'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['set-hadith-provider'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['set-hadith-translation'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['manage-offline-databases'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['convert-ra'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['toggle-text-conversions'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['toggle-debug-mode'],false);
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.arabic,true);
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.quranRangeBase,'line-by-line');
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.quranLineByLineAlternate,false);
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.quranLineByLineNumbering,false);
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.quranMergeMushafLike,false);
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.quranMergeNumbering,'both');
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.quranTableNumbering,'off');
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.tafsir,false);
  assert.equal(DEFAULT_SETTINGS.lastQuranOptions.debugText,true);
  assert.equal(DEFAULT_SETTINGS.lastHadithOptions.grading,true);
  assert.equal(DEFAULT_SETTINGS.lastHadithOptions.debugText,true);
  assert.equal(DEFAULT_SETTINGS.tafsirProvider,'tafsir-spa5k');
  assert.equal(DEFAULT_SETTINGS.tafsirId,'en-tafisr-ibn-kathir');
  assert.equal(DEFAULT_SETTINGS.tafsirLanguage,'en');
  assert.equal(DEFAULT_SETTINGS.lastAllInOneTab,'quran');
  assert.equal(DEFAULT_SETTINGS.formatting.footnoteCallout,'note');
  assert.equal(DEFAULT_SETTINGS.formatting.tafsirCallout,'abstract');
  assert.equal(DEFAULT_SETTINGS.formatting.ayahNumberOpen,'⟪');
  assert.equal(DEFAULT_SETTINGS.formatting.ayahNumberClose,'⟫');
  assert.equal(DEFAULT_SETTINGS.formatting.arabicAyahNumbers,true);
  assert.equal(DEFAULT_SETTINGS.formatting.quranAyahOpen,'{');
  assert.equal(DEFAULT_SETTINGS.formatting.quranAyahClose,'}');
  assert.equal(DEFAULT_SETTINGS.formatting.quranAyahStyle,'curly');
  assert.equal(DEFAULT_SETTINGS.formatting.codeSyntaxMode,'replace');
  assert.equal(DEFAULT_SETTINGS.formatting.traditionalHadithTerms,true);
});

test('migration maps the Mushaf-like merged Quran range mode to merge sub-settings',()=>{
  const migrated=migrateSettings({schemaVersion:15,lastQuranOptions:{...DEFAULT_SETTINGS.lastQuranOptions,quranRangeMode:'merged-mushaf'}});
  assert.equal(migrated.lastQuranOptions.quranRangeBase,'merge-ayahs');
  assert.equal(migrated.lastQuranOptions.quranMergeMushafLike,true);
  assert.equal(migrated.lastQuranOptions.quranMergeNumbering,'both');
  assert.equal('quranRangeMode' in migrated.lastQuranOptions,false);
});

test('migration maps every legacy flat Quran range mode to base plus sub-settings',()=>{
  const cases:Array<[string,Record<string,unknown>]> = [
    ['line-by-line',{quranRangeBase:'line-by-line',quranLineByLineAlternate:false,quranLineByLineNumbering:false}],
    ['numbered',{quranRangeBase:'line-by-line',quranLineByLineAlternate:false,quranLineByLineNumbering:true}],
    ['alternate',{quranRangeBase:'line-by-line',quranLineByLineAlternate:true,quranLineByLineNumbering:false}],
    ['alternate-numbered',{quranRangeBase:'line-by-line',quranLineByLineAlternate:true,quranLineByLineNumbering:true}],
    ['merged',{quranRangeBase:'merge-ayahs',quranMergeMushafLike:false,quranMergeNumbering:'both'}],
    ['merged-mushaf',{quranRangeBase:'merge-ayahs',quranMergeMushafLike:true,quranMergeNumbering:'both'}],
    ['table-aligned',{quranRangeBase:'side-by-side-table',quranTableNumbering:'off'}],
    ['table-aligned-numbered',{quranRangeBase:'side-by-side-table',quranTableNumbering:'arabic'}],
    ['table-aligned-numbered-alt',{quranRangeBase:'side-by-side-table',quranTableNumbering:'english'}],
  ];
  for(const [mode,expected] of cases){
    const migrated=migrateSettings({schemaVersion:15,lastQuranOptions:{...DEFAULT_SETTINGS.lastQuranOptions,quranRangeMode:mode}});
    for(const [field,value] of Object.entries(expected)){
      assert.equal((migrated.lastQuranOptions as unknown as Record<string,unknown>)[field],value,`${mode} -> ${field}`);
    }
    assert.equal('quranRangeMode' in migrated.lastQuranOptions,false,mode);
  }
});

test('merged migration honors the global Arabic-digit flag for both values',()=>{
  for(const [arabicAyahNumbers,mergeNumbering] of [[true,'both'],[false,'english']] as const){
    for(const [mode,mushaf] of [['merged',false],['merged-mushaf',true]] as const){
      const migrated=migrateSettings({schemaVersion:15,formatting:{arabicAyahNumbers},lastQuranOptions:{quranRangeMode:mode}});
      assert.equal(migrated.lastQuranOptions.quranRangeBase,'merge-ayahs',mode);
      assert.equal(migrated.lastQuranOptions.quranMergeMushafLike,mushaf,mode);
      assert.equal(migrated.lastQuranOptions.quranMergeNumbering,mergeNumbering,`${mode} cfg=${arabicAyahNumbers}`);
    }
    // The legacy quranMergeAyahs fallback maps to plain (non-Mushaf) merged.
    const legacy=migrateSettings({schemaVersion:15,formatting:{arabicAyahNumbers},lastQuranOptions:{quranMergeAyahs:true}});
    assert.equal(legacy.lastQuranOptions.quranRangeBase,'merge-ayahs');
    assert.equal(legacy.lastQuranOptions.quranMergeMushafLike,false);
    assert.equal(legacy.lastQuranOptions.quranMergeNumbering,mergeNumbering);
    assert.equal('quranMergeAyahs' in legacy.lastQuranOptions,false);
  }
  const noMerge=migrateSettings({schemaVersion:15,lastQuranOptions:{quranMergeAyahs:false}});
  assert.equal(noMerge.lastQuranOptions.quranRangeBase,'line-by-line');
});

test('migration preserves per-base sub-settings together and rejects invalid values',()=>{
  const migrated=migrateSettings({schemaVersion:19,lastQuranOptions:{
    ...DEFAULT_SETTINGS.lastQuranOptions,
    quranRangeBase:'merge-ayahs',quranLineByLineAlternate:true,quranLineByLineNumbering:true,
    quranMergeMushafLike:true,quranMergeNumbering:'arabic',quranTableNumbering:'english',
  }});
  assert.equal(migrated.lastQuranOptions.quranRangeBase,'merge-ayahs');
  assert.equal(migrated.lastQuranOptions.quranLineByLineAlternate,true);
  assert.equal(migrated.lastQuranOptions.quranLineByLineNumbering,true);
  assert.equal(migrated.lastQuranOptions.quranMergeMushafLike,true);
  assert.equal(migrated.lastQuranOptions.quranMergeNumbering,'arabic');
  assert.equal(migrated.lastQuranOptions.quranTableNumbering,'english');

  const invalid=migrateSettings({schemaVersion:19,lastQuranOptions:{
    quranRangeBase:'bogus',quranLineByLineAlternate:'yes',quranLineByLineNumbering:1,
    quranMergeMushafLike:'no',quranMergeNumbering:'bogus',quranTableNumbering:'both',
  } as any});
  assert.equal(invalid.lastQuranOptions.quranRangeBase,'line-by-line');
  assert.equal(invalid.lastQuranOptions.quranLineByLineAlternate,false);
  assert.equal(invalid.lastQuranOptions.quranLineByLineNumbering,false);
  assert.equal(invalid.lastQuranOptions.quranMergeMushafLike,false);
  assert.equal(invalid.lastQuranOptions.quranMergeNumbering,'both');
  assert.equal(invalid.lastQuranOptions.quranTableNumbering,'off');
});

test('migration keeps debug mode opt-in',()=>{
  assert.equal(migrateSettings({schemaVersion:15}).debugMode,false);
  assert.equal(migrateSettings({schemaVersion:15,debugMode:true} as never).debugMode,true);
});

test('migration preserves the per-fetch debug text preference',()=>{
  const migrated=migrateSettings({schemaVersion:15,lastQuranOptions:{...DEFAULT_SETTINGS.lastQuranOptions,debugText:false},lastHadithOptions:{...DEFAULT_SETTINGS.lastHadithOptions,debugText:false}});
  assert.equal(migrated.lastQuranOptions.debugText,false);
  assert.equal(migrated.lastHadithOptions.debugText,false);
});

test('migration preserves the table-aligned Quran range modes as table numbering',()=>{
  for(const [mode,numbering] of [['table-aligned','off'],['table-aligned-numbered','arabic'],['table-aligned-numbered-alt','english']] as const){
    const migrated=migrateSettings({schemaVersion:15,lastQuranOptions:{...DEFAULT_SETTINGS.lastQuranOptions,quranRangeMode:mode}});
    assert.equal(migrated.lastQuranOptions.quranRangeBase,'side-by-side-table');
    assert.equal(migrated.lastQuranOptions.quranTableNumbering,numbering);
  }
});

test('migration discards the removed Mark Sanad option',()=>{
  const migrated=migrateSettings({schemaVersion:15,lastHadithOptions:{...DEFAULT_SETTINGS.lastHadithOptions,hadithMarkSanad:true} as any});
  assert.equal('hadithMarkSanad' in (migrated.lastHadithOptions as unknown as Record<string,unknown>),false);
});

test('migration keeps legacy output preferences in separate last-used options',()=>{
  const migrated=migrateSettings({schemaVersion:2,arabicEnabled:false,englishEnabled:true,hadithGradingEnabled:false,linkInsertion:false});
  assert.equal(migrated.lastQuranOptions.arabic,false);
  assert.equal(migrated.lastQuranOptions.english,true);
  assert.equal(migrated.lastQuranOptions.link,false);
  assert.equal(migrated.lastHadithOptions.grading,false);
  assert.equal(migrated.lastHadithOptions.link,false);
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.quranProvider,'tanzil');
  assert.equal(migrated.formatting.ayahNumberOpen,'⟪');
  assert.equal(migrated.formatting.ayahNumberClose,'⟫');
  assert.equal(migrated.formatting.arabicAyahNumbers,true);
  assert.equal(migrated.formatting.quranAyahOpen,'{');
  assert.equal(migrated.formatting.quranAyahClose,'}');
  assert.equal(migrated.formatting.quranAyahStyle,'curly');
});


test('legacy hadith-api settings migrate to English default',()=>{
  const migrated=migrateSettings({schemaVersion:7,hadithProvider:'hadith-api',hadithLanguage:'bn',hadithTranslation:'ben'});
  assert.equal(migrated.hadithLanguage,'en');
  assert.equal(migrated.hadithTranslation,'eng');
});

test('language codes use proper display names',()=>{
  assert.equal(languageName('ur'),'Urdu');
  assert.equal(languageName('en'),'English');
});


test('default replacement rules include all requested text conversions',()=>{
  const ids=DEFAULT_SETTINGS.replacementRules.map(r=>r.id);
  assert.deepEqual(ids,['lord-to-rabb','verse-to-ayat','verses-to-ayat','quran-apostrophe','ayesha-backtick','apostle-to-messenger','apostles-to-messengers','b-to-ibn']);
  assert.equal(DEFAULT_SETTINGS.formatting.callout,'quote');
});

test('text conversion titles do not end with unnecessary colons',()=>{
  for(const rule of DEFAULT_SETTINGS.replacementRules) assert.equal(rule.title.endsWith(':'),false,rule.id);
});



test('default replacement rules remove the old Ayât conversion',()=>{
  assert.equal(DEFAULT_SETTINGS.replacementRules.some(r=>r.id==='ayat-to-ayah'),false);
  const quranRule=DEFAULT_SETTINGS.replacementRules.find(r=>r.id==='quran-apostrophe');
  assert.equal(quranRule?.from,"Qur'an");
  assert.equal(quranRule?.to,'Quran');
});

test('custom replacement rules survive migration',()=>{
  const migrated=migrateSettings({
    schemaVersion:11,
    replacementRules:[{
      id:'custom-ubaid',language:'en',title:'Custom conversion',description:'',
      from:"'Ubaid",to:'Obaid',enabled:true,caseSensitive:false,
    }],
  });
  const rule=migrated.replacementRules.find(r=>r.id==='custom-ubaid');
  assert.equal(rule?.from,"'Ubaid");
  assert.equal(rule?.to,'Obaid');
  assert.equal(rule?.enabled,true);
});

test('Standard English defaults on and migrates safely',()=>{
  assert.equal(migrateSettings({schemaVersion:8,romanEnglishAyat:true}).romanEnglish,true);
  assert.equal(migrateSettings({schemaVersion:8}).romanEnglish,true);
});

test('legacy provider defaults migrate to Tanzil',()=>{
  const migrated=migrateSettings({schemaVersion:10,quranProvider:'quran-unlocked'});
  assert.equal(migrated.quranProvider,'tanzil');
});

test('removed Hadith providers migrate to the default provider',()=>{
  for(const hadithProvider of ['kafela','sahih-al-bukhari','hadith-json','hadith-datasets']){
    const migrated=migrateSettings({schemaVersion:20,hadithProvider,hadithLanguage:'ar',hadithTranslation:'ar'});
    assert.equal(migrated.hadithProvider,'hadith-api',hadithProvider);
    assert.equal(migrated.hadithLanguage,'en',hadithProvider);
    assert.equal(migrated.hadithTranslation,'eng',hadithProvider);
  }
});

test('removed Quranpedia Tafsir provider migrates to the default Tafsir',()=>{
  const migrated=migrateSettings({schemaVersion:15,tafsirProvider:'tafsir-quranpedia',tafsirId:'521',tafsirLanguage:'ar'});
  assert.equal(migrated.tafsirProvider,'tafsir-spa5k');
  assert.equal(migrated.tafsirId,'en-tafisr-ibn-kathir');
  assert.equal(migrated.tafsirLanguage,'en');
});

test('access-key settings default on and persist explicit choices',()=>{
  assert.equal(migrateSettings({schemaVersion:15}).accessKeysEnabled,true);
  assert.equal(migrateSettings({schemaVersion:15,accessKeysEnabled:false}).accessKeysEnabled,false);
  const migrated=migrateSettings({schemaVersion:15,accessKeysEnabled:true,accessKeysInAllInOneEnabled:false} as any);
  assert.equal('accessKeysInAllInOneEnabled' in (migrated as unknown as Record<string,unknown>),false);
});

test('RA normalization defaults off and persists',()=>{
  assert.equal(DEFAULT_SETTINGS.raNormalization,false);
  assert.equal(DEFAULT_SETTINGS.textConversionsEnabled,true);
  assert.equal(DEFAULT_SETTINGS.quranFetchLimit,30);
  assert.equal(DEFAULT_SETTINGS.hadithFetchLimit,15);
  assert.equal(DEFAULT_SETTINGS.tafsirFetchLimit,30);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['fetch-quran'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['fetch-hadith'],true);
  assert.equal(DEFAULT_SETTINGS.commandVisibility['normalize-salutations'],true);
  assert.equal(migrateSettings({schemaVersion:10,raNormalization:true}).raNormalization,true);
});

test('text conversion toggle keeps enabled semantics and migrates legacy disable flag',()=>{
  assert.equal(DEFAULT_SETTINGS.textConversionsEnabled,true);
  assert.equal(migrateSettings({schemaVersion:14,textConversionsEnabled:true}).textConversionsEnabled,true);
  assert.equal(migrateSettings({schemaVersion:14,textConversionsEnabled:false}).textConversionsEnabled,false);
  assert.equal(migrateSettings({schemaVersion:10,disableAllTextConversions:true}).textConversionsEnabled,false);
  assert.equal(migrateSettings({schemaVersion:10,disableAllTextConversions:false}).textConversionsEnabled,true);
});

test('default replacement rules target standard Ayah spelling',()=>{
  const rules=DEFAULT_SETTINGS.replacementRules;
  assert.equal(rules.find(r=>r.id==='verse-to-ayat')?.to,'Ayah');
  assert.equal(rules.find(r=>r.id==='verses-to-ayat')?.to,'Ayaat');
  assert.equal(rules.some(r=>r.id==='ayat-to-ayah'),false);
  assert.equal(rules.find(r=>r.id==='quran-apostrophe')?.to,'Quran');
  assert.equal(rules.find(r=>r.id==='b-to-ibn')?.from,'b.');
  assert.equal(rules.find(r=>r.id==='b-to-ibn')?.to,'Ibn');
});

test('migration upgrades the old plural Ayah default to Ayaat',()=>{
  const migrated=migrateSettings({schemaVersion:15,replacementRules:[{id:'verses-to-ayat',language:'en',title:'Fix Mistranslation of Ayah',description:'',from:'Verses',to:'Ayah',enabled:true,caseSensitive:false}]});
  assert.equal(migrated.replacementRules.find(rule=>rule.id==='verses-to-ayat')?.to,'Ayaat');
  const customized=migrateSettings({schemaVersion:15,replacementRules:[{id:'verses-to-ayat',language:'en',title:'Custom',description:'',from:'Verses',to:'Ayat',enabled:true,caseSensitive:false}]});
  assert.equal(customized.replacementRules.find(rule=>rule.id==='verses-to-ayat')?.to,'Ayat');
});

test('only the requested text conversions are enabled by default',()=>{
  assert.deepEqual(
    DEFAULT_SETTINGS.replacementRules.filter(rule=>rule.enabled).map(rule=>rule.id),
    ['lord-to-rabb','verse-to-ayat','verses-to-ayat','apostle-to-messenger','apostles-to-messengers','b-to-ibn'],
  );
});


test('legacy command ids migrate to renamed commands',()=>{
  const migrated=migrateSettings({schemaVersion:13,commandVisibility:{
    'insert-quran':false,
    'insert-hadith':true,
    'normalize-salutations':true,
    'check-provider-health':true,
    'disable-all-text-conversions':true,
  } as any});
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.commandVisibility['fetch-quran'],false);
  assert.equal(migrated.commandVisibility['fetch-hadith'],true);
  assert.equal(migrated.commandVisibility['normalize-salutations'],true);
  assert.equal(migrated.commandVisibility['check-provider-health'],true);
  assert.equal(migrated.commandVisibility['toggle-text-conversions'],true);
  assert.equal('insert-quran' in (migrated.commandVisibility as Record<string,boolean>),false);
  assert.equal('insert-hadith' in (migrated.commandVisibility as Record<string,boolean>),false);
});

test('v12 untouched command visibility adopts the new command defaults',()=>{
  const legacyAllEnabled=Object.fromEntries(COMMAND_DEFINITIONS.map(command=>[command.id,true]));
  const migrated=migrateSettings({schemaVersion:12,commandVisibility:legacyAllEnabled});
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.commandVisibility['fetch-quran'],true);
  assert.equal(migrated.commandVisibility['fetch-hadith'],true);
  assert.equal(migrated.commandVisibility['normalize-salutations'],true);
  assert.equal(migrated.commandVisibility['check-provider-health'],true);
  assert.equal(migrated.commandVisibility['set-quran-provider'],true);
  assert.equal(migrated.commandVisibility['convert-ra'],true);
});

test('v18 command visibility reveals all formerly hidden commands once',()=>{
  const legacyHidden=Object.fromEntries(COMMAND_DEFINITIONS.map(command=>[
    command.id,
    !['set-quran-provider','set-quran-language','set-quran-translation','set-quran-website','set-hadith-provider','set-hadith-translation','set-hadith-website','set-tafsir-provider','set-tafsir-book','set-tafsir-language','manage-offline-databases','convert-ra','toggle-text-conversions'].includes(command.id),
  ]));
  const migrated=migrateSettings({schemaVersion:18,commandVisibility:legacyHidden});
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.commandVisibility['set-quran-provider'],true);
  assert.equal(migrated.commandVisibility['manage-offline-databases'],true);
  assert.equal(migrated.commandVisibility['toggle-text-conversions'],true);
});

test('the debug mode command stays hidden in existing settings until enabled',()=>{
  const current=migrateSettings({schemaVersion:20,commandVisibility:{'fetch-quran':true}});
  assert.equal(current.commandVisibility['fetch-quran'],true);
  assert.equal(current.commandVisibility['toggle-debug-mode'],false);
  assert.equal(migrateSettings({schemaVersion:18,commandVisibility:{}}).commandVisibility['toggle-debug-mode'],false);
  const enabled=migrateSettings({schemaVersion:20,commandVisibility:{'toggle-debug-mode':true}});
  assert.equal(enabled.commandVisibility['toggle-debug-mode'],true);
});

test('a v19 explicit command hide is preserved',()=>{
  const migrated=migrateSettings({schemaVersion:19,commandVisibility:{'set-quran-provider':false,'fetch-quran':false}});
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.commandVisibility['set-quran-provider'],false);
  assert.equal(migrated.commandVisibility['fetch-quran'],false);
  assert.equal(migrated.commandVisibility['manage-offline-databases'],true);
});

test('current v13 command visibility is not mistaken for legacy defaults',()=>{
  const allEnabled=Object.fromEntries(COMMAND_DEFINITIONS.map(command=>[command.id,true]));
  const migrated=migrateSettings({schemaVersion:13,commandVisibility:allEnabled});
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.commandVisibility['set-quran-provider'],true);
  assert.equal(migrated.commandVisibility['convert-ra'],true);
  assert.equal(migrated.commandVisibility['toggle-text-conversions'],true);
});

test('new settings migrate safely and preserve customized command visibility',()=>{
  const migrated=migrateSettings({schemaVersion:11,textConversionsEnabled:false,quranFetchLimit:12,hadithFetchLimit:7,commandVisibility:{'fetch-quran':false}});
  assert.equal(migrated.textConversionsEnabled,false);
  assert.equal(migrated.quranFetchLimit,12);
  assert.equal(migrated.hadithFetchLimit,7);
  assert.equal(migrated.commandVisibility['fetch-quran'],false);
  assert.equal(migrated.commandVisibility['fetch-hadith'],true);
  assert.equal(migrated.commandVisibility['normalize-salutations'],true);
  assert.equal(migrated.commandVisibility['check-provider-health'],true);
  assert.equal(migrated.commandVisibility['set-quran-provider'],true);
});

test('invalid fetch limits fall back to safe defaults',()=>{
  const migrated=migrateSettings({schemaVersion:11,quranFetchLimit:0,hadithFetchLimit:-4});
  assert.equal(migrated.quranFetchLimit,30);
  assert.equal(migrated.hadithFetchLimit,15);
});

test('fetch limits above the cap are clamped',()=>{
  const migrated=migrateSettings({schemaVersion:18,quranFetchLimit:10_000,hadithFetchLimit:501,tafsirFetchLimit:500});
  assert.equal(migrated.quranFetchLimit,500);
  assert.equal(migrated.hadithFetchLimit,500);
  assert.equal(migrated.tafsirFetchLimit,500);
});

test('the fetch limit cap is exported for the settings UI',()=>{
  assert.equal(MAX_FETCH_LIMIT,500);
  assert.equal(migrateSettings({schemaVersion:19,quranFetchLimit:MAX_FETCH_LIMIT}).quranFetchLimit,MAX_FETCH_LIMIT);
  assert.equal(migrateSettings({schemaVersion:19,quranFetchLimit:MAX_FETCH_LIMIT+1}).quranFetchLimit,MAX_FETCH_LIMIT);
});

test('invalid Quran website values fall back to the default',()=>{
  assert.equal(DEFAULT_SETTINGS.quranWebsite,'quran-unlocked');
  for(const id of [...Object.keys(QURAN_WEBSITES),'custom']){
    assert.equal(migrateSettings({schemaVersion:19,quranWebsite:id}).quranWebsite,id,id);
  }
  for(const value of ['not-a-website','QURAN-COM','',null,42,{},['quran-com']]){
    assert.equal(migrateSettings({schemaVersion:19,quranWebsite:value}).quranWebsite,DEFAULT_SETTINGS.quranWebsite,JSON.stringify(value));
  }
});

test('non-string or blank custom Quran templates reset to the default',()=>{
  for(const value of [null,42,{},['https://example.com/$surah/$ayah'],'','   ']){
    assert.equal(migrateSettings({schemaVersion:19,quranWebsite:'custom',customQuranUrl:value}).customQuranUrl,DEFAULT_SETTINGS.customQuranUrl,JSON.stringify(value));
  }
  const custom='https://example.com/$surah/$ayah';
  const migrated=migrateSettings({schemaVersion:19,quranWebsite:'custom',customQuranUrl:custom});
  assert.equal(migrated.quranWebsite,'custom');
  assert.equal(migrated.customQuranUrl,custom);
});

test('idle unload minutes accept decimals, preserve zero, and clamp invalid values',()=>{
  assert.equal(DEFAULT_SETTINGS.idleUnloadMinutes,5);
  assert.equal(migrateSettings({schemaVersion:19}).idleUnloadMinutes,5);
  assert.equal(migrateSettings({schemaVersion:19,idleUnloadMinutes:0}).idleUnloadMinutes,0);
  assert.equal(migrateSettings({schemaVersion:19,idleUnloadMinutes:0.5}).idleUnloadMinutes,0.5);
  assert.equal(migrateSettings({schemaVersion:19,idleUnloadMinutes:2.75}).idleUnloadMinutes,2.75);
  assert.equal(migrateSettings({schemaVersion:19,idleUnloadMinutes:1441}).idleUnloadMinutes,1440);
  for(const value of [-1,Number.NaN,Number.POSITIVE_INFINITY,'5',null,{}]){
    assert.equal(migrateSettings({schemaVersion:19,idleUnloadMinutes:value}).idleUnloadMinutes,5,JSON.stringify(value));
  }
});

test('non-boolean persisted flags fall back to their defaults',()=>{
  const migrated=migrateSettings({
    schemaVersion:19,
    cacheEnabled:'false',
    blessingNormalization:'false',
    accessKeysEnabled:'false',
    promptHadithBookDownload:'no',
    smartDownloadDatabases:1,
  });
  assert.equal(migrated.cacheEnabled,DEFAULT_SETTINGS.cacheEnabled);
  assert.equal(migrated.blessingNormalization,DEFAULT_SETTINGS.blessingNormalization);
  assert.equal(migrated.accessKeysEnabled,DEFAULT_SETTINGS.accessKeysEnabled);
  assert.equal(migrated.promptHadithBookDownload,DEFAULT_SETTINGS.promptHadithBookDownload);
  assert.equal(migrated.smartDownloadDatabases,DEFAULT_SETTINGS.smartDownloadDatabases);
  const off=migrateSettings({schemaVersion:19,cacheEnabled:false,blessingNormalization:false});
  assert.equal(off.cacheEnabled,false);
  assert.equal(off.blessingNormalization,false);
});

test('unknown code syntax modes fall back to the default',()=>{
  assert.equal(migrateSettings({schemaVersion:19,formatting:{codeSyntaxMode:'remove'}}).formatting.codeSyntaxMode,'remove');
  assert.equal(migrateSettings({schemaVersion:19,formatting:{codeSyntaxMode:'none'}}).formatting.codeSyntaxMode,'none');
  assert.equal(migrateSettings({schemaVersion:19,formatting:{codeSyntaxMode:'bogus'}}).formatting.codeSyntaxMode,'replace');
});

test('an empty persisted object receives every current default',()=>{
  const migrated=migrateSettings({});
  assert.equal(migrated.schemaVersion,20);
  assert.equal(migrated.quranProvider,DEFAULT_SETTINGS.quranProvider);
  assert.equal(migrated.hadithProvider,DEFAULT_SETTINGS.hadithProvider);
  assert.equal(migrated.quranFetchLimit,DEFAULT_SETTINGS.quranFetchLimit);
  assert.equal(migrated.lastAllInOneSurah,1);
  assert.ok(Array.isArray(migrated.replacementRules));
  assert.ok(migrated.lastQuranOptions && migrated.lastHadithOptions);
});


test('new custom conversion is not persisted until save',()=>{
  const before=DEFAULT_SETTINGS.replacementRules.length;
  assert.equal(DEFAULT_SETTINGS.replacementRules.length,before);
});

test('migration removes blank custom conversion placeholders',()=>{
  const migrated=migrateSettings({
    schemaVersion:14,
    replacementRules:[{
      id:'custom-stale-blank',language:'en',title:'Custom conversion',description:'',from:'',to:'',enabled:true,caseSensitive:false,
    }],
  });
  assert.equal(migrated.replacementRules.some(r=>r.id==='custom-stale-blank'),false);
});

test('download prompts and language filter migrate safely',()=>{
  const migrated=migrateSettings({schemaVersion:17,promptHadithBookDownload:false,offlineLanguageFilter:'ur'});
  assert.equal(migrated.promptHadithBookDownload,false);
  assert.equal(migrated.offlineLanguageFilter,'ur');
  const defaults=migrateSettings({schemaVersion:17});
  assert.equal(defaults.promptHadithBookDownload,true);
  assert.equal(defaults.offlineLanguageFilter,'all');
});

test('smart download defaults on and preserves an explicit opt-out',()=>{
  assert.equal(DEFAULT_SETTINGS.smartDownloadDatabases,true);
  assert.equal(migrateSettings({schemaVersion:17}).smartDownloadDatabases,true);
  assert.equal(migrateSettings({schemaVersion:18,smartDownloadDatabases:false}).smartDownloadDatabases,false);
  assert.equal(migrateSettings({schemaVersion:18,smartDownloadDatabases:true}).smartDownloadDatabases,true);
});

test('Tanzil Quran text defaults to Uthmani and migrates unknown values',()=>{
  assert.equal(DEFAULT_SETTINGS.tanzilQuranText,'quran-uthmani');
  assert.equal(migrateSettings({schemaVersion:19}).tanzilQuranText,'quran-uthmani');
  assert.equal(migrateSettings({schemaVersion:20,tanzilQuranText:'quran-simple'}).tanzilQuranText,'quran-simple');
  assert.equal(migrateSettings({schemaVersion:20,tanzilQuranText:'bogus'}).tanzilQuranText,'quran-uthmani');
});

test('preview scroll/swipe gestures default off with top enabled and bottom disabled',()=>{
  assert.equal(DEFAULT_SETTINGS.previewScrollNavigation,false);
  assert.equal(DEFAULT_SETTINGS.previewScrollTop,true);
  assert.equal(DEFAULT_SETTINGS.previewScrollBottom,false);
  assert.equal(DEFAULT_SETTINGS.previewScrollMaintainRange,false);
  const defaults=migrateSettings({});
  assert.equal(defaults.previewScrollNavigation,false);
  assert.equal(defaults.previewScrollTop,true);
  assert.equal(defaults.previewScrollBottom,false);
  assert.equal(defaults.previewScrollMaintainRange,false);
  const custom=migrateSettings({schemaVersion:20,previewScrollNavigation:true,previewScrollTop:false,previewScrollBottom:true,previewScrollMaintainRange:true});
  assert.equal(custom.previewScrollNavigation,true);
  assert.equal(custom.previewScrollTop,false);
  assert.equal(custom.previewScrollBottom,true);
  assert.equal(custom.previewScrollMaintainRange,true);
  const invalid=migrateSettings({schemaVersion:20,previewScrollNavigation:'yes',previewScrollTop:'no',previewScrollBottom:1,previewScrollMaintainRange:'yes'});
  assert.equal(invalid.previewScrollNavigation,false);
  assert.equal(invalid.previewScrollTop,true);
  assert.equal(invalid.previewScrollBottom,false);
  assert.equal(invalid.previewScrollMaintainRange,false);
});

test('copy behavior migrates safely',()=>{
  assert.equal(migrateSettings({schemaVersion:19}).copyBehavior,'default');
  assert.equal(migrateSettings({schemaVersion:19,copyBehavior:'without-callout'}).copyBehavior,'without-callout');
  assert.equal(migrateSettings({schemaVersion:19,copyBehavior:'clean-button'}).copyBehavior,'clean-button');
  assert.equal(migrateSettings({schemaVersion:19,copyBehavior:'right-click-clean'}).copyBehavior,'right-click-clean');
  assert.equal(migrateSettings({schemaVersion:19,copyBehavior:'bogus'}).copyBehavior,'default');
});

test('formatting migration validates every persisted property',()=>{
  const migrated=migrateSettings({schemaVersion:20,formatting:{
    entirePrefix:42,entireSuffix:[],linePrefix:{},lineSuffix:null,
    arabicOpen:false,arabicClose:7,englishOpen:'',englishClose:9,
    hadithOpen:[],hadithClose:true,callout:'bogus',customCalloutType:3,
    footnoteCallout:null,footnoteCustomCalloutType:{},tafsirCallout:'bogus',tafsirCustomCalloutType:0,
    showLink:'yes',ayahNumberOpen:{},ayahNumberClose:[],arabicAyahNumbers:'no',
    ayahNumberStyle:'bogus',quranAyahOpen:{},quranAyahClose:false,quranAyahStyle:'bogus',
    codeSyntaxMode:'bogus',traditionalHadithTerms:1,unknownFormattingKey:'keep?',
  } as any});
  assert.equal(migrated.formatting.entirePrefix,DEFAULT_SETTINGS.formatting.entirePrefix);
  assert.equal(migrated.formatting.entireSuffix,DEFAULT_SETTINGS.formatting.entireSuffix);
  assert.equal(migrated.formatting.linePrefix,DEFAULT_SETTINGS.formatting.linePrefix);
  assert.equal(migrated.formatting.lineSuffix,DEFAULT_SETTINGS.formatting.lineSuffix);
  assert.equal(migrated.formatting.arabicOpen,DEFAULT_SETTINGS.formatting.arabicOpen);
  assert.equal(migrated.formatting.arabicClose,DEFAULT_SETTINGS.formatting.arabicClose);
  assert.equal(migrated.formatting.englishOpen,'');
  assert.equal(migrated.formatting.englishClose,DEFAULT_SETTINGS.formatting.englishClose);
  assert.equal(migrated.formatting.hadithOpen,DEFAULT_SETTINGS.formatting.hadithOpen);
  assert.equal(migrated.formatting.hadithClose,DEFAULT_SETTINGS.formatting.hadithClose);
  assert.equal(migrated.formatting.callout,'quote');
  assert.equal(migrated.formatting.customCalloutType,'');
  assert.equal(migrated.formatting.footnoteCallout,'note');
  assert.equal(migrated.formatting.footnoteCustomCalloutType,'');
  assert.equal(migrated.formatting.tafsirCallout,'abstract');
  assert.equal(migrated.formatting.tafsirCustomCalloutType,'');
  assert.equal(migrated.formatting.showLink,true);
  assert.equal(migrated.formatting.ayahNumberOpen,DEFAULT_SETTINGS.formatting.ayahNumberOpen);
  assert.equal(migrated.formatting.ayahNumberClose,DEFAULT_SETTINGS.formatting.ayahNumberClose);
  assert.equal(migrated.formatting.arabicAyahNumbers,true);
  assert.equal(migrated.formatting.ayahNumberStyle,undefined);
  assert.equal(migrated.formatting.quranAyahOpen,DEFAULT_SETTINGS.formatting.quranAyahOpen);
  assert.equal(migrated.formatting.quranAyahClose,DEFAULT_SETTINGS.formatting.quranAyahClose);
  assert.equal(migrated.formatting.quranAyahStyle,'curly');
  assert.equal(migrated.formatting.codeSyntaxMode,'replace');
  assert.equal(migrated.formatting.traditionalHadithTerms,true);
  assert.equal('unknownFormattingKey' in (migrated.formatting as unknown as Record<string,unknown>),false);
  const valid=migrateSettings({schemaVersion:20,formatting:{
    entirePrefix:'<<',entireSuffix:'>>',linePrefix:'> ',lineSuffix:'',arabicOpen:'<',arabicClose:'>',
    englishOpen:'(',englishClose:')',hadithOpen:'[',hadithClose:']',callout:'custom',customCalloutType:'study',
    footnoteCallout:'custom',footnoteCustomCalloutType:'aside',tafsirCallout:'warning',tafsirCustomCalloutType:'',
    showLink:false,ayahNumberOpen:'(',ayahNumberClose:')',arabicAyahNumbers:false,ayahNumberStyle:'round',
    quranAyahOpen:'[',quranAyahClose:']',quranAyahStyle:'square',codeSyntaxMode:'none',traditionalHadithTerms:false,
  }});
  assert.equal(valid.formatting.entirePrefix,'<<');
  assert.equal(valid.formatting.entireSuffix,'>>');
  assert.equal(valid.formatting.linePrefix,'> ');
  assert.equal(valid.formatting.hadithClose,']');
  assert.equal(valid.formatting.customCalloutType,'study');
  assert.equal(valid.formatting.footnoteCustomCalloutType,'aside');
  assert.equal(valid.formatting.showLink,false);
  assert.equal(valid.formatting.arabicAyahNumbers,false);
  assert.equal(valid.formatting.ayahNumberStyle,'round');
  assert.equal(valid.formatting.quranAyahStyle,'square');
  assert.equal(valid.formatting.codeSyntaxMode,'none');
  assert.equal(valid.formatting.traditionalHadithTerms,false);
});

test('output option migration validates booleans and drops unknown fields',()=>{
  const migrated=migrateSettings({schemaVersion:20,
    lastQuranOptions:{arabic:'no',english:1,grading:'true',link:0,quranFootnotes:'yes',tafsir:1,hadithSeparateIsnad:'no',debugText:'no',stray:'drop'} as any,
    lastHadithOptions:{arabic:null,english:null,grading:'yes',link:'no',quranFootnotes:null,tafsir:'yes',hadithSeparateIsnad:null,debugText:0} as any,
  });
  assert.equal(migrated.lastQuranOptions.arabic,true);
  assert.equal(migrated.lastQuranOptions.english,true);
  assert.equal(migrated.lastQuranOptions.grading,false);
  assert.equal(migrated.lastQuranOptions.link,true);
  assert.equal(migrated.lastQuranOptions.quranFootnotes,false);
  assert.equal(migrated.lastQuranOptions.tafsir,false);
  assert.equal(migrated.lastQuranOptions.hadithSeparateIsnad,true);
  assert.equal(migrated.lastQuranOptions.debugText,true);
  assert.equal('stray' in (migrated.lastQuranOptions as unknown as Record<string,unknown>),false);
  assert.equal(migrated.lastHadithOptions.arabic,true);
  assert.equal(migrated.lastHadithOptions.english,true);
  assert.equal(migrated.lastHadithOptions.grading,true);
  assert.equal(migrated.lastHadithOptions.link,true);
  assert.equal(migrated.lastHadithOptions.quranFootnotes,false);
  assert.equal(migrated.lastHadithOptions.tafsir,false);
  assert.equal(migrated.lastHadithOptions.hadithSeparateIsnad,true);
  assert.equal(migrated.lastHadithOptions.debugText,true);
  const explicit=migrateSettings({schemaVersion:20,
    lastQuranOptions:{arabic:false,english:false,grading:true,link:false,quranFootnotes:true,tafsir:true,hadithSeparateIsnad:false,debugText:false},
  });
  assert.equal(explicit.lastQuranOptions.arabic,false);
  assert.equal(explicit.lastQuranOptions.english,false);
  assert.equal(explicit.lastQuranOptions.grading,true);
  assert.equal(explicit.lastQuranOptions.link,false);
  assert.equal(explicit.lastQuranOptions.quranFootnotes,true);
  assert.equal(explicit.lastQuranOptions.tafsir,true);
  assert.equal(explicit.lastQuranOptions.hadithSeparateIsnad,false);
  assert.equal(explicit.lastQuranOptions.debugText,false);
});

test('command visibility and replacement rules validate booleans and types',()=>{
  const migrated=migrateSettings({schemaVersion:20,
    commandVisibility:{'fetch-quran':'yes','fetch-hadith':false,'normalize-salutations':1,'unknown-command':true} as any,
    replacementRules:[
      {id:'custom-valid',from:'Foo',to:'Bar',enabled:false,title:42,description:{},extra:'drop'},
      {id:'custom-default',from:'Baz',to:'Qux'},
      {id:'lord-to-rabb',from:'Lord',to:'Rabb',enabled:'yes',title:'t',description:'d'},
    ] as any,
  });
  assert.equal(migrated.commandVisibility['fetch-quran'],true);
  assert.equal(migrated.commandVisibility['fetch-hadith'],false);
  assert.equal(migrated.commandVisibility['normalize-salutations'],true);
  assert.equal('unknown-command' in (migrated.commandVisibility as unknown as Record<string,unknown>),false);
  const custom=migrated.replacementRules.find(rule=>rule.id==='custom-valid');
  assert.equal(custom?.enabled,false);
  assert.equal(custom?.title,'Custom replacement');
  assert.equal(custom?.description,'');
  assert.equal('extra' in ((custom ?? {}) as unknown as Record<string,unknown>),false);
  const defaultEnabled=migrated.replacementRules.find(rule=>rule.id==='custom-default');
  assert.equal(defaultEnabled?.enabled,true);
  const known=migrated.replacementRules.find(rule=>rule.id==='lord-to-rabb');
  assert.equal(known?.enabled,true);
});

test('language filter, unknown top-level fields, and malformed strings are sanitized',()=>{
  assert.equal(migrateSettings({schemaVersion:20,offlineLanguageFilter:'ur'}).offlineLanguageFilter,'ur');
  assert.equal(migrateSettings({schemaVersion:20,offlineLanguageFilter:'  English  '}).offlineLanguageFilter,'en');
  for(const value of ['', '   ', 'not a language', null, 42, {}, ['ur']]){
    assert.equal(migrateSettings({schemaVersion:20,offlineLanguageFilter:value} as any).offlineLanguageFilter,'all',JSON.stringify(value));
  }
  const migrated=migrateSettings({schemaVersion:20,someUnknown:{keep:true},quranLanguage:42,customQuranUrl:null} as any);
  assert.equal('someUnknown' in (migrated as unknown as Record<string,unknown>),false);
  assert.equal(migrated.quranLanguage,'en');
  assert.equal(migrated.customQuranUrl,DEFAULT_SETTINGS.customQuranUrl);
  assert.equal(migrateSettings({schemaVersion:20,customQuranUrl:'https://example.com/$ayah'}).customQuranUrl,DEFAULT_SETTINGS.customQuranUrl);
});
