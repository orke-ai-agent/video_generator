const http = require('http');
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const fs = require('fs');
const path = require('path');

const {
  BUILD_DIR,
  HOST,
  PORT,
  STORAGE_DIR,
  aspectRatioPresets,
  defaultWorkflowSettings,
  publicConfig,
  thumbnailStylePresets,
} = require('./server/config');
const { createLogger, sanitizeForLog, truncate } = require('./server/logger');
const {
  generateAudio,
  generateNativeThumbnailBlueprint,
  generateNativeVideoMetadata,
  planOrchestrationActions,
  generatePreviewImage,
  generateSound,
  generateVideo,
  planScenes,
  researchWithGoogleSearch,
  rewriteSceneStep,
  rewriteThumbnailImagePrompt,
  translateThumbnailTextForDub,
  translateScenesForDub,
  translateVideoMetadataForDub,
} = require('./server/ai');
const {
  createGeneration,
  deleteWorkflow,
  deleteProjectFiles,
  deleteScene,
  getProject,
  insertDubExport,
  insertEvent,
  insertLibraryItem,
  insertProject,
  replaceProjectTasks,
  insertWorkflow,
  insertScene,
  listProjects,
  listLibraryItems,
  listWorkflows,
  readDubExport,
  readLibraryItem,
  readGeneration,
  readWorkflow,
  replaceScenes,
  selectedGeneration,
  updateDubExport,
  updateGeneration,
  updateLibraryItem,
  updateProject,
  updateProjectTask,
  upsertProjectMemoryEntry,
  updateWorkflow,
  updateScene,
} = require('./server/database');
const { createScenarioDirector } = require('./server/agent/orchestrator');
const {
  absoluteAssetPath,
  assembleProjectMedia,
  conformAudioToDuration,
  conformVideoToDuration,
  downloadToProjectAsset,
  mixAudioTracks,
  muxVideoWithAudio,
  probeDurationSeconds,
  runProcess,
  saveBytesToLibraryAsset,
  saveBytesToProjectAsset,
  trimAudioFile,
  writeConcatList,
} = require('./server/media');
const {
  deriveRequestedSceneCount,
  ensureDir,
  estimateSpeechSeconds,
  normalizeLibraryItemKind,
  normalizeStringIdList,
  parseRequestedDurationSeconds,
  normalizeWorkflowSettings,
  randomId,
  writeJson,
} = require('./server/utils');
const { createTelegramBot } = require('./server/telegram/bot');
const { createTelegramNotifier } = require('./server/telegram/notifier');
const { createOrchestratorSocketClient } = require('../shared/orchestrator_socket_client');

ensureDir(STORAGE_DIR);

const app = express();
const log = createLogger('server');
const scenarioDirector = createScenarioDirector({ logger: log });
const activeProjectRuns = new Map();
const telegramNotifier = createTelegramNotifier();
const orchestratorSocket = createOrchestratorSocketClient({
  logger: {
    event(scope, eventName, details) {
      log.info(`[${scope}] ${eventName}`, details);
    },
    warn(scope, eventName, details) {
      log.info(`[${scope}] ${eventName}`, details);
    },
  },
  agentType: 'video_generation_agent',
  instanceId: `${HOST}:${PORT}`,
  host: process.env.ORCHESTRATOR_SOCKET_HOST || '',
  port: process.env.ORCHESTRATOR_SOCKET_PORT || '',
});

function summarizeProjectForOrchestrator(project) {
  return {
    id: project?.id || '',
    title: project?.title || '',
    status: project?.status || '',
    workflowId: project?.workflowId || '',
    workflowTitle: project?.workflowTitle || '',
    sceneCount: Array.isArray(project?.scenes) ? project.scenes.length : 0,
    taskCount: Array.isArray(project?.tasks) ? project.tasks.length : 0,
    updatedAt: project?.updatedAt || '',
  };
}

function activateProjectSocket(projectId, meta = {}) {
  const project = getProject(projectId);
  orchestratorSocket.activateEntity('project', projectId, {
    ...meta,
    project: summarizeProjectForOrchestrator(project),
  });
}

function deactivateProjectSocket(projectId, meta = {}) {
  const project = getProject(projectId);
  orchestratorSocket.deactivateEntity('project', projectId, {
    ...meta,
    project: summarizeProjectForOrchestrator(project),
  });
}

function normalizeVoiceChoice(value, fallback = 'leo') {
  const normalized = String(value || '').trim().toLowerCase();
  return ['leo', 'una', 'rex', 'ara'].includes(normalized) ? normalized : fallback;
}

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(cors());
app.use(compression({ threshold: '1kb' }));

function summarizeProjectForLog(project) {
  if (!project || typeof project !== 'object') return project;
  return {
    id: project.id || null,
    title: project.title || null,
    status: project.status || null,
    sceneCount: Array.isArray(project.scenes) ? project.scenes.length : project.sceneCount || 0,
    finalVideoPath: project.finalVideoPath || null,
    finalAudioPath: project.finalAudioPath || null,
    updatedAt: project.updatedAt || null,
  };
}

function summarizePayloadForLog(payload) {
  if (!payload || typeof payload !== 'object') return sanitizeForLog(payload);
  const next = { ...payload };
  if (typeof next.scriptText === 'string') {
    next.scriptText = `<text:${next.scriptText.length} chars>`;
  }
  if (next.workflow && typeof next.workflow === 'object') {
    next.workflow = {
      language: next.workflow.language || null,
      voice: next.workflow.voice || null,
      speechEmotion: next.workflow.speechEmotion || null,
      aspectRatio: next.workflow.aspectRatio || null,
      scriptStyle: next.workflow.scriptStyle || null,
      plannerTemperature: next.workflow.plannerTemperature ?? null,
      plannerModel: next.workflow.plannerModel || null,
      previewImageModel: next.workflow.previewImageModel || null,
      soundModel: next.workflow.soundModel || null,
      videoModel: next.workflow.videoModel || null,
      speechVolume: next.workflow.speechVolume ?? null,
      backgroundSoundVolume: next.workflow.backgroundSoundVolume ?? null,
      plannerSystemPromptPreview: truncate(
        String(next.workflow.plannerSystemPrompt || ''),
      ),
      plannerPromptAddonPreview: truncate(
        String(next.workflow.plannerPromptAddon || ''),
      ),
      previewStylePromptPreview: truncate(
        String(next.workflow.previewStylePrompt || ''),
      ),
      libraryCharacterCount: Array.isArray(next.workflow.libraryCharacterIds)
        ? next.workflow.libraryCharacterIds.length
        : 0,
      libraryLocationCount: Array.isArray(next.workflow.libraryLocationIds)
        ? next.workflow.libraryLocationIds.length
        : 0,
    };
  }
  if (next.project) {
    next.project = summarizeProjectForLog(next.project);
  }
  if (Array.isArray(next.projects)) {
    next.projects = next.projects.map((item) => summarizeProjectForLog(item));
  }
  return sanitizeForLog(next);
}

function shouldLogRequest(req) {
  if (req.path.startsWith('/storage/')) return false;
  if (req.method !== 'GET') return true;
  return req.path === '/api/projects' || /^\/api\/projects\/[^/]+$/.test(req.path);
}

app.use((req, res, next) => {
  if (!shouldLogRequest(req)) {
    next();
    return;
  }
  const startedAt = Date.now();
  const body = req.body && Object.keys(req.body).length ? summarizePayloadForLog(req.body) : undefined;
  log.info(`HTTP ${req.method} ${req.originalUrl} request`, body);

  const originalJson = res.json.bind(res);
  res.json = (payload) => {
    log.info(
      `HTTP ${req.method} ${req.originalUrl} response ${res.statusCode} ${Date.now() - startedAt}ms`,
      summarizePayloadForLog(payload),
    );
    return originalJson(payload);
  };
  next();
});

function autonomyTextFromInput(input, fallback) {
  const value = String(input ?? fallback ?? '').trim();
  return value || String(defaultWorkflowSettings().autonomyMode || 'can_ask_questions').trim();
}

function canonicalWorkflowSettings(rawSettings, autonomyFallback) {
  const autonomyMode = autonomyTextFromInput(
    rawSettings?.autonomyMode,
    autonomyFallback,
  );
  return normalizeWorkflowSettings(
    {
      ...(rawSettings || {}),
      autonomyMode,
    },
    defaultWorkflowSettings(),
    aspectRatioPresets,
  );
}

function workflowSettingsFromRequest(body, fallbackSettings, fallbackAutonomyMode) {
  const rawWorkflow =
    body?.workflow && typeof body.workflow === 'object'
      ? body.workflow
      : body?.config && typeof body.config === 'object'
      ? body.config
      : fallbackSettings || {};
  const autonomyMode = autonomyTextFromInput(
    body?.autonomyMode,
    rawWorkflow?.autonomyMode ?? fallbackAutonomyMode,
  );
  return canonicalWorkflowSettings(rawWorkflow, autonomyMode);
}

function compactText(value) {
  return String(value || '').trim();
}

function buildProjectTitleFromInput(body = {}) {
  const explicitTitle = compactText(body.title);
  if (explicitTitle) {
    return explicitTitle;
  }

  const source =
    compactText(body.topic) ||
    compactText(body.prompt) ||
    compactText(body.instruction) ||
    'Generated video';

  const normalized = source.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return 'Generated video';
  }
  if (normalized.length <= 80) {
    return normalized;
  }
  return `${normalized.slice(0, 77).trimEnd()}...`;
}

function buildGenerationInstruction(body = {}) {
  const explicitInstruction =
    compactText(body.instruction) || compactText(body.prompt);
  if (explicitInstruction) {
    return explicitInstruction;
  }

  const topic = compactText(body.topic);
  if (!topic) {
    return '';
  }

  return `Create a complete video about ${topic}. Proceed without questions unless blocked by a system or provider error.`;
}

function ensureInternalGeneralWorkflow() {
  const existing = listWorkflows().find(
    (workflow) => compactText(workflow.title).toLowerCase() === 'general',
  );
  if (existing) {
    return canonicalWorkflowRecord(existing);
  }

  return insertWorkflow({
    id: randomId('workflow'),
    title: 'General',
    description: 'Internal workflow for API-driven video generation.',
    autonomyMode: 'act_without_questions',
    settings: canonicalWorkflowSettings(
      {
        ...defaultWorkflowSettings(),
        autonomyMode: 'act_without_questions',
      },
      'act_without_questions',
    ),
  });
}

function resolveWorkflowRecordForProject(body = {}) {
  const workflowId = compactText(body.workflowId);
  if (!workflowId) {
    return ensureInternalGeneralWorkflow();
  }

  return readWorkflow(workflowId);
}

function serializeProjectSummary(project) {
  if (!project) {
    return null;
  }

  return {
    id: project.id,
    title: project.title,
    status: project.status,
    sceneCount: Array.isArray(project.scenes) ? project.scenes.length : 0,
    taskCount: Array.isArray(project.tasks) ? project.tasks.length : 0,
    finalVideoPath: project.finalVideoPath || null,
    finalVideoUrl: project.finalVideoUrl || null,
    finalAudioUrl: project.finalAudioUrl || null,
    nativeSubtitlesUrl: project.nativeSubtitlesUrl || null,
    updatedAt: project.updatedAt,
  };
}

async function startProjectInstructionRun(project, body = {}) {
  if (!project) {
    throw new Error('Project not found.');
  }

  const instruction = buildGenerationInstruction(body);
  if (!instruction) {
    throw new Error('Instruction is required.');
  }

  event('info', 'chat-user', instruction, { instruction }, project.id);

  const instructionDurationSeconds =
    Number(body?.targetDurationSeconds || 0) > 0
      ? Number(body.targetDurationSeconds)
      : parseRequestedDurationSeconds(instruction);
  const workflow = workflowSettingsFromRequest(
    body,
    canonicalProjectWorkflow(project),
    project.workflowAutonomyMode,
  );
  if (hasActiveProjectRun(project.id)) {
    const conflict = new Error('This project already has an orchestration run in progress.');
    conflict.statusCode = 409;
    throw conflict;
  }

  const refreshedProject = normalizePersistedWorkflow(getProject(project.id));
  const summary = scenarioDirector.summarizeInstruction({
    project: refreshedProject,
    instruction,
  });
  const plan = await planOrchestrationActions({
    project: refreshedProject,
    workflow,
    instruction,
    recentChatHistory: recentChatHistory(refreshedProject),
  });
  const orchestrationRun = expandPlannedActionsToTasks(
    refreshedProject,
    plan.actions.map((action) => ({
      ...action,
      payload: {
        ...(action.payload || {}),
        instruction,
        instructionDurationSeconds:
          instructionDurationSeconds > 0 ? instructionDurationSeconds : null,
        targetDurationSeconds:
          Number(action?.payload?.targetDurationSeconds || 0) > 0
            ? Number(action.payload.targetDurationSeconds)
            : instructionDurationSeconds > 0
            ? instructionDurationSeconds
            : null,
      },
    })),
    {
      requestedBlockCount: plan.requestedBlockCount,
    },
  );

  replaceProjectTasks(project.id, orchestrationRun.tasks);
  updateProject(project.id, {
    workflow,
    scriptText: compactText(project.scriptText) ? project.scriptText : instruction,
    status: orchestrationRun.tasks.isNotEmpty ? 'orchestrating' : project.status,
  });
  event(
    'info',
    'chat-agent',
    plan.reply || 'Queued the next orchestration tasks.',
    {
      instruction,
      goal: plan.goal,
      reasoningSummary: plan.reasoningSummary,
      workerKeys: orchestrationRun.tasks.map((task) => task.workerKey),
      taskCount: orchestrationRun.tasks.length,
      instructionDurationSeconds:
        instructionDurationSeconds > 0 ? instructionDurationSeconds : null,
      raw: plan.raw?.payload || null,
    },
    project.id,
  );

  if (orchestrationRun.tasks.length) {
    activateProjectSocket(project.id, {
      runId: orchestrationRun.runId,
      taskCount: orchestrationRun.tasks.length,
      reason: 'tasks_planned',
    });
  }

  emitTaskBatchEvent({
    projectId: project.id,
    runId: orchestrationRun.runId,
    phase: 'planned',
    tasks: orchestrationRun.tasks,
  });

  scenarioDirector.logBoundary('chat_instruction_received', {
    projectId: project.id,
    instruction,
    workerKeys: summary.workers.map((worker) => worker.key),
    plannedTaskCount: orchestrationRun.tasks.length,
  });

  void runProjectOrchestration({
    projectId: project.id,
    instruction,
    tasks: orchestrationRun.tasks,
    runId: orchestrationRun.runId,
  });

  return {
    instruction,
    plan,
    project: getProject(project.id),
  };
}

function canonicalWorkflowRecord(workflow) {
  if (!workflow) {
    return null;
  }
  const autonomyMode = autonomyTextFromInput(
    workflow.autonomyMode,
    workflow.settings?.autonomyMode,
  );
  const settings = canonicalWorkflowSettings(workflow.settings || {}, autonomyMode);
  return {
    ...workflow,
    autonomyMode,
    settings: {
      ...settings,
      autonomyMode,
    },
  };
}

function canonicalProjectWorkflow(project) {
  const workflowRecord = project?.workflowId ? readWorkflow(project.workflowId) : null;
  const workflowSettingsSource = workflowRecord?.settings || project?.workflow || {};
  const autonomyModeSource =
    workflowRecord?.autonomyMode ||
    workflowSettingsSource?.autonomyMode ||
    project?.workflowAutonomyMode;
  return canonicalWorkflowSettings(workflowSettingsSource, autonomyModeSource);
}

function createWorkflowFromRequest(body = {}) {
  const defaults = defaultWorkflowSettings();
  const settings = workflowSettingsFromRequest(
    body,
    defaults,
    defaults.autonomyMode,
  );
  const title = String(body?.title ?? '');
  const description = String(body?.description ?? '');
  const autonomyMode = autonomyTextFromInput(
    body?.autonomyMode,
    settings.autonomyMode || defaults.autonomyMode,
  );
  return insertWorkflow({
    id: randomId('workflow'),
    title,
    description,
    autonomyMode,
    settings: {
      ...settings,
      autonomyMode,
    },
  });
}

