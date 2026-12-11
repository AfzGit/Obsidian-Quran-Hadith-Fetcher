import { App, Notice, Plugin, PluginSettingTab, Setting } from 'obsidian';
import type { IconName, SettingDefinitionItem } from 'obsidian';
import type { ProviderHealth } from '../domain/provider';
import { formatHealthReport } from '../core/health';
import { MAX_FETCH_LIMIT, MAX_IDLE_UNLOAD_MINUTES, type Settings } from '../settings/model';
import { parseCustomReplacementRulesJson, serializeCustomReplacementRules, type ReplacementRule } from '../core/normalization';
import type { TafsirDefinition, TranslationDefinition } from '../domain/models';
import { languageName, sanitizeLanguageCode } from '../core/languages';
import { groupTafsirDefinitions, preferredTafsirDefinition } from '../core/tafsir';
import { formatScholarName } from '../core/names';
import { QURAN_WEBSITES, validateTemplate } from '../core/url';
import { CommandVisibilityModal, ReplacementRuleModal } from './modals';
import { COMMAND_DEFINITIONS } from '../core/commands';
import { setButtonIcon, setSettingNameIcon } from './icons';
import { setDebugLoggingEnabled } from '../core/debug';

const QURAN_PROVIDERS = {'alquran-cloud':'Al Quran Cloud','quran-unlocked':'Quran Unlocked','quran-api':'Quran API','quran-project':'Quran Project API','ummahapi':'UmmahAPI','quranpedia':'Quranpedia','quranenc':'QuranEnc'};
const HADITH_PROVIDERS = {'hadith-api':'hadith-api','hadith-unlocked':'Hadith Unlocked','hadith-json':'HadithJSON (not recommended)','hadith-datasets':'Hadith Datasets (Hugging Face)','hadith-pages':'Hadith API (pages.dev)','sunnahcom':'Sunnah.com (December dataset)'};

type SettingsTabId='providers'|'formatting'|'text'|'general';
const SETTINGS_TABS:ReadonlyArray<{id:SettingsTabId;label:string;icon:IconName}>=[
  {id:'providers',label:'Providers',icon:'cloud'},
  {id:'formatting',label:'Formatting',icon:'sliders-horizontal'},
  {id:'text',label:'Text Conversions',icon:'languages'},
  {id:'general',label:'General',icon:'settings'},
];

function createSettingLink(url:string,label=url):HTMLAnchorElement {
  return createEl('a',{text:label,href:url,cls:'qhf-setting-link',attr:{target:'_blank',rel:'noopener noreferrer'}});
}

function linkifySettingText(text:string):DocumentFragment {
  const fragment=createFragment();
  const pattern=/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<]+)/gu;
  let cursor=0;
  for(const match of text.matchAll(pattern)){
    const index=match.index ?? 0;
    fragment.append(text.slice(cursor,index));
    const markdownLabel=match[1];
    const markdownUrl=match[2];
    if(markdownUrl){
      fragment.append(createSettingLink(markdownUrl,markdownLabel));
    } else {
      const raw=match[3] ?? '';
      const trailing=raw.match(/[.,;:!?]+$/u)?.[0] ?? '';
      const url=trailing ? raw.slice(0,-trailing.length) : raw;
      if(url) fragment.append(createSettingLink(url));
      if(trailing) fragment.append(trailing);
    }
    cursor=index+match[0].length;
  }
  fragment.append(text.slice(cursor));
  return fragment;
}

/**
 * Linkify every settings description after the tab renders. This keeps provider
 * URLs and any future plain-text URLs clickable without requiring each setting to
 * remember to construct link elements manually.
 */
function linkifySettingDescriptions(root:HTMLElement):void {
  for(const description of Array.from(root.querySelectorAll<HTMLElement>('.setting-item-description, .qhf-settings-section-description'))){
    for(const link of Array.from(description.querySelectorAll('a'))){
      link.classList.add('qhf-setting-link');
      link.target='_blank';
      link.rel='noopener noreferrer';
    }
    const walker=activeDocument.createTreeWalker(description,NodeFilter.SHOW_TEXT);
    const nodes:Text[]=[];
    while(walker.nextNode()){
      const node=walker.currentNode as Text;
      if(node.parentElement?.closest('a')) continue;
      const value=node.nodeValue ?? '';
      if(value.includes('http://')||value.includes('https://')) nodes.push(node);
    }
    for(const node of nodes) node.replaceWith(linkifySettingText(node.nodeValue ?? ''));
  }
}

function setDescriptionWithLink(setting:Setting,text:string,linkText:string,url:string,suffix=''):void {
  const fragment=createFragment();
  fragment.append(text,createSettingLink(url,linkText),suffix);
  setting.setDesc(fragment);
}

// Declarative settings require the Obsidian 1.13 API; minAppVersion is 1.9.0, so
// the imperative display() path remains the single source of truth for now.
export class FetcherSettingTab extends PluginSettingTab {
  private displayToken=0;
  private activeTab:SettingsTabId='providers';
  private pendingScrollPosition:{top:number;left:number}|undefined;
  private readonly translationCache=new Map<string,TranslationDefinition[]>();

