"use client";

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from '@/lib/toast';
import Sidebar from './Editor/Sidebar';
import Canvas from './Editor/Canvas';
import Timeline from './Editor/Timeline/Timeline';
import PropertiesPanel from './Editor/PropertiesPanel';
import TransitionModal from './Editor/TransitionModal';
import MobileBottomSheet from './Editor/MobileBottomSheet';
import MobileActionBar from './Editor/MobileActionBar';
import { useEditorStore, Track, TrackSegment, TranscriptWord } from '@/store/useEditorStore';
import { Undo, Redo, UploadCloud, User, Sparkles, Save, Upload, Trash2, BookOpen, Crown, MessageSquare, X, Briefcase, Pencil } from 'lucide-react';
import GrowthModeWizard from './Editor/GrowthModeWizard';
import FeedbackModal from './Editor/FeedbackModal';
import { trackEvent } from '@/lib/analytics';
import { del as idbDel } from 'idb-keyval';
import { useRouter } from 'next/navigation';

type ExportSubmission = { jobId?: string; queuePosition?: number; error?: string; code?: string };
type ExportStatus = { status?: string; queuePosition?: number; progress?: number; stage?: string; error?: string };
type SavedGrowthOption = { sourceName?: string; source?: string; [key: string]: unknown };
type SavedEmbeddedMedia = { id: string; name: string; mimeType: string; duration?: number; dataUrl: string };
type SavedProject = { version?: number; projectName?: string; tracks?: Track[]; growthOptions?: SavedGrowthOption[]; transcriptionText?: string; transcriptionWords?: TranscriptWord[]; embeddedMedia?: SavedEmbeddedMedia[] };
type AccountSummary = { authenticated: boolean; email: string | null; planTier: string };
const getErrorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

function sanitizeProjectFileBase(name: string, fallback: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'untitled project') return fallback;
  const cleaned = trimmed
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '')
    .replace(/\.+$/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80);
  return cleaned || fallback;
}

type QueuedUploadFile = {
  fieldName: string;
  label: string;
  blob: Blob;
};

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Verify that the File/Blob handle is still readable before uploading (iOS
 * WebKit can evict temporary photo-library handles mid-session). Only reads a
 * 64-byte probe so large 4K videos never blow up iPhone RAM.
 */
async function resolveReadableBlob(
  file: File | undefined,
  fallbackUrl: string | undefined,
  label: string,
): Promise<Blob> {
  if (file && file.size > 0) {
    try {
      const probe = await file.slice(0, Math.min(64, file.size)).arrayBuffer();
      if (probe.byteLength > 0) {
        return file;
      }
    } catch {
      // Fall through to blob: URL recovery
    }
  }

  if (fallbackUrl && fallbackUrl.startsWith('blob:')) {
    try {
      const resp = await fetch(fallbackUrl);
      if (resp.ok) {
        const fetched = await resp.blob();
        if (fetched.size > 0) {
          return fetched;
        }
      }
    } catch {
      // Fall through to error
    }
  }

  throw new Error(
    `Your browser cleared the temporary file for “${label}”. Re-import it in Media (your timeline and voiceover will stay intact), then export again.`
  );
}

const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB raw binary slices

async function uploadBlobInChunks(
  blob: Blob,
  label: string,
  registerXhr: (xhr: XMLHttpRequest | null) => void,
  isCancelled: () => boolean,
  onChunkProgress: (bytesInThisFile: number) => void,
): Promise<string> {
  const uploadId = makeUuid();
  const totalBytes = blob.size;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / UPLOAD_CHUNK_BYTES));

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    if (isCancelled()) throw new Error('Export cancelled.');
    const start = chunkIndex * UPLOAD_CHUNK_BYTES;
    const end = Math.min(totalBytes, start + UPLOAD_CHUNK_BYTES);
    let chunkBytes: Uint8Array<ArrayBuffer>;
    try {
      const buf = await blob.slice(start, end).arrayBuffer();
      if (buf.byteLength === 0) {
        throw new Error('empty slice');
      }
      chunkBytes = new Uint8Array(buf);
    } catch {
      throw new Error(
        `Your browser cleared the temporary file for “${label}”. Re-import it in Media (your timeline and voiceover will stay intact), then export again.`
      );
    }

    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (isCancelled()) throw new Error('Export cancelled.');
      try {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', '/api/export/chunk');
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.setRequestHeader('X-Upload-Id', uploadId);
          xhr.setRequestHeader('X-Chunk-Index', String(chunkIndex));
          xhr.setRequestHeader('X-Total-Chunks', String(totalChunks));
          registerXhr(xhr);

          xhr.upload.onprogress = (event) => {
            if (isCancelled() || !event.lengthComputable) return;
            onChunkProgress(Math.min(totalBytes, start + event.loaded));
          };
          xhr.onerror = () => {
            registerXhr(null);
            reject(new Error('The video upload was interrupted. Check your connection and try again.'));
          };
          xhr.onabort = () => {
            registerXhr(null);
            reject(new Error('The video upload was cancelled before it reached the export server.'));
          };
          xhr.onload = () => {
            registerXhr(null);
            if (xhr.status >= 200 && xhr.status < 300) {
              onChunkProgress(end);
              resolve();
              return;
            }
            let msg = `Upload chunk failed (${xhr.status})`;
            try {
              const parsed = JSON.parse(xhr.responseText || '{}') as { error?: string };
              if (parsed.error) msg = parsed.error;
            } catch {}
            if (xhr.status === 413) {
              msg = 'This original video is larger than the 1 GB upload limit. Please export a smaller source file, then try again.';
            }
            reject(new Error(msg));
          };
          xhr.send(chunkBytes);
        });
        lastError = null;
        break;
      } catch (err: unknown) {
        const errorObj = err instanceof Error ? err : new Error(String(err));
        lastError = errorObj;
        // Do not retry cancellations or 1 GB limit errors
        if (isCancelled() || /cancelled|1 GB/i.test(errorObj.message) || attempt === 2) {
          throw errorObj;
        }
        await new Promise((r) => window.setTimeout(r, 400 * (attempt + 1)));
      }
    }
    if (lastError) throw lastError;
  }

  return uploadId;
}

