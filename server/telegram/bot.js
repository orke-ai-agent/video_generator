const fs = require('fs');
const path = require('path');

const { PORT, STORAGE_DIR } = require('../config');
const { createLogger } = require('../logger');
const {
  readTelegramChatSession,
  upsertTelegramChatSession,
} = require('../database');
const { createLocalApiClient } = require('./local-api');
const { createTelegramApi } = require('./telegram-api');

const WORKFLOW_LIMIT = 10;
const PROJECT_LIMIT = 10;
const MESSAGE_LIMIT = 3800;
const MEDIA_CAPTION_LIMIT = 900;

function truncateText(value, limit = MESSAGE_LIMIT) {
  const text = String(value || '').trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 3)).trimEnd()}...`;
}

function displayTitle(value, fallback) {
  const text = String(value || '').trim();
  return text || fallback;
}

function normalizeChatState(rawState) {
  const state = rawState && typeof rawState === 'object' ? rawState : {};
  const pendingAction =
    state.pendingAction && typeof state.pendingAction === 'object'
      ? {
          type: String(state.pendingAction.type || '').trim(),
          workflowId: String(state.pendingAction.workflowId || '').trim(),
          projectTitle: String(state.pendingAction.projectTitle || '').trim(),
        }
      : null;
  return {
    selectedWorkflowId: String(state.selectedWorkflowId || '').trim(),
    selectedProjectId: String(state.selectedProjectId || '').trim(),
    pendingAction: pendingAction?.type ? pendingAction : null,
  };
}

function buildReplyKeyboard(state) {
  const keyboard = [[{ text: 'Workflows' }]];
  if (state.selectedProjectId) {
    keyboard.push([{ text: 'Show Current Script' }]);
    keyboard.push([{ text: 'Show Final Video' }]);
  }
  return {
    keyboard,
    resize_keyboard: true,
    is_persistent: true,
  };
}

function workflowButtonLabel(workflow) {
  return displayTitle(workflow?.title, 'Untitled workflow');
}

function projectButtonLabel(project) {
  const title = displayTitle(project?.title, 'Untitled project');
  const status = String(project?.status || '').trim();
  const sceneCount = Number(project?.sceneCount || 0);
  return `${title}${status ? ` (${status}, ${sceneCount} blocks)` : ''}`;
}

function buildWorkflowKeyboard(workflows) {
  return {
    inline_keyboard: workflows.map((workflow) => [
      {
        text: workflowButtonLabel(workflow),
        callback_data: `wf:${workflow.id}`,
      },
    ]),
  };
}

function buildProjectKeyboard(workflowId, projects) {
  const rows = [
    [
      {
        text: 'Create New Project',
        callback_data: `project:new:${workflowId}`,
      },
    ],
  ];
  for (const project of projects) {
    rows.push([
      {
        text: projectButtonLabel(project),
        callback_data: `project:select:${project.id}`,
      },
    ]);
  }
  return {
    inline_keyboard: rows,
  };
}

function extractLatestAgentReply(project) {
  const events = Array.isArray(project?.events) ? project.events : [];
  return (
    events.find((event) => String(event.scope || '') === 'chat-agent') ||
    events.find((event) => String(event.scope || '') === 'chat-system') ||
    null
  );
}

function selectedGeneration(scene, generationId) {
  if (!generationId) return null;
  return (Array.isArray(scene?.generations) ? scene.generations : []).find(
    (generation) => generation.id === generationId,
  ) || null;
}

function resolveAssetPath(relativePath) {
  if (!relativePath) return null;
  return path.join(STORAGE_DIR, String(relativePath));
}

function sceneSummary(scene, index) {
  return buildBlockText(scene, index);
}

function buildBlockText(scene, index, limit = MESSAGE_LIMIT) {
  const imageGeneration = selectedGeneration(scene, scene.selectedImageGenerationId);
  const soundGeneration = selectedGeneration(scene, scene.selectedSoundGenerationId);
  const videoGeneration = selectedGeneration(scene, scene.selectedVideoGenerationId);

  const lines = [
    `Block ${index + 1}`,
    '',
    'Narration',
    String(scene?.narrationText || '').trim(),
  ];

  if (!imageGeneration && String(scene?.imagePrompt || '').trim()) {
    lines.push('', 'Image prompt', String(scene.imagePrompt || '').trim());
  }
  if (!videoGeneration && String(scene?.videoPrompt || '').trim()) {
    lines.push('', 'Video prompt', String(scene.videoPrompt || '').trim());
  }
  if (!soundGeneration && String(scene?.soundPrompt || '').trim()) {
    lines.push('', 'Background sound prompt', String(scene.soundPrompt || '').trim());
  }

  return truncateText(
    lines.filter((line) => line !== '').join('\n\n'),
    limit,
  );
}

function blockNarrationCaption(scene, index) {
  return buildBlockText(scene, index, MEDIA_CAPTION_LIMIT);
}

function sceneAssetEntries(scene, index) {
  const blockNumber = index + 1;
  const entries = [
    {
      key: 'preview',
      label: 'Preview',
      generation: selectedGeneration(scene, scene.selectedImageGenerationId),
      mediaType: 'photo',
      title: `Block ${blockNumber} preview`,
    },
    {
      key: 'video',
      label: 'Video',
      generation: selectedGeneration(scene, scene.selectedVideoGenerationId),
      mediaType: 'video',
      title: `Block ${blockNumber} video`,
    },
    {
      key: 'voice',
      label: 'Voice',
      generation: selectedGeneration(scene, scene.selectedAudioGenerationId),
      mediaType: 'audio',
      title: `Block ${blockNumber} voice`,
    },
    {
      key: 'sound',
      label: 'Sound',
      generation: selectedGeneration(scene, scene.selectedSoundGenerationId),
      mediaType: 'audio',
      title: `Block ${blockNumber} background sound`,
    },
  ];

  return entries.filter((entry) => String(entry?.generation?.relativePath || '').trim());
}

function preferredSceneAsset(scene, index) {
  const entries = sceneAssetEntries(scene, index);
  return entries[0] || null;
}

function blockAssetKeyboard(scene, selectedAssetKey) {
  const buttons = sceneAssetEntries(scene, Number(scene?.orderIndex || 0)).map((entry) => ({
    text: entry.key === selectedAssetKey ? `• ${entry.label}` : entry.label,
    callback_data: `asset:${scene.id}:${entry.key}`,
  }));
  if (!buttons.length) return null;
  return {
    inline_keyboard: [buttons],
  };
}

function mediaPayloadForSceneAsset(scene, index, asset) {
  const caption = blockNarrationCaption(scene, index);
  if (asset.mediaType === 'photo') {
    return {
      type: 'photo',
      caption,
      show_caption_above_media: true,
    };
  }
  if (asset.mediaType === 'video') {
    return {
      type: 'video',
      caption,
      show_caption_above_media: true,
      supports_streaming: true,
    };
  }
  return {
    type: 'audio',
    caption,
    title: asset.title,
  };
}

async function ensureExistingAssetPath(logger, context) {
  const absolutePath = resolveAssetPath(context.relativePath);
  if (!absolutePath || !fs.existsSync(absolutePath)) {
    logger.error('Telegram asset file is missing.', null, context);
    return null;
  }
  return absolutePath;
}

function isPrivateTextMessage(message) {
  return (
    message &&
    message.chat &&
    String(message.chat.type || '') === 'private' &&
    typeof message.text === 'string'
  );
}

function createChatStateStore() {
  return {
    read(chatId) {
      return normalizeChatState(readTelegramChatSession(chatId)?.state);
    },
    write(chatId, patch) {
      const current = normalizeChatState(readTelegramChatSession(chatId)?.state);
      const next = normalizeChatState({
        ...current,
        ...(patch || {}),
      });
      upsertTelegramChatSession(chatId, next);
      return next;
    },
    clearPending(chatId) {
      return this.write(chatId, { pendingAction: null });
    },
  };
}

function createTelegramBot({
  token = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN,
  localApiBaseUrl = process.env.TELEGRAM_LOCAL_API_BASE_URL || `http://127.0.0.1:${PORT}`,
  logger = createLogger('telegram-bot'),
} = {}) {
  if (!String(token || '').trim()) {
    return null;
  }

  const telegram = createTelegramApi({
    token: String(token).trim(),
    logger: createLogger('telegram-api'),
  });
  const localApi = createLocalApiClient({
    baseUrl: localApiBaseUrl,
    logger: createLogger('telegram-local-api'),
  });
  const chatStateStore = createChatStateStore();
  const chatLocks = new Map();

  let running = false;
  let nextOffset = null;

  function withChatLock(chatId, handler) {
    const key = String(chatId);
    const previous = chatLocks.get(key) || Promise.resolve();
    const next = previous
      .catch(() => null)
      .then(handler)
      .finally(() => {
        if (chatLocks.get(key) === next) {
          chatLocks.delete(key);
        }
      });
    chatLocks.set(key, next);
    return next;
  }

  async function sendMessage(chatId, text, stateOverride) {
    const state = stateOverride || chatStateStore.read(chatId);
    return telegram.sendMessage(chatId, text, {
      replyMarkup: buildReplyKeyboard(state),
    });
  }

  async function showWorkflowPicker(chatId) {
    const workflows = (await localApi.listWorkflows()).slice(0, WORKFLOW_LIMIT);
    if (!workflows.length) {
      await sendMessage(chatId, 'No workflows found in the web app yet.');
      return;
    }

    const suffix =
      workflows.length >= WORKFLOW_LIMIT ? ` Showing the latest ${WORKFLOW_LIMIT}.` : '';
    await telegram.sendMessage(
      chatId,
      `Choose a workflow.${suffix}`,
      {
        replyMarkup: buildWorkflowKeyboard(workflows),
      },
    );
  }

  async function showProjectPicker(chatId, workflowId) {
    const projects = (await localApi.listProjects(workflowId)).slice(0, PROJECT_LIMIT);
    const message = projects.length
      ? `Choose a project or create a new one.${projects.length >= PROJECT_LIMIT ? ` Showing the latest ${PROJECT_LIMIT}.` : ''}`
      : 'No projects yet for this workflow. Create a new project.';
    await telegram.sendMessage(chatId, message, {
      replyMarkup: buildProjectKeyboard(workflowId, projects),
    });
  }

  async function showSelectedProject(chatId, project) {
    const state = chatStateStore.write(chatId, {
      selectedWorkflowId: String(project.workflowId || '').trim(),
      selectedProjectId: String(project.id || '').trim(),
      pendingAction: null,
    });
    await sendMessage(
      chatId,
      [
        `Project selected: ${displayTitle(project.title, 'Untitled project')}`,
        `Workflow: ${displayTitle(project.workflowTitle, 'Untitled workflow')}`,
        `Status: ${String(project.status || 'unknown')}`,
        '',
        'Send any text to continue working with this project in chat, or tap "Show Current Script".',
      ].join('\n'),
      state,
    );
  }

  async function handleWorkflowSelection(chatId, workflowId) {
    const workflows = await localApi.listWorkflows();
    const workflow = workflows.find((item) => item.id === workflowId);
    const state = chatStateStore.write(chatId, {
      selectedWorkflowId: workflowId,
      selectedProjectId: '',
      pendingAction: null,
    });
    await sendMessage(
      chatId,
      `Workflow selected: ${workflowButtonLabel(workflow)}.`,
      state,
    );
    await showProjectPicker(chatId, workflowId);
  }

  async function handleNewProjectRequest(chatId, workflowId) {
    const state = chatStateStore.write(chatId, {
      selectedWorkflowId: workflowId,
      selectedProjectId: '',
      pendingAction: {
        type: 'await_project_name',
        workflowId,
      },
    });
    await sendMessage(chatId, 'Send the new project name.', state);
  }

  async function handleProjectSelection(chatId, projectId) {
    const project = await localApi.loadProject(projectId);
    await showSelectedProject(chatId, project);
  }

  async function handlePendingAction(chatId, messageText, state) {
    if (!state.pendingAction) return false;

    if (state.pendingAction.type === 'await_project_name') {
      const nextState = chatStateStore.write(chatId, {
        selectedWorkflowId: state.pendingAction.workflowId,
        selectedProjectId: '',
        pendingAction: {
          type: 'await_project_idea',
          workflowId: state.pendingAction.workflowId,
          projectTitle: messageText,
        },
      });
      await sendMessage(
        chatId,
        `Project name saved: ${messageText}\n\nSend the idea or generation brief next.`,
        nextState,
      );
      return true;
    }

    if (state.pendingAction.type === 'await_project_idea') {
      const project = await localApi.createProject({
        title: state.pendingAction.projectTitle,
        workflowId: state.pendingAction.workflowId,
      });
      const nextState = chatStateStore.write(chatId, {
        selectedWorkflowId: project.workflowId,
        selectedProjectId: project.id,
        pendingAction: null,
      });
      await sendMessage(
        chatId,
        `Project created: ${displayTitle(project.title, 'Untitled project')}\n\nSubmitting your idea to the orchestrator...`,
        nextState,
      );
      const updatedProject = await localApi.sendProjectInstruction(project.id, messageText);
      const latestReply = extractLatestAgentReply(updatedProject);
      await sendMessage(
        chatId,
        latestReply?.message
          ? truncateText(latestReply.message)
          : 'The orchestrator accepted the request and queued the next tasks.',
        nextState,
      );
      return true;
    }

    return false;
  }

  async function showCurrentScript(chatId, projectId) {
    const targetProjectId = String(projectId || '').trim();
    if (!targetProjectId) {
      await sendMessage(chatId, 'Choose a project first.');
      return;
    }

    const project = await localApi.loadProject(targetProjectId);
    const scenes = Array.isArray(project?.scenes) ? project.scenes : [];
    if (!scenes.length) {
      await sendMessage(chatId, 'This project does not have any blocks yet.');
      return;
    }

    for (const [index, scene] of scenes.entries()) {
      const initialAsset = preferredSceneAsset(scene, index);
      if (!initialAsset) {
        await sendMessage(chatId, sceneSummary(scene, index));
        continue;
      }

      const relativePath = String(initialAsset.generation?.relativePath || '').trim();
      const absolutePath = await ensureExistingAssetPath(logger, {
        chatId,
        projectId: project.id,
        sceneId: scene.id,
        relativePath,
      });
      if (!absolutePath) {
        await sendMessage(chatId, sceneSummary(scene, index));
        continue;
      }

      const replyMarkup = blockAssetKeyboard(scene, initialAsset.key);
      const caption = blockNarrationCaption(scene, index);

      if (initialAsset.mediaType === 'photo') {
        await telegram.sendPhoto(chatId, absolutePath, {
          caption,
          replyMarkup,
        });
        continue;
      }

      if (initialAsset.mediaType === 'video') {
        await telegram.sendVideo(chatId, absolutePath, {
          caption,
          replyMarkup,
        });
        continue;
      }

      await telegram.sendAudio(chatId, absolutePath, {
        caption,
        title: initialAsset.title,
        replyMarkup,
      });
    }
  }

  async function showFinalVideo(chatId, projectId) {
    const targetProjectId = String(projectId || '').trim();
    if (!targetProjectId) {
      await sendMessage(chatId, 'Choose a project first.');
      return;
    }

    const project = await localApi.loadProject(targetProjectId);
    const relativePath = String(project?.finalVideoPath || '').trim();
    if (!relativePath) {
      await sendMessage(chatId, 'Final video is not ready yet.');
      return;
    }

    const absolutePath = await ensureExistingAssetPath(logger, {
      chatId,
      projectId: project.id,
      relativePath,
    });
    if (!absolutePath) {
      await sendMessage(chatId, 'Final video file is missing.');
      return;
    }

    await telegram.sendVideo(chatId, absolutePath, {
      caption: displayTitle(project.title, 'Untitled project'),
      replyMarkup: buildReplyKeyboard(chatStateStore.read(chatId)),
    });
  }

  async function handleProjectMessage(chatId, text, state) {
    if (!state.selectedProjectId) {
      await sendMessage(
        chatId,
        'Choose a workflow first, then pick a project or create a new one.',
      );
      return;
    }

    const updatedProject = await localApi.sendProjectInstruction(state.selectedProjectId, text);
    const latestReply = extractLatestAgentReply(updatedProject);
    const nextState = chatStateStore.write(chatId, {
      selectedWorkflowId: updatedProject.workflowId,
      selectedProjectId: updatedProject.id,
      pendingAction: null,
    });
    await sendMessage(
      chatId,
      latestReply?.message
        ? truncateText(latestReply.message)
        : 'The orchestrator accepted your message and queued the next tasks.',
      nextState,
    );
  }

  async function handleMessage(update) {
    const message = update.message;
    if (!isPrivateTextMessage(message)) {
      return;
    }

    const chatId = String(message.chat.id);
    const text = String(message.text || '').trim();
    const state = chatStateStore.read(chatId);

    logger.info('Telegram message received', {
      chatId,
      updateId: update.update_id,
      text,
      state,
    });

    if (!text) return;

    if (text === '/start') {
      await sendMessage(
        chatId,
        'This bot mirrors the web app workflows and projects. Tap "Workflows" to choose a workflow, then select a project or create a new one.',
        state,
      );
      return;
    }

    if (text === '/reset') {
      const nextState = chatStateStore.write(chatId, {
        selectedWorkflowId: '',
        selectedProjectId: '',
        pendingAction: null,
      });
      await sendMessage(chatId, 'Chat state cleared. Tap "Workflows" to start again.', nextState);
      return;
    }

    if (text === 'Workflows') {
      await showWorkflowPicker(chatId);
      return;
    }

    if (text === 'Show Current Script') {
      await showCurrentScript(chatId, state.selectedProjectId);
      return;
    }

    if (text === 'Show Final Video') {
      await showFinalVideo(chatId, state.selectedProjectId);
      return;
    }

    if (await handlePendingAction(chatId, text, state)) {
      return;
    }

    await handleProjectMessage(chatId, text, state);
  }

  async function handleCallbackQuery(update) {
    const callbackQuery = update.callback_query;
    if (!callbackQuery?.data || !callbackQuery.message?.chat?.id) {
      return;
    }

    const chatId = String(callbackQuery.message.chat.id);
    const data = String(callbackQuery.data || '');
    logger.info('Telegram callback received', {
      chatId,
      updateId: update.update_id,
      data,
    });

    try {
      if (data.startsWith('wf:')) {
        await telegram.answerCallbackQuery(callbackQuery.id);
        await handleWorkflowSelection(chatId, data.slice(3));
        return;
      }

      if (data.startsWith('project:new:')) {
        await telegram.answerCallbackQuery(callbackQuery.id);
        await handleNewProjectRequest(chatId, data.slice('project:new:'.length));
        return;
      }

      if (data.startsWith('project:select:')) {
        await telegram.answerCallbackQuery(callbackQuery.id);
        await handleProjectSelection(chatId, data.slice('project:select:'.length));
        return;
      }

      if (data.startsWith('asset:')) {
        const state = chatStateStore.read(chatId);
        const selectedProjectId = String(state.selectedProjectId || '').trim();
        if (!selectedProjectId) {
          await telegram.answerCallbackQuery(callbackQuery.id, 'Choose a project first.');
          return;
        }

        const parts = data.split(':');
        const sceneId = parts[1] || '';
        const assetKey = parts[2] || '';
        const project = await localApi.loadProject(selectedProjectId);
        const scene = (Array.isArray(project?.scenes) ? project.scenes : []).find(
          (item) => item.id === sceneId,
        );
        if (!scene) {
          await telegram.answerCallbackQuery(callbackQuery.id, 'Block not found.');
          return;
        }

        const sceneIndex = Number(scene.orderIndex || 0);
        const asset = sceneAssetEntries(scene, sceneIndex).find((entry) => entry.key === assetKey);
        if (!asset) {
          await telegram.answerCallbackQuery(callbackQuery.id, 'Asset not available.');
          return;
        }

        const relativePath = String(asset.generation?.relativePath || '').trim();
        const absolutePath = await ensureExistingAssetPath(logger, {
          chatId,
          projectId: project.id,
          sceneId: scene.id,
          relativePath,
        });
        if (!absolutePath) {
          await telegram.answerCallbackQuery(callbackQuery.id, 'Asset file is missing.');
          return;
        }

        await telegram.editMessageMedia(
          chatId,
          callbackQuery.message.message_id,
          mediaPayloadForSceneAsset(scene, sceneIndex, asset),
          absolutePath,
          {
            replyMarkup: blockAssetKeyboard(scene, asset.key),
          },
        );
        await telegram.answerCallbackQuery(callbackQuery.id);
        return;
      }

      await telegram.answerCallbackQuery(callbackQuery.id, 'Unknown action.');
    } catch (error) {
      await telegram.answerCallbackQuery(callbackQuery.id, 'Action failed.');
      throw error;
    }
  }

  async function processUpdate(update) {
    const callbackQuery = update?.callback_query;
    const chatId =
      callbackQuery?.message?.chat?.id ??
      update?.message?.chat?.id;

    if (chatId == null) {
      return;
    }

    await withChatLock(chatId, async () => {
      if (update.callback_query) {
        await handleCallbackQuery(update);
        return;
      }
      if (update.message) {
        await handleMessage(update);
      }
    });
  }

  async function bootstrapOffset() {
    const updates = await telegram.getUpdates({
      timeout: 0,
      limit: 100,
      allowedUpdates: ['message', 'callback_query'],
    });
    if (Array.isArray(updates) && updates.length) {
      nextOffset = Number(updates[updates.length - 1].update_id) + 1;
      logger.info('Skipping pending Telegram backlog on startup.', {
        skippedCount: updates.length,
        nextOffset,
      });
    } else {
      nextOffset = null;
    }
  }

  async function pollLoop() {
    while (running) {
      try {
        const updates = await telegram.getUpdates({
          offset: nextOffset ?? undefined,
          timeout: 20,
          limit: 100,
          allowedUpdates: ['message', 'callback_query'],
        });

        for (const update of updates || []) {
          nextOffset = Number(update.update_id) + 1;
          try {
            await processUpdate(update);
          } catch (error) {
            logger.error('Telegram update processing failed.', error, {
              updateId: update.update_id,
            });
            const failedChatId =
              update?.callback_query?.message?.chat?.id ??
              update?.message?.chat?.id;
            if (failedChatId != null) {
              await sendMessage(
                String(failedChatId),
                `Telegram bot error: ${String(error?.message || error)}`,
              ).catch((sendError) => {
                logger.error('Failed to send Telegram error message.', sendError, {
                  failedChatId,
                });
              });
            }
          }
        }
      } catch (error) {
        logger.error('Telegram polling failed.', error);
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
  }

  return {
    async start() {
      if (running) return;
      running = true;
      const me = await telegram.getMe();
      logger.info('Telegram bot authenticated.', {
        id: me?.id,
        username: me?.username,
      });
      await telegram.setMyCommands([
        { command: 'start', description: 'Open the workflow keyboard' },
        { command: 'reset', description: 'Clear selected workflow and project' },
      ]);
      await bootstrapOffset();
      void pollLoop();
    },
    stop() {
      running = false;
      logger.info('Telegram bot stopped.', {
        nextOffset,
      });
    },
  };
}

module.exports = {
  createTelegramBot,
};