  constructor(
    app:App,
    private readonly plugin:Plugin & {
      pluginSettings:Settings;
      saveSettings():Promise<void>;
      setQuranProvider(id:string):Promise<void>;
      setHadithProvider(id:string):Promise<void>;
      listQuranTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]>;
      listHadithTranslations(providerId:string, signal?:AbortSignal):Promise<TranslationDefinition[]>;
      listTafsirs(providerId:string, signal?:AbortSignal):Promise<TafsirDefinition[]>;
      openOfflineDatabaseManager():Promise<void>;
      getQuranProviderSummaries():{id:string;name:string;url:string;kind:'quran'}[];
      getHadithProviderSummaries():{id:string;name:string;url:string;kind:'hadith'}[];
      getTafsirProviderSummaries():{id:string;name:string;url:string;kind:'tafsir'}[];
      fullyDownloadedQuranProviders():Promise<ReadonlySet<string>>;
      clearOfflineMemoryCache():void;
    },
    private readonly healthChecks:()=>Promise<ProviderHealth[]>,
  ) { super(app, plugin); }

  /**
   * Rebuild the settings view from current plugin state. `displayToken` invalidates
   * stale asynchronous translation results, while the scroll snapshot/restore path
   * below prevents a harmless refresh from jumping the user back to the top of a long
   * settings page.
   */
  override display():void {
    this.renderAll();
  }

  /**
   * Obsidian 1.13 uses getSettingDefinitions() for settings search. This plugin still
   * supports Obsidian 1.9, where display() is the only available renderer, and several
   * controls load provider data asynchronously or use custom rule editors. Returning
   * an empty definition list keeps display() active on every supported version until
   * the declarative migration can cover the whole tab.
   */
  override getSettingDefinitions():SettingDefinitionItem[] {
    return [];
  }

  private renderAll():void {
    const token=++this.displayToken;
    const {containerEl}=this;
    containerEl.empty();
    containerEl.addClass('qhf-settings-root');
    const title=new Setting(containerEl).setName('Quran & Hadith Fetcher').setHeading();
    setSettingNameIcon(title,'book-open');
    this.renderSettingsTabs(containerEl);

    const content=containerEl.createDiv({cls:'qhf-settings-tab-content',attr:{role:'tabpanel'}});
    this.renderActiveTab(content,token);
    linkifySettingDescriptions(containerEl);

    const pending=this.pendingScrollPosition;
    if(pending){
      const restore=()=>{
        const host=this.getSettingsScrollHost();
        host.scrollTop=pending.top;
        host.scrollLeft=pending.left;
      };
      window.requestAnimationFrame(()=>{
        restore();
        window.requestAnimationFrame(()=>restore());
      });
      window.setTimeout(()=>{
        restore();
        if(this.pendingScrollPosition===pending) this.pendingScrollPosition=undefined;
      },500);
    }
  }

  private renderSettingsTabs(containerEl:HTMLElement):void {
    const tabs=containerEl.createDiv({cls:'qhf-settings-tabs',attr:{role:'tablist','aria-label':'Settings sections'}});
    const buttons:HTMLButtonElement[]=[];
    for(const tab of SETTINGS_TABS){
      const active=tab.id===this.activeTab;
      const button=tabs.createEl('button',{
        text:tab.label,
        cls:'qhf-settings-tab',
        // Every tab stays in the keyboard tab order; a roving tabindex would leave the
        // inactive sections unreachable for users who do not know the arrow-key shortcut.
        attr:{type:'button',role:'tab','aria-selected':String(active),tabindex:'0'},
      });
      button.toggleClass('qhf-settings-tab-active',active);
      setButtonIcon(button,tab.icon);
      button.onclick=()=>this.switchSettingsTab(tab.id);
      buttons.push(button);
    }
    // Arrow keys move focus between sections without changing the displayed section.
    buttons.forEach((button,index)=>{
      button.addEventListener('keydown',event=>{
        const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
        if(!step) return;
        event.preventDefault();
        const target=index+step;
        const next=buttons[(target+buttons.length)%buttons.length];
        next?.focus();
      });
    });
  }

  private renderActiveTab(containerEl:HTMLElement,token:number):void {
    switch(this.activeTab){
      case 'providers':
        this.renderSectionHeading(containerEl,'Provider Settings for Quran & Hadith','Choose Quran, Hadith, and Tafsir sources, translations, and link destinations.','cloud');
        this.renderProviderSettings(containerEl,token);
        break;
      case 'formatting':
        this.renderSectionHeading(containerEl,'Auto-Formatting Settings','Control exactly how fetched Quran and Hadith content is displayed and inserted, including links, numbering, callouts, and punctuation handling.','sliders-horizontal');
        this.renderFormattingSection(containerEl);
        break;
      case 'text':
        this.renderSectionHeading(containerEl,'Text Conversion Settings','Optionally standardize common Islamic text variants after fetching, including salutations, Sahaba honorifics, transliteration, and your custom replacement rules.','languages');
        this.renderTextConversionSection(containerEl);
        break;
      case 'general':
        this.renderSectionHeading(containerEl,'General Settings','Cache, fetch limits, offline databases, provider health, and command visibility.','settings');
        this.renderGeneralSettings(containerEl);
        break;
    }
  }

  private switchSettingsTab(tab:SettingsTabId):void {
    if(tab===this.activeTab) return;
    this.activeTab=tab;
    this.pendingScrollPosition=undefined;
    this.renderAll();
    const host=this.getSettingsScrollHost();
    const resetScroll=()=>{
      host.scrollTop=0;
      host.scrollLeft=0;
    };
    window.requestAnimationFrame(()=>{
      resetScroll();
      window.requestAnimationFrame(resetScroll);
    });
  }

  private renderSectionHeading(containerEl:HTMLElement,text:string,description:string,icon:IconName):void {
    const heading=containerEl.createDiv({cls:'qhf-settings-section-heading'});
    const setting=new Setting(heading).setName(text).setHeading();
    setSettingNameIcon(setting,icon);
    if(description) heading.createDiv({text:description,cls:'qhf-settings-section-description'});
  }

  private renderProviderSettings(containerEl:HTMLElement,token:number):void {
    new Setting(containerEl)
      .setName('Quran content provider')
      .setDesc("Choose the online project used to retrieve Quran Arabic text and translations. The provider project URL is shown for reference. URL: " + (this.plugin.getQuranProviderSummaries().find(p=>p.id===this.plugin.pluginSettings.quranProvider)?.url ?? 'Unknown'))
      .addDropdown(d=>{
        const select=d.selectEl;
        d.addOptions(QURAN_PROVIDERS)
          .setValue(this.plugin.pluginSettings.quranProvider)
          .onChange(async v=>{
            await this.plugin.setQuranProvider(v);
            this.refreshAfterSettingsChange();
          });
        void this.plugin.fullyDownloadedQuranProviders().then(ids=>{
          if(!select.isConnected || token!==this.displayToken) return;
          for(const option of Array.from(select.options)){
            const base=QURAN_PROVIDERS[option.value as keyof typeof QURAN_PROVIDERS];
            if(base) option.textContent=ids.has(option.value)?`${base} ⬇️`:base;
          }
        }).catch(()=>undefined);
      });
    void this.renderQuranTranslationSelectors(containerEl,this.plugin.pluginSettings.quranProvider,token);

    new Setting(containerEl)
      .setName('Quran link website')
      .setDesc('Choose the website used in the generated Quran link. In custom templates, $surah inserts the Surah number, $ayah inserts the first Ayah, and $ayahlast inserts the last Ayah of a range.')
      .addDropdown(d=>d
        .addOptions({...QURAN_WEBSITES,custom:'Custom'})
        .setValue(this.plugin.pluginSettings.quranWebsite)
        .onChange(async v=>{
          this.plugin.pluginSettings.quranWebsite=v as Settings['quranWebsite'];
          await this.plugin.saveSettings();
          this.refreshAfterSettingsChange();
        }));

    if(this.plugin.pluginSettings.quranWebsite==='custom'){
      new Setting(containerEl)
        .setName('Custom Quran link template')
        .setDesc('Use $surah, $ayah, and $ayahlast in the URL template. The template must contain $surah.')
        .addTextArea(t=>{
          t.setValue(this.plugin.pluginSettings.customQuranUrl);
          t.inputEl.rows=4;
          t.inputEl.addClass('qhf-url-template');
          // Surface the same invalid state as the command palette: unknown placeholders or a
          // missing $surah. Only a valid template is written to settings and saved.
          const markInvalid=(v:string):boolean=>{
            const unknown=validateTemplate(v);
            const problem=unknown.length
              ? `Unknown URL placeholder(s): ${unknown.join(', ')}`
              : v.includes('$surah') ? '' : 'URL template must contain $surah.';
            t.inputEl.toggleClass('qhf-invalid',Boolean(problem));
            t.inputEl.setAttribute('aria-invalid',String(Boolean(problem)));
            t.inputEl.setAttribute('title',problem);
            return Boolean(problem);
          };
          markInvalid(this.plugin.pluginSettings.customQuranUrl);
          t.onChange(async v=>{
            if(markInvalid(v)) return;
            this.plugin.pluginSettings.customQuranUrl=v;
            await this.plugin.saveSettings();
          });
        });
    }

    containerEl.createEl('hr');

    const tafsirProviders=this.plugin.getTafsirProviderSummaries();
    new Setting(containerEl)
      .setName('Tafsir provider')
      .setDesc('Choose the source used for Tafsir explanations.')
      .addDropdown(d=>{
        for(const provider of tafsirProviders) d.addOption(provider.id,provider.name);
        d.setValue(this.plugin.pluginSettings.tafsirProvider).onChange(async value=>{
          this.plugin.pluginSettings.tafsirProvider=value;
          try{
            const tafsirs=await this.plugin.listTafsirs(value);
            const preferred=preferredTafsirDefinition(tafsirs);
            this.plugin.pluginSettings.tafsirId=preferred?.id ?? '';
            this.plugin.pluginSettings.tafsirLanguage=preferred?.language ?? 'en';
          }catch{
            this.plugin.pluginSettings.tafsirId='';
            this.plugin.pluginSettings.tafsirLanguage='en';
          }
          await this.plugin.saveSettings();
          this.refreshAfterSettingsChange();
        });
      });
    void this.renderTafsirSelectors(containerEl,this.plugin.pluginSettings.tafsirProvider,token);

    containerEl.createEl('hr');

    new Setting(containerEl)
      .setName('Hadith content provider')
      .setDesc('Choose the source used to retrieve Hadith text, translations, and grading where supported. The provider project URL is shown for reference. URL: ' + (this.plugin.getHadithProviderSummaries().find(p=>p.id===this.plugin.pluginSettings.hadithProvider)?.url ?? 'Unknown'))
      .addDropdown(d=>d
        .addOptions(HADITH_PROVIDERS)
        .setValue(this.plugin.pluginSettings.hadithProvider)
        .onChange(async v=>{
          await this.plugin.setHadithProvider(v);
          this.refreshAfterSettingsChange();
        }));
    void this.renderHadithTranslationSelector(containerEl,this.plugin.pluginSettings.hadithProvider,token);
    new Setting(containerEl)
      .setName('Hadith link website')
      .setDesc('Keep the original source URL, or use Sunnah.com / Hadith Hub for hadith-api and Hadith JSON. Verify that generated destination links open the intended Hadith. Hadith Unlocked keeps its native links.')
      .addDropdown(dropdown=>dropdown.addOptions({provider:'Original provider URL',sunnah:'Sunnah.com',hadithhub:'Hadith Hub'})
        .setValue(this.plugin.pluginSettings.hadithLinkDestination)
        .onChange(async value=>{ this.plugin.pluginSettings.hadithLinkDestination=value as Settings['hadithLinkDestination']; await this.plugin.saveSettings(); }));
  }

  private renderGeneralSettings(containerEl:HTMLElement):void {
    new Setting(containerEl)
      .setName('Offline databases')
      .setDesc('Download databases for offline-only use. The manager opens instantly with installed databases and the saved catalog; use Refresh Catalog there to fetch the newest list.')
      .addButton(b=>{
        b.setButtonText('Manage');
        setButtonIcon(b.buttonEl,'database');
        b.onClick(async()=>{
        b.setDisabled(true);
        try {
          await this.plugin.openOfflineDatabaseManager();
        } catch(error) { new Notice(error instanceof Error ? error.message : 'Could not load offline databases.'); }
        finally { b.setDisabled(false); }
        });
      });

    new Setting(containerEl)
      .setName('Command palette commands')
      .setDesc('Choose which plugin commands appear in Obsidian’s command palette.')
      .addButton(b=>{
        b.setButtonText('Configure');
        setButtonIcon(b.buttonEl,'command');
        b.onClick(()=>{
        const items=COMMAND_DEFINITIONS.map(command=>({id:command.id,name:command.name,enabled:this.plugin.pluginSettings.commandVisibility[command.id] !== false}));
        new CommandVisibilityModal(this.app,items,async enabled=>{
          this.plugin.pluginSettings.commandVisibility={...this.plugin.pluginSettings.commandVisibility,...enabled};
          await this.plugin.saveSettings();
        }).open();
        });
      });

    new Setting(containerEl)
      .setName('Check provider health')
      .setDesc('Check all configured providers concurrently and list any failures with their HTTP or error code.')
      .addButton(b=>{
        b.setButtonText('Check now');
        setButtonIcon(b.buttonEl,'activity');
        b.onClick(async()=>{
        b.setDisabled(true);
        new Notice('Checking provider health…');
        try{
          const results=await this.healthChecks();
          new Notice(formatHealthReport(results), 15000);
        } finally { b.setDisabled(false); }
        });
      });

    new Setting(containerEl)
      .setName('Smart Download Databases')
      .setDesc('Automatically download and install the book when a fetch would otherwise download the whole book. Uses the published data release.')
      .addToggle(t=>t
        .setValue(this.plugin.pluginSettings.smartDownloadDatabases !== false)
        .onChange(async value=>{
          this.plugin.pluginSettings.smartDownloadDatabases=value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Prompt to download missing Hadith books')
      .setDesc('When a Hadith fetch cannot reach its provider, offer to download the book for offline use. Re-enable prompts here if they were disabled.')
      .addToggle(t=>t
        .setValue(this.plugin.pluginSettings.promptHadithBookDownload !== false)
        .onChange(async value=>{
          this.plugin.pluginSettings.promptHadithBookDownload=value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('Cache fetched content')
      .setDesc('Reuse previously fetched content before making a network request.')
      .addToggle(t=>t.setValue(this.plugin.pluginSettings.cacheEnabled).onChange(async v=>{
        this.plugin.pluginSettings.cacheEnabled=v;
        await this.plugin.saveSettings();
        if(!v) this.plugin.clearOfflineMemoryCache();
      }));

    new Setting(containerEl)
      .setName('Unload unused books after (minutes)')
      .setDesc('Automatically unload downloaded books that have not been used for this long, to free memory. Decimals allowed (0.5 = 30 seconds). 0 disables auto-unload.')
      .addText(t=>{
        t.setValue(String(this.plugin.pluginSettings.idleUnloadMinutes));
        t.inputEl.type='number';
        t.inputEl.min='0';
        t.inputEl.step='0.1';
        t.inputEl.max=String(MAX_IDLE_UNLOAD_MINUTES);
        t.onChange(async value=>{
          const number=Number(value);
          const valid=Number.isFinite(number)&&number>=0&&number<=MAX_IDLE_UNLOAD_MINUTES;
          t.inputEl.toggleClass('qhf-invalid',!valid);
          if(valid){
            this.plugin.pluginSettings.idleUnloadMinutes=number;
            await this.plugin.saveSettings();
          }
        });
      });

    new Setting(containerEl)
      .setName('Keyboard access keys')
      .setDesc('Hold Alt (Option on macOS) to underline shortcut letters on buttons and fields, then press the letter to activate the control. This also controls access keys in the All-in-one view.')
      .addToggle(t=>t.setValue(this.plugin.pluginSettings.accessKeysEnabled).onChange(async v=>{
        this.plugin.pluginSettings.accessKeysEnabled=v;
        await this.plugin.saveSettings();
      }));

    this.renderFetchLimitSetting(containerEl,'Maximum Quran ayahs per fetch','Maximum ayahs requested by one online Fetch Quran operation. Cached and installed offline results are not limited.', 'quranFetchLimit');
    this.renderFetchLimitSetting(containerEl,'Maximum Hadith per fetch','Maximum Hadith requested by one online Fetch Hadith operation. Installed and cached results can go past this setting, up to the 500 per-fetch maximum.', 'hadithFetchLimit');
    this.renderFetchLimitSetting(containerEl,'Maximum Tafsir ayahs per fetch','Maximum ayahs requested for one online Tafsir fetch. Cached and installed Tafsir results are not limited.', 'tafsirFetchLimit');

    new Setting(containerEl)
      .setName('Debug mode')
      .setDesc('Append a nested Bug callout with the provider, resource URL, and offline database path used by each fetch. Disabled by default.')
      .addToggle(t=>t.setValue(this.plugin.pluginSettings.debugMode).onChange(async v=>{
        this.plugin.pluginSettings.debugMode=v;
        setDebugLoggingEnabled(v);
        await this.plugin.saveSettings();
      }));
  }

  private renderFetchLimitSetting(containerEl:HTMLElement,name:string,description:string,key:'quranFetchLimit'|'hadithFetchLimit'|'tafsirFetchLimit'):void {
    new Setting(containerEl)
      .setName(name)
      .setDesc(description)
      .addText(t=>{
        t.setValue(String(this.plugin.pluginSettings[key]));
        t.inputEl.type='number';
        t.inputEl.min='1';
        // Keep the UI cap identical to the migration clamp in settings/model.ts.
        t.inputEl.max=String(MAX_FETCH_LIMIT);
        t.inputEl.step='1';
        t.onChange(async value=>{
          const number=Number(value);
          const valid=Number.isInteger(number) && number>=1 && number<=MAX_FETCH_LIMIT;
          t.inputEl.toggleClass('qhf-invalid',!valid);
          if(valid){
            this.plugin.pluginSettings[key]=number;
            await this.plugin.saveSettings();
          }
        });
      });
  }

  /**
   * Load translation metadata asynchronously, but render it only if this display
   * instance is still current. Without the token check, a slower provider response
   * could overwrite controls after the user has already selected another provider.
   */
  private async renderQuranTranslationSelectors(containerEl:HTMLElement,providerId:string,token:number):Promise<void>{
    const languageSetting=new Setting(containerEl).setName('Quran translation language');
    const translationSetting=new Setting(containerEl).setName('Quran translation').setDesc('Choose the specific translation inserted alongside Arabic Quran text. Available translations depend on the selected provider and language. Recommended: Hilali-Khan for English.');
    let languageSelect!:HTMLSelectElement;
    let translationSelect!:HTMLSelectElement;
    languageSetting.addDropdown(d=>{languageSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    translationSetting.addDropdown(d=>{translationSelect=d.selectEl;d.addOption('','Loading…').setValue('');});

    try{
      const translations=await this.getTranslations('quran',providerId);
      if(token!==this.displayToken)return;
      const languages=new Map<string,string>();
      for(const translation of translations){
        const code=sanitizeLanguageCode(translation.language);
        if(code && !languages.has(code)) languages.set(code,translation.language);
      }
      const groups=[...languages.entries()]
        .sort((a,b)=>languageName(a[0]).localeCompare(languageName(b[0])));
      if(!groups.length){
        languageSelect.replaceChildren(new Option('Unavailable',''));
        translationSelect.replaceChildren(new Option('Unavailable',''));
        return;
      }
      const storedLang=sanitizeLanguageCode(this.plugin.pluginSettings.quranLanguage) ?? '';
      const storedTranslation=this.plugin.pluginSettings.quranTranslation;
      const selectedTranslation=translations.find(t=>t.id===storedTranslation);
      const selectedLanguage=selectedTranslation ? sanitizeLanguageCode(selectedTranslation.language) : undefined;
      const initial=groups.some(([code])=>code===storedLang) ? storedLang
        : selectedLanguage && groups.some(([code])=>code===selectedLanguage) ? selectedLanguage
        : 'en';

      languageSelect.replaceChildren(...groups.map(([code])=>new Option(languageName(code),code)));
      languageSelect.value=groups.some(([code])=>code===initial) ? initial : (groups[0]?.[0] ?? '');

      const renderTranslations=(lang:string,preferred:string):void=>{
        let matches=translations.filter(t=>sanitizeLanguageCode(t.language)===lang.toLowerCase());
        if(lang.toLowerCase()==='ur') matches=[...matches].sort((a,b)=>{
          const aJun=/junag[aei]r|جوناگڑھی/iu.test(`${a.id} ${a.name} ${a.author ?? ''}`);
          const bJun=/junag[aei]r|جوناگڑھی/iu.test(`${b.id} ${b.name} ${b.author ?? ''}`);
          if(aJun!==bJun)return aJun ? -1 : 1;
          return (a.author ?? a.name).localeCompare(b.author ?? b.name);
        });
        translationSelect.replaceChildren(...matches.map(t=>{
          const languageLabel=languageName(t.language);
          const author=t.author?.trim();
          const name=t.name?.trim();
          const label=author&&author.toLocaleLowerCase('en-US')!==languageLabel.toLocaleLowerCase('en-US')
            ? author
            : name&&name.toLocaleLowerCase('en-US')!==languageLabel.toLocaleLowerCase('en-US')
              ? name
              : t.id;
          return new Option(formatScholarName(label),t.id);
        }));
        const chosen=matches.find(t=>t.id===preferred)
          ?? (lang.toLowerCase()==='ur' ? matches.find(t=>/junag[aei]r|جوناگڑھی/iu.test(`${t.id} ${t.name} ${t.author ?? ''}`)) : undefined)
          ?? (lang.toLowerCase()==='en' ? matches.find(t=>t.id==='hilali-khan' || t.id==='en.hilali') : undefined)
          ?? matches[0];
        if(!chosen)return;
        translationSelect.value=chosen.id;
        this.plugin.pluginSettings.quranLanguage=chosen.language;
        this.plugin.pluginSettings.quranTranslation=chosen.id;
      };

      renderTranslations(languageSelect.value,storedTranslation);
      languageSelect.onchange=async()=>{
        renderTranslations(languageSelect.value,'');
        await this.plugin.saveSettings();
      };
      translationSelect.onchange=async()=>{
        const chosen=translations.find(t=>t.id===translationSelect.value);
        if(!chosen)return;
        this.plugin.pluginSettings.quranLanguage=chosen.language;
        this.plugin.pluginSettings.quranTranslation=chosen.id;
        await this.plugin.saveSettings();
      };
    } catch {
      if(token!==this.displayToken)return;
      languageSelect.replaceChildren(new Option('Unavailable',''));
      translationSelect.replaceChildren(new Option('Unavailable',''));
    }
  }

  private async renderTafsirSelectors(containerEl:HTMLElement,providerId:string,token:number):Promise<void>{
    const tafsirSetting=new Setting(containerEl).setName('Tafsir').setDesc('Choose a Tafsir work. Languages available for the selected work are shown in the next setting.');
    const languageSetting=new Setting(containerEl).setName('Tafsir language');
    let tafsirSelect!:HTMLSelectElement;
    let languageSelect!:HTMLSelectElement;
    tafsirSetting.addDropdown(d=>{tafsirSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    languageSetting.addDropdown(d=>{languageSelect=d.selectEl;d.addOption('','Loading…').setValue('');});
    try{
      const tafsirs=(await this.plugin.listTafsirs(providerId))
        .filter(item=>sanitizeLanguageCode(item.language));
      if(token!==this.displayToken)return;
      const groups=groupTafsirDefinitions(tafsirs);
      tafsirSelect.replaceChildren(...groups.map(group=>new Option(group.name,group.id)));
      const preferred=preferredTafsirDefinition(tafsirs);
      const stored=tafsirs.find(item=>item.id===this.plugin.pluginSettings.tafsirId);
      const initialGroup=groups.find(group=>group.id===stored?.groupId)
        ?? groups.find(group=>group.definitions.some(item=>item.id===this.plugin.pluginSettings.tafsirId))
        ?? groups.find(group=>group.id===preferred?.groupId)
        ?? groups.find(group=>group.definitions.some(item=>item.language.toLowerCase()==='en'))
        ?? groups[0];
      if(!initialGroup){languageSelect.replaceChildren(new Option('Unavailable',''));return;}
      tafsirSelect.value=initialGroup.id;
      const renderLanguages=(group:TafsirDefinition[]|undefined,preferredId:string,preferredLanguage:string):void=>{
        const definitions=group ?? [];
        languageSelect.replaceChildren(...definitions.map(item=>new Option(languageName(item.language),item.id)));
        const chosen=definitions.find(item=>item.id===preferredId)
          ?? definitions.find(item=>item.language.toLowerCase()===preferredLanguage.toLowerCase())
          ?? definitions.find(item=>item.language.toLowerCase()==='en')
          ?? definitions[0];
        if(!chosen)return;
        languageSelect.value=chosen.id;
        this.plugin.pluginSettings.tafsirId=chosen.id;
        this.plugin.pluginSettings.tafsirLanguage=chosen.language;
      };
      renderLanguages(initialGroup.definitions,stored?.id ?? '',stored?.language ?? this.plugin.pluginSettings.tafsirLanguage);
      tafsirSelect.onchange=async()=>{
        const group=groups.find(item=>item.id===tafsirSelect.value);
        renderLanguages(group?.definitions,'',this.plugin.pluginSettings.tafsirLanguage);
        await this.plugin.saveSettings();
      };
      languageSelect.onchange=async()=>{
        const chosen=groups.flatMap(item=>item.definitions).find(item=>item.id===languageSelect.value);
        if(!chosen)return;
        this.plugin.pluginSettings.tafsirId=chosen.id;
        this.plugin.pluginSettings.tafsirLanguage=chosen.language;
        await this.plugin.saveSettings();
      };
    }catch{
      if(token!==this.displayToken)return;
      tafsirSelect.replaceChildren(new Option('Unavailable',''));
      languageSelect.replaceChildren(new Option('Unavailable',''));
    }
  }

  private async renderHadithTranslationSelector(containerEl:HTMLElement,providerId:string,token:number):Promise<void>{
    const setting=new Setting(containerEl).setName('Hadith translation');
    let select!:HTMLSelectElement;
    setting.addDropdown(d=>{select=d.selectEl;d.addOption('','Loading…').setValue('');});
    try{
      const translations=await this.getTranslations('hadith',providerId);
      if(token!==this.displayToken)return;
      const currentId=this.plugin.pluginSettings.hadithTranslation;
      const currentLang=this.plugin.pluginSettings.hadithLanguage.toLowerCase();
      const english=translations.find(t=>t.language.toLowerCase()==='en');
      const chosen=translations.find(t=>t.id===currentId && t.language.toLowerCase()===currentLang)
        ?? translations.find(t=>t.id===currentId)
        ?? english
        ?? translations[0];
      if(!chosen)return;

      const optionLabel=(t:TranslationDefinition)=>{
        const lang=languageName(t.language);
        return t.name===lang ? lang : `${lang} — ${t.name}`;
      };
      const options=translations.map(t=>({value:`${t.language.toLowerCase()}\u0000${t.id}`,label:optionLabel(t)}));
      select.replaceChildren(...options.map(o=>new Option(o.label,o.value)));
      select.value=`${chosen.language.toLowerCase()}\u0000${chosen.id}`;
      this.plugin.pluginSettings.hadithLanguage=chosen.language;
      this.plugin.pluginSettings.hadithTranslation=chosen.id;

      select.onchange=async()=>{
        const [language,id]=select.value.split('\u0000');
        const item=translations.find(t=>t.id===id && t.language.toLowerCase()===language);
        if(!item)return;
        this.plugin.pluginSettings.hadithLanguage=item.language;
        this.plugin.pluginSettings.hadithTranslation=item.id;
        await this.plugin.saveSettings();
      };
    } catch {
      if(token!==this.displayToken)return;
      select.replaceChildren(new Option('Unavailable',''));
    }
  }

  private async getTranslations(kind:'quran'|'hadith',providerId:string):Promise<TranslationDefinition[]>{
    const key=`${kind}:${providerId}`;
    const cached=this.translationCache.get(key);
    if(cached)return cached.map(x=>({...x}));
    const translations=await (kind==='quran'
      ? this.plugin.listQuranTranslations(providerId)
      : this.plugin.listHadithTranslations(providerId));
    this.translationCache.set(key,translations.map(x=>({...x})));
    return translations.map(x=>({...x}));
  }

  private renderFormattingSection(containerEl:HTMLElement):void {
    new Setting(containerEl)
      .setName('Use traditional Hadith terminology')
      .setDesc('Display Sahih and Hasan instead of Sound and Good. Enabled by default.')
      .addToggle(t=>t.setValue(this.plugin.pluginSettings.formatting.traditionalHadithTerms).onChange(async v=>{
        this.plugin.pluginSettings.formatting.traditionalHadithTerms=v;
        await this.plugin.saveSettings();
      }));
    new Setting(containerEl).setName('Use Arabic-Indic ayah numbers').setDesc('Show Quran ayah numbers with Arabic-Indic digits (١، ٢، ٣) instead of Western digits (1, 2, 3) in inserted output.')
      .addToggle(t=>t.setValue(this.plugin.pluginSettings.formatting.arabicAyahNumbers).onChange(async v=>{
        this.plugin.pluginSettings.formatting.arabicAyahNumbers=v;
        await this.plugin.saveSettings();
      }));

    this.renderBracketSetting(containerEl,'Ayah number brackets',this.currentAyahBracketStyle(),'ayahNumberStyle','Choose the opening and closing characters placed around visible ayah numbers in inserted output.',{
      angle:['⟪','⟫'],square:['[',']'],round:['(',')'],curly:['{','}'],heavyAngle:['❰','❱'],ceiling:['⌈','⌉'],floor:['⌊','⌋'],heavyAngleAlt:['❮','❯'],lenticular:['〖','〗'],
    },'ayahNumberOpen','ayahNumberClose','ayahNumberStyle');

    this.renderBracketSetting(containerEl,'Quran Ayah brackets',this.currentQuranAyahStyle(),'quranAyahStyle','Choose the opening and closing characters placed around Quran ayah references when reference formatting is enabled.',{
      curly:['{','}'],square:['[',']'],round:['(',')'],angle:['⟪','⟫'],heavyAngle:['❰','❱'],ceiling:['⌈','⌉'],floor:['⌊','⌋'],heavyAngleAlt:['❮','❯'],lenticular:['〖','〗'],
    },'quranAyahOpen','quranAyahClose','quranAyahStyle');

    new Setting(containerEl)
      .setName('Handle code-like apostrophes')
      .setDesc('Choose how backticks in inserted Quran and Hadith text are handled, so transliteration marks do not look like Markdown code syntax.')
      .addDropdown(d=>d
        .addOptions({
          replace:'Replace ` with ʿ',
          remove:'Remove `',
          none:'Do not modify',
        })
        .setValue(this.plugin.pluginSettings.formatting.codeSyntaxMode)
        .onChange(async v=>{
          this.plugin.pluginSettings.formatting.codeSyntaxMode=v as Settings['formatting']['codeSyntaxMode'];
          await this.plugin.saveSettings();
        }));

    this.renderCalloutSetting(containerEl,'Callout style','Choose the Obsidian callout used to wrap fetched Quran or Hadith content. Select None for plain Markdown without a callout.','callout','customCalloutType');
    this.renderCalloutSetting(containerEl,'Footnotes callout style','Choose the callout used for the Footnotes block.','footnoteCallout','footnoteCustomCalloutType');
    this.renderCalloutSetting(containerEl,'Tafsir callout style','Choose the callout used for Tafsir explanations.','tafsirCallout','tafsirCustomCalloutType');
  }

  private renderCalloutSetting(
    containerEl:HTMLElement,
    name:string,
    description:string,
    styleKey:'callout'|'footnoteCallout'|'tafsirCallout',
    customKey:'customCalloutType'|'footnoteCustomCalloutType'|'tafsirCustomCalloutType',
  ):void {
    new Setting(containerEl).setName(name).setDesc(description).addDropdown(d=>d.addOptions({
      none:'None',quote:'Quote',note:'Note',abstract:'Abstract',info:'Info',todo:'Todo',tip:'Tip',success:'Success',question:'Question',warning:'Warning',failure:'Failure',danger:'Danger',bug:'Bug',example:'Example',cite:'Cite',custom:'Custom'
    }).setValue(this.plugin.pluginSettings.formatting[styleKey]).onChange(async v=>{
      this.plugin.pluginSettings.formatting[styleKey]=v as Settings['formatting'][typeof styleKey];
      await this.plugin.saveSettings();
      this.refreshAfterSettingsChange();
    }));
    if(this.plugin.pluginSettings.formatting[styleKey]==='custom'){
      new Setting(containerEl).setName(`Custom ${name.toLocaleLowerCase('en-US')} type`).setDesc('Enter the Obsidian callout type without the [!] marker; for example, my-callout.').addText(t=>t.setValue(this.plugin.pluginSettings.formatting[customKey]).onChange(async v=>{
        this.plugin.pluginSettings.formatting[customKey]=v.trim();
        await this.plugin.saveSettings();
      }));
    }
  }

  private renderBracketSetting(
    containerEl:HTMLElement,
    name:string,
    current:string,
    _styleKey:string,
    description:string,
    presets:{[key:string]:[string,string]},
    openKey:'ayahNumberOpen'|'quranAyahOpen',
    closeKey:'ayahNumberClose'|'quranAyahClose',
    styleKey:'ayahNumberStyle'|'quranAyahStyle',
  ):void{
    new Setting(containerEl).setName(name).setDesc(description).addDropdown(d=>d
      .addOptions({...Object.fromEntries(Object.entries(presets).map(([k,[open,close]])=>[k,`${open}${close}`])),custom:'Custom'})
      .setValue(current)
      .onChange(async v=>{
        (this.plugin.pluginSettings.formatting as unknown as Record<string,unknown>)[styleKey]=v;
        if(v!=='custom'){
          const [open,close]=presets[v]!;
          (this.plugin.pluginSettings.formatting as unknown as Record<string,unknown>)[openKey]=open;
          (this.plugin.pluginSettings.formatting as unknown as Record<string,unknown>)[closeKey]=close;
        }
        await this.plugin.saveSettings();
        this.refreshAfterSettingsChange();
      }));

    if(current==='custom'){
      new Setting(containerEl).setName(`${name} opening`).setDesc('Character placed before the formatted value.').addText(t=>t.setValue(this.plugin.pluginSettings.formatting[openKey]).onChange(async v=>{
        this.plugin.pluginSettings.formatting[openKey]=v;
        await this.plugin.saveSettings();
      }));
      new Setting(containerEl).setName(`${name} closing`).setDesc('Character placed after the formatted value.').addText(t=>t.setValue(this.plugin.pluginSettings.formatting[closeKey]).onChange(async v=>{
        this.plugin.pluginSettings.formatting[closeKey]=v;
        await this.plugin.saveSettings();
      }));
    }
  }

  private getSettingsScrollHost():HTMLElement {
    const verticalTabContent=this.containerEl.closest<HTMLElement>('.vertical-tab-content');
    if(verticalTabContent) return verticalTabContent;

    const candidates=this.getSettingsScrollElements();
    const scrollable=candidates.find(el=>el.scrollHeight>el.clientHeight || el.scrollWidth>el.clientWidth);
    return scrollable ?? this.containerEl;
  }

  private getSettingsScrollElements():HTMLElement[] {
    const elements:HTMLElement[]=[];
    const seen=new Set<HTMLElement>();
    let el:HTMLElement|null=this.containerEl;
    while(el){
      if(!seen.has(el)){
        seen.add(el);
        elements.push(el);
      }
      el=el.parentElement;
    }
    if(document.scrollingElement instanceof HTMLElement && !seen.has(document.scrollingElement)){
      elements.push(document.scrollingElement);
    }
    return elements;
  }

  private captureSettingsScroll():Array<{element:HTMLElement;top:number;left:number}> {
    const host=this.getSettingsScrollHost();
    const candidates=this.getSettingsScrollElements();
    const elements=[host,...candidates.filter(el=>el!==host)];
    return elements
      .filter(el=>el.scrollTop>0 || el.scrollLeft>0 || el===host)
      .map(element=>({element,top:element.scrollTop,left:element.scrollLeft}));
  }

  private restoreSettingsScroll(positions:Array<{element:HTMLElement;top:number;left:number}>):void {
    for(const position of positions){
      position.element.scrollTop=position.top;
      position.element.scrollLeft=position.left;
    }
  }

  /**
   * Preserve every relevant settings scroll container during a setting save. Obsidian uses
   * `.vertical-tab-content` on desktop, while some layouts (including mobile) can scroll a
   * higher-level container. Capture the full ancestor chain instead of assuming one host.
   */
  private preserveSettingsScroll<T>(action:()=>T|Promise<T>):Promise<T> {
    const positions=this.captureSettingsScroll();
    const active=document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const restore=()=>{
      this.restoreSettingsScroll(positions);
      if(active?.isConnected){
        try { active.focus({preventScroll:true}); } catch { active.focus(); }
      }
    };
    this.pendingScrollPosition=positions[0] ? {top:positions[0].top,left:positions[0].left} : undefined;
    // Do not call display() here. The settings DOM should not be rebuilt merely because
    // this toggle changed; only restore the scroll/focus if Obsidian itself causes a relayout.
    restore();
    return Promise.resolve(action()).finally(()=>{
      restore();
      window.requestAnimationFrame(()=>{
        restore();
        window.requestAnimationFrame(()=>{
          restore();
          window.setTimeout(restore,50);
          window.setTimeout(restore,200);
          window.setTimeout(restore,500);
        });
      });
    });
  }

  /**
   * Rebuild only the conversion-rule portion of the settings while preserving the
   * current settings scroll position. Callers use this after adding, editing, or
   * deleting a custom conversion rule.
   */
  // Rule-list changes require a redraw because rows are created/removed. The master
  // Text Conversions toggle is different: it updates existing DOM state in place and
  // must not call this redraw path, otherwise Obsidian can reset the settings scroll.
  private refreshAfterSettingsChange():void {
    const positions=this.captureSettingsScroll();
    const first=positions[0];
    this.pendingScrollPosition=first ? {top:first.top,left:first.left} : undefined;
    this.renderAll();
  }

  private refreshAfterRuleChange():void {
    this.refreshAfterSettingsChange();
  }

  private renderTextConversionSection(containerEl:HTMLElement):void {
    const conversionsEnabled=this.plugin.pluginSettings.textConversionsEnabled === true;
    let controls!:HTMLDivElement;

    new Setting(containerEl)
      .setName('Toggle Text Conversions')
      .setDesc('Enable or disable every automatic text conversion applied after fetching. Rule settings remain editable while this master switch is off, but their conversions are not applied.')
      .addToggle(t=>t.setValue(conversionsEnabled).onChange(async v=>{
        const enabled=v === true;
        await this.preserveSettingsScroll(async()=>{
          // IMPORTANT: this is intentionally NOT inverted. ON means enabled; OFF means disabled.
          // Keep this mapping identical to Settings.textConversionsEnabled and createNormalizers().
          this.plugin.pluginSettings.textConversionsEnabled=enabled;
          controls.toggleClass('qhf-text-conversions-disabled',!enabled);
          controls.setAttribute('aria-disabled',String(!enabled));
          await this.plugin.saveSettings();
        });
      }));

    controls=containerEl.createDiv({cls:`qhf-text-conversion-controls${conversionsEnabled ? '' : ' qhf-text-conversions-disabled'}`,attr:{'aria-disabled':String(!conversionsEnabled)}});

    const blessingSetting=new Setting(controls)
      .setName('Normalize salutations to ﷺ');
    setDescriptionWithLink(
      blessingSetting,
      'Convert common salutation variants to ﷺ. Examples: SAW, S.A.W., S.A.W.S., and P.B.U.H. Becomes ﷺ. See more ',
      'here',
      'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/blob/main/salutation-conversions.md',
      '.',
    );
    blessingSetting.addToggle(t=>t.setValue(this.plugin.pluginSettings.blessingNormalization).onChange(async v=>{
      this.plugin.pluginSettings.blessingNormalization=v;
      await this.plugin.saveSettings();
    }));
    blessingSetting.settingEl.addClass('qhf-setting-ltr');

    const raSetting=new Setting(controls)
      .setName('Convert Variants of RA used for the Sahaba to رَضِيَ اللهُ عَنْهُ');
    setDescriptionWithLink(
      raSetting,
      'Convert English and abbreviated variants of the Sahaba honorific to Arabic. Examples: RA, R.A., R.A. → رَضِيَ ٱللَّٰهُ عَنْهُ; (May Allah be pleased with Him) → (رضي اللّه عنه). See more ',
      'here',
      'https://github.com/AfzGit/Obsidian-Quran-Hadith-Fetcher/blob/main/ra-conversions.md',
      '.',
    );
    raSetting.addToggle(t=>t.setValue(this.plugin.pluginSettings.raNormalization).onChange(async v=>{
      this.plugin.pluginSettings.raNormalization=v;
      await this.plugin.saveSettings();
    }));

    new Setting(controls).setName('Use standard English transliteration').setDesc('Replace selected transliteration marks with simpler English spellings in fetched text, including Hadith gradings. Example: Ayât → Ayat.')
      .addToggle(t=>t.setValue(this.plugin.pluginSettings.romanEnglish).onChange(async v=>{
        this.plugin.pluginSettings.romanEnglish=v;
        await this.plugin.saveSettings();
      }));

    new Setting(controls)
      .setName('Custom conversion backup')
      .setDesc('Export your custom conversions as JSON, or import a previously exported JSON file.')
      .addButton(b=>{ b.setButtonText('Export JSON'); setButtonIcon(b.buttonEl,'download'); b.onClick(()=>this.exportCustomConversions()); })
      .addButton(b=>{ b.setButtonText('Import JSON'); setButtonIcon(b.buttonEl,'upload'); b.onClick(()=>this.importCustomConversions()); });

    new Setting(controls)
      .addButton(b=>{ b.setButtonText('Add conversion'); b.setCta(); setButtonIcon(b.buttonEl,'plus'); b.onClick(()=>{
        const rule:ReplacementRule={
          id:`custom-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
          language:'en',title:'Custom conversion',description:'',from:'',to:'',enabled:true,caseSensitive:false,
        };
        // IMPORTANT: A new conversion is only added to settings after Save is pressed.
        // Do not push this draft into `replacementRules` before the modal is saved,
        // otherwise cancelling/escaping leaves an empty conversion behind.
        void new ReplacementRuleModal(
          this.app,
          rule,
          async draft=>{
            this.plugin.pluginSettings.replacementRules.push({...draft});
            await this.plugin.saveSettings();
            this.refreshAfterRuleChange();
          },
          async()=>{ /* A new, unsaved rule is never present in settings. */ },
          ()=>{ /* Cancel/Escape must not mutate or persist a new rule. */ },
          // Read the master toggle at modal-open time so the warning never lags behind settings.
          ()=>this.plugin.pluginSettings.textConversionsEnabled === true,
          true,
        ).open();
      }); });

    const list=controls.createDiv({cls:'qhf-replacement-list'});
    for(const rule of this.plugin.pluginSettings.replacementRules) this.renderReplacementRule(list,rule);
  }

  private exportCustomConversions():void {
    const custom=this.plugin.pluginSettings.replacementRules.filter(rule=>rule.id.startsWith('custom-'));
    if(!custom.length){ new Notice('There are no custom conversions to export.'); return; }
    try {
      const blob=new Blob([serializeCustomReplacementRules(custom)],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const anchor=createEl('a',{href:url,attr:{download:'quran-hadith-fetcher-custom-conversions.json'}});
      activeDocument.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),0);
      new Notice(`Exported ${custom.length} custom conversion${custom.length===1?'':'s'}.`);
    } catch(error) {
      new Notice(error instanceof Error ? error.message : 'Could not export custom conversions.');
    }
  }

  private importCustomConversions():void {
    const input=createEl('input',{type:'file',attr:{accept:'application/json,.json'}});
    input.addEventListener('change',()=>{ void this.applyImportedConversions(input); });
    input.click();
  }

  private async applyImportedConversions(input:HTMLInputElement):Promise<void> {
    const file=input.files?.[0];
    if(!file) return;
    try {
      const imported=parseCustomReplacementRulesJson(await file.text());
      const seen=new Set(this.plugin.pluginSettings.replacementRules.map(rule=>`${rule.from.trim().toLocaleLowerCase('en-US')}\u0000${rule.to.trim().toLocaleLowerCase('en-US')}`));
      const additions:ReplacementRule[]=[];
      for(const rule of imported){
        const key=`${rule.from.toLocaleLowerCase('en-US')}\u0000${rule.to.toLocaleLowerCase('en-US')}`;
        if(seen.has(key)) continue;
        seen.add(key);
        additions.push({...rule,id:`custom-${Date.now()}-${Math.random().toString(36).slice(2,8)}`});
      }
      if(!additions.length){ new Notice('No new custom conversions were imported.'); return; }
      this.plugin.pluginSettings.replacementRules.push(...additions);
      await this.plugin.saveSettings();
      this.refreshAfterRuleChange();
      new Notice(`Imported ${additions.length} custom conversion${additions.length===1?'':'s'}.`);
    } catch(error) {
      new Notice(error instanceof Error ? error.message : 'Could not import custom conversions.');
    }
  }

  private renderReplacementRule(containerEl:HTMLElement,rule:ReplacementRule):void{
    const card=containerEl.createDiv({cls:'qhf-replacement-rule'});
    card.toggleClass('qhf-replacement-disabled',!rule.enabled);
    card.createDiv({text:rule.title || 'Text conversion',cls:'qhf-replacement-title'});
    if(rule.description.trim()) card.createDiv({text:rule.description,cls:'qhf-replacement-description'});
    const row=card.createDiv({cls:'qhf-replacement-summary'});
    row.createSpan({text:rule.from || '—',cls:'qhf-replacement-term'});
    row.createSpan({text:'→',cls:'qhf-replacement-arrow'});
    row.createSpan({text:rule.to || '—',cls:'qhf-replacement-term'});
    const edit=row.createEl('button',{text:'Edit',cls:'qhf-replacement-edit',attr:{
      type:'button',
      'aria-label':'Edit conversion',
      title:'Edit conversion',
    }});
    setButtonIcon(edit,'pencil');
    edit.addEventListener('click',()=>{
      void new ReplacementRuleModal(
      this.app,
      rule,
      async()=>{ await this.plugin.saveSettings(); this.refreshAfterRuleChange(); },
      async()=>{ this.plugin.pluginSettings.replacementRules=this.plugin.pluginSettings.replacementRules.filter(x=>x.id!==rule.id); await this.plugin.saveSettings(); this.refreshAfterRuleChange(); },
      ()=>this.refreshAfterRuleChange(),
      // Read the master toggle at modal-open time so the warning never lags behind settings.
      ()=>this.plugin.pluginSettings.textConversionsEnabled === true,
      ).open();
    });

    const toggle=row.createEl('button',{cls:'qhf-conversion-toggle',attr:{
      type:'button',
      role:'switch',
      'aria-checked':String(rule.enabled),
      'aria-label':rule.enabled ? 'Disable conversion' : 'Enable conversion',
      title:rule.enabled ? 'Disable conversion' : 'Enable conversion',
    }});
    const syncToggle=()=>{
      toggle.setAttribute('aria-checked',String(rule.enabled));
      toggle.setAttribute('aria-label',rule.enabled ? 'Disable conversion' : 'Enable conversion');
      toggle.setAttribute('title',rule.enabled ? 'Disable conversion' : 'Enable conversion');
      toggle.toggleClass('qhf-conversion-toggle-active',rule.enabled);
      toggle.empty();
      const track=toggle.createSpan({cls:'qhf-conversion-toggle-track'});
      track.createSpan({cls:'qhf-conversion-toggle-thumb'});
      card.toggleClass('qhf-replacement-disabled',!rule.enabled);
    };
    toggle.addEventListener('click',()=>{
      rule.enabled=!rule.enabled;
      syncToggle();
      void this.plugin.saveSettings();
    });
    syncToggle();
  }

  private currentQuranAyahStyle(): 'curly'|'square'|'round'|'angle'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom' {
    const stored=this.plugin.pluginSettings.formatting.quranAyahStyle;
    if(stored)return stored;
    const {quranAyahOpen:open,quranAyahClose:close}=this.plugin.pluginSettings.formatting;
    if(open==='{'&&close==='}')return 'curly';
    if(open==='['&&close===']')return 'square';
    if(open==='('&&close===')')return 'round';
    if(open==='⟪'&&close==='⟫')return 'angle';
    if(open==='❰'&&close==='❱')return 'heavyAngle';
    if(open==='⌈'&&close==='⌉')return 'ceiling';
    if(open==='⌊'&&close==='⌋')return 'floor';
    if(open==='❮'&&close==='❯')return 'heavyAngleAlt';
    if(open==='〖'&&close==='〗')return 'lenticular';
    return 'custom';
  }

  private currentAyahBracketStyle(): 'angle'|'square'|'round'|'curly'|'heavyAngle'|'ceiling'|'floor'|'heavyAngleAlt'|'lenticular'|'custom' {
    const stored=this.plugin.pluginSettings.formatting.ayahNumberStyle;
    if(stored)return stored;
    const {ayahNumberOpen:open,ayahNumberClose:close}=this.plugin.pluginSettings.formatting;
    if(open==='⟪'&&close==='⟫')return 'angle';
    if(open==='['&&close===']')return 'square';
    if(open==='('&&close===')')return 'round';
    if(open==='{'&&close==='}')return 'curly';
    return 'custom';
  }
}
