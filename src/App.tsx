import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Film,
  Settings2,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type {
  AppView,
  ConfigSection,
  WorkflowConfig,
  WorkflowPreset,
} from './types/workflow';
import { BUILTIN_PRESETS, DEFAULT_WORKFLOW_CONFIG } from './data/presets';
import { generateRepositoryFiles } from './lib/repoGenerator';
import { downloadRepoZip } from './lib/zipExport';
import { OperationsView } from './components/OperationsView';
import { FrameLabView } from './components/FrameLabView';
import { WorkflowFilesView } from './components/WorkflowFilesView';
import { PresetsView } from './components/PresetsView';

const STORAGE_CONFIG_KEY = 'mediaflow_active_config_v1';
const STORAGE_PRESETS_KEY = 'mediaflow_custom_presets_v1';

const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: 'operations', label: 'Operations' },
  { id: 'frame-lab', label: 'Frame Lab' },
  { id: 'files', label: 'Workflow Files' },
  { id: 'presets', label: 'Presets' },
];

const SIDEBAR_SECTIONS: Array<{
  id: ConfigSection;
  label: string;
  desc: string;
  icon: typeof Settings2;
}> = [
  { id: 'triggers', label: 'Triggers & Repo', desc: 'Dispatch, push, delivery', icon: Settings2 },
  { id: 'conversion', label: 'Media Conversion', desc: 'Video, audio, GIF, WebP', icon: SlidersHorizontal },
  { id: 'frames', label: 'Frame Extraction', desc: 'All, interval, count, scene', icon: Film },
  { id: 'extras', label: 'Extra Features', desc: 'Trim, merge, loudnorm, more', icon: Sparkles },
];

function loadInitialConfig(): WorkflowConfig {
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return DEFAULT_WORKFLOW_CONFIG;
    const parsed = JSON.parse(raw) as Partial<WorkflowConfig>;
    return {
      ...DEFAULT_WORKFLOW_CONFIG,
      ...parsed,
      triggers: { ...DEFAULT_WORKFLOW_CONFIG.triggers, ...parsed.triggers },
      conversion: { ...DEFAULT_WORKFLOW_CONFIG.conversion, ...parsed.conversion },
      frames: { ...DEFAULT_WORKFLOW_CONFIG.frames, ...parsed.frames },
      extras: { ...DEFAULT_WORKFLOW_CONFIG.extras, ...parsed.extras },
    };
  } catch {
    return DEFAULT_WORKFLOW_CONFIG;
  }
}