function normalizePersistedWorkflow(project) {
  if (!project) return null;
  const normalizedWorkflow = canonicalProjectWorkflow(project);
  const workflowPayloadChanged =
    JSON.stringify(normalizedWorkflow) !== JSON.stringify(project.workflow || {});
  const languageChanged =
    String(project.sourceLanguage || '') !== String(normalizedWorkflow.language || '') ||
    String(project.projectLanguage || '') !== String(normalizedWorkflow.language || '');
  if (workflowPayloadChanged || languageChanged) {
    return updateProject(project.id, {
      workflow: normalizedWorkflow,
      sourceLanguage: String(normalizedWorkflow.language || project.sourceLanguage || 'en'),
      projectLanguage: String(normalizedWorkflow.language || project.projectLanguage || 'en'),
    });
  }
  return {
    ...project,
    workflow: normalizedWorkflow,
    workflowAutonomyMode: autonomyTextFromInput(
      project.workflowAutonomyMode,
      normalizedWorkflow.autonomyMode,
    ),
  };
}

function serializeWorkflow(req, workflow) {
  const normalizedWorkflow = canonicalWorkflowRecord(workflow);
  if (!normalizedWorkflow) return null;
  return normalizedWorkflow;
}

function assetUrl(req, relativePath) {
  if (!relativePath) return null;
  return `${req.protocol}://${req.get('host')}/storage/${relativePath}`;
}

function aspectRatioPresetById(aspectRatio) {
  return aspectRatioPresets.find((item) => item.id === aspectRatio) || aspectRatioPresets[0];
}

function thumbnailStylePresetById(stylePresetId) {
  return (
    thumbnailStylePresets.find((item) => item.id === stylePresetId) ||
    thumbnailStylePresets[0]
  );
}

