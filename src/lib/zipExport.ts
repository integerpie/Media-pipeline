import JSZip from 'jszip';
import type { GeneratedFile, WorkflowConfig } from '../types/workflow';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadRepoZip(
  config: WorkflowConfig,
  files: GeneratedFile[]
): Promise<string> {
  const zip = new JSZip();
  const rootName =
    config.repoName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'media-pipeline-actions';

  const root = zip.folder(rootName) ?? zip;

  for (const file of files) {
    root.file(file.path, file.content, {
      unixPermissions: file.executable ? '755' : '644',
    });
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    platform: 'UNIX',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const zipName = `${rootName}.zip`;
  triggerDownload(blob, zipName);
  return zipName;
}

export function downloadSingleFile(file: GeneratedFile) {
  const name = file.path.split('/').pop() || 'download.txt';
  const mime =
    file.language === 'json'
      ? 'application/json'
      : file.language === 'markdown'
      ? 'text/markdown'
      : 'text/plain';
  const blob = new Blob([file.content], { type: `${mime};charset=utf-8` });
  triggerDownload(blob, name);
}

export function downloadJsonFile(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, filename);
}
