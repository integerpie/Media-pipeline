import React, { useRef, useState } from 'react';
import { Check, Download, Save, Trash2, Upload } from 'lucide-react';
import type { WorkflowConfig, WorkflowPreset } from '../types/workflow';
import { BUILTIN_PRESETS } from '../data/presets';
import { getEnabledOperations } from '../lib/repoGenerator';
import { downloadJsonFile } from '../lib/zipExport';
import { CodeViewer } from './CodeViewer';

interface PresetsViewProps {
  config: WorkflowConfig;
  customPresets: WorkflowPreset[];
  onApplyPreset: (preset: WorkflowPreset) => void;
  onSaveCustomPreset: (name: string, summary: string) => void;
  onDeleteCustomPreset: (id: string) => void;
  onImportConfig: (imported: WorkflowConfig) => void;
}

export function PresetsView({
  config,
  customPresets,
  onApplyPreset,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onImportConfig,
}: PresetsViewProps) {
  const [presetName, setPresetName] = useState('');
  const [presetSummary, setPresetSummary] = useState('');
  const [activeAppliedId, setActiveAppliedId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSaveCustomPreset(
      trimmed,
      presetSummary.trim() || `Custom config for ${config.repoName}.`
    );
    setPresetName('');
    setPresetSummary('');
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<WorkflowConfig>;
      if (!parsed.repoName || !parsed.conversion || !parsed.frames || !parsed.extras) {
        setImportError('File is missing required MediaFlow config fields.');
        return;
      }
      setImportError(null);
      onImportConfig(parsed as WorkflowConfig);
    } catch {
      setImportError('Invalid JSON file. Export a config from MediaFlow first.');
    }
  };

  const gitPushCommands = `unzip ${config.repoName}.zip
cd ${config.repoName}

git init
git add .
git commit -m "feat: add GitHub Actions media workflow"
git branch -M ${config.defaultBranch}
git remote add origin https://github.com/<your-username>/${config.repoName}.git
git push -u origin ${config.defaultBranch}`;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Presets &amp; Push Guide
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Load a curated starter kit, save your own reusable configs locally, or push straight to GitHub.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImportFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </button>
          <button
            type="button"
            onClick={() => downloadJsonFile(config, `${config.repoName}-config.json`)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {importError && (
        <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-4 py-2.5">
          {importError}
        </div>
      )}

      {/* Starter Kits */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Starter Kits</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {BUILTIN_PRESETS.map((preset) => {
            const opsCount = getEnabledOperations(preset.config).length;
            const workflowsCount =
              1 +
              (preset.config.triggers.onPushToInput ? 1 : 0) +
              (preset.config.triggers.parallelMatrixWorkflow ? 1 : 0) +
              (preset.config.triggers.cleanupReleasesWorkflow ? 1 : 0) +
              (preset.config.triggers.cleanupInboxWorkflow ? 1 : 0) +
              (preset.config.triggers.youtubeToMp3Workflow ? 1 : 0);
            const justApplied = activeAppliedId === preset.id;

            return (
              <div
                key={preset.id}
                className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {preset.category} · {opsCount} ops · {workflowsCount} workflows
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 mt-1.5">
                    {preset.name}
                  </h3>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                    {preset.summary}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                  <span className="text-xs font-mono text-slate-500 truncate max-w-[160px]">
                    {preset.config.frames.defaultMode} · {preset.config.conversion.defaultVideoFormat}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onApplyPreset(preset);
                      setActiveAppliedId(preset.id);
                      setTimeout(() => setActiveAppliedId(null), 1600);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    {justApplied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Applied</span>
                      </>
                    ) : (
                      <span>Load Preset</span>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Save Current + Custom Saved List */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSave}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Save Current Configuration</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stored in your browser so you can switch between repo setups anytime.
            </p>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Preset name</span>
            <input
              type="text"
              required
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Client Video Pipeline"
              className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-600">Short note (optional)</span>
            <input
              type="text"
              value={presetSummary}
              onChange={(e) => setPresetSummary(e.target.value)}
              placeholder="1080p MP4 + scene keyframes + artifact zip"
              className="mt-1 w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
            />
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Preset</span>
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Saved Local Presets</h2>
            <span className="text-xs text-slate-500 tabular-nums">{customPresets.length} saved</span>
          </div>
          {customPresets.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No custom presets saved yet. Use the form on the left to save your current configuration.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {customPresets.map((preset) => (
                <div
                  key={preset.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {preset.name}
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {preset.summary}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onApplyPreset(preset)}
                      className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomPreset(preset.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                      aria-label={`Delete ${preset.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Push to GitHub Commands */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Push Your Kit to GitHub</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            After clicking Download Repo Kit in the top bar, unzip and run these commands in a new empty repository.
          </p>
        </div>
        <CodeViewer
          title="Terminal"
          subtitle={`${config.repoName}.zip`}
          code={gitPushCommands}
          language="bash"
          showLineNumbers={false}
          compact
        />
      </section>
    </div>
  );
}