function normalizeHexColor(value, fallback) {
  const raw = String(value || '').trim().toUpperCase();
  if (
    raw.startsWith('#') &&
    (raw.length === 7 || raw.length === 9) &&
    /^[#0-9A-F]+$/.test(raw)
  ) {
    return raw;
  }
  return fallback;
}

function defaultThumbnailTextLayer(kind, preset) {
  const isHook = kind === 'hook';
  return {
    text: '',
    x: isHook ? 0.08 : 0.1,
    y: isHook ? 0.05 : 0.81,
    width: isHook ? 0.84 : 0.8,
    align: 'center',
    fontFamily: isHook ? preset.hookFontFamily : preset.subtitleFontFamily,
    fontSize: isHook ? preset.hookFontSize : preset.subtitleFontSize,
    fillColor: isHook ? preset.hookFillColor : preset.subtitleFillColor,
    strokeColor: isHook ? preset.hookStrokeColor : preset.subtitleStrokeColor,
    strokeWidth: isHook ? preset.hookStrokeWidth : preset.subtitleStrokeWidth,
  };
}

function defaultThumbnailData(workflow, raw = {}) {
  const aspectPreset = aspectRatioPresetById(workflow?.aspectRatio);
  const stylePreset = thumbnailStylePresetById(raw.stylePresetId);
  return {
    inheritsNative: Boolean(raw.inheritsNative),
    imageModel:
      String(raw.imageModel || workflow?.previewImageModel || '').trim() ||
      (defaultWorkflowSettings().previewImageModel || ''),
    extraPrompt: String(raw.extraPrompt || '').trim(),
    imagePrompt: String(raw.imagePrompt || '').trim(),
    baseImagePath: raw.baseImagePath || null,
    aspectRatio: aspectPreset.id,
    renderWidth: Number(aspectPreset.thumbnailWidth || 1080),
    renderHeight: Number(aspectPreset.thumbnailHeight || 1920),
    stylePresetId: stylePreset.id,
    hook: defaultThumbnailTextLayer('hook', stylePreset),
    subtitle: defaultThumbnailTextLayer('subtitle', stylePreset),
  };
}

function normalizeThumbnailTextLayer(rawLayer, fallbackLayer) {
  const next = {
    ...fallbackLayer,
    ...(rawLayer || {}),
  };
  return {
    text: String(next.text || '').trim(),
    x: Math.max(0, Math.min(1, Number(next.x ?? fallbackLayer.x))),
    y: Math.max(0, Math.min(1, Number(next.y ?? fallbackLayer.y))),
    width: Math.max(0.2, Math.min(0.96, Number(next.width ?? fallbackLayer.width))),
    align: String(next.align || fallbackLayer.align || 'center').trim() || 'center',
    fontFamily: String(next.fontFamily || fallbackLayer.fontFamily).trim() || fallbackLayer.fontFamily,
    fontSize: Math.max(20, Math.min(180, Number(next.fontSize ?? fallbackLayer.fontSize))),
    fillColor: normalizeHexColor(next.fillColor, fallbackLayer.fillColor),
    strokeColor: normalizeHexColor(next.strokeColor, fallbackLayer.strokeColor),
    strokeWidth: Math.max(0, Math.min(24, Number(next.strokeWidth ?? fallbackLayer.strokeWidth))),
  };
}

function normalizeThumbnailData(rawThumbnail, workflow) {
  const fallback = defaultThumbnailData(workflow, rawThumbnail || {});
  return {
    ...fallback,
    inheritsNative: Boolean(rawThumbnail?.inheritsNative),
    imageModel:
      String(rawThumbnail?.imageModel || fallback.imageModel).trim() || fallback.imageModel,
    extraPrompt: String(rawThumbnail?.extraPrompt || '').trim(),
    imagePrompt: String(rawThumbnail?.imagePrompt || '').trim(),
    baseImagePath: rawThumbnail?.baseImagePath || null,
    hook: normalizeThumbnailTextLayer(rawThumbnail?.hook, fallback.hook),
    subtitle: normalizeThumbnailTextLayer(rawThumbnail?.subtitle, fallback.subtitle),
  };
}

function resolveDubThumbnail(rawThumbnail, nativeThumbnail, workflow) {
  if (!rawThumbnail || !Object.keys(rawThumbnail).length) {
    return null;
  }
  const normalizedDub = normalizeThumbnailData(rawThumbnail, workflow);
  if (!normalizedDub.inheritsNative || !nativeThumbnail) {
    return normalizedDub;
  }
  return {
    ...nativeThumbnail,
    inheritsNative: true,
    hook: {
      ...nativeThumbnail.hook,
      text: normalizedDub.hook.text || nativeThumbnail.hook.text,
    },
    subtitle: {
      ...nativeThumbnail.subtitle,
      text: normalizedDub.subtitle.text || nativeThumbnail.subtitle.text,
    },
    extraPrompt: normalizedDub.extraPrompt || nativeThumbnail.extraPrompt,
  };
}

function serializeThumbnail(req, thumbnail) {
  if (!thumbnail) return null;
  return {
    ...thumbnail,
    baseImageUrl: assetUrl(req, thumbnail.baseImagePath),
  };
}

function serializeLibraryItem(req, item) {
  if (!item) return null;
  return {
    ...item,
    assetUrl: assetUrl(req, item.relativePath),
  };
}

function librarySelectionIds(workflow, kind) {
  const key = kind === 'character' ? 'libraryCharacterIds' : 'libraryLocationIds';
  return normalizeStringIdList(workflow?.[key]);
}

function selectedLibraryItemsFromWorkflow(workflow) {
  const libraryById = new Map(listLibraryItems().map((item) => [item.id, item]));
  const characterIds = librarySelectionIds(workflow, 'character');
  const locationIds = librarySelectionIds(workflow, 'location');

  return {
    characters: characterIds.map((id) => libraryById.get(id)).filter(Boolean),
    locations: locationIds.map((id) => libraryById.get(id)).filter(Boolean),
  };
}

function sceneLibraryItems(scene, workflow) {
  const selected = selectedLibraryItemsFromWorkflow(workflow);
  const charactersById = new Map(selected.characters.map((item) => [item.id, item]));
  const locationsById = new Map(selected.locations.map((item) => [item.id, item]));

  return {
    characters: normalizeStringIdList(scene?.libraryCharacterIds)
      .map((id) => charactersById.get(id))
      .filter(Boolean),
    locations: normalizeStringIdList(scene?.libraryLocationIds)
      .map((id) => locationsById.get(id))
      .filter(Boolean),
  };
}

function findProjectBySceneId(sceneId) {
  return listProjects()
    .map((item) => getProject(item.id))
    .find((item) => item?.scenes?.some((scene) => scene.id === sceneId));
}

function serializeDubExport(req, dubExport, workflow, nativeThumbnail) {
  if (!dubExport) return null;
  const resolvedThumbnail = resolveDubThumbnail(
    dubExport.thumbnail,
    nativeThumbnail,
    workflow,
  );
  return {
    ...dubExport,
    audioUrl: assetUrl(req, dubExport.audioPath),
    videoUrl: assetUrl(req, dubExport.videoPath),
    manifestUrl: assetUrl(req, dubExport.manifestPath),
    subtitleUrl: assetUrl(req, dubExport.subtitlePath),
    thumbnail: serializeThumbnail(req, resolvedThumbnail),
  };
}

function serializeScene(req, scene, workflow) {
  if (!scene) return null;
  return {
    ...scene,
    libraryCharacters: sceneLibraryItems(scene, workflow).characters.map((item) =>
      serializeLibraryItem(req, item),
    ),
    libraryLocations: sceneLibraryItems(scene, workflow).locations.map((item) =>
      serializeLibraryItem(req, item),
    ),
    generations: (scene.generations || []).map((generation) => ({
      ...generation,
      assetUrl: assetUrl(req, generation.relativePath),
      remoteUrl: null,
    })),
  };
}

function serializeProject(req, project) {
  const normalizedProject = normalizePersistedWorkflow(project);
  if (!normalizedProject) return null;
  const nativeThumbnail = normalizeThumbnailData(
    normalizedProject.thumbnail,
    normalizedProject.workflow,
  );
  const selectedLibraryItems = selectedLibraryItemsFromWorkflow(
    normalizedProject.workflow,
  );
  return {
    ...normalizedProject,
    workflowMeta: normalizedProject.workflowId
      ? serializeWorkflow(req, readWorkflow(normalizedProject.workflowId))
      : null,
    finalVideoUrl: assetUrl(req, normalizedProject.finalVideoPath),
    finalAudioUrl: assetUrl(req, normalizedProject.finalAudioPath),
    nativeSubtitlesUrl: assetUrl(req, normalizedProject.nativeSubtitlesPath),
    selectedCharacterIds: librarySelectionIds(
      normalizedProject.workflow,
      'character',
    ),
    selectedLocationIds: librarySelectionIds(
      normalizedProject.workflow,
      'location',
    ),
    selectedCharacters: selectedLibraryItems.characters.map((item) =>
      serializeLibraryItem(req, item),
    ),
    selectedLocations: selectedLibraryItems.locations.map((item) =>
      serializeLibraryItem(req, item),
    ),
    thumbnail: serializeThumbnail(req, nativeThumbnail),
    dubExports: (normalizedProject.dubExports || [])
      .map((dubExport) =>
        serializeDubExport(
          req,
          dubExport,
          normalizedProject.workflow,
          nativeThumbnail,
        ),
      )
      .filter(Boolean),
    scenes: (normalizedProject.scenes || []).map((scene) =>
      serializeScene(req, scene, normalizedProject.workflow),
    ),
  };
}

function languageLabelForCode(code) {
  const normalized = String(code || '').trim().toLowerCase();
  const match = publicConfig().languages.find(
    (item) => String(item.code || '').trim().toLowerCase() === normalized,
  );
  return match?.label || String(code || '').trim() || 'Unknown';
}

function formatSrtTimestamp(totalSeconds) {
  const safeMilliseconds = Math.max(0, Math.round(Number(totalSeconds || 0) * 1000));
  const hours = Math.floor(safeMilliseconds / 3600000);
  const minutes = Math.floor((safeMilliseconds % 3600000) / 60000);
  const seconds = Math.floor((safeMilliseconds % 60000) / 1000);
  const milliseconds = safeMilliseconds % 1000;
  return [
    String(hours).padStart(2, '0'),
    String(minutes).padStart(2, '0'),
    String(seconds).padStart(2, '0'),
  ].join(':') + `,${String(milliseconds).padStart(3, '0')}`;
}

function buildSrtContent(entries) {
  return entries
    .map((entry, index) => [
      String(index + 1),
      `${formatSrtTimestamp(entry.startSeconds)} --> ${formatSrtTimestamp(entry.endSeconds)}`,
      String(entry.text || '').trim(),
    ].join('\n'))
    .join('\n\n')
    .trim() + '\n';
}

function buildScenarioOutlineForAgent(project) {
  const scenes = Array.isArray(project?.scenes) ? project.scenes : [];
  if (!scenes.length) {
    return '';
  }

  return scenes
    .map((scene, index) => {
      const parts = [
        `Block ${index + 1}: ${String(scene.narrationText || '').trim()}`,
        String(scene.imagePrompt || '').trim()
          ? `Image: ${String(scene.imagePrompt || '').trim()}`
          : '',
        String(scene.videoPrompt || '').trim()
          ? `Video: ${String(scene.videoPrompt || '').trim()}`
          : '',
      ].filter(Boolean);
      return parts.join('\n');
    })
    .join('\n\n');
}

function buildProjectChatPlanningInput(project, instruction) {
  const projectTitle = String(project?.title || '').trim();
  const workflowNotes = String(project?.workflow?.projectNotes || '').trim();
  const projectIdea = String(project?.scriptText || '').trim();
  const scenarioOutline = buildScenarioOutlineForAgent(project);

  return [
    projectTitle ? `Project title:\n${projectTitle}` : '',
    workflowNotes ? `Workflow instructions:\n${workflowNotes}` : '',
    projectIdea ? `Current project brief:\n${projectIdea}` : '',
    scenarioOutline ? `Current scenario:\n${scenarioOutline}` : '',
    `Latest user message:\n${String(instruction || '').trim()}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function buildChatScenarioReply(scenes) {
  if (!Array.isArray(scenes) || !scenes.length) {
    return 'The scenario is still empty.';
  }

  return scenes
    .map((scene, index) => {
      const lines = [
        `Block ${index + 1}: ${String(scene.narrationText || '').trim()}`,
        String(scene.imagePrompt || '').trim()
          ? `Image prompt: ${String(scene.imagePrompt || '').trim()}`
          : '',
        String(scene.videoPrompt || '').trim()
          ? `Animation prompt: ${String(scene.videoPrompt || '').trim()}`
          : '',
      ].filter(Boolean);
      return lines.join('\n');
    })
    .join('\n\n');
}

async function runScenarioWorkerTask({ projectId, instruction, task }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }
  const workflow = project.workflow;
  const selectedLibraryItems = selectedLibraryItemsFromWorkflow(workflow);
  const targetSceneIds = normalizeStringIdList(task?.target?.sceneIds || []);
  const targetDurationSeconds =
    Number(task?.payload?.targetDurationSeconds || 0) > 0
      ? Number(task.payload.targetDurationSeconds)
      : Number(task?.payload?.instructionDurationSeconds || 0) > 0
      ? Number(task.payload.instructionDurationSeconds)
      : parseRequestedDurationSeconds(task?.payload?.instruction || instruction);
  const derivedSceneCount = deriveRequestedSceneCount({
    targetDurationSeconds,
    minSceneSeconds: workflow.sceneSecondsMin,
    maxSceneSeconds: workflow.sceneSecondsMax,
  });
  const requestedSceneCount =
    Number(task?.payload?.requestedBlockCount || 0) > 0
      ? Number(task.payload.requestedBlockCount)
      : derivedSceneCount;
  const shouldRegenerateScenario =
    !targetSceneIds.length ||
    (requestedSceneCount > 0 && requestedSceneCount !== project.scenes.length);

  if (shouldRegenerateScenario) {
    const scriptText = buildProjectChatPlanningInput(project, instruction);
    const plan = await planScenes({
      scriptText,
      workflow,
      selectedCharacters: selectedLibraryItems.characters,
      selectedLocations: selectedLibraryItems.locations,
      requestedSceneCount,
      targetDurationSeconds,
    });
    const scenes = plan.scenes.map((scene, index) => ({
      id: randomId('scene'),
      orderIndex: index,
      narrationText: scene.narrationText,
      voice: normalizeVoiceChoice(scene.voice || workflow.voice),
      estimatedDurationSeconds: Number(
        (
          scene.estimatedDurationSeconds ||
          estimateSpeechSeconds(scene.narrationText)
        ).toFixed(2),
      ),
      imagePrompt: scene.imagePrompt,
      soundPrompt: scene.soundPrompt,
      videoPrompt: scene.videoPrompt,
      libraryCharacterIds: scene.libraryCharacterIds,
      libraryLocationIds: scene.libraryLocationIds,
    }));
    updateProject(project.id, {
      scriptText: String(project.scriptText || '').trim() ? project.scriptText : instruction,
      workflow,
      status: scenes.length ? 'scenes-planned' : 'draft',
    });
    replaceScenes(project.id, scenes);
    event(
      'info',
      'scenario-worker',
      `Scenario worker created ${scenes.length} blocks.`,
      {
        instruction,
        requestedSceneCount: requestedSceneCount > 0 ? requestedSceneCount : null,
        targetDurationSeconds: targetDurationSeconds > 0 ? targetDurationSeconds : null,
        raw: plan.raw,
      },
      project.id,
    );
    return {
      sceneCount: scenes.length,
      mode: 'generate_scenario',
    };
  }

  const rewrittenBlocks = [];
  for (const sceneId of targetSceneIds) {
    const refreshedProject = normalizePersistedWorkflow(getProject(projectId));
    const scene = refreshedProject?.scenes?.find((item) => item.id === sceneId);
    if (!refreshedProject || !scene) {
      throw new Error(`Block ${sceneId} no longer exists.`);
    }
    const rewrite = await rewriteSceneStep({
      project: refreshedProject,
      scene,
      instruction,
      workflow: refreshedProject.workflow,
      selectedCharacters: selectedLibraryItems.characters,
      selectedLocations: selectedLibraryItems.locations,
    });
    updateScene(sceneId, {
      narrationText: rewrite.scene.narrationText,
      voice: normalizeVoiceChoice(rewrite.scene.voice || refreshedProject.workflow.voice),
      estimatedDurationSeconds: rewrite.scene.estimatedDurationSeconds,
      imagePrompt: rewrite.scene.imagePrompt,
      soundPrompt: rewrite.scene.soundPrompt,
      videoPrompt: rewrite.scene.videoPrompt,
      libraryCharacterIds: rewrite.scene.libraryCharacterIds,
      libraryLocationIds: rewrite.scene.libraryLocationIds,
    });
    rewrittenBlocks.push(Number(scene.orderIndex || 0) + 1);
  }

  event(
    'info',
    'scenario-worker',
    `Scenario worker rewrote ${rewrittenBlocks.length} blocks.`,
    {
      instruction,
      blockNumbers: rewrittenBlocks,
    },
    project.id,
  );
  return {
    rewrittenBlocks,
    mode: 'rewrite_blocks',
  };
}

async function runResearchWorkerTask({ projectId, task, instruction }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }

  const query = String(
    task?.payload?.query ||
      task?.payload?.instruction ||
      instruction ||
      '',
  ).trim();
  if (!query) {
    throw new Error('Research query is empty.');
  }

  const research = await researchWithGoogleSearch({
    query,
    workflow: project.workflow,
    recentChatHistory: recentChatHistory(project),
  });

  const memoryKey = String(task?.payload?.memoryKey || '').trim() || `research:${task.id}`;
  upsertProjectMemoryEntry({
    id: randomId('memory'),
    projectId,
    memoryKey,
    kind: 'research',
    summary: research.summary || 'Research summary',
    valueText: [research.summary, ...research.keyFacts].filter(Boolean).join('\n'),
    source: {
      query,
      keyFacts: research.keyFacts,
      webSearchQueries: research.grounding.webSearchQueries,
      sources: research.grounding.sources,
    },
  });

  event(
    'info',
    'research-worker',
    'Research completed and stored in project memory.',
    {
      memoryKey,
      query,
      sourceCount: research.grounding.sources.length,
      webSearchQueries: research.grounding.webSearchQueries,
    },
    projectId,
  );

  return {
    memoryKey,
    summary: research.summary,
    keyFacts: research.keyFacts,
    sources: research.grounding.sources,
  };
}

async function runPreviewWorkerTask({ projectId, task }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }
  const sceneId = normalizeStringIdList(task?.target?.sceneIds || [])[0];
  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) {
    throw new Error('Target block not found.');
  }
  const workflow = project.workflow;
  const prompt = String(task?.payload?.prompt || scene.imagePrompt).trim();
  const references = sceneLibraryItems(scene, workflow);
  const generationId = randomId('gen');

  createGeneration({
    id: generationId,
    sceneId,
    kind: 'image',
    provider: 'gemini',
    model: workflow.previewImageModel,
    promptText: prompt,
    request: { prompt, model: workflow.previewImageModel },
  });
  event('info', 'preview-worker', 'Started preview generation.', { prompt }, project.id, sceneId, generationId);

  const image = await generatePreviewImage({
    prompt,
    workflow,
    references: [...references.characters, ...references.locations].map((item) => ({
      id: item.id,
      kind: item.kind,
      name: item.name,
      description: item.description,
      mimeType: item.mimeType,
      bytes: fs.readFileSync(absoluteAssetPath(item.relativePath)),
    })),
  });
  const saved = saveBytesToProjectAsset({
    projectId: project.id,
    kind: 'images',
    bytes: image.bytes,
    mimeType: image.mimeType,
  });
  updateGeneration(generationId, {
    status: 'success',
    response: null,
    relativePath: saved.relativePath,
    mimeType: image.mimeType,
    width: workflow.width,
    height: workflow.height,
  });
  updateScene(sceneId, {
    imagePrompt: prompt,
    selectedImageGenerationId: generationId,
  });
  event(
    'info',
    'preview-worker',
    'Preview generation succeeded.',
    { asset: saved.relativePath },
    project.id,
    sceneId,
    generationId,
  );
  return {
    generationId,
    relativePath: saved.relativePath,
  };
}

async function runVoiceWorkerTask({ projectId, task }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }
  const sceneId = normalizeStringIdList(task?.target?.sceneIds || [])[0];
  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) {
    throw new Error('Target block not found.');
  }
  const workflow = project.workflow;
  const text = String(task?.payload?.text || scene.narrationText).trim();
  const voice = normalizeVoiceChoice(task?.payload?.voice || scene.voice || workflow.voice);
  const language = String(
    task?.payload?.language || workflow.language || workflow.languageBoost || 'en',
  )
    .trim()
    .toLowerCase();
  const generationId = randomId('gen');
  const selectedVideo = scene.selectedVideoGenerationId
    ? readGeneration(scene.selectedVideoGenerationId)
    : null;
  const selectedSound = scene.selectedSoundGenerationId
    ? readGeneration(scene.selectedSoundGenerationId)
    : null;

  createGeneration({
    id: generationId,
    sceneId,
    kind: 'audio',
    provider: 'runware',
    model: workflow.audioModel,
    promptText: text,
    request: { text, voice, model: workflow.audioModel },
  });
  event('info', 'voice-worker', 'Started voice generation.', { text, voice }, project.id, sceneId, generationId);

  const audio = await generateAudio({
    text,
    workflow: {
      ...workflow,
      voice,
      language,
      languageBoost: language,
    },
  });
  const saved = await downloadToProjectAsset({
    projectId: project.id,
    kind: 'audio',
    url: audio.remoteUrl,
    mimeType: 'audio/mpeg',
    extension: 'mp3',
  });
  let finalRelativePath = saved.relativePath;
  let finalDurationSeconds = await probeDurationSeconds(absoluteAssetPath(saved.relativePath));
  let conformedVideoId = null;
  let conformedSoundId = null;

  updateGeneration(generationId, {
    status: 'success',
    promptText: audio.speechText,
    request: audio.request,
    response: null,
    relativePath: finalRelativePath,
    mimeType: 'audio/mpeg',
    durationSeconds: finalDurationSeconds,
  });
  updateScene(sceneId, {
    narrationText: text,
    voice,
    estimatedDurationSeconds: finalDurationSeconds,
    selectedAudioGenerationId: generationId,
  });

  if (selectedVideo?.relative_path) {
    const conformedVideoRelativePath = selectedVideo.relative_path.replace(
      /\.mp4$/i,
      '_voice_conformed.mp4',
    );
    const videoTiming = await conformVideoToDuration({
      inputPath: absoluteAssetPath(selectedVideo.relative_path),
      outputPath: absoluteAssetPath(conformedVideoRelativePath),
      targetDurationSeconds: finalDurationSeconds,
    });
    if (conformedVideoRelativePath !== selectedVideo.relative_path) {
      fs.rmSync(absoluteAssetPath(selectedVideo.relative_path), { force: true });
    }
    updateGeneration(selectedVideo.id, {
      relativePath: conformedVideoRelativePath,
      durationSeconds: finalDurationSeconds,
    });
    conformedVideoId = selectedVideo.id;
    event(
      'info',
      'video-worker',
      'Existing video conformed to voice duration.',
      {
        generationId: selectedVideo.id,
        durationSeconds: finalDurationSeconds,
        speedRatio: videoTiming.speedRatio,
      },
      project.id,
      sceneId,
      selectedVideo.id,
    );
  }

  if (selectedSound?.relative_path) {
    const conformedSoundRelativePath = selectedSound.relative_path.replace(
      /\.mp3$/i,
      '_voice_trimmed.mp3',
    );
    await trimAudioFile({
      inputPath: absoluteAssetPath(selectedSound.relative_path),
      outputPath: absoluteAssetPath(conformedSoundRelativePath),
      durationSeconds: finalDurationSeconds,
    });
    if (conformedSoundRelativePath !== selectedSound.relative_path) {
      fs.rmSync(absoluteAssetPath(selectedSound.relative_path), { force: true });
    }
    const conformedSoundDuration = await probeDurationSeconds(
      absoluteAssetPath(conformedSoundRelativePath),
    );
    updateGeneration(selectedSound.id, {
      relativePath: conformedSoundRelativePath,
      durationSeconds: conformedSoundDuration,
    });
    conformedSoundId = selectedSound.id;
  }

  event(
    'info',
    'voice-worker',
    'Voice generation succeeded.',
    {
      asset: finalRelativePath,
      durationSeconds: finalDurationSeconds,
      conformedVideoId,
      conformedSoundId,
    },
    project.id,
    sceneId,
    generationId,
  );
  return {
    generationId,
    durationSeconds: finalDurationSeconds,
    conformedVideoId,
    conformedSoundId,
  };
}

async function runSoundWorkerTask({ projectId, task }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }
  const sceneId = normalizeStringIdList(task?.target?.sceneIds || [])[0];
  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) {
    throw new Error('Target block not found.');
  }
  const workflow = project.workflow;
  const selectedAudio = scene.selectedAudioGenerationId
    ? readGeneration(scene.selectedAudioGenerationId)
    : null;
  const selectedVideo = scene.selectedVideoGenerationId
    ? readGeneration(scene.selectedVideoGenerationId)
    : null;
  const targetDurationSeconds = Number(
    (
      selectedAudio?.duration_seconds ||
      selectedVideo?.duration_seconds ||
      scene.estimatedDurationSeconds ||
      estimateSpeechSeconds(scene.narrationText) ||
      1
    ).toFixed(2),
  );
  const prompt = String(task?.payload?.prompt || scene.soundPrompt).trim();
  const generationId = randomId('gen');

  createGeneration({
    id: generationId,
    sceneId,
    kind: 'sound',
    provider: 'runware',
    model: workflow.soundModel,
    promptText: prompt,
    request: { prompt, durationSeconds: targetDurationSeconds, model: workflow.soundModel },
  });
  event(
    'info',
    'sound-worker',
    'Started background sound generation.',
    { prompt, targetDurationSeconds },
    project.id,
    sceneId,
    generationId,
  );

  const sound = await generateSound({
    prompt,
    durationSeconds: targetDurationSeconds,
    workflow,
  });
  const saved = await downloadToProjectAsset({
    projectId: project.id,
    kind: 'audio',
    url: sound.remoteUrl,
    mimeType: 'audio/mpeg',
    extension: 'mp3',
  });
  const absoluteSavedPath = absoluteAssetPath(saved.relativePath);
  const trimmedRelativePath = saved.relativePath.replace(/\.mp3$/i, '_trimmed.mp3');
  await trimAudioFile({
    inputPath: absoluteSavedPath,
    outputPath: absoluteAssetPath(trimmedRelativePath),
    durationSeconds: targetDurationSeconds,
  });
  fs.rmSync(absoluteSavedPath, { force: true });
  const durationSeconds = await probeDurationSeconds(absoluteAssetPath(trimmedRelativePath));
  updateGeneration(generationId, {
    status: 'success',
    promptText: prompt,
    request: sound.request,
    response: null,
    relativePath: trimmedRelativePath,
    mimeType: 'audio/mpeg',
    durationSeconds,
  });
  updateScene(sceneId, {
    soundPrompt: prompt,
    selectedSoundGenerationId: generationId,
  });
  event(
    'info',
    'sound-worker',
    'Background sound generation succeeded.',
    { asset: trimmedRelativePath, durationSeconds },
    project.id,
    sceneId,
    generationId,
  );
  return {
    generationId,
    durationSeconds,
  };
}

async function runVideoWorkerTask({ projectId, task }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }
  const sceneId = normalizeStringIdList(task?.target?.sceneIds || [])[0];
  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) {
    throw new Error('Target block not found.');
  }
  const workflow = project.workflow;
  const selectedImageId = String(task?.payload?.imageGenerationId || scene.selectedImageGenerationId || '').trim();
  const selectedAudioId = String(task?.payload?.audioGenerationId || scene.selectedAudioGenerationId || '').trim();
  const selectedSoundId = String(task?.payload?.soundGenerationId || scene.selectedSoundGenerationId || '').trim();
  if (!selectedImageId) {
    throw new Error('A preview is required before video generation.');
  }

  const imageGeneration = selectedGeneration(sceneId, selectedImageId);
  const audioGeneration = selectedAudioId
    ? selectedGeneration(sceneId, selectedAudioId)
    : null;
  const soundGeneration = selectedSoundId
    ? selectedGeneration(sceneId, selectedSoundId)
    : null;
  if (!imageGeneration?.relative_path) {
    throw new Error('Selected preview asset is missing.');
  }

  const generationId = randomId('gen');
  const prompt = String(task?.payload?.prompt || scene.videoPrompt).trim();
  const durationSeconds = Number(
    audioGeneration?.duration_seconds ||
      soundGeneration?.duration_seconds ||
      scene.estimatedDurationSeconds ||
      3,
  );
  createGeneration({
    id: generationId,
    sceneId,
    kind: 'video',
    provider: 'runware',
    model: workflow.videoModel,
    promptText: prompt,
    request: { prompt, durationSeconds, model: workflow.videoModel },
  });
  event(
    'info',
    'video-worker',
    'Started video generation.',
    {
      prompt,
      durationSeconds,
      imageGenerationId: selectedImageId,
      audioGenerationId: selectedAudioId || null,
      soundGenerationId: selectedSoundId || null,
    },
    project.id,
    sceneId,
    generationId,
  );

  const imageBytes = fs.readFileSync(absoluteAssetPath(imageGeneration.relative_path));
  const video = await generateVideo({
    imageBytes,
    imageMimeType: imageGeneration.mime_type || 'image/png',
    prompt,
    durationSeconds,
    workflow,
  });
  const saved = await downloadToProjectAsset({
    projectId: project.id,
    kind: 'video',
    url: video.remoteUrl,
    mimeType: 'video/mp4',
    extension: 'mp4',
  });
  updateGeneration(generationId, {
    status: 'success',
    promptText: prompt,
    request: { request: video.request },
    response: null,
    relativePath: saved.relativePath,
    mimeType: 'video/mp4',
    durationSeconds,
    width: workflow.width,
    height: workflow.height,
  });
  updateScene(sceneId, {
    videoPrompt: prompt,
    selectedVideoGenerationId: generationId,
  });
  event(
    'info',
    'video-worker',
    'Video generation succeeded.',
    { asset: saved.relativePath, durationSeconds },
    project.id,
    sceneId,
    generationId,
  );
  return {
    generationId,
    durationSeconds,
  };
}

async function runBlockMediaWorkerTask({ projectId, task }) {
  const project = normalizePersistedWorkflow(getProject(projectId));
  if (!project) {
    throw new Error('Project not found.');
  }

  const currentScenes = Array.isArray(project.scenes) ? project.scenes : [];
  const requestedSceneIds = normalizeStringIdList(task?.target?.sceneIds || []);
  const targetScenes = requestedSceneIds.length
    ? currentScenes.filter((scene) => requestedSceneIds.includes(scene.id))
    : currentScenes;
  if (!targetScenes.length) {
    throw new Error('Target block not found.');
  }

  const hasExplicitFlags =
    task?.payload?.generatePreviews !== undefined ||
    task?.payload?.generateVoice !== undefined ||
    task?.payload?.generateSound !== undefined ||
    task?.payload?.generateVideo !== undefined;
  const generatePreviews = hasExplicitFlags
    ? Boolean(task?.payload?.generatePreviews ?? false)
    : true;
  const generateVoice = hasExplicitFlags
    ? Boolean(task?.payload?.generateVoice ?? false)
    : true;
  const generateSound = hasExplicitFlags
    ? Boolean(task?.payload?.generateSound ?? false)
    : true;
  const generateVideo = hasExplicitFlags
    ? Boolean(task?.payload?.generateVideo ?? false)
    : true;
  const shouldGeneratePreviews = generatePreviews || generateVideo;
  const shouldGenerateVoice = generateVoice || false;
  const shouldGenerateVideo = generateVideo || false;
  const shouldGenerateSound = generateSound || false;
  const enabledSteps = [
    ...(shouldGeneratePreviews ? ['preview'] : []),
    ...(shouldGenerateVoice ? ['voice'] : []),
    ...(shouldGenerateVideo ? ['video'] : []),
    ...(shouldGenerateSound ? ['sound'] : []),
  ];

  async function runStep(step, blockTask) {
    switch (step) {
      case 'preview':
        return runPreviewWorkerTask({ projectId, task: blockTask });
      case 'voice':
        return runVoiceWorkerTask({ projectId, task: blockTask });
      case 'video':
        return runVideoWorkerTask({ projectId, task: blockTask });
      case 'sound':
        return runSoundWorkerTask({ projectId, task: blockTask });
      default:
        throw new Error(`Unsupported media block step: ${step}`);
    }
  }

  const blockResults = [];
  const blockErrors = [];

  for (const scene of targetScenes.sort((a, b) => a.orderIndex - b.orderIndex)) {
    const blockTask = {
      target: {
        sceneIds: [scene.id],
        blockNumbers: [Number(scene.orderIndex || 0) + 1],
      },
      payload: {
        ...(task?.payload && typeof task.payload === 'object' ? task.payload : {}),
      },
    };
    const blockResult = {
      sceneId: scene.id,
      blockNumber: Number(scene.orderIndex || 0) + 1,
      completed: [],
      retried: [],
      failedSteps: [],
    };
    const failedSteps = new Map();

    for (const step of enabledSteps) {
      try {
        await runStep(step, blockTask);
        blockResult.completed.push(step);
      } catch (error) {
        const message = String(error);
        failedSteps.set(step, message);
        blockResult.failedSteps.push({
          step,
          errorText: message,
        });
      }
    }

    if (failedSteps.size > 0) {
      event(
        'warning',
        'media-block-worker',
        'Media block step failures detected. Starting one retry pass.',
        {
          blockNumber: blockResult.blockNumber,
          failedSteps: Array.from(failedSteps.entries()).map(([step, errorText]) => ({
            step,
            errorText,
          })),
        },
        projectId,
        scene.id,
      );

      for (const step of enabledSteps) {
        if (!failedSteps.has(step)) {
          continue;
        }
        try {
          await runStep(step, blockTask);
          failedSteps.delete(step);
          if (!blockResult.completed.includes(step)) {
            blockResult.completed.push(step);
          }
          blockResult.retried.push(step);
        } catch (error) {
          failedSteps.set(step, String(error));
        }
      }
    }

    if (failedSteps.size > 0) {
      const remainingFailures = Array.from(failedSteps.entries()).map(([step, errorText]) => ({
        step,
        errorText,
      }));
      event(
        'error',
        'media-block-worker',
        'Media block retry pass still has failed steps.',
        {
          blockNumber: blockResult.blockNumber,
          failedSteps: remainingFailures,
        },
        projectId,
        scene.id,
      );
      const message = remainingFailures
        .map((item) => `${item.step}: ${item.errorText}`)
        .join(' | ');
      blockErrors.push(`Block ${blockResult.blockNumber}: ${message}`);
      blockResults.push({
        ...blockResult,
        failedSteps: remainingFailures,
        errorText: message,
      });
      continue;
    }

    if (blockResult.retried.length > 0) {
      event(
        'info',
        'media-block-worker',
        'Media block retry pass recovered failed steps.',
        {
          blockNumber: blockResult.blockNumber,
          retriedSteps: blockResult.retried,
        },
        projectId,
        scene.id,
      );
    }

    blockResults.push(blockResult);
  }

  if (blockErrors.length) {
    throw new Error(blockErrors.join(' | '));
  }

  return {
    blockCount: blockResults.length,
    blocks: blockResults,
    generatePreviews: shouldGeneratePreviews,
    generateVoice: shouldGenerateVoice,
    generateVideo: shouldGenerateVideo,
    generateSound: shouldGenerateSound,
  };
}

async function runAssembleWorkerTask({ projectId }) {
  const project = getProject(projectId);
  if (!project) {
    throw new Error('Project not found.');
  }
  const normalizedProject = normalizePersistedWorkflow(project);
  const sceneAssets = buildSceneAssetsForProject(normalizedProject);

  event('info', 'assemble-worker', 'Started final assembly.', null, project.id);
  const assembled = await assembleProjectMedia({
    projectId: project.id,
    scenes: sceneAssets,
    width: Number(normalizedProject?.workflow?.width || 640),
    height: Number(normalizedProject?.workflow?.height || 640),
    fps: Number(normalizedProject?.workflow?.fps || 24),
  });
  const updated = updateProject(project.id, {
    status: 'assembled',
    finalVideoPath: assembled.finalVideoPath,
    finalAudioPath: assembled.finalAudioPath,
  });
  const withNativeArtifacts = await ensureNativeDubArtifacts(updated);
  event(
    'info',
    'assemble-worker',
    'Final assembly completed.',
    {
      finalVideoPath: assembled.finalVideoPath,
      finalAudioPath: assembled.finalAudioPath,
      nativeSubtitlesPath: withNativeArtifacts?.nativeSubtitlesPath || null,
    },
    project.id,
  );
  return {
    finalVideoPath: assembled.finalVideoPath,
    finalAudioPath: assembled.finalAudioPath,
  };
}

async function executeProjectTask({ projectId, task, instruction }) {
  switch (task.actionType) {
    case 'research':
      return runResearchWorkerTask({ projectId, task, instruction });
    case 'generate_scenario':
    case 'rewrite_blocks':
      return runScenarioWorkerTask({ projectId, instruction, task });
    case 'generate_previews':
      return runPreviewWorkerTask({ projectId, task });
    case 'generate_voice':
      return runVoiceWorkerTask({ projectId, task });
    case 'generate_sound':
      return runSoundWorkerTask({ projectId, task });
    case 'generate_video':
      return runVideoWorkerTask({ projectId, task });
    case 'generate_block_media':
      return runBlockMediaWorkerTask({ projectId, task });
    case 'assemble':
      return runAssembleWorkerTask({ projectId });
    default:
      throw new Error(`Unsupported orchestration action: ${task.actionType}`);
  }
}

async function runProjectOrchestration({ projectId, instruction, tasks, runId }) {
  if (hasActiveProjectRun(projectId)) {
    return activeProjectRuns.get(projectId);
  }

  const runPromise = (async () => {
    const currentTasks = tasks.map((task) => ({ ...task }));

    async function attemptTask(task, { isRetry = false } = {}) {
      updateProjectTask(task.id, {
        status: 'running',
        errorText: null,
        payload: {
          ...(task.payload || {}),
          retryAttempt: isRetry
            ? Number(task?.payload?.retryAttempt || 0) + 1
            : Number(task?.payload?.retryAttempt || 0),
        },
      });
      task.status = 'running';
      task.errorText = null;
      task.payload = {
        ...(task.payload || {}),
        retryAttempt: isRetry
          ? Number(task?.payload?.retryAttempt || 0) + 1
          : Number(task?.payload?.retryAttempt || 0),
      };
      emitTaskBatchEvent({
        projectId,
        runId,
        phase: 'progress',
        tasks: currentTasks,
      });
      try {
        const result = await executeProjectTask({
          projectId,
          task,
          instruction,
        });
        updateProjectTask(task.id, {
          status: 'done',
          result,
          errorText: null,
          payload: task.payload,
        });
        task.status = 'done';
        task.errorText = null;
        emitTaskBatchEvent({
          projectId,
          runId,
          phase: 'progress',
          tasks: currentTasks,
        });
        return true;
      } catch (error) {
        const message = String(error);
        updateProjectTask(task.id, {
          status: 'failed',
          errorText: message,
          result: null,
          payload: task.payload,
        });
        task.status = 'failed';
        task.errorText = message;
        event(
          'error',
          'orchestrator-task',
          isRetry ? `Task retry failed: ${task.label}` : `Task failed: ${task.label}`,
          {
            taskId: task.id,
            actionType: task.actionType,
            isRetry,
            error: message,
          },
          projectId,
          normalizeStringIdList(task?.target?.sceneIds || [])[0] || null,
        );
        emitTaskBatchEvent({
          projectId,
          runId,
          phase: 'progress',
          tasks: currentTasks,
          level: 'error',
        });
        return false;
      }
    }

    emitTaskBatchEvent({
      projectId,
      runId,
      phase: 'progress',
      tasks: currentTasks,
    });

    for (const task of currentTasks) {
      await attemptTask(task);
    }

    const failedTasks = currentTasks.filter(
      (task) =>
        task.status === 'failed' &&
        task.actionType !== 'generate_block_media',
    );
    if (failedTasks.length) {
      event(
        'warning',
        'orchestrator-review',
        'Starting one fallback retry pass for failed tasks.',
        {
          runId,
          failedTaskIds: failedTasks.map((task) => task.id),
          failedTaskLabels: failedTasks.map((task) => task.label),
        },
        projectId,
      );
      for (const task of failedTasks) {
        await attemptTask(task, { isRetry: true });
      }
    }

    const completedCount = currentTasks.filter((task) => task.status === 'done').length;
    const failedCount = currentTasks.filter((task) => task.status === 'failed').length;
    const project = getProject(projectId);
    emitTaskBatchEvent({
      projectId,
      runId,
      phase: 'finished',
      tasks: currentTasks,
      level: failedCount > 0 ? 'error' : 'info',
    });
    if (telegramNotifier) {
      void telegramNotifier.notifyTaskRunFinished({
        projectId,
        tasks: currentTasks,
      });
    }
    event(
      failedCount > 0 ? 'error' : 'info',
      'chat-agent',
      failedCount > 0
        ? `Finished with ${completedCount} completed task(s) and ${failedCount} failed task(s).`
        : `Finished ${completedCount} task(s) successfully.`,
      {
        completedCount,
        failedCount,
      },
      projectId,
    );
    if (project && !failedCount && project.status === 'orchestrating') {
      updateProject(projectId, {
        status: Array.isArray(project.scenes) && project.scenes.length
          ? 'ready'
          : project.status,
      });
    }
  })()
    .catch((error) => {
      log.error('Project orchestration run failed.', error, { projectId });
      if (telegramNotifier) {
        void telegramNotifier.notifyTaskRunFinished({
          projectId,
          tasks: [
            {
              label: 'Orchestration run',
              workerKey: 'orchestrator',
              status: 'failed',
              errorText: String(error),
            },
          ],
        });
      }
      event(
        'error',
        'chat-agent',
        'The orchestration run crashed.',
        { error: String(error) },
        projectId,
      );
    })
    .finally(() => {
      activeProjectRuns.delete(projectId);
      if (!hasActiveProjectRun(projectId)) {
        deactivateProjectSocket(projectId, {
          runId,
          reason: 'run_finished',
        });
      }
    });

  activeProjectRuns.set(projectId, runPromise);
  return runPromise;
}

function buildSrtEntriesFromScenes(scenes, textKey) {
  const entries = [];
  let cursorSeconds = 0;
  for (const scene of Array.isArray(scenes) ? scenes : []) {
    const text = String(scene?.[textKey] || '').trim();
    const durationSeconds = Number(scene?.durationSeconds || scene?.targetDurationSeconds || 0);
    if (!text || !(durationSeconds > 0)) {
      cursorSeconds += Math.max(0, durationSeconds);
      continue;
    }
    const startSeconds = cursorSeconds;
    const endSeconds = Number((startSeconds + durationSeconds).toFixed(3));
    entries.push({
      startSeconds,
      endSeconds,
      text,
    });
    cursorSeconds = endSeconds;
  }
  return entries;
}

async function buildNativeSubtitleScenes(project) {
  const sceneAssets = buildSceneAssetsForProject(project);
  const subtitleScenes = [];

  for (const scene of sceneAssets) {
    const text = String(scene.narrationText || '').trim();
    const hasMedia = Boolean(scene.audioPath || scene.soundPath || scene.videoPath);
    if (!text || !hasMedia) {
      continue;
    }

    let durationSeconds = Number(scene.durationSeconds || 0);
    if (!(durationSeconds > 0) && scene.audioPath) {
      durationSeconds = await probeDurationSeconds(scene.audioPath);
    }
    if (!(durationSeconds > 0) && scene.soundPath) {
      durationSeconds = await probeDurationSeconds(scene.soundPath);
    }
    if (!(durationSeconds > 0) && scene.videoPath) {
      durationSeconds = await probeDurationSeconds(scene.videoPath);
    }
    if (!(durationSeconds > 0)) {
      continue;
    }

    subtitleScenes.push({
      orderIndex: scene.orderIndex,
      text,
      durationSeconds: Number(durationSeconds.toFixed(2)),
    });
  }

  return subtitleScenes;
}

async function buildThumbnailSceneContext(project) {
  if (Array.isArray(project?.scenes) && project.scenes.length) {
    return project.scenes.map((scene) => ({
      orderIndex: scene.orderIndex,
      narrationText: scene.narrationText,
      estimatedDurationSeconds: scene.estimatedDurationSeconds,
    }));
  }
  return buildNativeSubtitleScenes(project);
}

function applyThumbnailStylePreset(thumbnail, stylePresetId, sizeOverrides = {}) {
  const preset = thumbnailStylePresetById(stylePresetId);
  return {
    ...thumbnail,
    stylePresetId: preset.id,
    hook: {
      ...thumbnail.hook,
      fontFamily: preset.hookFontFamily,
      fillColor: preset.hookFillColor,
      strokeColor: preset.hookStrokeColor,
      strokeWidth: preset.hookStrokeWidth,
      fontSize:
        Number(sizeOverrides.hookFontSize || 0) > 0
          ? Number(sizeOverrides.hookFontSize)
          : preset.hookFontSize,
    },
    subtitle: {
      ...thumbnail.subtitle,
      fontFamily: preset.subtitleFontFamily,
      fillColor: preset.subtitleFillColor,
      strokeColor: preset.subtitleStrokeColor,
      strokeWidth: preset.subtitleStrokeWidth,
      fontSize:
        Number(sizeOverrides.subtitleFontSize || 0) > 0
          ? Number(sizeOverrides.subtitleFontSize)
          : preset.subtitleFontSize,
    },
  };
}

function writeTextFile(filePath, text) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, text, 'utf8');
}

async function ensureNativeDubArtifacts(project) {
  if (!project?.id || !project.finalAudioPath) {
    return project;
  }

  const normalizedProject = normalizePersistedWorkflow(project);
  const subtitleScenes = await buildNativeSubtitleScenes(normalizedProject);
  if (!subtitleScenes.length) {
    return normalizedProject;
  }

  const dubDir = path.join(STORAGE_DIR, 'projects', normalizedProject.id, 'dub');
  ensureDir(dubDir);
  const subtitlePath = normalizedProject.nativeSubtitlesPath
    ? absoluteAssetPath(normalizedProject.nativeSubtitlesPath)
    : path.join(
        dubDir,
        `native_subtitles_${Date.now()}_${normalizedProject.projectLanguage}.srt`,
      );
  writeTextFile(
    subtitlePath,
    buildSrtContent(buildSrtEntriesFromScenes(subtitleScenes, 'text')),
  );
  const nativeSubtitlesPath = path.relative(STORAGE_DIR, subtitlePath).split(path.sep).join('/');

  let nativeTitle = String(normalizedProject.nativeTitle || '').trim();
  let nativeDescription = String(normalizedProject.nativeDescription || '').trim();
  if (!nativeTitle || !nativeDescription) {
    const languageLabel =
      String(normalizedProject.workflow?.languageLabel || '').trim() ||
      languageLabelForCode(normalizedProject.projectLanguage);
    const metadata = await generateNativeVideoMetadata({
      projectTitle: normalizedProject.title,
      languageLabel,
      workflow: normalizedProject.workflow,
      scenes: subtitleScenes,
    });
    nativeTitle = nativeTitle || metadata.title;
    nativeDescription = nativeDescription || metadata.description;
  }

  return updateProject(normalizedProject.id, {
    nativeSubtitlesPath,
    nativeTitle,
    nativeDescription,
  });
}

function buildSceneAssetsForProject(project) {
  return project.scenes.map((scene) => {
    const selectedVideo = scene.selectedVideoGenerationId
      ? readGeneration(scene.selectedVideoGenerationId)
      : null;
    const selectedAudio = scene.selectedAudioGenerationId
      ? readGeneration(scene.selectedAudioGenerationId)
      : null;
    const selectedSound = scene.selectedSoundGenerationId
      ? readGeneration(scene.selectedSoundGenerationId)
      : null;
    const selectedImage = scene.selectedImageGenerationId
      ? readGeneration(scene.selectedImageGenerationId)
      : null;
    return {
      sceneId: scene.id,
      orderIndex: scene.orderIndex,
      narrationText: scene.narrationText,
      videoPath: selectedVideo?.relative_path
        ? absoluteAssetPath(selectedVideo.relative_path)
        : null,
      audioPath: selectedAudio?.relative_path
        ? absoluteAssetPath(selectedAudio.relative_path)
        : null,
      soundPath: selectedSound?.relative_path
        ? absoluteAssetPath(selectedSound.relative_path)
        : null,
      imagePath: selectedImage?.relative_path
        ? absoluteAssetPath(selectedImage.relative_path)
        : null,
      durationSeconds:
        selectedAudio?.duration_seconds ||
        selectedSound?.duration_seconds ||
        selectedVideo?.duration_seconds ||
        scene.estimatedDurationSeconds ||
        0,
      speechVolume: Number(project.workflow?.speechVolume ?? 1),
      backgroundSoundVolume: Number(project.workflow?.backgroundSoundVolume ?? 0.25),
    };
  });
}

function event(level, scope, message, payload, projectId, sceneId, generationId) {
  insertEvent({
    level,
    scope,
    message,
    payload,
    projectId,
    sceneId,
    generationId,
  });

  if (projectId && orchestratorSocket.isEntityActive('project', projectId)) {
    orchestratorSocket.sendEvent('project_event', {
      projectId,
      sceneId: sceneId || null,
      generationId: generationId || null,
      level,
      scope,
      message,
      payload: payload || null,
      project: summarizeProjectForOrchestrator(getProject(projectId)),
    });
  }
}

function recentChatHistory(project) {
  return (Array.isArray(project?.events) ? project.events : [])
    .filter((item) => ['chat-user', 'chat-agent', 'chat-system'].includes(item.scope))
    .sort((left, right) => String(left.createdAt || '').localeCompare(String(right.createdAt || '')))
    .slice(-12)
    .map((item) => ({
      role: item.scope === 'chat-user' ? 'user' : 'assistant',
      message: item.message,
      createdAt: item.createdAt,
    }));
}

function sceneById(project, sceneId) {
  return (Array.isArray(project?.scenes) ? project.scenes : []).find((scene) => scene.id === sceneId) || null;
}

function buildTaskTarget(project, sceneIds) {
  const ids = Array.isArray(sceneIds) ? sceneIds : [];
  const blocks = ids
    .map((sceneId) => sceneById(project, sceneId))
    .filter(Boolean)
    .map((scene) => ({
      sceneId: scene.id,
      blockNumber: Number(scene.orderIndex || 0) + 1,
    }));

  return {
    sceneIds: blocks.map((item) => item.sceneId),
    blockNumbers: blocks.map((item) => item.blockNumber),
  };
}

function normalizePlannedAction(project, action) {
  const payload =
    action?.payload && typeof action.payload === 'object'
      ? { ...action.payload }
      : {};
  const requestedBlockCount =
    Number(payload.requestedBlockCount || action?.requestedBlockCount || 0) > 0
      ? Number(payload.requestedBlockCount || action?.requestedBlockCount)
      : 0;
  const currentSceneCount = Array.isArray(project?.scenes) ? project.scenes.length : 0;
  const shouldForceFullScenario =
    requestedBlockCount > 0 &&
    requestedBlockCount !== currentSceneCount &&
    String(action?.workerKey || '').trim() === 'scenario_worker';
  if (requestedBlockCount > 0) {
    payload.requestedBlockCount = requestedBlockCount;
  }
  const normalizedActionType = shouldForceFullScenario
    ? 'generate_scenario'
    : String(action?.actionType || '').trim();
  return {
    workerKey: String(action?.workerKey || '').trim(),
    actionType: normalizedActionType,
    label:
      shouldForceFullScenario && requestedBlockCount > 0
        ? `Regenerate scenario to ${requestedBlockCount} blocks`
        : String(action?.label || '').trim() || 'Run task',
    targetSceneIds: shouldForceFullScenario
      ? []
      : Array.isArray(action?.targetSceneIds)
      ? action.targetSceneIds.map((item) => String(item || '').trim()).filter(Boolean)
      : [],
    payload,
    target: buildTaskTarget(
      project,
      shouldForceFullScenario ? [] : action?.targetSceneIds,
    ),
  };
}

function buildTaskBatchPayload({ runId, phase, tasks }) {
  return {
    kind: 'task_batch',
    runId,
    phase,
    tasks: (Array.isArray(tasks) ? tasks : []).map((task) => ({
      id: task.id,
      label: task.label,
      status: task.status,
      workerKey: task.workerKey,
      actionType: task.actionType,
      blockNumbers: Array.isArray(task?.target?.blockNumbers)
        ? task.target.blockNumbers
        : [],
      errorText: task.errorText || null,
    })),
  };
}

function emitTaskBatchEvent({ projectId, runId, phase, tasks, level = 'info' }) {
  const taskBatchPayload = buildTaskBatchPayload({ runId, phase, tasks });
  event(
    level,
    'chat-system',
    phase === 'planned'
      ? `Planned ${tasks.length} task(s).`
      : phase === 'finished'
      ? 'Task run finished.'
      : 'Task update.',
    taskBatchPayload,
    projectId,
  );

  if (projectId && orchestratorSocket.isEntityActive('project', projectId)) {
    orchestratorSocket.sendEvent('task_batch', {
      projectId,
      ...taskBatchPayload,
      project: summarizeProjectForOrchestrator(getProject(projectId)),
    });
  }
}

function expandPlannedActionsToTasks(project, actions, options = {}) {
  const requestedBlockCount =
    Number(options.requestedBlockCount || 0) > 0
      ? Number(options.requestedBlockCount)
      : 0;
  const runId =
    String(options.runId || '').trim() || randomId('run');
  let normalizedActions = (Array.isArray(actions) ? actions : [])
    .map((action) =>
      normalizePlannedAction(project, {
        ...action,
        requestedBlockCount,
      }),
    )
    .filter((action) => action.workerKey && action.actionType);

  const hasFullScenarioAction = normalizedActions.some(
    (action) => action.actionType === 'generate_scenario',
  );
  const mediaActionTypes = new Set([
    'generate_previews',
    'generate_voice',
    'generate_sound',
    'generate_video',
  ]);
  if (hasFullScenarioAction) {
    const mediaActions = normalizedActions.filter((action) =>
      mediaActionTypes.has(action.actionType),
    );
    if (mediaActions.length) {
      const firstMediaIndex = normalizedActions.findIndex((action) =>
        mediaActionTypes.has(action.actionType),
      );
      const compositeAction = {
        workerKey: 'media_block_worker',
        actionType: 'generate_block_media',
        label: 'Generate media for scenario blocks',
        targetSceneIds: [],
        target: {
          sceneIds: [],
          blockNumbers: [],
        },
        payload: {
          targetMode: 'all_blocks',
          generatePreviews: mediaActions.some(
            (action) => action.actionType === 'generate_previews',
          ),
          generateVoice: mediaActions.some(
            (action) => action.actionType === 'generate_voice',
          ),
          generateSound: mediaActions.some(
            (action) => action.actionType === 'generate_sound',
          ),
          generateVideo: mediaActions.some(
            (action) => action.actionType === 'generate_video',
          ),
        },
      };
      const rewrittenActions = [];
      for (let index = 0; index < normalizedActions.length; index += 1) {
        const action = normalizedActions[index];
        if (index === firstMediaIndex) {
          rewrittenActions.push(compositeAction);
        }
        if (mediaActionTypes.has(action.actionType)) {
          continue;
        }
        rewrittenActions.push(action);
      }
      normalizedActions = rewrittenActions;
    }
  }

  const expandedTasks = [];
  for (const action of normalizedActions) {
    const targetSceneIds = Array.isArray(action.targetSceneIds) ? action.targetSceneIds : [];
    if (targetSceneIds.length > 0) {
      for (const sceneId of targetSceneIds) {
        const scene = sceneById(project, sceneId);
        if (!scene) {
          continue;
        }
        expandedTasks.push({
          id: randomId('task'),
          workerKey: action.workerKey,
          actionType: action.actionType,
          label: `${action.label} · Block ${Number(scene.orderIndex || 0) + 1}`,
          status: 'todo',
          target: {
            sceneIds: [sceneId],
            blockNumbers: [Number(scene.orderIndex || 0) + 1],
          },
          payload: {
            ...(action.payload || {}),
            runId,
          },
        });
      }
      continue;
    }

    expandedTasks.push({
      id: randomId('task'),
      workerKey: action.workerKey,
      actionType: action.actionType,
      label: action.label,
      status: 'todo',
      target: action.target,
      payload: {
        ...(action.payload || {}),
        runId,
      },
    });
  }

  return {
    runId,
    tasks: expandedTasks,
  };
}

function hasActiveProjectRun(projectId) {
  return activeProjectRuns.has(projectId);
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    message: 'Video Maker API is alive.',
    now: new Date().toISOString(),
  });
});

app.get('/api/config', (_req, res) => {
  res.json({
    ok: true,
    config: publicConfig(),
  });
});

app.get('/api/capabilities', (_req, res) => {
  res.json({
    ok: true,
    agent: 'video_generator_api',
    entrypoints: {
      createAndRun: '/api/generate',
      projectStatus: '/api/projects/:projectId/status',
      projectDetails: '/api/projects/:projectId',
      continueProject: '/api/projects/:projectId/chat',
    },
    supportedConfigKeys: [
      'language',
      'aspectRatio',
      'voice',
      'autonomyMode',
      'plannerModel',
      'previewImageModel',
      'audioModel',
      'soundModel',
      'videoModel',
      'sceneSecondsMin',
      'sceneSecondsMax',
      'projectNotes',
      'plannerPromptAddon',
      'previewStylePrompt',
      'animationDetailsPrompt',
      'videoPromptPrefix',
      'videoPromptSuffix',
    ],
    defaults: defaultWorkflowSettings(),
  });
});

app.get('/api/library', (req, res) => {
  const kind = normalizeLibraryItemKind(req.query?.kind);
  const items = listLibraryItems(kind || undefined).map((item) =>
    serializeLibraryItem(req, item),
  );
  res.json({ ok: true, items });
});

app.post('/api/library', (req, res) => {
  try {
    const kind = normalizeLibraryItemKind(req.body?.kind);
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const assetBase64 = String(req.body?.assetBase64 || '').trim();
    const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();

    if (!kind) {
      res.status(400).json({ ok: false, error: 'Library item kind is invalid.' });
      return;
    }
    if (!name) {
      res.status(400).json({ ok: false, error: 'Library item name is required.' });
      return;
    }
    if (!assetBase64 || !mimeType.startsWith('image/')) {
      res.status(400).json({ ok: false, error: 'A valid image asset is required.' });
      return;
    }

    const bytes = Buffer.from(assetBase64, 'base64');
    if (!bytes.length) {
      res.status(400).json({ ok: false, error: 'Image asset is empty.' });
      return;
    }

    const saved = saveBytesToLibraryAsset({
      kind,
      bytes,
      mimeType,
    });
    const item = insertLibraryItem({
      id: randomId(kind),
      kind,
      name,
      description,
      relativePath: saved.relativePath,
      mimeType,
    });
    log.info('Library item created', {
      id: item.id,
      kind: item.kind,
      name: item.name,
      hasDescription: Boolean(item.description),
      relativePath: item.relativePath,
    });
    res.status(201).json({ ok: true, item: serializeLibraryItem(req, item) });
  } catch (error) {
    log.error('Library item creation failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.put('/api/library/:itemId', (req, res) => {
  try {
    const current = readLibraryItem(req.params.itemId);
    if (!current) {
      res.status(404).json({ ok: false, error: 'Library item not found.' });
      return;
    }

    const name = String(req.body?.name ?? current.name).trim();
    const description = String(req.body?.description ?? current.description).trim();
    const assetBase64 = String(req.body?.assetBase64 || '').trim();
    const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();

    if (!name) {
      res.status(400).json({ ok: false, error: 'Library item name is required.' });
      return;
    }

    let relativePath = current.relativePath;
    let nextMimeType = current.mimeType;

    if (assetBase64) {
      if (!mimeType.startsWith('image/')) {
        res.status(400).json({ ok: false, error: 'A valid image asset is required.' });
        return;
      }
      const bytes = Buffer.from(assetBase64, 'base64');
      if (!bytes.length) {
        res.status(400).json({ ok: false, error: 'Image asset is empty.' });
        return;
      }
      const saved = saveBytesToLibraryAsset({
        kind: current.kind,
        bytes,
        mimeType,
      });
      relativePath = saved.relativePath;
      nextMimeType = mimeType;
    }

    const updated = updateLibraryItem(current.id, {
      name,
      description,
      relativePath,
      mimeType: nextMimeType,
    });

    log.info('Library item updated', {
      id: updated.id,
      kind: updated.kind,
      name: updated.name,
      hasDescription: Boolean(updated.description),
      relativePath: updated.relativePath,
      imageReplaced: Boolean(assetBase64),
    });
    res.json({ ok: true, item: serializeLibraryItem(req, updated) });
  } catch (error) {
    log.error('Library item update failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.get('/api/workflows', (req, res) => {
  const workflows = listWorkflows().map((workflow) => serializeWorkflow(req, workflow));
  res.json({ ok: true, workflows });
});

app.post('/api/workflows', (req, res) => {
  const workflow = createWorkflowFromRequest(req.body);
  res.status(201).json({ ok: true, workflow: serializeWorkflow(req, workflow) });
});

app.post('/api/orchestrator/workflows', (req, res) => {
  const workflow = createWorkflowFromRequest(req.body);
  res.status(201).json({
    ok: true,
    workflow: serializeWorkflow(req, workflow),
    entrypoints: {
      createProject: `/api/projects`,
      listProjects: `/api/projects?workflowId=${encodeURIComponent(workflow.id)}`,
      sendInstruction: `/api/projects/:projectId/chat`,
    },
  });
});

app.get('/api/workflows/:workflowId', (req, res) => {
  const workflow = readWorkflow(req.params.workflowId);
  if (!workflow) {
    res.status(404).json({ ok: false, error: 'Workflow not found.' });
    return;
  }
  res.json({ ok: true, workflow: serializeWorkflow(req, workflow) });
});

app.put('/api/workflows/:workflowId', (req, res) => {
  const current = readWorkflow(req.params.workflowId);
  if (!current) {
    res.status(404).json({ ok: false, error: 'Workflow not found.' });
    return;
  }
  const settings = workflowSettingsFromRequest(
    req.body,
    current.settings,
    current.autonomyMode,
  );
  const autonomyMode = autonomyTextFromInput(
    req.body?.autonomyMode,
    settings.autonomyMode || current.autonomyMode,
  );
  const updated = updateWorkflow(req.params.workflowId, {
    title: String(req.body?.title ?? current.title),
    description: String(req.body?.description ?? current.description),
    autonomyMode,
    settings: {
      ...settings,
      autonomyMode,
    },
  });
  res.json({ ok: true, workflow: serializeWorkflow(req, updated) });
});

app.delete('/api/workflows/:workflowId', (req, res) => {
  const workflow = readWorkflow(req.params.workflowId);
  if (!workflow) {
    res.status(404).json({ ok: false, error: 'Workflow not found.' });
    return;
  }
  try {
    deleteWorkflow(req.params.workflowId);
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ ok: false, error: String(error) });
  }
});

app.get('/api/projects', (req, res) => {
  const workflowId = String(req.query?.workflowId || '').trim();
  const projects = listProjects(workflowId || undefined).map((project) =>
    serializeProject(req, project),
  );
  res.json({ ok: true, projects });
});

app.post('/api/projects', (req, res) => {
  const title = buildProjectTitleFromInput(req.body);
  const scriptText = String(req.body?.scriptText ?? '');
  const workflowRecord = resolveWorkflowRecordForProject(req.body);
  if (!workflowRecord) {
    res.status(400).json({ ok: false, error: 'Workflow is required.' });
    return;
  }
  const workflow = workflowSettingsFromRequest(
    req.body,
    workflowRecord.settings,
    workflowRecord.autonomyMode,
  );
  const projectId = randomId('project');
  insertProject({
    id: projectId,
    workflowId: workflowRecord.id,
    title,
    scriptText,
    sourceLanguage: workflow.language,
    projectLanguage: workflow.language,
    workflow,
    status: scriptText ? 'draft' : 'empty',
  });
  event('info', 'project', `Created project "${title}".`, { title }, projectId);
  res.status(201).json({ ok: true, project: serializeProject(req, getProject(projectId)) });
});

app.post('/api/generate', async (req, res) => {
  const instruction = buildGenerationInstruction(req.body);
  if (!instruction) {
    res.status(400).json({
      ok: false,
      error: 'Provide topic, prompt, or instruction.',
    });
    return;
  }

  const workflowRecord = resolveWorkflowRecordForProject(req.body);
  if (!workflowRecord) {
    res.status(400).json({ ok: false, error: 'Workflow is required.' });
    return;
  }

  const workflow = workflowSettingsFromRequest(
    req.body,
    workflowRecord.settings,
    workflowRecord.autonomyMode,
  );
  const projectId = randomId('project');
  const title = buildProjectTitleFromInput(req.body);

  insertProject({
    id: projectId,
    workflowId: workflowRecord.id,
    title,
    scriptText: '',
    sourceLanguage: workflow.language,
    projectLanguage: workflow.language,
    workflow,
    status: 'draft',
  });
  event(
    'info',
    'project',
    `Created API generation project "${title}".`,
    {
      title,
      workflowId: workflowRecord.id,
    },
    projectId,
  );

  try {
    const started = await startProjectInstructionRun(getProject(projectId), req.body);
    const serializedProject = serializeProject(req, started.project);
    res.status(201).json({
      ok: true,
      project: serializedProject,
      projectId,
      instruction: started.instruction,
      statusUrl: `/api/projects/${encodeURIComponent(projectId)}/status`,
      projectUrl: `/api/projects/${encodeURIComponent(projectId)}`,
      summary: serializeProjectSummary(serializedProject),
    });
  } catch (error) {
    updateProject(projectId, { status: 'failed' });
    event(
      'error',
      'chat-agent',
      'API generation run failed.',
      { instruction, error: String(error) },
      projectId,
    );
    log.error('API generation run failed.', error, { projectId, instruction });
    const statusCode = Number(error?.statusCode || 500);
    res.status(statusCode).json({ ok: false, error: String(error.message || error) });
  }
});

app.get('/api/projects/:projectId', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  res.json({ ok: true, project: serializeProject(req, project) });
});

app.get('/api/projects/:projectId/status', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  const serializedProject = serializeProject(req, project);
  res.json({
    ok: true,
    project: serializeProjectSummary(serializedProject),
  });
});

app.post('/api/projects/:projectId/agent/snapshot', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  const instruction = String(req.body?.instruction || '').trim();
  const summary = scenarioDirector.summarizeInstruction({
    project,
    instruction,
  });
  scenarioDirector.logBoundary('instruction_summarized', {
    projectId: project.id,
    instruction,
    workerKeys: summary.workers.map((worker) => worker.key),
  });
  res.json({ ok: true, summary });
});

app.post('/api/projects/:projectId/chat', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }

  try {
    await startProjectInstructionRun(project, req.body);
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    const statusCode = Number(error?.statusCode || 500);
    event(
      'error',
      'chat-agent',
      'Project chat run failed.',
      { instruction: buildGenerationInstruction(req.body), error: String(error) },
      project.id,
    );
    log.error('Project chat run failed.', error);
    res.status(statusCode).json({ ok: false, error: String(error.message || error) });
  }
});

app.put('/api/projects/:projectId', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  const nextWorkflowId = String(
    req.body?.workflowId ?? project.workflowId ?? '',
  ).trim() || project.workflowId;
  if (nextWorkflowId && nextWorkflowId !== project.workflowId) {
    const targetWorkflow = readWorkflow(nextWorkflowId);
    if (!targetWorkflow) {
      res.status(400).json({ ok: false, error: 'Workflow not found.' });
      return;
    }
  }
  const nextWorkflowRecord = nextWorkflowId ? readWorkflow(nextWorkflowId) : null;
  const nextWorkflowSource = nextWorkflowRecord?.settings || canonicalProjectWorkflow(project);
  const nextWorkflowSettings = workflowSettingsFromRequest(
    req.body,
    nextWorkflowSource,
    nextWorkflowRecord?.autonomyMode || project.workflowAutonomyMode,
  );
  const updated = updateProject(req.params.projectId, {
    workflowId: nextWorkflowId,
    title: String(req.body?.title ?? project.title),
    scriptText: String(req.body?.scriptText ?? project.scriptText),
    sourceLanguage: String(req.body?.sourceLanguage ?? project.sourceLanguage),
    projectLanguage: String(req.body?.projectLanguage ?? project.projectLanguage),
    workflow: nextWorkflowSettings,
    status: String(req.body?.status ?? project.status),
    nativeTitle: String(req.body?.nativeTitle ?? project.nativeTitle ?? ''),
    nativeDescription: String(req.body?.nativeDescription ?? project.nativeDescription ?? ''),
    thumbnail:
      req.body?.thumbnail !== undefined
        ? normalizeThumbnailData(
            req.body.thumbnail,
            nextWorkflowSettings,
          )
        : project.thumbnail,
  });
  event('info', 'project', 'Updated project settings.', req.body, project.id);
  res.json({ ok: true, project: serializeProject(req, updated) });
});

app.delete('/api/projects/:projectId', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  deleteProjectFiles(req.params.projectId);
  res.json({ ok: true });
});

app.post('/api/projects/:projectId/plan-scenes', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  try {
    const workflow = workflowSettingsFromRequest(
      req.body,
      canonicalProjectWorkflow(project),
      project.workflowAutonomyMode,
    );
    const scriptText = String(req.body?.scriptText ?? project.scriptText).trim();
    if (!scriptText) {
      res.status(400).json({ ok: false, error: 'Script is empty.' });
      return;
    }
    const selectedLibraryItems = selectedLibraryItemsFromWorkflow(workflow);
    const plan = await planScenes({
      scriptText,
      workflow,
      selectedCharacters: selectedLibraryItems.characters,
      selectedLocations: selectedLibraryItems.locations,
    });
    const scenes = plan.scenes.map((scene, index) => ({
      id: randomId('scene'),
      orderIndex: index,
      narrationText: scene.narrationText,
      voice: workflow.voice,
      estimatedDurationSeconds: Number(
        (scene.estimatedDurationSeconds || estimateSpeechSeconds(scene.narrationText)).toFixed(2),
      ),
      imagePrompt: scene.imagePrompt,
      soundPrompt: scene.soundPrompt,
      videoPrompt: scene.videoPrompt,
      libraryCharacterIds: scene.libraryCharacterIds,
      libraryLocationIds: scene.libraryLocationIds,
    }));
    updateProject(project.id, {
      scriptText,
      workflow,
      status: 'scenes-planned',
    });
    replaceScenes(project.id, scenes);
    event(
      'info',
      'planner',
      `Planned ${scenes.length} scenes.`,
      { raw: plan.raw, scenes },
      project.id,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    event('error', 'planner', 'Scene planning failed.', { error: String(error) }, project.id);
    log.error('Scene planning failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.patch('/api/scenes/:sceneId', (req, res) => {
  const sceneId = req.params.sceneId;
  const updatedScene = updateScene(sceneId, {
    narrationText: req.body?.narrationText,
    voice: req.body?.voice,
    estimatedDurationSeconds:
      req.body?.estimatedDurationSeconds !== undefined
        ? Number(req.body.estimatedDurationSeconds)
        : undefined,
    imagePrompt: req.body?.imagePrompt,
    soundPrompt: req.body?.soundPrompt,
    videoPrompt: req.body?.videoPrompt,
    libraryCharacterIds:
      req.body?.libraryCharacterIds !== undefined
        ? normalizeStringIdList(req.body.libraryCharacterIds)
        : undefined,
    libraryLocationIds:
      req.body?.libraryLocationIds !== undefined
        ? normalizeStringIdList(req.body.libraryLocationIds)
        : undefined,
  });
  if (!updatedScene) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  const project = getProject(updatedScene.project_id);
  event('info', 'scene', `Updated scene ${updatedScene.order_index + 1}.`, req.body, project.id, sceneId);
  res.json({ ok: true, project: serializeProject(req, project) });
});

app.post('/api/scenes/:sceneId/agent-rewrite', async (req, res) => {
  const sceneId = req.params.sceneId;
  const project = normalizePersistedWorkflow(findProjectBySceneId(sceneId));
  if (!project) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }

  const scene = project.scenes.find((item) => item.id === sceneId);
  if (!scene) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  const instruction = String(req.body?.instruction || '').trim();
  if (!instruction) {
    res.status(400).json({ ok: false, error: 'Instruction is required.' });
    return;
  }

  try {
    const selectedLibraryItems = selectedLibraryItemsFromWorkflow(project.workflow);
    const rewrite = await rewriteSceneStep({
      project,
      scene,
      instruction,
      workflow: project.workflow,
      selectedCharacters: selectedLibraryItems.characters,
      selectedLocations: selectedLibraryItems.locations,
    });

    updateScene(sceneId, {
      narrationText: rewrite.scene.narrationText,
      estimatedDurationSeconds: rewrite.scene.estimatedDurationSeconds,
      imagePrompt: rewrite.scene.imagePrompt,
      soundPrompt: rewrite.scene.soundPrompt,
      videoPrompt: rewrite.scene.videoPrompt,
      libraryCharacterIds: rewrite.scene.libraryCharacterIds,
      libraryLocationIds: rewrite.scene.libraryLocationIds,
    });

    const refreshedProject = getProject(project.id);
    const refreshedScene = refreshedProject?.scenes?.find((item) => item.id === sceneId);
    event(
      'info',
      'scene-agent',
      `Agent rewrote scene ${Number(scene.orderIndex || 0) + 1}.`,
      {
        instruction,
        scene: rewrite.scene,
        raw: rewrite.raw,
      },
      project.id,
      sceneId,
    );
    res.json({
      ok: true,
      project: serializeProject(req, refreshedProject),
      scene: refreshedProject
        ? serializeScene(req, refreshedScene, refreshedProject.workflow)
        : null,
      stepJson: rewrite.scene,
    });
  } catch (error) {
    event(
      'error',
      'scene-agent',
      'Scene agent rewrite failed.',
      { instruction, error: String(error) },
      project.id,
      sceneId,
    );
    log.error('Scene agent rewrite failed.', error, {
      projectId: project.id,
      sceneId,
      instruction,
    });
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/scenes/:sceneId/images', async (req, res) => {
  const sceneId = req.params.sceneId;
  const project = normalizePersistedWorkflow(findProjectBySceneId(sceneId));
  if (!project) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  const scene = project.scenes.find((item) => item.id === sceneId);
  const workflow = project.workflow;
  const prompt = String(req.body?.prompt || scene.imagePrompt).trim();
  const references = sceneLibraryItems(scene, workflow);
  const generationId = randomId('gen');

  createGeneration({
    id: generationId,
    sceneId,
    kind: 'image',
    provider: 'gemini',
    model: workflow.previewImageModel,
    promptText: prompt,
    request: { prompt, model: workflow.previewImageModel },
  });
  event('info', 'image', 'Started preview generation.', { prompt }, project.id, sceneId, generationId);

  try {
    const image = await generatePreviewImage({
      prompt,
      workflow,
      references: [...references.characters, ...references.locations].map((item) => ({
        id: item.id,
        kind: item.kind,
        name: item.name,
        description: item.description,
        mimeType: item.mimeType,
        bytes: fs.readFileSync(absoluteAssetPath(item.relativePath)),
      })),
    });
    const saved = saveBytesToProjectAsset({
      projectId: project.id,
      kind: 'images',
      bytes: image.bytes,
      mimeType: image.mimeType,
    });
    updateGeneration(generationId, {
      status: 'success',
      response: null,
      relativePath: saved.relativePath,
      mimeType: image.mimeType,
      width: workflow.width,
      height: workflow.height,
    });
    updateScene(sceneId, {
      imagePrompt: prompt,
      selectedImageGenerationId: generationId,
    });
    event(
      'info',
      'image',
      'Preview generation succeeded.',
      {
        asset: saved.relativePath,
        libraryCharacterIds: references.characters.map((item) => item.id),
        libraryLocationIds: references.locations.map((item) => item.id),
      },
      project.id,
      sceneId,
      generationId,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    updateGeneration(generationId, { status: 'failed', errorText: String(error) });
    event('error', 'image', 'Preview generation failed.', { error: String(error) }, project.id, sceneId, generationId);
    log.error('Preview generation failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/scenes/:sceneId/audios', async (req, res) => {
  const sceneId = req.params.sceneId;
  const project = normalizePersistedWorkflow(findProjectBySceneId(sceneId));
  if (!project) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  const scene = project.scenes.find((item) => item.id === sceneId);
  const workflow = project.workflow;
  const text = String(req.body?.text || scene.narrationText).trim();
  const voice = normalizeVoiceChoice(req.body?.voice || scene.voice || workflow.voice);
  const generationId = randomId('gen');
  createGeneration({
    id: generationId,
    sceneId,
    kind: 'audio',
    provider: 'runware',
    model: workflow.audioModel,
    promptText: text,
    request: { text, voice, model: workflow.audioModel },
  });
  event('info', 'audio', 'Started audio generation.', { text, voice }, project.id, sceneId, generationId);
  try {
    const audio = await generateAudio({
      text,
      workflow: {
        ...workflow,
        voice,
      },
    });
    const saved = await downloadToProjectAsset({
      projectId: project.id,
      kind: 'audio',
      url: audio.remoteUrl,
      mimeType: 'audio/mpeg',
      extension: 'mp3',
    });
    const durationSeconds = await probeDurationSeconds(absoluteAssetPath(saved.relativePath));
    updateGeneration(generationId, {
      status: 'success',
      promptText: audio.speechText,
      request: audio.request,
      response: null,
      relativePath: saved.relativePath,
      mimeType: 'audio/mpeg',
      durationSeconds,
    });
    updateScene(sceneId, {
      narrationText: text,
      voice,
      estimatedDurationSeconds: durationSeconds,
      selectedAudioGenerationId: generationId,
    });
    event(
      'info',
      'audio',
      'Audio generation succeeded.',
      { asset: saved.relativePath, durationSeconds },
      project.id,
      sceneId,
      generationId,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    updateGeneration(generationId, { status: 'failed', errorText: String(error) });
    event('error', 'audio', 'Audio generation failed.', { error: String(error) }, project.id, sceneId, generationId);
    log.error('Audio generation failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/scenes/:sceneId/sounds', async (req, res) => {
  const sceneId = req.params.sceneId;
  const project = normalizePersistedWorkflow(findProjectBySceneId(sceneId));
  if (!project) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  const scene = project.scenes.find((item) => item.id === sceneId);
  const workflow = project.workflow;
  const selectedAudio = scene.selectedAudioGenerationId
    ? readGeneration(scene.selectedAudioGenerationId)
    : null;
  const targetDurationSeconds = Number(
    (
      selectedAudio?.duration_seconds ||
      scene.estimatedDurationSeconds ||
      estimateSpeechSeconds(scene.narrationText) ||
      1
    ).toFixed(2),
  );
  const prompt = String(req.body?.prompt || scene.soundPrompt).trim();
  const generationId = randomId('gen');
  createGeneration({
    id: generationId,
    sceneId,
    kind: 'sound',
    provider: 'runware',
    model: workflow.soundModel,
    promptText: prompt,
    request: { prompt, durationSeconds: targetDurationSeconds, model: workflow.soundModel },
  });
  event(
    'info',
    'sound',
    'Started background sound generation.',
    { prompt, targetDurationSeconds },
    project.id,
    sceneId,
    generationId,
  );
  try {
    const sound = await generateSound({
      prompt,
      durationSeconds: targetDurationSeconds,
      workflow,
    });
    const saved = await downloadToProjectAsset({
      projectId: project.id,
      kind: 'audio',
      url: sound.remoteUrl,
      mimeType: 'audio/mpeg',
      extension: 'mp3',
    });
    const absoluteSavedPath = absoluteAssetPath(saved.relativePath);
    const trimmedRelativePath = saved.relativePath.replace(/\.mp3$/i, '_trimmed.mp3');
    await trimAudioFile({
      inputPath: absoluteSavedPath,
      outputPath: absoluteAssetPath(trimmedRelativePath),
      durationSeconds: targetDurationSeconds,
    });
    fs.rmSync(absoluteSavedPath, { force: true });
    const durationSeconds = await probeDurationSeconds(
      absoluteAssetPath(trimmedRelativePath),
    );
    updateGeneration(generationId, {
      status: 'success',
      promptText: prompt,
      request: sound.request,
      response: null,
      relativePath: trimmedRelativePath,
      mimeType: 'audio/mpeg',
      durationSeconds,
    });
    updateScene(sceneId, {
      soundPrompt: prompt,
      selectedSoundGenerationId: generationId,
    });
    event(
      'info',
      'sound',
      'Background sound generation succeeded.',
      {
        asset: trimmedRelativePath,
        durationSeconds,
        requestedDurationSeconds: sound.requestedDurationSeconds,
      },
      project.id,
      sceneId,
      generationId,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    updateGeneration(generationId, { status: 'failed', errorText: String(error) });
    event('error', 'sound', 'Background sound generation failed.', { error: String(error) }, project.id, sceneId, generationId);
    log.error('Background sound generation failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/projects/:projectId/scenes', (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  const workflow = project.workflow;
  const created = insertScene(project.id, req.body?.afterSceneId ?? null, {
    id: randomId('scene'),
    narrationText: '',
    voice: workflow.voice,
    estimatedDurationSeconds: Number(workflow.sceneSecondsMin || 2),
    imagePrompt: '',
    soundPrompt: '',
    videoPrompt: '',
    libraryCharacterIds: [],
    libraryLocationIds: [],
    status: 'planned',
  });
  event(
    'info',
    'scene',
    'Inserted scene manually.',
    { afterSceneId: req.body?.afterSceneId ?? null },
    project.id,
  );
  res.status(201).json({ ok: true, project: serializeProject(req, created) });
});

app.delete('/api/scenes/:sceneId', (req, res) => {
  const project = deleteScene(req.params.sceneId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  event('info', 'scene', 'Deleted scene.', { sceneId: req.params.sceneId }, project.id);
  res.json({ ok: true, project: serializeProject(req, project) });
});

app.post('/api/scenes/:sceneId/videos', async (req, res) => {
  const sceneId = req.params.sceneId;
  const project = findProjectBySceneId(sceneId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Scene not found.' });
    return;
  }
  const scene = project.scenes.find((item) => item.id === sceneId);
  const workflow = project.workflow;
  const selectedImageId =
    req.body?.imageGenerationId || scene.selectedImageGenerationId;
  const selectedAudioId =
    req.body?.audioGenerationId || scene.selectedAudioGenerationId;
  const selectedSoundId =
    req.body?.soundGenerationId || scene.selectedSoundGenerationId;
  if (!selectedImageId) {
    res.status(400).json({ ok: false, error: 'Select an image first.' });
    return;
  }
  if (!selectedAudioId && !selectedSoundId) {
    res.status(400).json({ ok: false, error: 'Select voiceover or background sound first.' });
    return;
  }

  const imageGeneration = selectedGeneration(sceneId, selectedImageId);
  const audioGeneration = selectedAudioId
    ? selectedGeneration(sceneId, selectedAudioId)
    : null;
  const soundGeneration = selectedSoundId
    ? selectedGeneration(sceneId, selectedSoundId)
    : null;
  if (!imageGeneration?.relative_path) {
    res.status(400).json({ ok: false, error: 'Selected image asset is missing.' });
    return;
  }
  if (
    (selectedAudioId && !audioGeneration?.relative_path) ||
    (selectedSoundId && !soundGeneration?.relative_path)
  ) {
    res.status(400).json({ ok: false, error: 'Selected voiceover or sound asset is missing.' });
    return;
  }

  const generationId = randomId('gen');
  const prompt = String(req.body?.prompt || scene.videoPrompt).trim();
  const durationSeconds = Number(
    audioGeneration?.duration_seconds ||
      soundGeneration?.duration_seconds ||
      scene.estimatedDurationSeconds ||
      3,
  );
  createGeneration({
    id: generationId,
    sceneId,
    kind: 'video',
    provider: 'runware',
    model: workflow.videoModel,
    promptText: prompt,
    request: { prompt, durationSeconds, model: workflow.videoModel },
  });
  event(
    'info',
    'video',
    'Started video generation.',
    {
      prompt,
      durationSeconds,
      imageGenerationId: selectedImageId,
      audioGenerationId: selectedAudioId,
      soundGenerationId: selectedSoundId,
    },
    project.id,
    sceneId,
    generationId,
  );

  try {
    const imageBytes = fs.readFileSync(absoluteAssetPath(imageGeneration.relative_path));
    const video = await generateVideo({
      imageBytes,
      imageMimeType: imageGeneration.mime_type || 'image/png',
      prompt,
      durationSeconds,
      workflow,
    });
    const saved = await downloadToProjectAsset({
      projectId: project.id,
      kind: 'video',
      url: video.remoteUrl,
      mimeType: 'video/mp4',
      extension: 'mp4',
    });
    updateGeneration(generationId, {
      status: 'success',
      promptText: prompt,
      request: {
        request: video.request,
      },
      response: null,
      relativePath: saved.relativePath,
      mimeType: 'video/mp4',
      durationSeconds,
      width: workflow.width,
      height: workflow.height,
    });
    updateScene(sceneId, {
      videoPrompt: prompt,
      selectedVideoGenerationId: generationId,
    });
    event('info', 'video', 'Video generation succeeded.', { asset: saved.relativePath }, project.id, sceneId, generationId);
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    updateGeneration(generationId, { status: 'failed', errorText: String(error) });
    event('error', 'video', 'Video generation failed.', { error: String(error) }, project.id, sceneId, generationId);
    log.error('Video generation failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/scenes/:sceneId/select/:kind/:generationId', (req, res) => {
  const { sceneId, kind, generationId } = req.params;
  const generation = selectedGeneration(sceneId, generationId);
  if (!generation) {
    res.status(404).json({ ok: false, error: 'Generation not found.' });
    return;
  }
  if (generation.kind !== kind) {
    res.status(400).json({ ok: false, error: 'Generation kind mismatch.' });
    return;
  }

  const patch = {};
  if (kind === 'image') patch.selectedImageGenerationId = generationId;
  if (kind === 'audio') patch.selectedAudioGenerationId = generationId;
  if (kind === 'sound') patch.selectedSoundGenerationId = generationId;
  if (kind === 'video') patch.selectedVideoGenerationId = generationId;
  const updated = updateScene(sceneId, patch);
  const project = getProject(updated.project_id);
  event('info', 'selection', `Selected ${kind} generation.`, { generationId }, project.id, sceneId, generationId);
  res.json({ ok: true, project: serializeProject(req, project) });
});

app.post('/api/projects/:projectId/assemble', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }
  try {
    log.info('Assemble requested', {
      projectId: project.id,
      sceneCount: project.scenes.length,
    });
    const normalizedProject = normalizePersistedWorkflow(project);
    const sceneAssets = buildSceneAssetsForProject(normalizedProject);

    event('info', 'assembly', 'Started final assembly.', null, project.id);
    const assembled = await assembleProjectMedia({
      projectId: project.id,
      scenes: sceneAssets,
      width: Number(normalizedProject?.workflow?.width || 640),
      height: Number(normalizedProject?.workflow?.height || 640),
      fps: Number(normalizedProject?.workflow?.fps || 24),
    });
    const updated = updateProject(project.id, {
      status: 'assembled',
      finalVideoPath: assembled.finalVideoPath,
      finalAudioPath: assembled.finalAudioPath,
    });
    const withNativeArtifacts = await ensureNativeDubArtifacts(updated);
    event(
      'info',
      'assembly',
      'Final assembly completed.',
      {
        ...assembled,
        nativeSubtitlesPath: withNativeArtifacts?.nativeSubtitlesPath || null,
        nativeTitle: withNativeArtifacts?.nativeTitle || '',
      },
      project.id,
    );
    log.info('Assemble completed', {
      projectId: project.id,
      includedSceneCount: assembled.includedScenes?.length || 0,
      skippedSceneCount: assembled.skippedScenes?.length || 0,
      finalVideoPath: assembled.finalVideoPath,
      nativeSubtitlesPath: withNativeArtifacts?.nativeSubtitlesPath || null,
    });
    res.json({ ok: true, project: serializeProject(req, withNativeArtifacts) });
  } catch (error) {
    event('error', 'assembly', 'Final assembly failed.', { error: String(error) }, project.id);
    log.error('Final assembly failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/projects/:projectId/thumbnail/generate', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }

  try {
    const normalizedProject = normalizePersistedWorkflow(project);
    const sceneContext = await buildThumbnailSceneContext(normalizedProject);
    if (
      !String(normalizedProject.scriptText || '').trim() &&
      !(Array.isArray(sceneContext) && sceneContext.length)
    ) {
      res.status(400).json({ ok: false, error: 'Project needs script or scenes before thumbnail generation.' });
      return;
    }

    const currentThumbnail = normalizeThumbnailData(
      normalizedProject.thumbnail,
      normalizedProject.workflow,
    );
    const extraPrompt = String(
      req.body?.extraPrompt ?? currentThumbnail.extraPrompt ?? '',
    ).trim();
    const imageModel =
      String(req.body?.imageModel || currentThumbnail.imageModel || '').trim() ||
      normalizedProject.workflow.previewImageModel;
    const languageLabel =
      String(normalizedProject.workflow?.languageLabel || '').trim() ||
      languageLabelForCode(normalizedProject.projectLanguage);

    event(
      'info',
      'thumbnail',
      'Started native thumbnail generation.',
      {
        imageModel,
        aspectRatio: normalizedProject.workflow.aspectRatio,
        hasExtraPrompt: Boolean(extraPrompt),
      },
      project.id,
    );

    const blueprint = await generateNativeThumbnailBlueprint({
      projectTitle: normalizedProject.title,
      scriptText: normalizedProject.scriptText,
      languageLabel,
      workflow: normalizedProject.workflow,
      scenes: sceneContext,
      extraPrompt,
    });

    let nextThumbnail = normalizeThumbnailData(
      {
        ...currentThumbnail,
        imageModel,
        extraPrompt,
        imagePrompt: blueprint.imagePrompt,
        hook: {
          ...currentThumbnail.hook,
          text: blueprint.hookText,
        },
        subtitle: {
          ...currentThumbnail.subtitle,
          text: blueprint.subtitleText,
        },
      },
      normalizedProject.workflow,
    );
    nextThumbnail = applyThumbnailStylePreset(nextThumbnail, blueprint.stylePresetId, {
      hookFontSize: blueprint.hookFontSize,
      subtitleFontSize: blueprint.subtitleFontSize,
    });

    const image = await generatePreviewImage({
      prompt: nextThumbnail.imagePrompt,
      workflow: normalizedProject.workflow,
      modelOverride: imageModel,
      aspectRatio: normalizedProject.workflow.aspectRatio,
    });
    const saved = saveBytesToProjectAsset({
      projectId: project.id,
      kind: 'thumbnail',
      bytes: image.bytes,
      mimeType: image.mimeType,
    });

    nextThumbnail = normalizeThumbnailData(
      {
        ...nextThumbnail,
        baseImagePath: saved.relativePath,
      },
      normalizedProject.workflow,
    );

    updateProject(project.id, {
      thumbnail: nextThumbnail,
    });
    event(
      'info',
      'thumbnail',
      'Native thumbnail generation completed.',
      {
        baseImagePath: saved.relativePath,
        imageModel,
        stylePresetId: nextThumbnail.stylePresetId,
      },
      project.id,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    event(
      'error',
      'thumbnail',
      'Native thumbnail generation failed.',
      { error: String(error) },
      project.id,
    );
    log.error('Native thumbnail generation failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/projects/:projectId/thumbnail/regenerate-image', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }

  try {
    const normalizedProject = normalizePersistedWorkflow(project);
    const currentThumbnail = normalizeThumbnailData(
      normalizedProject.thumbnail,
      normalizedProject.workflow,
    );
    if (!currentThumbnail.hook.text && !currentThumbnail.subtitle.text) {
      res.status(400).json({ ok: false, error: 'Generate the native thumbnail first.' });
      return;
    }

    const extraPrompt = String(
      req.body?.extraPrompt ?? currentThumbnail.extraPrompt ?? '',
    ).trim();
    const imageModel =
      String(req.body?.imageModel || currentThumbnail.imageModel || '').trim() ||
      normalizedProject.workflow.previewImageModel;
    const languageLabel =
      String(normalizedProject.workflow?.languageLabel || '').trim() ||
      languageLabelForCode(normalizedProject.projectLanguage);
    const sceneContext = await buildThumbnailSceneContext(normalizedProject);

    const rewritten = await rewriteThumbnailImagePrompt({
      projectTitle: normalizedProject.title,
      scriptText: normalizedProject.scriptText,
      languageLabel,
      workflow: normalizedProject.workflow,
      scenes: sceneContext,
      currentImagePrompt: currentThumbnail.imagePrompt,
      hookText: currentThumbnail.hook.text,
      subtitleText: currentThumbnail.subtitle.text,
      extraPrompt,
    });

    const image = await generatePreviewImage({
      prompt: rewritten.imagePrompt,
      workflow: normalizedProject.workflow,
      modelOverride: imageModel,
      aspectRatio: normalizedProject.workflow.aspectRatio,
    });
    const saved = saveBytesToProjectAsset({
      projectId: project.id,
      kind: 'thumbnail',
      bytes: image.bytes,
      mimeType: image.mimeType,
    });

    updateProject(project.id, {
      thumbnail: normalizeThumbnailData(
        {
          ...currentThumbnail,
          imageModel,
          extraPrompt,
          imagePrompt: rewritten.imagePrompt,
          baseImagePath: saved.relativePath,
        },
        normalizedProject.workflow,
      ),
    });

    event(
      'info',
      'thumbnail',
      'Native thumbnail image regenerated.',
      {
        baseImagePath: saved.relativePath,
        imageModel,
      },
      project.id,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    event(
      'error',
      'thumbnail',
      'Native thumbnail image regeneration failed.',
      { error: String(error) },
      project.id,
    );
    log.error('Native thumbnail image regeneration failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/projects/:projectId/dub-exports/:exportId/thumbnail/localize', async (req, res) => {
  const project = getProject(req.params.projectId);
  const dubExport = readDubExport(req.params.exportId);
  if (!project || !dubExport || dubExport.projectId !== req.params.projectId) {
    res.status(404).json({ ok: false, error: 'Dub export not found.' });
    return;
  }

  try {
    const normalizedProject = normalizePersistedWorkflow(project);
    const nativeThumbnail = normalizeThumbnailData(
      normalizedProject.thumbnail,
      normalizedProject.workflow,
    );
    if (!nativeThumbnail.hook.text && !nativeThumbnail.subtitle.text) {
      res.status(400).json({ ok: false, error: 'Generate the native thumbnail first.' });
      return;
    }

    const sourceLanguageLabel =
      String(normalizedProject.workflow?.languageLabel || '').trim() ||
      languageLabelForCode(normalizedProject.projectLanguage);
    const translated = await translateThumbnailTextForDub({
      sourceLanguageLabel,
      targetLanguageLabel: dubExport.targetLanguageLabel,
      workflow: normalizedProject.workflow,
      hookText: nativeThumbnail.hook.text,
      subtitleText: nativeThumbnail.subtitle.text,
      scenes: normalizedProject.scenes.map((scene) => ({
        orderIndex: scene.orderIndex,
        sourceText: scene.narrationText,
        durationSeconds: scene.estimatedDurationSeconds,
      })),
    });

    updateDubExport(dubExport.id, {
      thumbnail: normalizeThumbnailData(
        {
          inheritsNative: true,
          imageModel: nativeThumbnail.imageModel,
          hook: { text: translated.hookText },
          subtitle: { text: translated.subtitleText },
        },
        normalizedProject.workflow,
      ),
    });

    event(
      'info',
      'thumbnail',
      'Localized dub thumbnail from native config.',
      {
        exportId: dubExport.id,
        targetLanguage: dubExport.targetLanguage,
      },
      project.id,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    event(
      'error',
      'thumbnail',
      'Dub thumbnail localization failed.',
      { error: String(error), exportId: dubExport.id },
      project.id,
    );
    log.error('Dub thumbnail localization failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.patch('/api/projects/:projectId/dub-exports/:exportId/thumbnail', (req, res) => {
  const project = getProject(req.params.projectId);
  const dubExport = readDubExport(req.params.exportId);
  if (!project || !dubExport || dubExport.projectId !== req.params.projectId) {
    res.status(404).json({ ok: false, error: 'Dub export not found.' });
    return;
  }

  const normalizedProject = normalizePersistedWorkflow(project);
  const nextThumbnail = normalizeThumbnailData(
    req.body?.thumbnail || {},
    normalizedProject.workflow,
  );
  updateDubExport(dubExport.id, {
    thumbnail: nextThumbnail,
  });
  event(
    'info',
    'thumbnail',
    'Updated dub thumbnail config.',
    { exportId: dubExport.id, inheritsNative: nextThumbnail.inheritsNative },
    project.id,
  );
  res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
});

app.post('/api/projects/:projectId/dub-exports/:exportId/thumbnail/regenerate-image', async (req, res) => {
  const project = getProject(req.params.projectId);
  const dubExport = readDubExport(req.params.exportId);
  if (!project || !dubExport || dubExport.projectId !== req.params.projectId) {
    res.status(404).json({ ok: false, error: 'Dub export not found.' });
    return;
  }

  try {
    const normalizedProject = normalizePersistedWorkflow(project);
    const nativeThumbnail = normalizeThumbnailData(
      normalizedProject.thumbnail,
      normalizedProject.workflow,
    );
    const resolvedThumbnail = resolveDubThumbnail(
      dubExport.thumbnail,
      nativeThumbnail,
      normalizedProject.workflow,
    );
    if (!resolvedThumbnail) {
      res.status(400).json({ ok: false, error: 'Localize the dub thumbnail first.' });
      return;
    }

    const extraPrompt = String(
      req.body?.extraPrompt ?? resolvedThumbnail.extraPrompt ?? '',
    ).trim();
    const imageModel =
      String(req.body?.imageModel || resolvedThumbnail.imageModel || '').trim() ||
      normalizedProject.workflow.previewImageModel;
    const rewritten = await rewriteThumbnailImagePrompt({
      projectTitle: normalizedProject.title,
      scriptText: normalizedProject.scriptText,
      languageLabel: dubExport.targetLanguageLabel,
      workflow: normalizedProject.workflow,
      scenes: normalizedProject.scenes.map((scene) => ({
        orderIndex: scene.orderIndex,
        text: scene.narrationText,
        durationSeconds: scene.estimatedDurationSeconds,
      })),
      currentImagePrompt: resolvedThumbnail.imagePrompt,
      hookText: resolvedThumbnail.hook.text,
      subtitleText: resolvedThumbnail.subtitle.text,
      extraPrompt,
    });

    const image = await generatePreviewImage({
      prompt: rewritten.imagePrompt,
      workflow: normalizedProject.workflow,
      modelOverride: imageModel,
      aspectRatio: normalizedProject.workflow.aspectRatio,
    });
    const saved = saveBytesToProjectAsset({
      projectId: project.id,
      kind: 'thumbnail',
      bytes: image.bytes,
      mimeType: image.mimeType,
    });

    updateDubExport(dubExport.id, {
      thumbnail: normalizeThumbnailData(
        {
          ...resolvedThumbnail,
          inheritsNative: false,
          imageModel,
          extraPrompt,
          imagePrompt: rewritten.imagePrompt,
          baseImagePath: saved.relativePath,
        },
        normalizedProject.workflow,
      ),
    });

    event(
      'info',
      'thumbnail',
      'Regenerated dub thumbnail image.',
      { exportId: dubExport.id, baseImagePath: saved.relativePath },
      project.id,
    );
    res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
  } catch (error) {
    event(
      'error',
      'thumbnail',
      'Dub thumbnail image regeneration failed.',
      { error: String(error), exportId: dubExport.id },
      project.id,
    );
    log.error('Dub thumbnail image regeneration failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.post('/api/projects/:projectId/dub-exports/:exportId/thumbnail/reset', (req, res) => {
  const project = getProject(req.params.projectId);
  const dubExport = readDubExport(req.params.exportId);
  if (!project || !dubExport || dubExport.projectId !== req.params.projectId) {
    res.status(404).json({ ok: false, error: 'Dub export not found.' });
    return;
  }

  const normalizedProject = normalizePersistedWorkflow(project);
  const nativeThumbnail = normalizeThumbnailData(
    normalizedProject.thumbnail,
    normalizedProject.workflow,
  );
  const currentResolved = resolveDubThumbnail(
    dubExport.thumbnail,
    nativeThumbnail,
    normalizedProject.workflow,
  );
  updateDubExport(dubExport.id, {
    thumbnail: normalizeThumbnailData(
      {
        inheritsNative: true,
        imageModel: nativeThumbnail.imageModel,
        hook: { text: currentResolved?.hook?.text || '' },
        subtitle: { text: currentResolved?.subtitle?.text || '' },
      },
      normalizedProject.workflow,
    ),
  });
  event(
    'info',
    'thumbnail',
    'Reset dub thumbnail back to native inheritance.',
    { exportId: dubExport.id },
    project.id,
  );
  res.json({ ok: true, project: serializeProject(req, getProject(project.id)) });
});

app.post('/api/projects/:projectId/dub-exports', async (req, res) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ ok: false, error: 'Project not found.' });
    return;
  }

  try {
    let normalizedProject = normalizePersistedWorkflow(project);
    const targetLanguage = String(req.body?.targetLanguage || '').trim().toLowerCase();
    if (!targetLanguage) {
      res.status(400).json({ ok: false, error: 'Target language is required.' });
      return;
    }
    const targetLanguageLabel =
      String(req.body?.targetLanguageLabel || '').trim() ||
      languageLabelForCode(targetLanguage);
    const sourceLanguageLabel =
      String(normalizedProject.projectLanguage || '').trim() ||
      String(normalizedProject.workflow?.languageLabel || '').trim() ||
      languageLabelForCode(normalizedProject.workflow?.language);

    const sceneAssets = buildSceneAssetsForProject(normalizedProject).filter(
      (scene) => scene.audioPath || scene.soundPath || scene.videoPath || scene.imagePath,
    );
    if (!sceneAssets.length) {
      res.status(400).json({ ok: false, error: 'Project has no usable scene assets.' });
      return;
    }

    const translatableScenes = sceneAssets.map((scene) => ({
      sceneId: scene.sceneId,
      orderIndex: scene.orderIndex,
      sourceText: String(scene.narrationText || '').trim(),
      targetDurationSeconds: Number(Number(scene.durationSeconds || 0).toFixed(2)),
    }));
    if (translatableScenes.some((scene) => !scene.sourceText || !(scene.targetDurationSeconds > 0))) {
      res.status(400).json({ ok: false, error: 'Each scene needs narration text and a positive target duration.' });
      return;
    }

    log.info('Dub export requested', {
      projectId: project.id,
      targetLanguage,
      targetLanguageLabel,
      sceneCount: translatableScenes.length,
    });
    event(
      'info',
      'dub',
      'Started timed dub export.',
      {
        targetLanguage,
        targetLanguageLabel,
        sceneCount: translatableScenes.length,
      },
      project.id,
    );

    normalizedProject = await ensureNativeDubArtifacts(normalizedProject);

    const translated = await translateScenesForDub({
      scenes: translatableScenes,
      sourceLanguageLabel,
      targetLanguageLabel,
      workflow: normalizedProject.workflow,
    });

    const dubDir = path.join(STORAGE_DIR, 'projects', project.id, 'dub');
    ensureDir(dubDir);
    const dubRunDir = path.join(dubDir, `run_${Date.now()}_${targetLanguage}`);
    ensureDir(dubRunDir);

    const dubbedSceneAudioPaths = [];
    const manifestScenes = [];

    for (const scene of translated.scenes) {
      const sceneAsset = sceneAssets.find((item) => item.sceneId === scene.sceneId);
      if (!sceneAsset) {
        throw new Error(`Dub export missing scene assets for ${scene.sceneId}`);
      }

      const dubbedAudio = await generateAudio({
        text: scene.translatedText,
        workflow: {
          ...normalizedProject.workflow,
          language: targetLanguage,
          languageLabel: targetLanguageLabel,
          languageBoost: targetLanguage,
        },
      });

      const downloaded = await downloadToProjectAsset({
        projectId: project.id,
        kind: 'audio',
        url: dubbedAudio.remoteUrl,
        mimeType: 'audio/mpeg',
        extension: 'mp3',
      });
      const sourceDubAudioPath = absoluteAssetPath(downloaded.relativePath);
      const conformedAudioPath = path.join(
        dubRunDir,
        `dub_scene_${scene.orderIndex + 1}.mp3`,
      );
      const timing = await conformAudioToDuration({
        inputPath: sourceDubAudioPath,
        outputPath: conformedAudioPath,
        targetDurationSeconds: scene.targetDurationSeconds,
        volume: Number(normalizedProject.workflow?.speechVolume ?? 1),
      });

      let finalSceneAudioPath = conformedAudioPath;
      if (sceneAsset.soundPath) {
        const mixedSceneAudioPath = path.join(
          dubRunDir,
          `dub_scene_${scene.orderIndex + 1}_mixed.mp3`,
        );
        await mixAudioTracks({
          voicePath: conformedAudioPath,
          soundPath: sceneAsset.soundPath,
          outputPath: mixedSceneAudioPath,
          durationSeconds: scene.targetDurationSeconds,
          speechVolume: 1,
          backgroundSoundVolume: sceneAsset.backgroundSoundVolume,
        });
        finalSceneAudioPath = mixedSceneAudioPath;
      }

      dubbedSceneAudioPaths.push(finalSceneAudioPath);
      manifestScenes.push({
        sceneId: scene.sceneId,
        orderIndex: scene.orderIndex,
        sourceText: scene.sourceText,
        translatedText: scene.translatedText,
        targetDurationSeconds: scene.targetDurationSeconds,
        generatedDurationSeconds: timing.sourceDurationSeconds,
        conformedDurationSeconds: timing.targetDurationSeconds,
        speedRatio: timing.speedRatio,
      });
    }

    const audioListPath = path.join(dubRunDir, 'dub_audios.txt');
    const manifestPath = path.join(dubDir, `dub_manifest_${Date.now()}_${targetLanguage}.json`);
    const subtitlePath = path.join(dubDir, `dub_subtitles_${Date.now()}_${targetLanguage}.srt`);
    const finalDubAudioPath = path.join(dubDir, `dub_${Date.now()}_${targetLanguage}.mp3`);
    const finalDubVideoPath = normalizedProject.finalVideoPath
      ? path.join(dubDir, `dub_${Date.now()}_${targetLanguage}.mp4`)
      : null;
    writeConcatList(dubbedSceneAudioPaths, audioListPath);
    await runProcess('ffmpeg', [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      audioListPath,
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      finalDubAudioPath,
    ]);

    if (finalDubVideoPath && normalizedProject.finalVideoPath) {
      await muxVideoWithAudio({
        videoPath: absoluteAssetPath(normalizedProject.finalVideoPath),
        audioPath: finalDubAudioPath,
        outputPath: finalDubVideoPath,
      });
    }

    writeTextFile(
      subtitlePath,
      buildSrtContent(
        buildSrtEntriesFromScenes(
          manifestScenes.map((scene) => ({
            ...scene,
            durationSeconds: scene.targetDurationSeconds,
          })),
          'translatedText',
        ),
      ),
    );

    const translatedMetadata = await translateVideoMetadataForDub({
      sourceLanguageLabel,
      targetLanguageLabel,
      workflow: normalizedProject.workflow,
      nativeTitle: normalizedProject.nativeTitle,
      nativeDescription: normalizedProject.nativeDescription,
      scenes: manifestScenes.map((scene) => ({
        orderIndex: scene.orderIndex,
        sourceText: scene.sourceText,
        translatedText: scene.translatedText,
        durationSeconds: scene.targetDurationSeconds,
      })),
    });

    writeJson(manifestPath, {
      projectId: project.id,
      projectTitle: normalizedProject.title,
      sourceLanguage: normalizedProject.projectLanguage,
      sourceLanguageLabel,
      targetLanguage,
      targetLanguageLabel,
      createdAt: new Date().toISOString(),
      totalDurationSeconds: Number(
        manifestScenes
          .reduce((sum, scene) => sum + Number(scene.targetDurationSeconds || 0), 0)
          .toFixed(2),
      ),
      scenes: manifestScenes,
    });

    const exportRecord = {
      id: randomId('dub'),
      projectId: project.id,
      targetLanguage,
      targetLanguageLabel,
      audioPath: path.relative(STORAGE_DIR, finalDubAudioPath).split(path.sep).join('/'),
      videoPath: finalDubVideoPath
        ? path.relative(STORAGE_DIR, finalDubVideoPath).split(path.sep).join('/')
        : null,
      manifestPath: path.relative(STORAGE_DIR, manifestPath).split(path.sep).join('/'),
      subtitlePath: path.relative(STORAGE_DIR, subtitlePath).split(path.sep).join('/'),
      title: translatedMetadata.title,
      description: translatedMetadata.description,
      totalDurationSeconds: Number(
        manifestScenes
          .reduce((sum, scene) => sum + Number(scene.targetDurationSeconds || 0), 0)
          .toFixed(2),
      ),
      sceneCount: manifestScenes.length,
    };
    insertDubExport(exportRecord);
    const exportPayload = serializeDubExport(
      req,
      exportRecord,
      normalizedProject.workflow,
      normalizeThumbnailData(normalizedProject.thumbnail, normalizedProject.workflow),
    );

    event(
      'info',
      'dub',
      'Timed dub export completed.',
      exportPayload,
      project.id,
    );
    log.info('Dub export completed', exportPayload);
    res.json({
      ok: true,
      project: serializeProject(req, getProject(project.id)),
      export: exportPayload,
    });
  } catch (error) {
    event('error', 'dub', 'Timed dub export failed.', { error: String(error) }, project.id);
    log.error('Timed dub export failed.', error);
    res.status(500).json({ ok: false, error: String(error) });
  }
});

app.use('/storage', express.static(STORAGE_DIR));

if (fs.existsSync(BUILD_DIR)) {
  app.use(express.static(BUILD_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/storage/')) {
      next();
      return;
    }
    res.sendFile(path.join(BUILD_DIR, 'index.html'));
  });
}

app.use((error, req, res, _next) => {
  log.error(`Unhandled error on ${req.method} ${req.originalUrl}`, error);
  res.status(500).json({
    ok: false,
    error: String(error?.message || error || 'Unknown server error.'),
  });
});

const server = http.createServer(app);
let telegramBot = null;
let shuttingDown = false;

server.on('error', (error) => {
  log.error(`Server listen failed on ${HOST}:${PORT}`, error);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  log.info(`Server listening on http://${HOST}:${PORT}`);
  log.info(`Static build path: ${BUILD_DIR}`);
  log.info(`Storage path: ${STORAGE_DIR}`);

  telegramBot = createTelegramBot();
  if (!telegramBot) {
    log.info('Telegram bot is disabled because TELEGRAM_BOT_TOKEN is not configured.');
    return;
  }

  telegramBot.start().catch((error) => {
    log.error('Telegram bot startup failed.', error);
  });
});

function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  log.info(`Shutdown requested (${signal}).`);
  orchestratorSocket.shutdown();
  telegramBot?.stop?.();
  server.close(() => {
    log.info('HTTP server closed.');
    process.exit(0);
  });
  setTimeout(() => {
    log.warn('Forcing process exit after shutdown timeout.');
    process.exit(0);
  }, 1500).unref();
}

process.on('SIGINT', () => {
  shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});

process.on('uncaughtException', (error) => {
  log.error('Uncaught exception.', error);
  orchestratorSocket.shutdown();
});
