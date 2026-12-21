export const COMMAND_DEFINITIONS = [
  { id:'fetch-quran', name:'Fetch Quran', defaultEnabled:true },
  { id:'fetch-hadith', name:'Fetch Hadith', defaultEnabled:true },
  { id:'repeat-last-fetch', name:'Repeat Last Fetch', defaultEnabled:true },
  { id:'fetch-selected-preview', name:'Quick Lens: Fetch and Preview the Selected References', defaultEnabled:true },
  { id:'fetch-selected-insert', name:'Quick Lens: Directly Fetch and Insert Selected References', defaultEnabled:true },
  { id:'toggle-quick-lens', name:'Quick Lens: Toggle Quick Lens Lookup', defaultEnabled:true },
  { id:'all-in-one', name:'All-in-one fetcher', defaultEnabled:true },
  { id:'all-in-one-tab', name:'Open All-in-one fetcher in a new tab', defaultEnabled:true },
  { id:'set-quran-provider', name:'Set Quran content provider', defaultEnabled:true },
  { id:'set-quran-language', name:'Set Quran translation language', defaultEnabled:true },
  { id:'set-quran-translation', name:'Set Quran translation', defaultEnabled:true },
  { id:'set-quran-website', name:'Set Quran link website', defaultEnabled:true },
  { id:'set-hadith-provider', name:'Set Hadith content provider', defaultEnabled:true },
  { id:'set-hadith-translation', name:'Set Hadith translation', defaultEnabled:true },
  { id:'set-hadith-website', name:'Set Hadith link website', defaultEnabled:true },
  { id:'set-tafsir-provider', name:'Set Tafsir provider', defaultEnabled:true },
  { id:'set-tafsir-book', name:'Set Tafsir book', defaultEnabled:true },
  { id:'set-tafsir-language', name:'Set Tafsir language', defaultEnabled:true },
  { id:'manage-offline-databases', name:'Manage offline databases', defaultEnabled:true },
  { id:'check-provider-health', name:'Check provider health', defaultEnabled:true },
  { id:'normalize-salutations', name:'Normalize all salutations to ﷺ', defaultEnabled:true },
  { id:'convert-ra', name:'Convert Variants of RA used for the Sahaba to رَضِيَ اللهُ عَنْهُ', defaultEnabled:true },
  { id:'toggle-text-conversions', name:'Toggle Text Conversions', defaultEnabled:true },
  { id:'toggle-debug-mode', name:'Toggle Debug Mode', defaultEnabled:false },
] as const; export const COMMANDS_ENABLED_IN_V19:readonly CommandId[] = [
  'set-quran-provider','set-quran-language','set-quran-translation','set-quran-website',
  'set-hadith-provider','set-hadith-translation','set-hadith-website',
  'set-tafsir-provider','set-tafsir-book','set-tafsir-language',
  'manage-offline-databases','convert-ra','toggle-text-conversions',
]; export type CommandId = typeof COMMAND_DEFINITIONS[number]['id'];
export type CommandVisibility = Record<CommandId, boolean>;
export function defaultCommandVisibility():CommandVisibility {
  return Object.fromEntries(COMMAND_DEFINITIONS.map(command => [command.id, command.defaultEnabled])) as CommandVisibility;
}
