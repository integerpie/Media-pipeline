import React, { useMemo, useState } from 'react';
import { FileCode2, FileText, Folder, Play } from 'lucide-react';
import type { GeneratedFile, WorkflowConfig } from '../types/workflow';
import { getDispatchInputCount, getEnabledOperations } from '../lib/repoGenerator';
import { CodeViewer } from './CodeViewer';

interface WorkflowFilesViewProps {
  config: WorkflowConfig;
  files: GeneratedFile[];
  onDownloadZip: () => void;
}

export function WorkflowFilesView({
  config,
  files,
  onDownloadZip,
}: WorkflowFilesViewProps) {
  const [subTab, setSubTab] = useState<'tree' | 'dispatch'>('tree');
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path ?? '');

  // Interactive Dispatch Simulator state
  const enabledOps = useMemo(() => getEnabledOperations(config), [config]);
  const dispatchCount = useMemo(() => getDispatchInputCount(config), [config]);
  const [simOp, setSimOp] = useState(enabledOps[0] || 'convert_video');
  const [simInputPath, setSimInputPath] = useState(config.inputDir || 'input');
  const [simSourceUrl, setSimSourceUrl] = useState('');
  const [simVideoFmt, setSimVideoFmt] = useState(config.conversion.defaultVideoFormat);
  const [simAudioFmt, setSimAudioFmt] = useState(config.conversion.defaultAudioFormat);
  const [simFrameMode, setSimFrameMode] = useState(config.frames.defaultMode);
  const [simFrameValue, setSimFrameValue] = useState(
    config.frames.defaultMode === 'interval'
      ? String(config.frames.intervalSeconds)
      : config.frames.defaultMode === 'count'
      ? String(config.frames.targetCount)
      : ''
  );
  const [simStart, setSimStart] = useState('');
  const [simEnd, setSimEnd] = useState('');
  const [simExtra, setSimExtra] = useState('');
  const [simDelivery, setSimDelivery] = useState(config.delivery);
  const [simZip, setSimZip] = useState(config.frames.zipFrames);

  const selectedFile =
    files.find((f) => f.path === selectedPath) ?? files[0];

  const grouped = useMemo(() => {
    const groups: Array<{ label: string; items: GeneratedFile[] }> = [
      {
        label: '.github/workflows',
        items: files.filter((f) => f.path.startsWith('.github/')),
      },
      {
        label: 'scripts',
        items: files.filter((f) => f.path.startsWith('scripts/')),
      },
      {
        label: 'repository root',
        items: files.filter(
          (f) => !f.path.startsWith('.github/') && !f.path.startsWith('scripts/')
        ),
      },
    ];
    return groups.filter((g) => g.items.length > 0);
  }, [files]);

  const simulatedCli = useMemo(() => {
    const lines = [
      `# Simulated GitHub runner execution for "${config.workflowName}"`,
      `export OPERATION="${simOp}"`,
      `export INPUT_PATH="${simInputPath}"`,
      `export OUTPUT_DIR="${config.outputDir}"`,
      `export VIDEO_FORMAT="${simVideoFmt}"`,
      `export AUDIO_FORMAT="${simAudioFmt}"`,
      `export FRAME_MODE="${simFrameMode}"`,
      `export FRAME_VALUE="${simFrameValue}"`,
      `export START_TIME="${simStart}"`,
      `export END_TIME="${simEnd}"`,
      `export EXTRA_PARAM="${simExtra}"`,
      `export DELIVERY="${simDelivery}"`,
      `export ZIP_OUTPUT="${simZip}"`,
      '',
    ];
    if (simSourceUrl.trim()) {
      lines.push(`./scripts/fetch_input.sh "${simSourceUrl.trim()}" "${config.inputDir}"`);
    }
    if (simOp === 'convert_video' || simOp === 'convert_audio' || simOp === 'extract_audio') {
      lines.push(`./scripts/convert_media.sh "${simOp}" "${simInputPath}" "${config.outputDir}"`);
    } else if (simOp === 'extract_frames') {
      lines.push(`./scripts/extract_frames.sh "${simInputPath}" "${config.outputDir}/frames"`);
    } else if (simOp === 'inspect_metadata') {
      lines.push(`./scripts/inspect_media.sh "${simInputPath}" "${config.outputDir}"`);
    } else {
      lines.push(`./scripts/extra_ops.sh "${simOp}" "${simInputPath}" "${config.outputDir}"`);
    }
    return lines.join('\n');
  }, [
    config.workflowName,
    config.outputDir,
    config.inputDir,
    simOp,
    simInputPath,
    simSourceUrl,
    simVideoFmt,
    simAudioFmt,
    simFrameMode,
    simFrameValue,
    simStart,
    simEnd,
    simExtra,
    simDelivery,
    simZip,
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Generated Repository Kit
          </h1>
          <p className="text-sm text-slate-500 mt-1 tabular-nums">
            {files.length} files ready to push · {dispatchCount} / 25 GitHub workflow_dispatch inputs used
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
          <button
            type="button"
            onClick={() => setSubTab('tree')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'tree'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            File Explorer
          </button>
          <button
            type="button"
            onClick={() => setSubTab('dispatch')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'dispatch'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Run Menu Preview
          </button>
        </div>
      </div>

      {subTab === 'tree' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* File Tree */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-mono font-medium text-slate-900 truncate">
                {config.repoName}/
              </span>
              <button
                type="button"
                onClick={onDownloadZip}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0"
              >
                Download .zip
              </button>
            </div>
            <div className="p-2 space-y-4 max-h-[620px] overflow-auto scroll-slim">
              {grouped.map((group) => (
                <div key={group.label}>
                  <div className="flex items-center gap-2 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                    <Folder className="w-3.5 h-3.5 text-slate-400" />
                    <span className="font-mono">{group.label}</span>
                  </div>
                  <div className="mt-0.5 space-y-0.5">
                    {group.items.map((file) => {
                      const active = selectedFile?.path === file.path;
                      const shortName =
                        group.label === 'repository root'
                          ? file.path
                          : file.path.slice(file.path.indexOf('/') + 1).replace(/^workflows\//, '');
                      return (
                        <button
                          key={file.path}
                          type="button"
                          onClick={() => setSelectedPath(file.path)}
                          className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-md text-xs transition-colors ${
                            active
                              ? 'bg-blue-50 text-blue-700 font-medium'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {file.language === 'yaml' || file.language === 'bash' ? (
                              <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-70" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 shrink-0 opacity-70" />
                            )}
                            <span className="font-mono truncate">{shortName}</span>
                          </span>
                          {file.executable && (
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">
                              +x
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Code Viewer */}
          <div className="lg:col-span-8 space-y-3">
            {selectedFile && (
              <>
                <div className="text-xs text-slate-500">{selectedFile.description}</div>
                <CodeViewer
                  title={selectedFile.path}
                  subtitle={
                    selectedFile.executable
                      ? 'chmod 755'
                      : `${selectedFile.content.split('\n').length} lines`
                  }
                  code={selectedFile.content || '# Empty placeholder file (.gitkeep)\n'}
                  language={selectedFile.language}
                  fileForDownload={selectedFile}
                  maxHeightClass="max-h-[600px]"
                />
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Mock GitHub Actions Run Workflow Panel */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-900">
                GitHub Actions: Run workflow
              </div>
              <span className="text-xs font-mono text-slate-500">
                branch: {config.defaultBranch}
              </span>
            </div>

            <div className="p-5 space-y-3.5 text-sm">
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Media operation to run</span>
                <select
                  value={enabledOps.includes(simOp) ? simOp : enabledOps[0]}
                  onChange={(e) => setSimOp(e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                >
                  {enabledOps.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Input file or folder</span>
                <input
                  type="text"
                  value={simInputPath}
                  onChange={(e) => setSimInputPath(e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                />
              </label>

              {config.extras.remoteUrlFetch && (
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">
                    Optional source URL
                  </span>
                  <input
                    type="text"
                    value={simSourceUrl}
                    onChange={(e) => setSimSourceUrl(e.target.value)}
                    placeholder="https://example.com/clip.mp4"
                    className="mt-1 w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  />
                </label>
              )}

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Video format</span>
                  <select
                    value={simVideoFmt}
                    onChange={(e) =>
                      setSimVideoFmt(e.target.value as WorkflowConfig['conversion']['defaultVideoFormat'])
                    }
                    className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  >
                    {config.conversion.enabledVideoFormats.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Audio format</span>
                  <select
                    value={simAudioFmt}
                    onChange={(e) =>
                      setSimAudioFmt(e.target.value as WorkflowConfig['conversion']['defaultAudioFormat'])
                    }
                    className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  >
                    {config.conversion.enabledAudioFormats.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Frame mode</span>
                  <select
                    value={simFrameMode}
                    onChange={(e) =>
                      setSimFrameMode(e.target.value as WorkflowConfig['frames']['defaultMode'])
                    }
                    className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  >
                    {['all', 'interval', 'count', 'timestamps', 'scene', 'keyframes', 'contact_sheet'].map(
                      (m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      )
                    )}
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Frame value</span>
                  <input
                    type="text"
                    value={simFrameValue}
                    onChange={(e) => setSimFrameValue(e.target.value)}
                    placeholder="5 or 24 or 4x3"
                    className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">Start time</span>
                  <input
                    type="text"
                    value={simStart}
                    onChange={(e) => setSimStart(e.target.value)}
                    placeholder="00:00:00"
                    className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-slate-700">End time</span>
                  <input
                    type="text"
                    value={simEnd}
                    onChange={(e) => setSimEnd(e.target.value)}
                    placeholder="optional"
                    className="mt-1 w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                  />
                </label>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Extra parameter</span>
                <input
                  type="text"
                  value={simExtra}
                  onChange={(e) => setSimExtra(e.target.value)}
                  placeholder="25 (MB), 2.0 (speed), rotate90, -14 (LUFS)"
                  className="mt-1 w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700">Output delivery</span>
                <select
                  value={simDelivery}
                  onChange={(e) =>
                    setSimDelivery(e.target.value as WorkflowConfig['delivery'])
                  }
                  className="mt-1 w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                >
                  <option value="artifact">artifact</option>
                  <option value="artifact_and_commit">artifact_and_commit</option>
                  <option value="commit">commit</option>
                  <option value="release">release</option>
                </select>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={simZip}
                  onChange={(e) => setSimZip(e.target.checked)}
                  className="accent-blue-600 rounded"
                />
                <span>Bundle generated outputs into a zip archive</span>
              </label>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white text-xs font-medium">
                  <Play className="w-3 h-3" />
                  <span>Preview on right</span>
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Resulting Runner Invocation
            </h2>
            <CodeViewer
              title={`runner:${config.runnerOs}`}
              subtitle={simOp}
              code={simulatedCli}
              language="bash"
              showLineNumbers={false}
              maxHeightClass="max-h-[540px]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