function loadCustomPresets(): WorkflowPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [view, setView] = useState<AppView>('operations');
  const [section, setSection] = useState<ConfigSection>('triggers');
  const [config, setConfig] = useState<WorkflowConfig>(loadInitialConfig);
  const [customPresets, setCustomPresets] = useState<WorkflowPreset[]>(loadCustomPresets);
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // Ignore quota errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(customPresets));
    } catch {
      // Ignore quota errors
    }
  }, [customPresets]);

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 2600);
  };

  const generatedFiles = useMemo(() => generateRepositoryFiles(config), [config]);

  const handleDownloadZip = async () => {
    setExporting(true);
    try {
      const zipName = await downloadRepoZip(config, generatedFiles);
      showToast(`Downloaded ${zipName}`);
    } catch {
      showToast('Could not create zip archive');
    } finally {
      setExporting(false);
    }
  };

  const handleApplyPreset = (preset: WorkflowPreset) => {
    setConfig(preset.config);
    showToast(`Loaded "${preset.name}"`);
  };

  const handleSaveCustomPreset = (name: string, summary: string) => {
    const next: WorkflowPreset = {
      id: `custom-${Date.now()}`,
      name,
      category: 'General',
      summary,
      config,
      isCustom: true,
      updatedAt: new Date().toISOString(),
    };
    setCustomPresets((prev) => [next, ...prev]);
    showToast(`Saved preset "${name}"`);
  };

  const handleDeleteCustomPreset = (id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    showToast('Deleted saved preset');
  };

  const handleImportConfig = (imported: WorkflowConfig) => {
    setConfig({
      ...DEFAULT_WORKFLOW_CONFIG,
      ...imported,
      triggers: { ...DEFAULT_WORKFLOW_CONFIG.triggers, ...imported.triggers },
      conversion: { ...DEFAULT_WORKFLOW_CONFIG.conversion, ...imported.conversion },
      frames: { ...DEFAULT_WORKFLOW_CONFIG.frames, ...imported.frames },
      extras: { ...DEFAULT_WORKFLOW_CONFIG.extras, ...imported.extras },
    });
    showToast('Imported configuration JSON');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => setView('operations')}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          MediaFlow
        </button>

        {/* Zone 2: 4 clean single-line text nav links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          {NAV_ITEMS.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`relative py-4 transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'text-slate-900 font-semibold' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={exporting}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{exporting ? 'Preparing…' : 'Download Repo Kit'}</span>
        </button>
      </header>

      {/* Mobile View Switcher (keeps top bar clean on desktop) */}
      <div className="md:hidden border-b border-slate-200 bg-white px-4 py-2 flex items-center gap-1 overflow-x-auto">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setView(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
              view === item.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex">
        {/* Sidebar (shown in Operations builder mode for clean 240px workspace hierarchy) */}
        {view === 'operations' && (
          <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-white border-r border-slate-200 p-4 justify-between">
            <div className="space-y-6">
              <div>
                <div className="px-2.5 text-[11px] font-semibold text-slate-400 mb-2">
                  Pipeline Builder
                </div>
                <nav className="space-y-1">
                  {SIDEBAR_SECTIONS.map((s) => {
                    const Icon = s.icon;
                    const active = section === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSection(s.id)}
                        className={`w-full text-left flex items-start gap-2.5 px-2.5 py-2 rounded-md transition-colors ${
                          active
                            ? 'bg-blue-50 text-blue-700'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 mt-0.5 shrink-0 ${
                            active ? 'text-blue-600' : 'text-slate-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{s.label}</div>
                          <div
                            className={`text-[11px] truncate ${
                              active ? 'text-blue-600/80' : 'text-slate-400'
                            }`}
                          >
                            {s.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </nav>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <div className="px-2.5 text-[11px] font-semibold text-slate-400 mb-2">
                  Quick Starters
                </div>
                <div className="space-y-1">
                  {BUILTIN_PRESETS.slice(0, 4).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      className="w-full text-left px-2.5 py-1.5 rounded-md text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors truncate"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 px-2.5 text-xs text-slate-500">
              <div className="font-mono text-slate-700 truncate">{config.repoName}</div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                {generatedFiles.length} generated files
              </div>
            </div>
          </aside>
        )}

        <main className="flex-1 min-w-0 px-5 sm:px-8 py-7 max-w-[1380px] mx-auto w-full">
          {/* Compact section tabs on tablet/mobile inside Operations view */}
          {view === 'operations' && (
            <div className="lg:hidden mb-6 flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto">
              {SIDEBAR_SECTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSection(s.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    section === s.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {view === 'operations' && (
            <OperationsView
              section={section}
              config={config}
              onChange={setConfig}
              onOpenFrameLab={() => setView('frame-lab')}
              onOpenFiles={() => setView('files')}
            />
          )}

          {view === 'frame-lab' && (
            <FrameLabView config={config} onChange={setConfig} />
          )}

          {view === 'files' && (
            <WorkflowFilesView
              config={config}
              files={generatedFiles}
              onDownloadZip={handleDownloadZip}
            />
          )}

          {view === 'presets' && (
            <PresetsView
              config={config}
              customPresets={customPresets}
              onApplyPreset={handleApplyPreset}
              onSaveCustomPreset={handleSaveCustomPreset}
              onDeleteCustomPreset={handleDeleteCustomPreset}
              onImportConfig={handleImportConfig}
            />
          )}
        </main>
      </div>

      {/* Subtle transient toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-slate-900 text-white text-xs font-medium shadow-lg"
        >
          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