function ResponsiveCanvas({ mobile }: { mobile: boolean }) {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth < 1280;
    }
    return false;
  });
  useEffect(() => {
    // Keep the full desktop workspace for proper desktop widths. iPads in
    // landscape are otherwise just wide enough to trigger the desktop shell,
    // where its panels become too tight to use.
    const query = window.matchMedia('(max-width: 1279px)');
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  // Only mount one Canvas. A CSS-hidden canvas still creates media elements
  // and wastes scarce mobile memory even when it cannot drive playback.
  return isMobile === mobile ? <Canvas /> : null;
}

export default function VideoEditor() {
  const router = useRouter();
  const { 
    undo, redo, past, future, projectName, setProjectName, tracks, mediaLibrary, aspectRatio, setAspectRatio, frameMode, setFrameMode, transcriptionText, transcriptionWords,
    transitionModalOpen, setTransitionModalOpen, transitionModalType, transitionTargetSegmentId, setBrandKit, brandKit,
    brandLogoEnabled, brandLogoPosition, brandLogoSize, brandLogoOpacity,
    setBrandLogoEnabled, setBrandLogoPosition, setBrandLogoSize, setBrandLogoOpacity
  } = useEditorStore();
  const [showGrowthWizard, setShowGrowthWizard] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [completedDownloadUrl, setCompletedDownloadUrl] = useState<string | null>(null);
  const [completedDownloadFilename, setCompletedDownloadFilename] = useState<string>('nexuscut_export.mp4');
  const [exportQuality, setExportQuality] = useState<'fast' | 'high'>('fast');
  const [exportLimitReached, setExportLimitReached] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSidebarSheetOpen, setIsSidebarSheetOpen] = useState(false);
  const [isPropertiesSheetOpen, setIsPropertiesSheetOpen] = useState(false);
  const [isExportSheetOpen, setIsExportSheetOpen] = useState(false);
  const [isShortsSetup, setIsShortsSetup] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('format') === 'shorts');
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedbackType, setFeedbackType] = useState<'general' | 'export'>('general');
  const [showStartHere, setShowStartHere] = useState(false);
  const [isSavingLocal, setIsSavingLocal] = useState(false);
  const [projectRestored, setProjectRestored] = useState(false);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  // Non-blocking notifications via the global toast store (replaces alert()).
  const notify = toast;
  const activeUploadRef = useRef<XMLHttpRequest | null>(null);
  const uploadCancelledRef = useRef(false);
  const exportRunIdRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusAbortRef = useRef<AbortController | null>(null);
  const editorOpenTrackedRef = useRef(false);

  useEffect(() => {
    return () => {
      exportRunIdRef.current += 1;
      if (activeUploadRef.current) {
        activeUploadRef.current.abort();
        activeUploadRef.current = null;
      }
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (statusAbortRef.current) {
        statusAbortRef.current.abort();
        statusAbortRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (editorOpenTrackedRef.current) return;
    editorOpenTrackedRef.current = true;
    trackEvent('editor_opened', {
      layout: window.matchMedia('(max-width: 1279px)').matches ? 'mobile_tablet' : 'desktop'
    });
  }, []);

  useEffect(() => {
    fetch('/api/user/me', { cache: 'no-store' })
      .then(response => response.json())
      .then(async (data: { authenticated?: boolean; email?: string | null; planTier?: string }) => {
        const summary = { authenticated: Boolean(data.authenticated), email: data.email || null, planTier: data.planTier || 'free' };
        setAccount(summary);
        if (summary.planTier === 'pro' || summary.planTier === 'agency') {
          const response = await fetch('/api/brand-kit', { cache: 'no-store' });
          const result = await response.json();
          setBrandKit(response.ok ? result.brandKit || null : null);
        } else setBrandKit(null);
      })
      .catch(() => setAccount({ authenticated: false, email: null, planTier: 'free' }));
  }, [setBrandKit]);

  const cancelExport = () => {
    const stage = activeUploadRef.current
      ? 'upload'
      : exportStatus?.startsWith('Preparing')
        ? 'prepare'
        : 'queue_or_render';
    exportRunIdRef.current += 1;
    uploadCancelledRef.current = true;
    if (activeUploadRef.current) {
      const req = activeUploadRef.current;
      activeUploadRef.current = null;
      req.abort();
    }
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (statusAbortRef.current) {
      statusAbortRef.current.abort();
      statusAbortRef.current = null;
    }
    setExportStatus(null);
    setIsExporting(false);
    trackEvent('export_cancelled', { stage });
    notify('Export cancelled.', 'info');
  };

  const openGrowthMode = () => {
    if (!account) {
      notify('NexusCut is still checking your membership. Please try again in a moment.', 'error');
      return;
    }
    if (!['pro', 'agency'].includes(account.planTier)) {
      notify(`Growth Mode is a Pro feature. This account is currently on the ${account.planTier} plan.`, 'error');
      router.push('/pricing#pro-tier');
      return;
    }
    setShowGrowthWizard(true);
  };

  // A phone editor must not rely on an easily missed desktop-only save button.
  // Keep the timeline (including captions) safe in this browser after each edit.
  // Source files remain in IndexedDB and are reconnected by the Media library.
  useEffect(() => {
    try {
      const saved = localStorage.getItem('nexuscut-project-autosave-v1');
      if (saved) {
        const data = JSON.parse(saved);
        if (Array.isArray(data.tracks)) {
          useEditorStore.getState().setTracks(data.tracks);
          if (typeof data.transcriptionText === 'string') useEditorStore.getState().setTranscriptionText(data.transcriptionText);
          if (Array.isArray(data.transcriptionWords)) useEditorStore.getState().setTranscriptionWords(data.transcriptionWords);
          if (typeof data.projectName === 'string') {
            setProjectName(data.projectName.trim().toLowerCase() === 'untitled project' ? '' : data.projectName);
          }
          if (data.aspectRatio === '9:16' || data.aspectRatio === '16:9' || data.aspectRatio === '1:1') setAspectRatio(data.aspectRatio);
          if (data.frameMode === 'fit' || data.frameMode === 'fill') setFrameMode(data.frameMode);
        }
      }
    } catch (error) {
      console.warn('Could not restore the local project backup.', error);
    } finally {
      setProjectRestored(true);
    }
  }, [setAspectRatio, setFrameMode, setProjectName]);

  useEffect(() => {
    if (!projectRestored) return;
    try {
      localStorage.setItem('nexuscut-project-autosave-v1', JSON.stringify({ version: 2, tracks, projectName, aspectRatio, frameMode, transcriptionText, transcriptionWords }));
    } catch (error) {
      console.warn('Could not save the local project backup.', error);
    }
  }, [projectRestored, tracks, projectName, aspectRatio, frameMode, transcriptionText, transcriptionWords]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('format') === 'shorts') {
      setAspectRatio('9:16');
    }
  }, [setAspectRatio]);

  useEffect(() => {
    const handleSegmentTap = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; type?: string } | string>).detail;
      const segType = typeof detail === 'object' && detail ? detail.type : undefined;
      setIsSidebarSheetOpen(false);
      // Keep the timeline and MobileActionBar (Split / Adjust / Delete) visible
      // when tapping video or audio clips on mobile; only auto-open Properties for text.
      if (segType === 'text') {
        setIsPropertiesSheetOpen(true);
      }
    };
    window.addEventListener('segment_tapped', handleSegmentTap);
    return () => window.removeEventListener('segment_tapped', handleSegmentTap);
  }, []);

  const handleMobileAction = (action: 'add_media' | 'add_text') => {
    if (action === 'add_media') {
      setIsSidebarSheetOpen(false);
    } else if (action === 'add_text') {
      setIsSidebarSheetOpen(false);
      setIsPropertiesSheetOpen(true);
    }
  };

  const handleLoadProjectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const projectData = JSON.parse(ev.target?.result as string) as SavedProject | Track[];
        const loadedTracks = Array.isArray(projectData) ? projectData : projectData.tracks;
        if (!Array.isArray(loadedTracks)) throw new Error('Invalid project tracks');
        const state = useEditorStore.getState();
        const embeddedItems = !Array.isArray(projectData) && Array.isArray(projectData.embeddedMedia)
          ? projectData.embeddedMedia.map((saved) => {
              const separator = saved.dataUrl.indexOf(',');
              if (!saved.dataUrl.startsWith('data:') || separator < 0) throw new Error(`Invalid embedded media: ${saved.name}`);
              const binary = atob(saved.dataUrl.slice(separator + 1));
              const bytes = new Uint8Array(binary.length);
              for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
              const restoredFile = new File([bytes], saved.name, { type: saved.mimeType || 'audio/wav' });
              return {
                id: saved.id,
                name: saved.name,
                type: 'audio' as const,
                duration: saved.duration,
                file: restoredFile,
                url: URL.createObjectURL(restoredFile),
              };
            })
          : [];
        const mediaLibrary = [
          ...state.mediaLibrary.filter(item => !embeddedItems.some(embedded => embedded.name === item.name)),
          ...embeddedItems,
        ];
        if (embeddedItems.length) {
          state.setMediaLibrary(mediaLibrary);
          await import('idb-keyval').then(({ set }) => set('nexuscut-media', mediaLibrary));
        }

        const remappedTracks = loadedTracks.map((t: Track) => ({
          ...t,
          segments: t.segments.map((s: TrackSegment) => {
            if (s.src && s.src.startsWith('blob:')) {
              const videoMedia = mediaLibrary.filter(m => m.type === 'video');
              const media = mediaLibrary.find(m => m.name === s.name)
                || (s.type === 'video' && s.name === 'Growth Mode hook' && videoMedia.length === 1 ? videoMedia[0] : undefined);
              if (media) {
                return { ...s, src: media.url };
              }
            }
            return s;
          })
        }));

        const missingMedia = new Set<string>();
        remappedTracks.forEach((t: Track) => t.segments.forEach((s: TrackSegment) => {
          if (s.type === 'text' || s.type === 'effect' || s.type === 'transition') return;
          if (s.src && s.src.startsWith('blob:') && !mediaLibrary.some(m => m.url === s.src)) {
            missingMedia.add(s.name || 'Unknown Media');
          }
        }));

        state.setTracks(remappedTracks);
        if (!Array.isArray(projectData)) {
          if (typeof projectData.projectName === 'string') {
            state.setProjectName(projectData.projectName.trim().toLowerCase() === 'untitled project' ? '' : projectData.projectName);
          }
          if (typeof projectData.transcriptionText === 'string') state.setTranscriptionText(projectData.transcriptionText);
          if (Array.isArray(projectData.transcriptionWords)) state.setTranscriptionWords(projectData.transcriptionWords);
          if (Array.isArray(projectData.growthOptions)) {
            projectData.growthOptions.forEach((savedOption) => {
              const matchingSegment = remappedTracks
                .flatMap((track: Track) => track.type === 'video' ? track.segments : [])
                .find((segment: TrackSegment) => segment.name === savedOption.sourceName && segment.src);
              if (matchingSegment?.src) {
                sessionStorage.setItem(
                  `nexuscut-growth-options:${matchingSegment.src}`,
                  JSON.stringify({ ...savedOption, source: matchingSegment.src })
                );
              }
            });
          }
        }

        if (missingMedia.size > 0) {
          notify(`Project loaded! Re-import ${Array.from(missingMedia).join(', ')} via Add Media to reconnect the video file.`, 'info');
        } else {
          notify('Project loaded and ready to edit or export.', 'success');
        }
      } catch {
        notify('Invalid project file.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const handleStartOver = () => {
    if (!window.confirm('Start over? This clears the timeline and imported media for a fresh project.')) {
      return;
    }
    const state = useEditorStore.getState();
    state.setIsPlaying(false);
    state.selectSegment(null);
    state.setMediaLibrary([]);
    state.setTracks([
      { id: 'video-1', type: 'video', name: 'Main Video', segments: [] },
      { id: 'audio-1', type: 'audio', name: 'Audio Track', segments: [] },
      { id: 'audio-2', type: 'audio', name: 'Audio FX', segments: [] },
      { id: 'text-1', type: 'text', name: 'Captions', segments: [] },
      { id: 'effect-1', type: 'effect', name: 'Transitions & Effects', segments: [] },
    ]);
    state.setTranscriptionText('');
    state.setTranscriptionWords([]);
    state.setCurrentTime(0);
    state.setZoomLevel(100);
    state.setProjectName('');
    setIsSidebarSheetOpen(false);
    setIsPropertiesSheetOpen(false);
    try {
      localStorage.removeItem('nexuscut-project-autosave-v1');
    } catch {}
    idbDel('nexuscut-media').catch(() => {});
    notify('Timeline and media cleared. Ready for a fresh project.', 'success');
  };

  const handleCloudSync = async () => {
    setIsSyncing(true);
    try {
      const editorState = {
        tracks,
        mediaLibrary
      };
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: projectName.trim() || 'Untitled project', editorState })
      });
      if (!res.ok) throw new Error("Failed to sync project");
      notify("Project successfully synced to the cloud!");
    } catch (err: unknown) {
      notify(getErrorMessage(err), 'error');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleLocalSave = async () => {
    setIsSavingLocal(true);
    try {
      const growthOptions: SavedGrowthOption[] = [];
      for (let index = 0; index < sessionStorage.length; index++) {
        const key = sessionStorage.key(index);
        if (!key?.startsWith('nexuscut-growth-options:')) continue;
        try { growthOptions.push(JSON.parse(sessionStorage.getItem(key) || '') as SavedGrowthOption); } catch {}
      }
      // Original imported media remains external so project files stay small.
      // Voiceovers recorded inside NexusCut have no external original to relink,
      // so embed those assets in the portable project file.
      const recordedVoiceovers = mediaLibrary.filter(item => item.file && item.type === 'audio' && /^Voiceover(?:_|\s|$)/i.test(item.name));
      const embeddedMedia = await Promise.all(recordedVoiceovers.map(item => new Promise<SavedEmbeddedMedia>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({
          id: item.id,
          name: item.name,
          mimeType: item.file?.type || 'audio/webm',
          duration: item.duration,
          dataUrl: String(reader.result || ''),
        });
        reader.onerror = () => reject(reader.error || new Error(`Could not preserve ${item.name}`));
        reader.readAsDataURL(item.file as File);
      })));
      const data = JSON.stringify({ version: 4, projectName: projectName.trim(), tracks, growthOptions, transcriptionText, transcriptionWords, embeddedMedia });
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeProjectFileBase(projectName, 'nexuscut_project')}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify(`NexusCut could not save this project: ${getErrorMessage(error)}`, 'error');
    } finally {
      setIsSavingLocal(false);
    }
  };

  const handleExport = async () => {
    const runId = ++exportRunIdRef.current;
    uploadCancelledRef.current = false;
    setIsExporting(true);
    // Start in a clear "Preparing" phase so the creator can cancel immediately
    // even while large clips are being read into FormData before upload opens.
    setCompletedDownloadUrl(null);
    setExportStatus('Preparing your video for upload…');
    try {
      const state = useEditorStore.getState();
      const videoTrack = state.tracks.find(t => t.id === 'video-1' && !t.isHidden);
      if (!videoTrack || videoTrack.segments.length === 0) throw new Error("No video to export");
      
      // Collect unique video & audio sources for chunked raw binary upload.
      // Uploading 4 MB Uint8Array chunks avoids iOS Chrome/Safari's FormData
      // Content-Length: 0 bug and handles large 4K phone videos without OOM.
      const fields: Record<string, string> = {};
      const queuedUploads: QueuedUploadFile[] = [];

      const uniqueVideoUrls = Array.from(new Set(videoTrack.segments.map(s => s.src).filter((src): src is string => src !== undefined)));
      const videoFilesMap = new Map<string, number>();

      for (let index = 0; index < uniqueVideoUrls.length; index++) {
        const url = uniqueVideoUrls[index];
        const sourceSegment = videoTrack.segments.find(segment => segment.src === url);
        // Blob URLs are renewed after an iPad/iPhone restores the media
        // library. The segment keeps the old URL, so fall back to its stable
        // file name to reconnect it to the preserved File object.
        const mediaItem = state.mediaLibrary.find(m => m.url === url)
          || (sourceSegment?.name ? state.mediaLibrary.find(m => m.name === sourceSegment.name && m.file) : undefined);
        if (!mediaItem || !mediaItem.file) {
          throw new Error(`The original file for “${sourceSegment?.name || 'this video'}” is not available on this device. Please import it again, then export.`);
        }
        const label = sourceSegment?.name || mediaItem.name || 'video.mp4';
        let readableBlob: Blob;
        try {
          readableBlob = await resolveReadableBlob(mediaItem.file, mediaItem.url || url, label);
          if (exportRunIdRef.current !== runId) return;
        } catch (prepErr) {
          // Drop the dead File reference so re-picking the video in Add Media
          // immediately relinks this timeline segment in place without duplicating it.
          state.setMediaLibrary(state.mediaLibrary.map((m) => (m.id === mediaItem.id ? { ...m, file: undefined } : m)));
          throw prepErr;
        }
        queuedUploads.push({ fieldName: `videoFile_${index}`, label, blob: readableBlob });
        videoFilesMap.set(url, index);
      }
      
      const activeSegments = videoTrack.segments.map(s => ({
        start: s.start,
        end: s.end,
        sourceStart: s.sourceStart || 0,
        transitionOut: s.transitionOut,
        visualEffect: s.visualEffect,
        volume: s.volume !== undefined ? s.volume : 1.0,
        fileIndex: s.src ? videoFilesMap.get(s.src) : undefined
      }));
      fields.activeSegments = JSON.stringify(activeSegments);
      fields.applyBrandLogo = brandLogoEnabled ? 'true' : 'false';
      fields.brandLogoPosition = brandLogoPosition;
      fields.brandLogoSize = String(brandLogoSize);
      fields.brandLogoOpacity = String(brandLogoOpacity);

      const textTracks = state.tracks.filter(t => t.type === 'text' && !t.isHidden);
      const textTrack = textTracks.find(t => t.id === 'text-1');
      // Title presets live on separate tracks so they can overlap on screen.
      // Export every visible text track, rather than only the caption track.
      const captions = textTracks.flatMap(track => track.segments
        .filter(s => Boolean(s.text && s.text.trim()))
        .map(s => ({
        text: s.text,
        start: s.start,
        end: s.end,
        x: s.x,
        y: s.y,
        fontSize: s.fontSize,
        fontFamily: s.fontFamily,
        color: s.color,
        bold: s.bold,
        italic: s.italic,
        textAlign: s.textAlign,
        letterSpacing: s.letterSpacing,
        lineHeight: s.lineHeight,
        textShadow: s.textShadow,
        shadowBlur: s.shadowBlur,
        outlineWidth: s.outlineWidth,
        outlineColor: s.outlineColor,
        style: s.style,
        retentionWords: s.retentionWords,
        activeWordIndex: s.activeWordIndex,
        // Any non-caption text is a user title layer. This also supports
        // projects made before title layers were given explicit names.
        isTitle: s.name !== 'Caption'
      })));
      fields.captions = JSON.stringify(captions);

      const firstCaption = textTrack?.segments.find(s => s.name === 'Caption');
      if (firstCaption) {
        fields.captionFont = firstCaption.fontFamily || 'Roboto-Black';
        fields.captionSize = (firstCaption.fontSize || 48).toString();
        fields.captionColor = firstCaption.color || '#FFFF00';
      }

      const audioFilesMap = new Map<string, number>();
      const rawAudioSegments = state.tracks
        .filter(track => track.type === 'audio' && !track.isHidden)
        .flatMap(track => track.segments);
      const audioFx: Array<{ fileIndex?: number; url?: string; start: number; duration: number; sourceStart: number; volume: number }> = [];
      for (const s of rawAudioSegments) {
        const mediaItem = state.mediaLibrary.find(m => m.url === s.src)
          || (s.name ? state.mediaLibrary.find(m => m.name === s.name && m.file) : undefined);
        if (mediaItem?.file && s.src) {
          let fileIndex = audioFilesMap.get(s.src);
          if (fileIndex === undefined) {
            fileIndex = audioFilesMap.size;
            const audioLabel = s.name || mediaItem.name || 'voiceover.wav';
            const readableAudio = await resolveReadableBlob(mediaItem.file, mediaItem.url || s.src, audioLabel);
            if (exportRunIdRef.current !== runId) return;
            queuedUploads.push({ fieldName: `audioFile_${fileIndex}`, label: audioLabel, blob: readableAudio });
            audioFilesMap.set(s.src, fileIndex);
          }
          audioFx.push({
            fileIndex,
            start: s.start,
            duration: s.duration,
            sourceStart: s.sourceStart || 0,
            volume: s.volume !== undefined ? s.volume : 1.0,
          });
        } else if (s.src?.startsWith('blob:')) {
          throw new Error(`The original audio for “${s.name || 'this narration'}” is not available on this device. Please import it again, then export.`);
        } else {
          audioFx.push({
            url: s.src,
            start: s.start,
            duration: s.duration,
            sourceStart: s.sourceStart || 0,
            volume: s.volume !== undefined ? s.volume : 1.0,
          });
        }
      }
      fields.audioFx = JSON.stringify(audioFx);

      // Fast exports use about one quarter as many pixels as 1080p, making
      // them much friendlier to the entry-level render server.
      const dimensions = exportQuality === 'fast'
        ? aspectRatio === '16:9' ? ['960', '540'] : aspectRatio === '1:1' ? ['540', '540'] : ['540', '960']
        : aspectRatio === '16:9' ? ['1920', '1080'] : aspectRatio === '1:1' ? ['1080', '1080'] : ['1080', '1920'];
      fields.vw = dimensions[0];
      fields.vh = dimensions[1];
      fields.exportQuality = exportQuality;
      fields.framingMode = frameMode;

      trackEvent('export_started', {
        quality: exportQuality,
        aspect_ratio: aspectRatio,
        video_clip_count: videoTrack.segments.length,
        caption_count: captions.length,
        has_audio_track: audioFx.length > 0
      });

      if (exportRunIdRef.current !== runId) return;
      setExportStatus('Uploading your original video…');

      const totalUploadBytes = queuedUploads.reduce((sum, item) => sum + item.blob.size, 0);
      let completedUploadBytes = 0;
      const uploadedFiles: Record<string, string> = {};

      for (const item of queuedUploads) {
        if (exportRunIdRef.current !== runId) return;
        const uploadId = await uploadBlobInChunks(
          item.blob,
          item.label,
          (xhr) => { activeUploadRef.current = xhr; },
          () => exportRunIdRef.current !== runId,
          (bytesInFile) => {
            if (exportRunIdRef.current !== runId || totalUploadBytes <= 0) return;
            const loaded = Math.min(totalUploadBytes, completedUploadBytes + bytesInFile);
            const percent = Math.min(100, Math.round((loaded / totalUploadBytes) * 100));
            const uploadedMb = (loaded / (1024 * 1024)).toFixed(1);
            const totalMb = (totalUploadBytes / (1024 * 1024)).toFixed(1);
            setExportStatus(`Uploading your original video — ${percent}% (${uploadedMb} MB of ${totalMb} MB)…`);
          },
        );
        uploadedFiles[item.fieldName] = uploadId;
        completedUploadBytes += item.blob.size;
      }

      if (exportRunIdRef.current !== runId) return;
      setExportStatus('Starting your video export…');

      const submitResp = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields, uploadedFiles }),
      });
      let submitData: ExportSubmission = {};
      try { submitData = (await submitResp.json()) as ExportSubmission; } catch {}
      const submission = { ok: submitResp.ok, status: submitResp.status, data: submitData };

      if (exportRunIdRef.current !== runId) return;

      if (!submission.ok) {
        let errMsg = "Export failed";
        let errorCode = '';
        errMsg = submission.data?.error || errMsg;
        errorCode = submission.data?.code || '';
        if (submission.status === 408) {
          errMsg = 'The video upload took too long to reach the export server. Keep NexusCut open on a stable Wi-Fi connection, then try again.';
        } else if (submission.status === 413) {
          errMsg = 'This original video is larger than the 1 GB upload limit. Please export a smaller source file, then try again.';
        }
        if (submission.status === 403 && errorCode === 'EXPORT_LIMIT') {
          trackEvent('export_limit_reached', { quality: exportQuality });
          setExportLimitReached(true);
          setExportStatus(null);
          setIsExporting(false);
          return;
        }
        throw new Error(errMsg);
      }

      const { jobId, queuePosition = 1 } = submission.data;
      if (!jobId) throw new Error('The export server did not return a job ID.');
      setExportStatus(queuePosition > 1
        ? `Your export is in line — #${queuePosition}. You can keep editing while we hold your place.`
        : 'Your export is starting now. You can keep editing while it renders.');
      
      // Poll for status
      const pollStatus = async () => {
        if (exportRunIdRef.current !== runId) return;
        const controller = new AbortController();
        statusAbortRef.current = controller;
        try {
          const statusRes = await fetch(`/api/export/status?id=${jobId}`, { signal: controller.signal });
          if (exportRunIdRef.current !== runId) return;
          if (!statusRes.ok) throw new Error("Failed to get export status");
          
          const statusData = await statusRes.json() as ExportStatus;
          if (exportRunIdRef.current !== runId) return;
          
          if (statusData.status === 'completed') {
            statusAbortRef.current = null;
            const currentProjectName = useEditorStore.getState().projectName;
            const fileBase = sanitizeProjectFileBase(currentProjectName, `nexuscut_export_${jobId}`);
            const downloadFilename = `${fileBase}.mp4`;
            const nameParam = currentProjectName.trim() ? `&name=${encodeURIComponent(fileBase)}` : '';
            const downloadUrl = `/api/export/download?id=${encodeURIComponent(jobId)}${nameParam}`;
            setCompletedDownloadUrl(downloadUrl);
            setCompletedDownloadFilename(downloadFilename);
            // Trigger download via the download endpoint
            const download = document.createElement('a');
            download.href = downloadUrl;
            download.download = downloadFilename;
            download.click();
            notify('Your video export is complete!', 'success');
            trackEvent('export_completed', { quality: exportQuality, aspect_ratio: aspectRatio });
            setExportStatus(null);
            setIsExporting(false);
          } else if (statusData.status === 'error') {
            throw new Error(statusData.error || "Export failed during processing");
          } else {
            if (statusData.status === 'queued' && (statusData.queuePosition || 0) > 1) {
              setExportStatus(`Your export is in line — #${statusData.queuePosition}. You can keep editing while we hold your place.`);
            } else if (statusData.status === 'processing') {
              const progress = typeof statusData.progress === 'number' && Number.isFinite(statusData.progress) ? ` — ${Math.max(0, Math.min(99, Math.round(statusData.progress)))}%` : '';
              setExportStatus(`${statusData.stage || 'Rendering video'}${progress}. You can keep editing while it finishes.`);
            }
            // Still processing, poll again in 3 seconds
            pollTimerRef.current = setTimeout(pollStatus, 3000);
          }
        } catch (e: unknown) {
          if (exportRunIdRef.current !== runId || uploadCancelledRef.current) return;
          statusAbortRef.current = null;
          trackEvent('export_failed', { stage: 'render_or_download' });
          notify(`Export Error: ${getErrorMessage(e)}`, 'error');
          setExportStatus(null);
          setIsExporting(false);
        }
      };
      
      // Start polling
      pollTimerRef.current = setTimeout(pollStatus, 2000);
      // Notice we do NOT set isExporting(false) here, we wait for the polling to finish!
    } catch (err: unknown) {
      if (exportRunIdRef.current !== runId || uploadCancelledRef.current) {
        uploadCancelledRef.current = false;
        return;
      }
      trackEvent('export_failed', { stage: activeUploadRef.current ? 'upload' : 'preflight_or_submission' });
      notify(`Export Error: ${getErrorMessage(err)}`, 'error');
      setExportStatus(null);
      setIsExporting(false);
    }
  };

  const brandWatermarkControls = account && ['pro', 'agency'].includes(account.planTier) ? <div className="space-y-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
    <div className="flex items-center justify-between gap-3"><span className="text-xs font-black uppercase tracking-wide text-amber-300">Brand Kit</span><Link href="/brand-kit" className="text-xs font-bold text-amber-200 underline decoration-amber-500/50 underline-offset-4 hover:text-white">Edit Brand Kit</Link></div>
    {brandKit?.logoUrl ? <>
    <label className="flex items-center justify-between gap-3 text-sm font-bold text-amber-100"><span>Apply Brand Kit logo</span><input type="checkbox" checked={brandLogoEnabled} onChange={(event) => setBrandLogoEnabled(event.target.checked)} className="h-4 w-4 accent-amber-500" /></label>
    {brandLogoEnabled && <><label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Position<select value={brandLogoPosition} onChange={(event) => setBrandLogoPosition(event.target.value as typeof brandLogoPosition)} className="mt-2 w-full rounded-lg border border-neutral-700 bg-black px-3 py-2 text-sm normal-case text-white"><option value="top-left">Top left</option><option value="top-right">Top right</option><option value="bottom-left">Bottom left</option><option value="bottom-right">Bottom right</option></select></label><label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Size — {brandLogoSize}%<input type="range" min="8" max="35" value={brandLogoSize} onChange={(event) => setBrandLogoSize(Number(event.target.value))} className="mt-2 w-full accent-amber-500" /></label><label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Opacity — {brandLogoOpacity}%<input type="range" min="20" max="100" value={brandLogoOpacity} onChange={(event) => setBrandLogoOpacity(Number(event.target.value))} className="mt-2 w-full accent-amber-500" /></label></>}
    </> : <p className="text-xs leading-5 text-neutral-400">Add a logo, caption colors, and custom font to unlock brand controls here.</p>}
  </div> : null;

  return (
    <div className="h-full w-full flex flex-col bg-black overflow-hidden font-sans rounded-2xl border border-neutral-800 shadow-2xl relative">
      {isShortsSetup && (
        <div className="absolute left-1/2 top-3 z-[70] flex w-[min(92%,38rem)] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-950/95 px-4 py-2.5 text-sm text-emerald-100 shadow-xl backdrop-blur">
          <span><strong>YouTube Shorts setup is ready.</strong> Your canvas is set to vertical 9:16.</span>
          <button onClick={() => setIsShortsSetup(false)} className="text-emerald-200 hover:text-white" aria-label="Dismiss YouTube Shorts setup">×</button>
        </div>
      )}
      
      {/* ---------------- MOBILE LAYOUT ---------------- */}
      <div className="flex xl:hidden flex-col h-full w-full relative">
        
         {/* Compact workspace header: project format, history and export stay available. */}
         <div className="h-14 w-full bg-neutral-950 border-b border-neutral-800 flex items-center gap-1.5 px-2.5 sm:px-4 flex-shrink-0 z-10">
            <Link href="/" aria-label="Return to NexusCut home" title="Return to NexusCut home" className="min-w-0 flex-1 flex items-center gap-1.5 hover:opacity-80 transition-opacity">
              <img src="/logo.jpg" alt="NexusCut" className="w-7 h-7 rounded-lg object-cover border border-neutral-800 shrink-0" />
              <span className="font-bold text-sm bg-gradient-to-r from-indigo-400 to-purple-500 bg-clip-text text-transparent truncate">NexusCut</span>
            </Link>
            <select aria-label="Video format" value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')} className="w-[62px] sm:w-[78px] rounded-md border border-neutral-700 bg-neutral-900 px-1.5 py-1.5 text-[10px] font-bold text-neutral-200 outline-none">
              <option value="9:16">9:16</option><option value="16:9">16:9</option><option value="1:1">1:1</option>
            </select>
            <button onClick={undo} disabled={past.length === 0} aria-label="Undo" className="grid h-8 w-8 place-items-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white disabled:opacity-30"><Undo className="h-4 w-4" /></button>
            <button onClick={redo} disabled={future.length === 0} aria-label="Redo" className="grid h-8 w-8 place-items-center rounded-md text-neutral-400 hover:bg-white/10 hover:text-white disabled:opacity-30"><Redo className="h-4 w-4" /></button>
            <button onClick={handleStartOver} aria-label="Start over" title="Start over (clear timeline & media)" className="grid h-8 w-8 place-items-center rounded-md text-rose-400 hover:bg-rose-500/15 hover:text-rose-200"><Trash2 className="h-4 w-4" /></button>
            <button onClick={handleLocalSave} aria-label="Save project" title="Save a project backup" className="grid h-8 w-8 place-items-center rounded-md text-emerald-300 hover:bg-emerald-500/15 hover:text-emerald-100"><Save className="h-4 w-4" /></button>
            <label aria-label="Load project" title="Open a saved project (.json)" className="relative grid h-8 w-8 cursor-pointer place-items-center rounded-md text-sky-300 hover:bg-sky-500/15 hover:text-sky-100">
              <Upload className="h-4 w-4" />
              <input
                type="file"
                aria-label="Choose a saved NexusCut project file"
                className="sr-only"
                onChange={handleLoadProjectFile}
              />
            </label>
            <Link href="/account" aria-label={account?.authenticated ? 'Open account' : 'Log in'} className="shrink-0 rounded-md border border-neutral-700 bg-neutral-900 px-2 py-2 text-[10px] font-bold text-neutral-200 transition-colors hover:border-indigo-500 hover:text-white">
              {account?.authenticated ? 'Account' : 'Log in'}
            </Link>
           {isExporting ? (
             <button
               onClick={cancelExport}
               className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-all"
             >
               Cancel export
             </button>
           ) : (
             <button 
               onClick={() => setIsExportSheetOpen(true)} 
               className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold transition-all"
             >
               Export
             </button>
           )}
        </div>

        {/* Mobile Project Name Bar: always visible so projects are easy to identify, save, and export */}
        <div className="h-9 w-full bg-neutral-950/95 border-b border-neutral-800/80 flex items-center gap-2 px-3 flex-shrink-0 z-10">
          <Pencil className="h-3.5 w-3.5 text-neutral-500 shrink-0" />
          <input
            type="text"
            value={projectName.trim().toLowerCase() === 'untitled project' ? '' : projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="Name your project..."
            aria-label="Project name"
            className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-white placeholder:text-neutral-500 focus:outline-none"
          />
          {projectName.trim() && projectName.trim().toLowerCase() !== 'untitled project' && (
            <button
              type="button"
              onClick={() => setProjectName('')}
              aria-label="Clear project name"
              className="rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        
        {/* The preview and timeline are the workspace. On a landscape tablet they
            sit side by side, preventing either from being hidden below the fold. */}
        <div className="min-h-0 flex flex-1 flex-col bg-neutral-950">
        <div className="z-10 h-[32dvh] min-h-[120px] w-full flex-shrink-0 bg-neutral-950 p-2 sm:h-[38dvh] sm:min-h-[210px] sm:p-3 landscape:h-[42dvh] landscape:min-h-[150px]">
          <ResponsiveCanvas mobile />
        </div>

        {/* Timeline */}
        <div className="min-h-0 flex-1 w-full border-t border-neutral-800 relative z-10 overflow-hidden bg-neutral-950">
          <Timeline />
        </div>
        </div>

        {/* Bottom Action Bar */}
        <MobileActionBar 
          onOpenSidebar={() => setIsSidebarSheetOpen(true)}
          onOpenProperties={() => setIsPropertiesSheetOpen(true)}
        />

        {/* Mobile Drawers */}
        <MobileBottomSheet
          isOpen={isSidebarSheetOpen}
          onClose={() => {
            if (!useEditorStore.getState().isRecordingVoiceover) setIsSidebarSheetOpen(false);
          }}
          title="Tools & Media"
        >
          <Sidebar onMobileActionComplete={handleMobileAction} />
        </MobileBottomSheet>

        <MobileBottomSheet isOpen={isPropertiesSheetOpen} onClose={() => setIsPropertiesSheetOpen(false)} title="Properties">
          <PropertiesPanel onDone={() => setIsPropertiesSheetOpen(false)} />
        </MobileBottomSheet>
        <MobileBottomSheet isOpen={isExportSheetOpen} onClose={() => setIsExportSheetOpen(false)} title="Export video">
          <div className="space-y-5 p-5">
            <div>
              <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-neutral-400">Project name</label>
              <input
                type="text"
                value={projectName.trim().toLowerCase() === 'untitled project' ? '' : projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Name your project..."
                aria-label="Export project name"
                className="w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div><label className="mb-2 block text-xs font-bold uppercase tracking-wide text-neutral-400">Format</label><select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')} className="w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white"><option value="9:16">9:16 Vertical</option><option value="16:9">16:9 Horizontal</option><option value="1:1">1:1 Square</option></select></div>
            <div><label className="mb-2 block text-xs font-bold uppercase tracking-wide text-neutral-400">Framing</label><select value={frameMode} onChange={(e) => setFrameMode(e.target.value as 'fit' | 'fill')} className="w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white"><option value="fill">Fill screen (crop edges)</option><option value="fit">Fit whole video (black space)</option></select></div>
            <div><label className="mb-2 block text-xs font-bold uppercase tracking-wide text-neutral-400">Export speed</label><select value={exportQuality} onChange={(e) => setExportQuality(e.target.value as 'fast' | 'high')} className="w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white"><option value="fast">Fast — 540p (recommended)</option><option value="high">High quality</option></select></div>
            {brandWatermarkControls}
            <button onClick={() => { setIsExportSheetOpen(false); handleExport(); }} disabled={isExporting} className="w-full rounded-xl bg-indigo-600 px-4 py-4 text-sm font-bold text-white transition-colors hover:bg-indigo-500 disabled:opacity-60">{isExporting ? (exportStatus?.startsWith('Uploading') ? 'Uploading video…' : 'Export in queue…') : 'Start export'}</button>
          </div>
        </MobileBottomSheet>

      </div>

      {/* ---------------- DESKTOP LAYOUT ---------------- */}
      <div className="hidden xl:flex flex-col h-full w-full">
        {/* Top Navbar for Editor */}
        <div className="h-14 w-full bg-neutral-950 border-b border-neutral-800 flex items-center px-3 flex-shrink-0 gap-2">
          <Link href="/" aria-label="Return to NexusCut home" title="Return to NexusCut home" className="flex-shrink-0 flex items-center gap-2 hover:opacity-80 transition-opacity">
            <img src="/logo.jpg" alt="NexusCut" className="w-8 h-8 rounded-lg object-cover border border-neutral-800 shrink-0" />
            <span className="text-base font-bold bg-gradient-to-r from-indigo-400 to-purple-500 bg-clip-text text-transparent">NexusCut</span>
          </Link>
          {/* Keep the two framing controls outside the horizontally scrollable
              project toolbar. They are essential when recording a tutorial and
              must remain completely visible on laptop-sized desktop screens. */}
          <div className="flex shrink-0 items-center gap-1.5">
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')}
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs font-semibold text-neutral-300 hover:border-neutral-500 focus:border-indigo-500 focus:outline-none transition-colors"
              title="Video format"
            >
              <option value="9:16">9:16</option>
              <option value="16:9">16:9</option>
              <option value="1:1">1:1</option>
            </select>
            <select
              value={frameMode}
              onChange={(e) => setFrameMode(e.target.value as 'fit' | 'fill')}
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs font-semibold text-neutral-300 hover:border-neutral-500 focus:border-indigo-500 focus:outline-none transition-colors"
              title="Fill crops the edges to fill the canvas. Fit keeps the complete video with black space."
            >
              <option value="fill">Fill screen</option>
              <option value="fit">Fit whole video</option>
            </select>
          </div>
          <div className="min-w-0 flex-1 flex items-center justify-between gap-2 overflow-x-auto custom-scrollbar">
          <div className="flex items-center gap-2 flex-shrink-0">
            <div className="flex items-center gap-1">
              <button 
                onClick={undo}
                disabled={past.length === 0}
                className="w-7 h-7 rounded hover:bg-white/10 flex items-center justify-center text-neutral-400 disabled:opacity-30 transition-colors"
              >
                <Undo className="w-4 h-4" />
              </button>
              <button 
                onClick={redo}
                disabled={future.length === 0}
                className="w-7 h-7 rounded hover:bg-white/10 flex items-center justify-center text-neutral-400 disabled:opacity-30 transition-colors"
              >
                <Redo className="w-4 h-4" />
              </button>
            </div>
            <div className="h-4 w-[1px] bg-neutral-800" />
            <button onClick={() => setShowStartHere((visible) => !visible)} className="px-2 py-1 rounded-full bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 border border-emerald-500/30 text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5" /> Click here to start
            </button>
            <label className="flex items-center gap-1.5 rounded-lg border border-neutral-800 bg-neutral-900/70 px-2 py-1 focus-within:border-indigo-500 transition-colors">
              <Pencil className="w-3 h-3 text-neutral-500 shrink-0" />
              <input 
                type="text" 
                value={projectName.trim().toLowerCase() === 'untitled project' ? '' : projectName} 
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Name your project..."
                aria-label="Project name"
                title="Project name"
                className="w-36 text-xs font-semibold text-neutral-200 bg-transparent focus:outline-none placeholder:text-neutral-500"
              />
            </label>
            <button 
              onClick={handleStartOver}
              className="px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs font-medium transition-colors flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" /> Start Over
            </button>
            <button
              type="button"
              onClick={() => void handleLocalSave()}
              disabled={isSavingLocal}
              className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-200 border border-emerald-500/30 text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:cursor-wait disabled:opacity-60"
              title="Save a local project file. Recorded voiceovers are included; keep imported media available to relink."
            >
              <Save className="w-3.5 h-3.5" /> {isSavingLocal ? 'Saving…' : 'Save project'}
            </button>
          </div>
          
          <div className="flex items-center gap-2 flex-shrink-0">
            <select
              value={exportQuality}
              onChange={(e) => setExportQuality(e.target.value as 'fast' | 'high')}
              disabled={isExporting}
              className="px-2.5 py-1 rounded-lg bg-neutral-900 border border-neutral-700 text-neutral-300 text-xs font-semibold hover:border-neutral-500 focus:border-indigo-500 focus:outline-none transition-colors disabled:opacity-60"
              title="Fast 540p exports more quickly; High quality uses the best available resolution."
            >
              <option value="fast">Fast (540p)</option>
              <option value="high">High quality</option>
            </select>

            <Link 
              href="/tutorial"
              className="px-2.5 py-1 rounded-full bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 border border-blue-500/30 text-xs font-bold transition-all flex items-center gap-1.5"
            >
              <BookOpen className="w-3.5 h-3.5" /> Tutorial
            </Link>
            <button onClick={() => { setFeedbackType('general'); setShowFeedback(true); }} className="hidden lg:flex px-2.5 py-1 rounded-full bg-violet-600/20 hover:bg-violet-600/40 text-violet-300 border border-violet-500/30 text-xs font-bold transition-all items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" /> Feedback
            </button>

            <button className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-neutral-300 text-xs font-medium transition-colors flex items-center gap-1.5 relative">
              <Upload className="w-3.5 h-3.5" /> Load project
              <input 
                id="nexuscut-local-project-loader"
                type="file" 
                aria-label="Choose a NexusCut project file"
                className="absolute inset-0 opacity-0 cursor-pointer"
                onChange={handleLoadProjectFile}
              />
            </button>
            <button 
              onClick={handleCloudSync}
              disabled={isSyncing}
              className={`px-2.5 py-1 rounded ${isSyncing ? 'bg-indigo-900/50 cursor-wait' : 'bg-indigo-600/20 hover:bg-indigo-600/40'} text-indigo-300 border border-indigo-500/30 text-xs font-medium transition-colors flex items-center gap-1.5`}
            >
              <UploadCloud className="w-3.5 h-3.5" /> {isSyncing ? 'Syncing...' : 'Cloud Sync'}
            </button>
            
            <div className="w-7 h-7 rounded-full bg-indigo-600 flex items-center justify-center text-white relative group cursor-pointer">
              <User className="w-3.5 h-3.5" />
              <div className="absolute top-full right-0 pt-2 w-48 opacity-0 group-hover:opacity-100 pointer-events-none group-hover:pointer-events-auto transition-opacity z-50 flex flex-col">
                <div className="bg-neutral-900 border border-neutral-800 rounded-lg shadow-xl overflow-hidden flex flex-col">
                  <div className="px-4 py-3 border-b border-neutral-800">
                    <p className="truncate text-sm font-semibold text-white">{account?.authenticated ? account.email : 'Not signed in'}</p>
                    <p className="text-xs capitalize text-neutral-400">{account?.authenticated ? `${account.planTier} plan` : 'Free local session'}</p>
                  </div>
                  <Link href="/account" className="px-4 py-2 text-left text-sm text-neutral-300 hover:bg-neutral-800 hover:text-white transition-colors">My Account</Link>
                  <Link href="/downloads" className="px-4 py-2 text-left text-sm text-neutral-300 hover:bg-neutral-800 hover:text-white transition-colors">My Downloads</Link>
                  <Link href="/marketplace" className="px-4 py-2 text-left text-sm text-neutral-300 hover:bg-neutral-800 hover:text-white transition-colors">Marketplace</Link>
                  <button onClick={async () => {
                    try {
                      const res = await fetch('/api/stripe/portal', { method: 'POST' });
                      const data = await res.json();
                      if (data.url) {
                        window.location.href = data.url;
                      } else {
                        notify(data.error || 'No active subscription found.', 'error');
                      }
                    } catch {
                      notify('Failed to load billing portal.', 'error');
                    }
                  }} className="px-4 py-2 text-left text-sm text-neutral-300 hover:bg-neutral-800 hover:text-white transition-colors">Manage Subscription</button>
                  <button onClick={() => {
                    fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
                      router.push('/');
                      router.refresh();
                    });
                  }} className="px-4 py-2 text-left text-sm text-rose-400 hover:bg-neutral-800 hover:text-rose-300 transition-colors border-t border-neutral-800">Sign Out</button>
                </div>
              </div>
            </div>
          </div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            {account && ['pro', 'agency'].includes(account.planTier) && <Link href={account.planTier === 'agency' ? '/agency' : '/brand-kit'} className="flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-bold text-amber-200 transition-all hover:bg-amber-500/20 hover:text-white"><Briefcase className="h-3.5 w-3.5" />{account.planTier === 'agency' ? 'Client Kits' : 'Brand Kit'}</Link>}
            <button 
              onClick={openGrowthMode}
              className="px-2.5 py-1 rounded-full bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition-all flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" /> Growth Mode <span className="text-[10px] uppercase text-amber-300">Pro</span>
            </button>
            {isExporting ? (
              <button
                onClick={cancelExport}
                className="px-3.5 py-1.5 rounded-full bg-red-600/90 hover:bg-red-500 text-white border border-red-400/40 text-xs font-bold transition-all flex items-center gap-1.5 shadow-lg shadow-red-950/30"
              >
                <X className="w-3.5 h-3.5" /> Cancel export
              </button>
            ) : (
              <button 
                onClick={() => setIsExportSheetOpen(true)}
                className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 shadow-lg shadow-indigo-900/20 text-white border border-indigo-500/30 text-xs font-bold transition-all flex items-center gap-1.5"
              >
                Export Video
              </button>
            )}
          </div>
        </div>

        {/* Main Editor Body */}
        <div className="flex-1 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden">
          
          {/* Center Canvas Area (Moved to top on mobile via order) */}
          <div className="order-1 md:order-2 w-full md:flex-1 p-1 bg-neutral-950 flex flex-col min-h-[40vh] md:min-h-0 flex-shrink-0">
            <ResponsiveCanvas mobile={false} />
          </div>

          {/* Left Sidebar Tools */}
          <div className="order-2 md:order-1 w-full md:w-auto flex-shrink-0 h-[50vh] md:h-auto">
            <Sidebar onMobileActionComplete={handleMobileAction} />
          </div>

          {/* Right Properties Panel */}
          <div className="order-3 w-full md:w-auto flex-shrink-0 h-[50vh] md:h-auto">
            <PropertiesPanel />
          </div>
        </div>

        {/* Bottom Timeline */}
        <div className="h-[40vh] md:h-[30%] min-h-[220px] flex-shrink-0 relative z-10 border-t border-neutral-800">
          <Timeline />
        </div>
      </div>

      {/* Desktop export settings: quality must be chosen at the moment a user
          exports, not hidden in an overflowing toolbar. */}
      {isExportSheetOpen && (
        <div className="fixed inset-0 z-[80] hidden lg:flex items-center justify-center bg-black/70 p-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="export-settings-title">
          <button className="absolute inset-0 cursor-default" aria-label="Close export settings" onClick={() => setIsExportSheetOpen(false)} />
          <div className="relative w-full max-w-md rounded-2xl border border-neutral-700 bg-neutral-900 p-6 shadow-2xl">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 id="export-settings-title" className="text-lg font-bold text-white">Export video</h2>
                <p className="mt-1 text-sm text-neutral-400">Choose your format and quality before rendering.</p>
              </div>
              <button onClick={() => setIsExportSheetOpen(false)} className="rounded-lg p-2 text-neutral-400 hover:bg-neutral-800 hover:text-white" aria-label="Close export settings"><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-4">
              <label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Project name
                <input
                  type="text"
                  value={projectName.trim().toLowerCase() === 'untitled project' ? '' : projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="Name your project..."
                  aria-label="Export project name"
                  className="mt-2 w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold normal-case text-white placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none"
                />
              </label>
              <label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Format
                <select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')} className="mt-2 w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white">
                  <option value="9:16">9:16 Vertical</option><option value="16:9">16:9 Horizontal</option><option value="1:1">1:1 Square</option>
                </select>
              </label>
              <label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Framing
                <select value={frameMode} onChange={(e) => setFrameMode(e.target.value as 'fit' | 'fill')} className="mt-2 w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white">
                  <option value="fit">Fit whole video — keeps everything visible</option><option value="fill">Fill screen — crops the edges</option>
                </select>
              </label>
              <label className="block text-xs font-bold uppercase tracking-wide text-neutral-400">Export quality
                <select value={exportQuality} onChange={(e) => setExportQuality(e.target.value as 'fast' | 'high')} className="mt-2 w-full rounded-xl border border-neutral-700 bg-black px-4 py-3 text-sm font-semibold text-white">
                  <option value="fast">Fast — 540p (recommended)</option><option value="high">High quality — 1080p</option>
                </select>
              </label>
              <p className="rounded-lg bg-neutral-950 px-3 py-2 text-xs leading-5 text-neutral-400">Fast is best for drafts. Choose High quality for videos you plan to publish.</p>
              {brandWatermarkControls}
              <button onClick={() => { setIsExportSheetOpen(false); handleExport(); }} disabled={isExporting} className="w-full rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white transition-colors hover:bg-indigo-500 disabled:opacity-60">{isExporting ? (exportStatus?.startsWith('Uploading') ? 'Uploading video…' : 'Export in queue…') : 'Start export'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Export status stays out of the way so the user can continue editing. */}
      {isExporting && (
        <div className="absolute left-1/2 top-16 z-50 flex w-[min(92%,40rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-xl border border-indigo-400/30 bg-indigo-950/95 px-4 py-3 text-center text-sm text-indigo-100 shadow-xl backdrop-blur" role="status">
          <span>
            <span className="mr-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-indigo-300/30 border-t-indigo-200 align-[-1px]" />
            {exportStatus || 'Preparing your video for upload…'}
          </span>
          <button
            onClick={cancelExport}
            className="rounded-lg border border-red-400/50 bg-red-500/20 px-3 py-1 text-xs font-bold text-red-100 transition-colors hover:bg-red-500/35"
          >
            Cancel export
          </button>
        </div>
      )}

      {!isExporting && completedDownloadUrl && (
        <div className="absolute left-1/2 top-16 z-50 flex w-[min(92%,34rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-3 rounded-xl border border-emerald-400/40 bg-emerald-950/95 px-4 py-3 text-center text-sm text-emerald-100 shadow-xl backdrop-blur" role="status">
          <span className="font-medium">Your exported video is ready.</span>
          <a
            href={completedDownloadUrl}
            download={completedDownloadFilename}
            className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-neutral-950 transition-colors hover:bg-emerald-400"
          >
            Download MP4
          </a>
          <button
            type="button"
            onClick={() => setCompletedDownloadUrl(null)}
            className="rounded-lg p-1 text-emerald-300 hover:bg-emerald-900/60 hover:text-white"
            aria-label="Dismiss download banner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {exportLimitReached && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="export-limit-title">
          <div className="w-full max-w-md rounded-2xl border border-indigo-400/30 bg-neutral-900 p-7 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-amber-400/15 text-amber-300">
              <Crown className="h-6 w-6" />
            </div>
            <h2 id="export-limit-title" className="text-xl font-bold text-white">Your free exports are used</h2>
            <p className="mt-2 text-sm leading-6 text-neutral-300">You’ve used this month’s 10 free exports. Upgrade to Creator for unlimited 1080p exports, or wait for the allowance to reset next month.</p>
            <div className="mt-6 flex gap-3">
              <button onClick={() => setExportLimitReached(false)} className="flex-1 rounded-xl border border-neutral-700 px-4 py-3 text-sm font-bold text-neutral-200 transition-colors hover:bg-neutral-800">Not now</button>
              <Link href="/pricing" className="flex-1 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-indigo-500">View Creator plan</Link>
            </div>
          </div>
        </div>
      )}

      {showStartHere && (
        <div className="absolute right-4 top-20 z-40 hidden md:block w-80 rounded-xl border border-indigo-400/25 bg-neutral-900/95 p-4 shadow-xl backdrop-blur">
          <button onClick={() => setShowStartHere(false)} className="absolute right-2 top-2 rounded p-1 text-neutral-500 hover:bg-white/10 hover:text-white" aria-label="Dismiss start guide"><X className="h-4 w-4" /></button>
          <p className="pr-5 text-sm font-bold text-white">Start here</p>
          <ol className="mt-2 space-y-1 text-xs leading-5 text-neutral-300"><li>1. Open Media and upload a video.</li><li>2. Drag it to the timeline. Drag either end of the clip inward to shorten it. Use Split to cut it into two clips.</li><li>3. Use Auto Captions or add text.</li><li>4. Export and check the result.</li></ol>
          <button onClick={() => { setFeedbackType('general'); setShowFeedback(true); }} className="mt-3 text-xs font-bold text-indigo-300 hover:text-indigo-200">Something confusing? Send feedback →</button>
        </div>
      )}

      {showGrowthWizard && <GrowthModeWizard onClose={() => setShowGrowthWizard(false)} />}
      {showFeedback && <FeedbackModal initialType={feedbackType} onClose={() => setShowFeedback(false)} />}
      
      <TransitionModal 
        isOpen={transitionModalOpen}
        onClose={() => setTransitionModalOpen(false)}
        transitionType={transitionModalType}
        onSave={(duration) => {
          if (transitionTargetSegmentId) {
            useEditorStore.getState().updateSegment('video-1', transitionTargetSegmentId, {
              transitionOut: { type: transitionModalType, duration }
            });

          }
          setTransitionModalOpen(false);
        }}
      />

    </div>
  );
}
