const crypto = require('crypto');

const {
  GEMINI_API_KEY,
  GEMINI_FLASH_TEXT_MODEL,
  RUNWARE_API_BASE,
  RUNWARE_API_KEY,
  thumbnailStylePresets,
} = require('./config');
const { createLogger, truncate } = require('./logger');
const {
  buildDefaultSoundPrompt,
  buildDefaultVideoPrompt,
  buildDerivedImagePrompt,
  classifyPlanningInput,
  estimateSpeechSeconds,
  rebalanceDurationsToTarget,
  safeJsonParse,
  stripMarkdownFences,
} = require('./utils');

const log = createLogger('ai');
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const VERBOSE_PROVIDER_LOGS = process.env.VIDEO_VERBOSE_PROVIDER_LOGS === '1';
const GEMINI_RETRY_ATTEMPTS = 3;
const GEMINI_RETRY_BACKOFF_MS = 1500;

function ensureSecret(name, value) {
  if (!value) {
    throw new Error(`${name} is missing in .env`);
  }
}

async function postGemini({ model, parts, generationConfig, tools }) {
  ensureSecret('GEMINI_API_KEY', GEMINI_API_KEY);
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${GEMINI_API_KEY}`;
  const body = {
    contents: [{ role: 'user', parts }],
  };
  if (generationConfig) {
    body.generationConfig = generationConfig;
  }
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools;
  }

  for (let attempt = 1; attempt <= GEMINI_RETRY_ATTEMPTS; attempt += 1) {
    log.info(`Gemini request model=${model}`, {
      partCount: parts.length,
      attempt,
      maxAttempts: GEMINI_RETRY_ATTEMPTS,
    });
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      const causeCode = error?.cause?.code || '';
      const causeMessage = error?.cause?.message || '';
      const networkHint =
        causeCode === 'ENOTFOUND' || causeMessage.includes('resolve host') || causeMessage.includes('getaddrinfo') || causeMessage.toLowerCase().includes('dns')
          ? 'Gemini is unreachable: DNS lookup failed. Check internet access and DNS on this machine.'
          : causeCode === 'ECONNREFUSED' || causeCode === 'ECONNRESET'
          ? 'Gemini is unreachable: network connection failed before the request could complete.'
          : 'Gemini is unreachable: the HTTP request could not be sent from this machine.';
      throw new Error(
        `${networkHint} Original error: ${error?.message || String(error)}`,
      );
    }
    const raw = await response.text();
    const parsed = safeJsonParse(raw, {});
    const textPreview = extractText(parsed);
    log.info(`Gemini response model=${model} status=${response.status}`, {
      candidateCount: Array.isArray(parsed?.candidates) ? parsed.candidates.length : 0,
      finishReason: parsed?.candidates?.[0]?.finishReason || null,
      hasImage: Boolean(extractFirstImage(parsed)?.data),
      usedGrounding:
        Boolean(parsed?.candidates?.[0]?.groundingMetadata) ||
        Boolean(parsed?.candidates?.[0]?.citationMetadata),
      promptFeedback: parsed?.promptFeedback || null,
      attempt,
      maxAttempts: GEMINI_RETRY_ATTEMPTS,
      textPreview: textPreview || null,
      rawPreview:
        Array.isArray(parsed?.candidates) && parsed.candidates.length > 0 && (textPreview || extractFirstImage(parsed)?.data)
          ? null
          : truncate(raw),
    });
    if (response.ok) {
      Object.defineProperty(parsed, '_rawResponseText', {
        value: raw,
        enumerable: false,
        configurable: false,
        writable: false,
      });
      return parsed;
    }

    const retryable =
      response.status === 503 ||
      response.status === 429 ||
      raw.includes('"status": "UNAVAILABLE"') ||
      raw.toLowerCase().includes('high demand') ||
      raw.toLowerCase().includes('unavailable');

    if (retryable && attempt < GEMINI_RETRY_ATTEMPTS) {
      log.info(`Gemini retry scheduled model=${model}`, {
        status: response.status,
        attempt,
        maxAttempts: GEMINI_RETRY_ATTEMPTS,
        retryInMs: GEMINI_RETRY_BACKOFF_MS,
      });
      await new Promise((resolve) => setTimeout(resolve, GEMINI_RETRY_BACKOFF_MS));
      continue;
    }

    throw new Error(`Gemini error ${response.status}: ${truncate(raw)}`);
  }
}

function extractText(payload) {
  const candidates = payload?.candidates || [];
  const out = [];
  for (const candidate of candidates) {
    for (const part of candidate?.content?.parts || []) {
      if (typeof part?.text === 'string' && part.text.trim()) {
        out.push(part.text.trim());
      }
    }
  }
  return out.join('\n').trim();
}

function extractFirstImage(payload) {
  const candidates = payload?.candidates || [];
  for (const candidate of candidates) {
    for (const part of candidate?.content?.parts || []) {
      if (part?.inlineData?.data) {
        return {
          data: part.inlineData.data,
          mimeType: part.inlineData.mimeType || 'image/png',
        };
      }
    }
  }
  return null;
}

function normalizeRecurringCharacters(rawCharacters) {
  const entries = [];

  for (const [index, item] of (Array.isArray(rawCharacters) ? rawCharacters : []).entries()) {
    const characterId = String(item?.characterId || item?.id || `character_${index + 1}`).trim();
    const displayName = String(item?.displayName || item?.name || characterId).trim();
    const appearanceDescription = String(
      item?.appearanceDescription || item?.appearance || item?.appearanceText || '',
    ).trim();

    if (!characterId || !appearanceDescription) {
      continue;
    }

    entries.push([
      characterId,
      {
        characterId,
        displayName: displayName || characterId,
        appearanceDescription,
      },
    ]);
  }

  return new Map(entries);
}

function normalizeSelectedLibraryItems(rawItems, kind) {
  const entries = [];

  for (const item of Array.isArray(rawItems) ? rawItems : []) {
    const id = String(item?.id || '').trim();
    const name = String(item?.name || item?.displayName || '').trim();
    if (!id || !name) {
      continue;
    }

    entries.push({
      id,
      kind,
      name,
      description: String(item?.description || '').trim(),
    });
  }

  return entries;
}

function normalizeSceneLibraryIds(rawIds, selectedItems) {
  const allowedIds = new Set(selectedItems.map((item) => item.id));
  const ids = [];

  for (const item of Array.isArray(rawIds) ? rawIds : []) {
    const id = String(item?.id || item || '').trim();
    if (!id || !allowedIds.has(id) || ids.includes(id)) {
      continue;
    }
    ids.push(id);
  }

  return ids;
}

function extractSceneCharacterIds(scene) {
  const rawCharacterIds = scene?.characterIds || scene?.character_ids || scene?.characters || [];
  const ids = [];

  for (const item of Array.isArray(rawCharacterIds) ? rawCharacterIds : []) {
    const characterId = String(item?.characterId || item?.id || item || '').trim();
    if (characterId && !ids.includes(characterId)) {
      ids.push(characterId);
    }
  }

  return ids;
}

function normalizeSceneVoice(value, fallback = 'leo') {
  const normalized = String(value || '').trim().toLowerCase();
  return ['leo', 'una', 'rex', 'ara'].includes(normalized) ? normalized : fallback;
}

function inferSpeechLanguageCode(text, fallback = 'en') {
  const sample = String(text || '').trim();
  if (!sample) {
    return fallback;
  }
  if (/[а-яёіїєґ]/i.test(sample)) {
    return 'ru';
  }
  if (/[à-ÿ]/i.test(sample)) {
    return fallback;
  }
  return fallback;
}

function buildRecurringCharacterBlock(
  characterIds,
  recurringCharacters,
  selectedCharacterIds = new Set(),
) {
  const characterLines = characterIds
    .filter((characterId) => !selectedCharacterIds.has(characterId))
    .map((characterId) => recurringCharacters.get(characterId))
    .filter(Boolean)
    .map(
      (character) =>
        `${character.displayName}: ${character.appearanceDescription}`,
    );

  if (!characterLines.length) {
    return '';
  }

  return [
    'Recurring character continuity requirement:',
    'Use each appearance description below verbatim anywhere that character appears so independently generated shots keep the same look.',
    ...characterLines,
  ].join('\n');
}

function appendRecurringCharacterBlock(
  prompt,
  characterIds,
  recurringCharacters,
  selectedCharacterIds = new Set(),
) {
  const basePrompt = String(prompt || '').trim();
  const recurringCharacterBlock = buildRecurringCharacterBlock(
    characterIds,
    recurringCharacters,
    selectedCharacterIds,
  );

  if (!recurringCharacterBlock) {
    return basePrompt;
  }

  const hasAllDescriptions = characterIds
    .filter((characterId) => !selectedCharacterIds.has(characterId))
    .map((characterId) => recurringCharacters.get(characterId))
    .filter(Boolean)
    .every((character) => basePrompt.includes(character.appearanceDescription));

  if (hasAllDescriptions) {
    return basePrompt;
  }

  return [basePrompt, recurringCharacterBlock].filter(Boolean).join('\n\n');
}

function normalizeScenes(
  rawScenes,
  workflow,
  recurringCharacters = new Map(),
  selectedLibraryItems = {},
  options = {},
) {
  const selectedCharacters = normalizeSelectedLibraryItems(
    selectedLibraryItems.characters,
    'character',
  );
  const selectedCharacterIds = new Set(selectedCharacters.map((item) => item.id));
  const selectedLocations = normalizeSelectedLibraryItems(
    selectedLibraryItems.locations,
    'location',
  );
  const normalizedScenes = (Array.isArray(rawScenes) ? rawScenes : [])
    .map((item, index) => {
      const narrationText = String(item?.narrationText || item?.narration_text || '').trim();
      if (!narrationText) return null;
      const voice = normalizeSceneVoice(item?.voice, normalizeSceneVoice(workflow.voice, 'leo'));
      const characterIds = extractSceneCharacterIds(item);
      const libraryCharacterIds = normalizeSceneLibraryIds(
        item?.libraryCharacterIds || item?.library_character_ids,
        selectedCharacters,
      );
      const libraryLocationIds = normalizeSceneLibraryIds(
        item?.libraryLocationIds || item?.library_location_ids,
        selectedLocations,
      );
      const estimatedDurationSeconds = Number(
        item?.estimatedDurationSeconds ||
          item?.estimated_duration_seconds ||
          estimateSpeechSeconds(narrationText),
      );
      const imagePrompt = appendRecurringCharacterBlock(
        String(item?.imagePrompt || item?.image_prompt || '').trim() ||
          buildDerivedImagePrompt(narrationText, workflow),
        characterIds,
        recurringCharacters,
        selectedCharacterIds,
      );
      const videoPrompt = appendRecurringCharacterBlock(
        String(item?.videoPrompt || item?.video_prompt || '').trim() ||
          buildDefaultVideoPrompt(),
        [],
        recurringCharacters,
      );
      return {
        orderIndex: index,
        narrationText,
        voice,
        estimatedDurationSeconds: Number(
          Math.max(workflow.sceneSecondsMin, Math.min(workflow.sceneSecondsMax, estimatedDurationSeconds)).toFixed(2),
        ),
        libraryCharacterIds,
        libraryLocationIds,
        imagePrompt,
        soundPrompt:
          String(item?.soundPrompt || item?.sound_prompt || '').trim() ||
          buildDefaultSoundPrompt(),
        videoPrompt,
      };
    })
    .filter(Boolean);

  const targetDurationSeconds = Number(options?.targetDurationSeconds || 0);
  if (targetDurationSeconds > 0 && normalizedScenes.length) {
    const durations = rebalanceDurationsToTarget(
      normalizedScenes.map((scene) => scene.estimatedDurationSeconds),
      {
        targetDurationSeconds,
        minSeconds: workflow.sceneSecondsMin,
        maxSeconds: workflow.sceneSecondsMax,
      },
    );
    return normalizedScenes.map((scene, index) => ({
      ...scene,
      estimatedDurationSeconds: Number(durations[index] || scene.estimatedDurationSeconds || 0),
    }));
  }

  return normalizedScenes;
}

function normalizeSceneWriterDraft(
  rawScene,
  workflow,
  currentScene,
  selectedLibraryItems = {},
) {
  const selectedCharacters = normalizeSelectedLibraryItems(
    selectedLibraryItems.characters,
    'character',
  );
  const selectedLocations = normalizeSelectedLibraryItems(
    selectedLibraryItems.locations,
    'location',
  );
  const narrationText = String(
    rawScene?.narrationText || rawScene?.narration_text || currentScene?.narrationText || '',
  ).trim();
  if (!narrationText) {
    throw new Error('Scene writer returned empty narrationText.');
  }

  const estimatedDurationSeconds = Number(
    rawScene?.estimatedDurationSeconds ||
      rawScene?.estimated_duration_seconds ||
      currentScene?.estimatedDurationSeconds ||
      estimateSpeechSeconds(narrationText),
  );

  return {
    narrationText,
    voice: normalizeSceneVoice(
      rawScene?.voice,
      normalizeSceneVoice(currentScene?.voice || workflow?.voice, 'leo'),
    ),
    estimatedDurationSeconds: Number(
      Math.max(
        workflow.sceneSecondsMin,
        Math.min(
          workflow.sceneSecondsMax,
          Number.isFinite(estimatedDurationSeconds)
            ? estimatedDurationSeconds
            : estimateSpeechSeconds(narrationText),
        ),
      ).toFixed(2),
    ),
    imagePrompt:
      String(rawScene?.imagePrompt || rawScene?.image_prompt || currentScene?.imagePrompt || '').trim() ||
      buildDerivedImagePrompt(narrationText, workflow),
    soundPrompt:
      String(rawScene?.soundPrompt || rawScene?.sound_prompt || currentScene?.soundPrompt || '').trim() ||
      buildDefaultSoundPrompt(),
    videoPrompt:
      String(rawScene?.videoPrompt || rawScene?.video_prompt || currentScene?.videoPrompt || '').trim() ||
      buildDefaultVideoPrompt(),
    libraryCharacterIds:
      rawScene?.libraryCharacterIds !== undefined || rawScene?.library_character_ids !== undefined
        ? normalizeSceneLibraryIds(
            rawScene?.libraryCharacterIds || rawScene?.library_character_ids,
            selectedCharacters,
          )
        : Array.isArray(currentScene?.libraryCharacterIds)
        ? currentScene.libraryCharacterIds
        : [],
    libraryLocationIds:
      rawScene?.libraryLocationIds !== undefined || rawScene?.library_location_ids !== undefined
        ? normalizeSceneLibraryIds(
            rawScene?.libraryLocationIds || rawScene?.library_location_ids,
            selectedLocations,
          )
        : Array.isArray(currentScene?.libraryLocationIds)
        ? currentScene.libraryLocationIds
        : [],
  };
}

function buildScenarioContextBlock(project, currentScene) {
  const scenes = Array.isArray(project?.scenes) ? project.scenes : [];
  if (!scenes.length) {
    return 'No scenario context available.';
  }

  return scenes
    .map((scene) =>
      [
        `Step ${Number(scene.orderIndex || 0) + 1}${scene.id === currentScene?.id ? ' (current step)' : ''}`,
        `Narration: ${String(scene.narrationText || '').trim() || 'None'}`,
        `Image prompt: ${String(scene.imagePrompt || '').trim() || 'None'}`,
        `Sound prompt: ${String(scene.soundPrompt || '').trim() || 'None'}`,
        `Video prompt: ${String(scene.videoPrompt || '').trim() || 'None'}`,
        Array.isArray(scene.libraryCharacters) && scene.libraryCharacters.length
          ? `Character refs: ${scene.libraryCharacters.map((item) => item.name).join(', ')}`
          : null,
        Array.isArray(scene.libraryLocations) && scene.libraryLocations.length
          ? `Location refs: ${scene.libraryLocations.map((item) => item.name).join(', ')}`
          : null,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

function buildScriptStyleInstructions(workflow) {
  const style = String(workflow?.scriptStyle || '').trim();
  if (!style) {
    return 'Script style mode: none. Do not force any extra hook structure beyond the normal planning quality rules.';
  }

  const baseRules = [
    'Style mode is secondary. Preserve the literal plot, people, objects, tone, and setting from the user text first.',
    'Do not convert a narrative, anecdote, joke, or absurd vignette into generic advice, a warning, a lesson, or a marketing script unless the user text is clearly instructional or persuasive.',
    'Do not let style mode overwrite the concrete event that actually happens in the source text.',
    'If the user explicitly asks for an absurd, comedic, weird, or fictional story, that request has priority over the style mode.',
  ];

  const styles = {
    curiosity_gap: [
      'Script style mode: Curiosity Gap.',
      'Lead with something strange, surprising, or incomplete so the viewer immediately wonders what is going on.',
      'Reveal only one or two clarifying details.',
      'Do not fully explain the mechanic inside the short script. Preserve a meaningful unresolved gap that points into the long video.',
    ],
    open_loop: [
      'Script style mode: Open Loop.',
      'Introduce the topic clearly, then promise that one key detail, secret, or nuance matters most.',
      'Delay the actual payoff and move the full answer into the long video.',
      'Do not close the loop completely inside the short script.',
    ],
    pas: [
      'Script style mode: PAS.',
      'Structure the script as problem, agitation, solution.',
      'Start with the viewer pain point, intensify why it matters, then present the solution and bridge into the long video.',
    ],
    aida: [
      'Script style mode: AIDA.',
      'Structure the script as attention, interest, desire, action.',
      'Open strong, explain the mechanic fast, show the viewer benefit, then end with a clear action into the long video.',
    ],
    majority_mistake: [
      'Script style mode: Common Mistake.',
      'Frame the hook around the idea that most people are doing this wrong.',
      'State the mistake, explain why it fails, then present the better approach and send the full method into the long video.',
    ],
    contrarian_take: [
      'Script style mode: Contrarian Take.',
      'Open with a conflict against the popular opinion: people think X, but the real answer is Y.',
      'Replace the expected logic with a sharper angle, then reinforce it with your example or solution before the CTA.',
    ],
  };

  return [...baseRules, ...(styles[style] || styles.curiosity_gap)].join('\n');
}

function buildSelectedLibraryPromptBlock({ selectedCharacters, selectedLocations }) {
  const sections = [];

  if (selectedCharacters.length) {
    sections.push('Selected optional characters from the project library:');
    sections.push(
      'If one of these characters is used in a scene, treat its reference image as the identity source of truth.',
    );
    sections.push(
      'Do not restate or invent that selected character\'s full facial features or full appearance inside imagePrompt.',
    );
    sections.push(
      'For selected characters, imagePrompt should describe only scene role, action, framing, emotion, wardrobe or styling changes, and other story-specific context while preserving the same face from the reference.',
    );
    for (const item of selectedCharacters) {
      sections.push(
        `- ${item.id}: ${item.name}${item.description ? ` - ${item.description}` : ''}`,
      );
    }
  }

  if (selectedLocations.length) {
    sections.push('Selected optional locations from the project library:');
    for (const item of selectedLocations) {
      sections.push(
        `- ${item.id}: ${item.name}${item.description ? ` - ${item.description}` : ''}`,
      );
    }
  }

  if (!sections.length) {
    return 'No optional library characters or locations were selected for this project.';
  }

  return sections.join('\n');
}

function buildPlanningModeInstructions(planningInput) {
  const mode = String(planningInput?.mode || '').trim();

  if (mode === 'creative_brief') {
    return [
      'Planning mode: creative brief.',
      'The user gave you a premise, hook, or request to invent a story rather than a finished script.',
      'You should actively create the missing beats, escalation, payoff, and transitions needed for a short, coherent story.',
      'If the user asks for absurd, comedic, weird, or fictional storytelling, preserve that request as the core tone.',
      'Do not flatten the idea into a dry summary, generic narration, moral lesson, warning, or advice format.',
      'Keep it concise, but still invent enough specific story material to feel like an actual mini-story instead of a headline paraphrase.',
      'A creative brief must become a mini-story with at least four scenes unless the user explicitly asks for an ultra-short result.',
      'Do not stop at setup plus conflict. Include escalation and some kind of payoff, reversal, reveal, or absurd ending.',
    ].join('\n');
  }

  if (mode === 'detailed_script') {
    return [
      'Planning mode: detailed script.',
      'Treat the source as already-written material.',
      'Preserve its existing story beats and do not invent new major events unless the user explicitly asked for a rewrite.',
    ].join('\n');
  }

  return [
    'Planning mode: short factual/topic prompt.',
    'Stay tight and do not inflate a short non-creative topic into a longer invented story.',
  ].join('\n');
}

function buildPromptFidelityInstructions(workflow) {
  const strictUserPrompt = workflow?.strictUserPrompt !== false;

  if (strictUserPrompt) {
    return [
      'Prompt fidelity mode: strict user intent.',
      'Follow the user request literally before doing any creative expansion.',
      'Preserve the requested format, genre, tone, framing, and intent instead of collapsing it into a generic summary.',
      'If the user asks for sarcasm, parody, scientific-pop explanation, explainer structure, or a story, the output must actually deliver that requested format.',
      'Do not compress a request that clearly implies development, explanation, escalation, or payoff into a single scene or a one-line narration.',
      'The user explicitly forbids lazy short-script output. You must not return an underdeveloped scenario, a one-line script, or a single thin beat when the request clearly calls for a developed script.',
      'User emphasis: "я запрещаю тебе лениться и генерировать короткие сценарии сука!!!"',
    ].join('\n');
  }

  return [
    'Prompt fidelity mode: creative expansion allowed.',
    'You may elaborate beyond the literal wording when the request is underspecified.',
    'Still preserve the core premise, requested tone, and any explicit constraints from the user.',
  ].join('\n');
}

function promptFidelityUserEmphasis(workflow) {
  if (workflow?.strictUserPrompt === false) {
    return null;
  }
  return 'я запрещаю тебе лениться и генерировать короткие сценарии сука!!!';
}

function inferMinimumSceneCount({ planningInput, workflow, scriptText }) {
  if (planningInput?.mode === 'creative_brief') {
    return 4;
  }

  if (workflow?.strictUserPrompt === false) {
    return 1;
  }

  const lowered = String(scriptText || '').trim().toLowerCase();
  const wantsStructuredExplainer = [
    'научпоп',
    'научно-поп',
    'popular science',
    'science explainer',
    'science-pop',
    'объясни',
    'разбери',
    'почему',
    'how',
    'why',
    'explain',
  ].some((needle) => lowered.includes(needle));

  return wantsStructuredExplainer ? 3 : 1;
}

function buildPlannerAttemptModels(plannerModel) {
  const primaryModel = String(plannerModel || '').trim();
  const attemptModels = [];

  if (primaryModel) {
    attemptModels.push(primaryModel);
  }

  const flashFallback = String(GEMINI_FLASH_TEXT_MODEL || '').trim();
  if (flashFallback && !attemptModels.includes(flashFallback)) {
    attemptModels.push(flashFallback);
  }

  return attemptModels;
}

function canRetryPlannerModel(error) {
  const message = String(error || '');
  return (
    message.includes(' 503') ||
    message.includes(' 429') ||
    message.includes('"status": "UNAVAILABLE"') ||
    message.toLowerCase().includes('high demand') ||
    message.toLowerCase().includes('unavailable')
  );
}

async function postGeminiWithPlannerFallback({
  workflow,
  parts,
  generationConfig,
  tools,
  logLabel,
}) {
  const attemptModels = buildPlannerAttemptModels(workflow?.plannerModel);
  if (!attemptModels.length) {
    throw new Error(`${logLabel || 'Planner request'} failed: no planner model configured.`);
  }

  let lastError = null;
  for (let index = 0; index < attemptModels.length; index += 1) {
    const model = attemptModels[index];
    try {
      const payload = await postGemini({
        model,
        parts,
        generationConfig,
        tools,
      });
      if (index > 0) {
        log.info(`${logLabel || 'Planner request'} succeeded on fallback model.`, {
          model,
          attemptModels,
        });
      }
      return {
        payload,
        model,
        attemptModels,
        usedFallback: index > 0,
      };
    } catch (error) {
      lastError = error;
      const hasMoreModels = index < attemptModels.length - 1;
      if (!hasMoreModels || !canRetryPlannerModel(error)) {
        throw error;
      }
      log.error(`${logLabel || 'Planner request'} failed, retrying with fallback model.`, error, {
        failedModel: model,
        nextModel: attemptModels[index + 1],
        attemptModels,
      });
    }
  }

  throw lastError || new Error(`${logLabel || 'Planner request'} failed.`);
}

function scriptMentionsSpecificNames(scriptText, selectedCharacters) {
  const text = String(scriptText || '').toLowerCase();
  return selectedCharacters.some((item) => {
    const name = String(item?.name || '').trim().toLowerCase();
    return name && text.includes(name);
  });
}

function validatePlannedScenes({
  planningInput,
  workflow,
  scenes,
  scriptText,
  selectedCharacters,
  requestedSceneCount,
  targetDurationSeconds,
}) {
  if (!Array.isArray(scenes) || !scenes.length) {
    throw new Error('Planner returned zero scenes.');
  }

  if (Number(requestedSceneCount || 0) > 0) {
    const exactCount = Number(requestedSceneCount);
    if (scenes.length !== exactCount) {
      throw new Error(
        `Planning is invalid: expected exactly ${exactCount} scenes, got ${scenes.length}.`,
      );
    }
  }

  const minimumSceneCount = inferMinimumSceneCount({
    planningInput,
    workflow,
    scriptText,
  });

  if (scenes.length < minimumSceneCount) {
    throw new Error(
      `Planning is invalid: expected at least ${minimumSceneCount} scenes, got ${scenes.length}.`,
    );
  }

  if (Number(targetDurationSeconds || 0) > 0) {
    const actualTotal = Number(
      scenes.reduce((sum, scene) => sum + Number(scene?.estimatedDurationSeconds || 0), 0).toFixed(2),
    );
    const requestedTotal = Number(Number(targetDurationSeconds).toFixed(2));
    if (Math.abs(actualTotal - requestedTotal) > 0.35) {
      throw new Error(
        `Planning is invalid: expected total duration near ${requestedTotal}s, got ${actualTotal}s.`,
      );
    }
  }

  if (!Array.isArray(selectedCharacters) || !selectedCharacters.length) {
    return;
  }

  const hasSelectedLibraryCharactersInScenes = scenes.some(
    (scene) =>
      Array.isArray(scene.libraryCharacterIds) && scene.libraryCharacterIds.length > 0,
  );
  const namedSelectionInPrompt = scriptMentionsSpecificNames(
    scriptText,
    selectedCharacters,
  );

  if (!hasSelectedLibraryCharactersInScenes && !namedSelectionInPrompt) {
    throw new Error(
      'Planner ignored selected library characters and invented a different cast.',
    );
  }
}

async function prepareVoiceText({ text, workflow }) {
  const sourceText = String(text || '').trim();
  if (!sourceText) return sourceText;

  const stripped = sourceText
    .replace(/<#[^>]+#>/g, ' ')
    .replace(/\((laughs|chuckle|coughs|clear-throat|groans|breath|pant|inhale|exhale|humming|emm|sneezes|sighs)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  try {
    log.info('Prepared voice text', {
      changed: stripped !== sourceText,
    });
    return stripped || sourceText;
  } catch (error) {
    log.error('Voice text preparation failed, using original narration.', error);
    return sourceText;
  }
}

async function planScenesWithGemini({
  scriptText,
  workflow,
  model,
  selectedCharacters = [],
  selectedLocations = [],
  retryInstruction = '',
  requestedSceneCount = 0,
  targetDurationSeconds = 0,
}) {
  const planningInput = classifyPlanningInput(scriptText);
  const schema = {
    type: 'OBJECT',
    required: ['characters', 'scenes'],
    properties: {
      characters: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          required: ['characterId', 'displayName', 'appearanceDescription'],
          properties: {
            characterId: { type: 'STRING' },
            displayName: { type: 'STRING' },
            appearanceDescription: { type: 'STRING' },
          },
        },
      },
      scenes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          required: [
            'narrationText',
            'voice',
            'estimatedDurationSeconds',
            'imagePrompt',
            'videoPrompt',
          ],
          properties: {
            narrationText: { type: 'STRING' },
            voice: { type: 'STRING' },
            estimatedDurationSeconds: { type: 'NUMBER' },
            characterIds: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            libraryCharacterIds: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            libraryLocationIds: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            imagePrompt: { type: 'STRING' },
            soundPrompt: { type: 'STRING' },
            videoPrompt: { type: 'STRING' },
          },
        },
      },
    },
  };

  const workflowControlBlock = [
    `Narration language fallback: ${workflow.languageLabel}`,
    `Planning mode: ${planningInput.mode}`,
    `Word count: ${planningInput.wordCount}`,
    `Line count: ${planningInput.lineCount}`,
    `Sentence count: ${planningInput.sentenceCount}`,
    `Target speech range per scene: ${workflow.sceneSecondsMin}-${workflow.sceneSecondsMax} seconds`,
    String(workflow.plannerSystemPrompt || '').trim()
      ? `Workflow planning instructions: ${String(workflow.plannerSystemPrompt || '').trim()}`
      : null,
    String(workflow.plannerPromptAddon || '').trim()
      ? `Workflow planner notes: ${String(workflow.plannerPromptAddon || '').trim()}`
      : null,
    String(workflow.previewStylePrompt || '').trim()
      ? `Workflow preview style: ${String(workflow.previewStylePrompt || '').trim()}`
      : 'Workflow preview style: no explicit style provided; follow the workflow instructions and latest user wording only.',
    String(workflow.animationDetailsPrompt || '').trim()
      ? `Workflow animation details: ${String(workflow.animationDetailsPrompt || '').trim()}`
      : null,
    Number(requestedSceneCount || 0) > 0
      ? `Required exact scene count: ${Number(requestedSceneCount)}`
      : null,
    Number(targetDurationSeconds || 0) > 0
      ? `Required total narration duration: ${Number(targetDurationSeconds).toFixed(2)} seconds`
      : null,
    'Video generation approach: short image-to-video prompts only, with one tiny motion and no rewritten scene description',
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = `
You are designing a scenario for an agentic video production workflow.

${workflowControlBlock}
${buildPlanningModeInstructions(planningInput)}
${buildPromptFidelityInstructions(workflow)}
${buildScriptStyleInstructions(workflow)}
${buildSelectedLibraryPromptBlock({ selectedCharacters, selectedLocations })}
${retryInstruction ? `Planner correction from previous failed attempt:\n${retryInstruction}` : ''}

Return valid JSON only.

Schema:
{
  "characters": [
    {
      "characterId": "character_id",
      "displayName": "Character Name",
      "appearanceDescription": "exact reusable visual description in English"
    }
  ],
  "scenes": [
    {
      "narrationText": "2-4 seconds of spoken narration",
      "voice": "leo",
      "estimatedDurationSeconds": 3.1,
      "characterIds": ["character_id"],
      "libraryCharacterIds": ["character_library_id"],
      "libraryLocationIds": ["location_library_id"],
      "imagePrompt": "prompt for the still preview image",
      "soundPrompt": "english prompt for a simple sound effect or minimal ambience",
      "videoPrompt": "prompt for animating the approved still image"
    }
  ]
}

Rules:
- Keep the original story order.
- Each scene must be short enough for cheap human review and asset regeneration.
- If the workflow or latest user request specifies an exact block or scene count, you must return exactly that many scenes.
- If a required total narration duration is provided, the sum of all estimatedDurationSeconds must stay within 0.3 seconds of that total.
- If the user request specifies a shorter runtime than any older workflow note or style hint, the user runtime wins.
- Ignore any workflow style text that implies a conflicting block count or total duration.
- Prefer semantically complete phrases, not broken grammar.
- narrationText must be what the voice will actually say.
- voice must be one of: leo, una, rex, ara.
- Pick the narrator voice that best matches the scenario and delivery.
- Default to leo.
- Use una for a female narrator by default.
- Use rex for a more confident male narrator.
- Use ara for a more confident female narrator.
- narrationText must follow the language explicitly requested in the workflow instructions or the user's request. If the user writes in Russian or asks for Russian, narrationText must be Russian.
- Do not default narrationText to English just because internal asset prompts may work better in English.
- narrationText must spell all numbers out as words and must not use numeric digits.
- The TTS language is multilingual and uses a two-letter language code from the workflow. Default language code is en.
- imagePrompt, soundPrompt, and videoPrompt may stay clear and generator-friendly in English unless the workflow explicitly asks for another prompt language.
- The workflow and the latest user request are the only creative source of truth. Do not inject any hidden default style, medium, genre, or aesthetic.
- If the request is factual, documentary, historical, journalistic, educational, or about real-world events, do not invent named people, factions, locations, quotes, battles, dates, or plot twists that were not given by the user.
- For factual or documentary requests, keep unsupported details generic instead of fabricating them.
- Never transform a real-world topic into fantasy, mythology, alternate history, or fictional lore unless the user explicitly asks for that.
- Preserve the exact topic identity from the user's wording and project title. Do not drift into adjacent wars, countries, or made-up characters.
- Stay anchored to the user's provided text. Do not research and do not add outside factual claims.
- If the user gave a creative brief or explicitly asked you to invent a story, you must invent the missing beats while staying inside the requested premise, tone, and characters.
- If the input is short and non-creative, keep the output short. Do not inflate a short non-creative topic into a longer script.
- Never split a short title or headline into meaningless fragments across scenes.
- Preserve the literal situation from the user text. Do not change the core event, location, object, relationship, or tone unless the user explicitly asked for that transformation.
- If the user text is a narrative beat, anecdote, joke, or absurd scene, keep it as a narrative beat, anecdote, joke, or absurd scene.
- If the user asks for an absurd, comedic, surreal, or fictional story, the output must actually feel absurd, comedic, surreal, or fictional rather than neutral reportage.
- For a creative brief, build a real mini-plot: setup, complication, escalation, and payoff.
- For a creative brief, prefer at least four scenes unless the user explicitly asks for fewer.
- For a creative brief, do not stop after the first obvious event. Continue until the situation meaningfully develops or lands a joke.
- Do not rewrite a story into self-help, warning copy, "fatal mistake" framing, or generic advice unless the user explicitly asked for that kind of script.
- Preview style affects only the visual rendering of image prompts. It must not change the underlying story genre, tone, or narrative intent.
- If the workflow asks for realism, documentary, VHS, archival, photoreal, real people, or real locations, imagePrompt must stay compatible with that and must not drift into clay, toy, stylized miniature, cartoon, illustration, painting, or handcrafted-material aesthetics unless the workflow explicitly says so.
- The selected library characters are the preferred cast for this project.
- If the story refers to generic people like friends, men, women, guys, classmates, coworkers, siblings, or unnamed main characters, cast the selected library characters first instead of inventing replacement people.
- If a selected library character is used, keep that exact character identity instead of inventing a new recurring character with a different name.
- When a selected library character is used as a recurring character, set characterId to that selected library character id and set displayName to that selected library character name.
- Do not invent a different recurring cast when selected library characters already fit the story.
- For a selected library character, the reference image already defines the face and identity. Do not rewrite that face in imagePrompt as a fresh appearance description.
- For a selected library character, imagePrompt should describe only what changes for this scene: action, framing, expression, pose, wardrobe or styling adaptation, and environment.
- If a selected library location clearly matches the intended setting, use that library location id in the scene.
- A scene may use multiple selected library characters together when the story needs them in the same frame.
- libraryCharacterIds must list only selected project library characters that are visibly present in the scene.
- libraryLocationIds must list only selected project library locations that define the visible setting of the scene.
- Detect any invented or non-library character that appears in more than one scene. Add that recurring character once to the top-level characters array.
- For selected library characters, do not invent a replacement appearanceDescription that overrides the reference image identity.
- For invented recurring characters, appearanceDescription must be visual-only, English-only, and stable enough to reuse verbatim across independent image generations.
- For invented recurring characters, appearanceDescription must describe only externally visible traits such as age impression, face, hair, skin tone, build, wardrobe, and other stable visual markers.
- Do not create character entries for one-off background extras or unnamed crowd filler that appears only once.
- For each scene, characterIds must list only the recurring characters from the top-level characters array that are visibly present in that scene.
- imagePrompt must describe a single strong still frame that already contains the core visual idea of the scene.
- imagePrompt must begin with the most important visual detail of the scene.
- imagePrompt must place lower-priority visual details later in descending importance.
- imagePrompt must keep the frame extremely simple, accurate, and easy to draw without visual mistakes.
- imagePrompt must emphasize only one key visual detail in the frame whenever possible.
- imagePrompt must carry the main subject, the main action, and the key story information inside the still image itself.
- imagePrompt must produce a simple, primitive, whole, immediately readable scene.
- imagePrompt must avoid busy compositions, multiple competing actions, layered storytelling, or anything visually complicated.
- imagePrompt must visually interpret the narration instead of quoting or restating it.
- imagePrompt must not use labels like "Scene content" or dump the narration verbatim as the prompt.
- imagePrompt must not invent a grittier, darker, more epic, more violent, or more cinematic version of the scene than the source text supports.
- imagePrompt must keep the concrete setting from the story when the setting is stated or strongly implied.
- imagePrompt must not prepend genre wrappers like "Hollywood documentary action film style" unless the preview style instructions explicitly require that exact phrasing.
- If an invented recurring character appears, imagePrompt must contain that character's exact appearanceDescription verbatim so the server can preserve continuity.
- If a selected library character appears, imagePrompt must not restate that character's fixed face or full appearance; the attached reference image will carry identity continuity instead.
- imagePrompt must avoid any on-screen text, captions, symbols, UI, app UI, device UI, chat bubbles, subtitles, logos, signage, menus, controls, or interface elements.
- soundPrompt must be English only.
- soundPrompt should stay simple and literal.
- soundPrompt should describe the single most important sound event first.
- soundPrompt may be a minimal accent sound effect or minimal ambience, depending on the scene.
- soundPrompt must avoid stacking multiple competing accents into one prompt unless the scene truly depends on them.
- soundPrompt must not contain voice, dialogue, lyrics, or singing.
- videoPrompt must animate the approved still image only.
- videoPrompt must stay short and literal.
- videoPrompt must describe only one small motion already implied by the still image.
- videoPrompt must not introduce new objects, new characters, new events, new camera logic, or extra story beats.
- videoPrompt must not re-describe the character, face, wardrobe, or background that are already visible in the approved still image.
- Do not mention UI, JSON, or editing instructions inside the prompts.
- Output JSON only.

Script:
${scriptText}
  `.trim();

  log.info('Planner prompt fidelity prepared', {
    strictUserPrompt: workflow?.strictUserPrompt !== false,
    userEmphasis: promptFidelityUserEmphasis(workflow),
    promptFidelityPreview: truncate(buildPromptFidelityInstructions(workflow)),
  });
  log.info('Planner prompt prepared', {
    model,
    selectedCharacterCount: selectedCharacters.length,
    selectedLocationCount: selectedLocations.length,
    previewStylePreview: truncate(String(workflow.previewStylePrompt || '')),
    plannerPromptPreview: truncate(prompt),
  });

  const payload = await postGemini({
    model,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: Number(workflow.plannerTemperature ?? 0.1),
    },
  });

  if (payload?.promptFeedback?.blockReason) {
    throw new Error(
      `Scene planning blocked by Gemini safety filter: ${payload.promptFeedback.blockReason}`,
    );
  }

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || !Array.isArray(parsed.scenes)) {
    throw new Error(
      `Planner returned invalid JSON. extractedText=${truncate(rawText || '<empty>')} rawResponse=${truncate(payload?._rawResponseText || '<empty>')}`,
    );
  }
  const recurringCharacters = normalizeRecurringCharacters(parsed.characters);
  const normalizedScenes = normalizeScenes(
    parsed.scenes,
    workflow,
    recurringCharacters,
    {
      characters: selectedCharacters,
      locations: selectedLocations,
    },
    {
      targetDurationSeconds,
    },
  );
  validatePlannedScenes({
    planningInput,
    workflow,
    scenes: normalizedScenes,
    scriptText,
    selectedCharacters,
    requestedSceneCount,
    targetDurationSeconds,
  });
  return {
    scenes: normalizedScenes,
    raw: {
      model,
      characters: Array.from(recurringCharacters.values()),
      selectedCharacters,
      selectedLocations,
      planningInput,
      payload,
    },
  };
}

async function planScenes({
  scriptText,
  workflow,
  selectedCharacters = [],
  selectedLocations = [],
  requestedSceneCount = 0,
  targetDurationSeconds = 0,
}) {
  const attemptModels = buildPlannerAttemptModels(workflow.plannerModel);

  if (!attemptModels.length) {
    throw new Error('Scene planning failed: no planner model configured.');
  }
  const model = attemptModels[0];
  try {
    const result = await planScenesWithGemini({
      scriptText,
      workflow,
      model,
      selectedCharacters,
      selectedLocations,
      requestedSceneCount,
      targetDurationSeconds,
    });
    return {
      ...result,
      raw: {
        ...result.raw,
        attemptModels: [model],
        usedFallback: false,
      },
    };
  } catch (error) {
    log.error('Gemini scene planning failed on first attempt.', error, {
      attemptModels: [model],
    });
    const retryInstruction = [
      'Your previous answer was rejected.',
      'Return a real mini-story, not a compressed summary.',
      'For this request, produce at least four scenes with setup, escalation, and payoff.',
      Number(requestedSceneCount || 0) > 0
        ? `Return exactly ${Number(requestedSceneCount)} scenes.`
        : null,
      workflow?.strictUserPrompt !== false
        ? 'Follow the user request literally. Do not flatten the requested format or tone into a generic one-line summary.'
        : null,
      selectedCharacters.length
        ? 'Use the selected library characters as the main cast when the story uses generic unnamed people.'
        : null,
      'Do not invent a replacement cast if the selected cast already fits.',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      const retryResult = await planScenesWithGemini({
        scriptText,
        workflow,
        model,
        selectedCharacters,
        selectedLocations,
        retryInstruction,
        requestedSceneCount,
        targetDurationSeconds,
      });
      return {
        ...retryResult,
        raw: {
          ...retryResult.raw,
          attemptModels: [model, model],
          usedFallback: true,
        },
      };
    } catch (retryError) {
      log.error('Gemini scene planning failed on retry.', retryError, {
        attemptModels: [model, model],
      });
      throw retryError;
    }
  }
}

async function rewriteSceneStepWithGemini({
  project,
  scene,
  instruction,
  workflow,
  model,
  selectedCharacters = [],
  selectedLocations = [],
}) {
  const schema = {
    type: 'OBJECT',
    required: [
      'narrationText',
      'voice',
      'estimatedDurationSeconds',
      'imagePrompt',
      'soundPrompt',
      'videoPrompt',
      'libraryCharacterIds',
      'libraryLocationIds',
    ],
    properties: {
      narrationText: { type: 'STRING' },
      voice: { type: 'STRING' },
      estimatedDurationSeconds: { type: 'NUMBER' },
      imagePrompt: { type: 'STRING' },
      soundPrompt: { type: 'STRING' },
      videoPrompt: { type: 'STRING' },
      libraryCharacterIds: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
      libraryLocationIds: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
    },
  };

  const prompt = `
You are a precise step writer inside a semi-manual video production app.

You can see the full scenario for context, but you are allowed to rewrite only the current step.
Return valid JSON only for the current step. Do not return arrays. Do not return explanations. Do not mention other steps.

Narration language fallback: ${workflow.languageLabel}
Target speech range per step: ${workflow.sceneSecondsMin}-${workflow.sceneSecondsMax} seconds
${String(workflow.previewStylePrompt || '').trim()
    ? `Workflow preview style: ${String(workflow.previewStylePrompt || '').trim()}`
    : 'Workflow preview style: no explicit style provided; follow the workflow instructions and latest user request only.'}
${String(workflow.animationDetailsPrompt || '').trim()
    ? `Workflow animation details: ${String(workflow.animationDetailsPrompt || '').trim()}`
    : ''}
${buildSelectedLibraryPromptBlock({ selectedCharacters, selectedLocations })}

Current step JSON:
${JSON.stringify(
    {
      narrationText: scene.narrationText,
      voice: scene.voice || workflow.voice,
      estimatedDurationSeconds: scene.estimatedDurationSeconds,
      imagePrompt: scene.imagePrompt,
      soundPrompt: scene.soundPrompt,
      videoPrompt: scene.videoPrompt,
      libraryCharacterIds: scene.libraryCharacterIds || [],
      libraryLocationIds: scene.libraryLocationIds || [],
    },
    null,
    2,
  )}

Full scenario context:
${buildScenarioContextBlock(project, scene)}

User change request:
${String(instruction || '').trim()}

Rules:
- Edit only the current step.
- Use the other steps only to preserve continuity, pacing, and story logic.
- Keep the current step aligned with the surrounding steps unless the user explicitly asks to change that role.
- Keep the response minimal and precise.
- narrationText must be exactly what the voice will say.
- voice must be one of: leo, una, rex, ara.
- Keep the current voice unless the user's rewrite request clearly implies a better narrator choice.
- Default to leo. Use una for female by default. Use rex and ara for more confident male or female delivery.
- narrationText must follow the language explicitly requested in the workflow instructions or the user's change request. If the request is in Russian and does not ask for another language, keep narrationText in Russian.
- narrationText must spell all numbers out as words and must not use numeric digits.
- imagePrompt must describe one simple still frame, not a montage.
- The workflow and the latest user request are the only creative source of truth. Do not inject any hidden default style, material, or medium.
- soundPrompt must be English only, simple, literal, and must not contain voice, dialogue, lyrics, or singing.
- videoPrompt must animate the approved still image only and must describe just one small motion already implied by that still.
- libraryCharacterIds may contain only ids from the selected project library characters that are visibly present in this step.
- libraryLocationIds may contain only ids from the selected project library locations that define the visible setting of this step.
- If a library reference does not visibly belong in the current step, remove it from the respective id list.
- If a selected library character appears, do not restate that character's fixed face or full appearance inside imagePrompt. The reference image already defines identity.
- For selected library characters, imagePrompt should describe only scene-specific action, framing, emotion, pose, wardrobe or styling changes, and environment while keeping the same face.
- Preserve useful existing details unless the user explicitly asked to replace them.
- Return JSON only.
  `.trim();

  log.info('Scene writer prompt prepared', {
    model,
    projectId: project?.id || null,
    sceneId: scene?.id || null,
    instructionPreview: truncate(String(instruction || '')),
    promptPreview: truncate(prompt),
  });

  const payload = await postGemini({
    model,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: Number(workflow.plannerTemperature ?? 0.1),
    },
  });

  if (payload?.promptFeedback?.blockReason) {
    throw new Error(
      `Scene writer blocked by Gemini safety filter: ${payload.promptFeedback.blockReason}`,
    );
  }

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(
      `Scene writer returned invalid JSON. extractedText=${truncate(rawText || '<empty>')} rawResponse=${truncate(payload?._rawResponseText || '<empty>')}`,
    );
  }

  const normalized = normalizeSceneWriterDraft(parsed, workflow, scene, {
    characters: selectedCharacters,
    locations: selectedLocations,
  });

  return {
    scene: normalized,
    raw: {
      model,
      instruction,
      payload,
      normalized,
    },
  };
}

async function rewriteSceneStep({
  project,
  scene,
  instruction,
  workflow,
  selectedCharacters = [],
  selectedLocations = [],
}) {
  const attemptModels = buildPlannerAttemptModels(workflow.plannerModel);

  if (!attemptModels.length) {
    throw new Error('Scene rewrite failed: no planner model configured.');
  }

  const model = attemptModels[0];
  try {
    return await rewriteSceneStepWithGemini({
      project,
      scene,
      instruction,
      workflow,
      model,
      selectedCharacters,
      selectedLocations,
    });
  } catch (error) {
    log.error('Gemini scene rewrite failed.', error, {
      attemptModels: [model],
      projectId: project?.id || null,
      sceneId: scene?.id || null,
    });
    throw error;
  }
}

function normalizePreviewReferences(rawReferences) {
  const references = [];

  for (const item of Array.isArray(rawReferences) ? rawReferences : []) {
    const id = String(item?.id || '').trim();
    const kind = String(item?.kind || '').trim().toLowerCase();
    const name = String(item?.name || '').trim();
    const mimeType = String(item?.mimeType || '').trim().toLowerCase();
    const bytes = item?.bytes;
    if (!id || !name || (kind !== 'character' && kind !== 'location')) {
      continue;
    }
    if (!mimeType.startsWith('image/') || !Buffer.isBuffer(bytes) || !bytes.length) {
      continue;
    }

    references.push({
      id,
      kind,
      name,
      description: String(item?.description || '').trim(),
      mimeType,
      bytes,
    });
  }

  return references;
}

function buildPreviewReferenceInstruction(reference, index) {
  const label = reference.kind === 'character' ? 'Character' : 'Location';
  const continuityRule =
    reference.kind === 'character'
      ? 'Keep this identity strict: preserve the same person and the same face from the reference. Do not redesign, replace, beautify, age-shift, or swap the face with a lookalike.'
      : 'Keep this setting strict: preserve the same place identity, architecture, spatial logic, and stable environment traits.';
  const faceRule =
    reference.kind === 'character'
      ? 'The reference image is the source of truth for facial identity. Do not restate or invent a different face; adapt only styling, staging, wardrobe, pose, lighting, and scene context around that same face.'
      : null;

  return [
    `Reference ${index + 1} (${label})`,
    `ID: ${reference.id}`,
    `Name: ${reference.name}`,
    reference.description ? `Description: ${reference.description}` : null,
    continuityRule,
    faceRule,
    'Use the attached image as identity and structure guidance, not as a fixed rendering style.',
    'If the attached reference style differs from the requested scene style, redraw the same subject in the requested style while preserving the core traits from the reference.',
  ]
    .filter(Boolean)
    .join('\n');
}

async function generatePreviewImage({
  prompt,
  workflow,
  references = [],
  modelOverride,
  aspectRatio,
}) {
  const safeReferences = normalizePreviewReferences(references);
  const safePrompt = [
    String(prompt || '').trim(),
    '',
    'Hard rules:',
    '- Keep the frame extremely simple, exact, and easy to render without mistakes.',
    '- Emphasize only one key visual detail in the frame whenever possible.',
    '- The image must be one simple, primitive, whole, immediately readable scene.',
    '- No text anywhere in the image.',
    '- No letters, words, captions, subtitles, signs, labels, logos, watermarks, symbols, app UI, device UI, buttons, menus, chat bubbles, controls, overlays, or interface elements.',
    '- Keep the frame clean, visual-only, and free of clutter.',
    workflow.previewNegativePrompt
      ? `- Negative prompt: ${workflow.previewNegativePrompt}`
      : null,
  ]
    .filter(Boolean)
    .join('\n');

  const parts = [];
  if (safeReferences.length) {
    parts.push({
      text: [
        'Use attached reference images only for continuity-critical character or location traits.',
        'The final image must still obey the requested scene style and composition.',
        'If an attached reference is a character, preserve the same face from that reference as an identity lock.',
        'Do not re-imagine or paraphrase a referenced character face from text when the reference image already defines it.',
        'If reference images are photos or use a different drawing style, restage and redraw them into the requested style instead of copying the source style literally.',
      ].join('\n'),
    });
    for (const [index, reference] of safeReferences.entries()) {
      parts.push({
        text: buildPreviewReferenceInstruction(reference, index),
      });
      parts.push({
        inlineData: {
          mimeType: reference.mimeType,
          data: reference.bytes.toString('base64'),
        },
      });
    }
  }
  parts.push({ text: safePrompt });

  const payload = await postGemini({
    model: modelOverride || workflow.previewImageModel,
    parts,
    generationConfig: {
      responseModalities: ['IMAGE'],
      temperature: 0.2,
      imageConfig: {
        aspectRatio: String(aspectRatio || workflow.aspectRatio || '9:16'),
      },
    },
  });
  const image = extractFirstImage(payload);
  if (!image?.data) {
    throw new Error(`Preview image generation returned no image bytes: ${extractText(payload)}`);
  }
  return {
    bytes: Buffer.from(image.data, 'base64'),
    mimeType: image.mimeType,
    response: payload,
    model: modelOverride || workflow.previewImageModel,
    prompt: safePrompt,
  };
}

function parseRunwareResultItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.results)) return raw.results;
  return [];
}

async function postRunware(tasks) {
  ensureSecret('RUNWARE_API_KEY', RUNWARE_API_KEY);
  const summarizedTasks = (Array.isArray(tasks) ? tasks : []).map((task) => ({
    taskType: task?.taskType || null,
    taskUUID: task?.taskUUID || null,
    model: task?.model || null,
    width: task?.width || null,
    height: task?.height || null,
    duration: task?.duration || null,
    fps: task?.fps || null,
    hasFrameImages: Array.isArray(task?.frameImages) && task.frameImages.length > 0,
  }));
  const isPollingOnly =
    summarizedTasks.length > 0 &&
    summarizedTasks.every((task) => String(task?.taskType || '') === 'getResponse');
  if (VERBOSE_PROVIDER_LOGS && !isPollingOnly) {
    log.info('Runware request', summarizedTasks);
  }
  const response = await fetch(RUNWARE_API_BASE, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${RUNWARE_API_KEY}`,
    },
    body: JSON.stringify(tasks),
  });
  const raw = await response.text();
  const parsed = safeJsonParse(raw, raw);
  if (VERBOSE_PROVIDER_LOGS && !isPollingOnly) {
    log.info(`Runware response status=${response.status}`, {
      itemCount: Array.isArray(parsed?.data)
          ? parsed.data.length
          : Array.isArray(parsed)
          ? parsed.length
          : 0,
      firstTaskUUID:
        parsed?.data?.[0]?.taskUUID ||
        parsed?.[0]?.taskUUID ||
        null,
      firstUrl:
        parsed?.data?.[0]?.outputUrl ||
        parsed?.data?.[0]?.audioURL ||
        parsed?.data?.[0]?.videoURL ||
        parsed?.[0]?.outputUrl ||
        null,
      errors: parsed?.errors || null,
    });
  }
  if (!response.ok) {
    log.error(`Runware response status=${response.status}`, new Error('Runware request failed'), {
      tasks: summarizedTasks,
      body: parsed?.errors || parsed,
    });
    throw new Error(`Runware error ${response.status}: ${truncate(raw)}`);
  }
  return safeJsonParse(raw, []);
}

function extractTaskUuid(result) {
  return (
    result?.taskUUID ||
    result?.taskUuid ||
    result?.uuid ||
    result?.id ||
    null
  );
}

function extractRemoteUrl(result, kind) {
  const candidates =
    kind === 'audio'
      ? [result?.audioURL, result?.audioUrl, result?.outputUrl, result?.url]
      : [result?.videoURL, result?.videoUrl, result?.outputUrl, result?.url];
  return candidates.find((item) => typeof item === 'string' && item.trim()) || null;
}

async function pollRunwareTask(taskUUID, kind) {
  for (let attempt = 1; attempt <= 90; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt < 10 ? 1500 : 2500));
    const payload = await postRunware([{ taskType: 'getResponse', taskUUID }]);
    const item = parseRunwareResultItems(payload)[0] || {};
    const remoteUrl = extractRemoteUrl(item, kind);
    if (remoteUrl) {
      return {
        remoteUrl,
        response: payload,
      };
    }
    const status = String(item?.status || item?.state || '').toLowerCase();
    if (status.includes('failed') || status.includes('error')) {
      throw new Error(`Runware ${kind} task failed: ${JSON.stringify(item)}`);
    }
  }
  throw new Error(`Runware ${kind} task ${taskUUID} timed out`);
}

async function generateAudio({ text, workflow }) {
  const speechText = await prepareVoiceText({ text, workflow });
  const taskUUID = crypto.randomUUID();
  const outputFormat = 'mp3';
  const configuredLanguage =
    String(workflow.language || workflow.languageBoost || 'en')
      .trim()
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .slice(0, 2) || 'en';
  const language =
    configuredLanguage === 'en'
      ? inferSpeechLanguageCode(speechText, configuredLanguage)
      : configuredLanguage;
  /*
  Legacy TTS request shapes kept disabled during the xAI migration:
  - elevenlabs:24@1
  - minimax:speech@2.8
  */
  const requestBody = [
    {
      taskType: 'audioInference',
      outputFormat,
      numberResults: 1,
      includeCost: true,
      audioSettings: {
        bitrate: workflow.audioBitrate,
        sampleRate: workflow.audioSampleRate,
        channels: workflow.audioChannels,
      },
      speech: {
        text: speechText,
        voice: workflow.voice,
        language,
      },
      model: workflow.audioModel,
      taskUUID,
    },
  ];

  const payload = await postRunware(requestBody);
  const result = parseRunwareResultItems(payload)[0] || {};
  const immediateUrl = extractRemoteUrl(result, 'audio');
  if (immediateUrl) {
    return {
      remoteUrl: immediateUrl,
      request: requestBody,
      response: payload,
      model: workflow.audioModel,
      speechText,
    };
  }

  const responseTaskUuid = extractTaskUuid(result) || taskUUID;
  const polled = await pollRunwareTask(responseTaskUuid, 'audio');
  return {
    remoteUrl: polled.remoteUrl,
    request: requestBody,
    response: polled.response,
    model: workflow.audioModel,
    speechText,
  };
}

async function translateScenesForDub({
  scenes,
  sourceLanguageLabel,
  targetLanguageLabel,
  workflow,
}) {
  const schema = {
    type: 'OBJECT',
    required: ['scenes'],
    properties: {
      scenes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          required: ['sceneId', 'translatedText'],
          properties: {
            sceneId: { type: 'STRING' },
            translatedText: { type: 'STRING' },
          },
        },
      },
    },
  };

  const prompt = `
You are translating narration for a dubbed video track.

Source language: ${sourceLanguageLabel}
Target language: ${targetLanguageLabel}

Return valid JSON only.

Goal:
- Preserve the original meaning and order of scenes.
- Write natural, spoken narration for TTS.
- Keep each translated scene close in speaking length to its target duration.
- If the literal translation would run too long, compress wording while preserving meaning.
- Do not add new facts, new hooks, or new story beats.
- Do not use numbering or labels inside the translated text.
- Do not use quotation marks unless the source meaning strictly requires them.

Schema:
{
  "scenes": [
    {
      "sceneId": "scene_1",
      "translatedText": "translated narration"
    }
  ]
}

Scenes:
${JSON.stringify(
    scenes.map((scene) => ({
      sceneId: scene.sceneId,
      orderIndex: scene.orderIndex,
      targetDurationSeconds: scene.targetDurationSeconds,
      sourceText: scene.sourceText,
    })),
    null,
    2,
  )}
  `.trim();

  const { payload } = await postGeminiWithPlannerFallback({
    workflow,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.2,
    },
    logLabel: 'Dub translation',
  });

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || !Array.isArray(parsed.scenes)) {
    throw new Error(`Dub translation returned invalid JSON: ${rawText}`);
  }

  const byId = new Map(
    parsed.scenes.map((item) => [
      String(item?.sceneId || '').trim(),
      String(item?.translatedText || '').trim(),
    ]),
  );

  const translatedScenes = scenes.map((scene) => {
    const translatedText = byId.get(scene.sceneId) || '';
    if (!translatedText) {
      throw new Error(`Dub translation missing text for scene ${scene.sceneId}`);
    }
    return {
      ...scene,
      translatedText,
    };
  });

  return {
    scenes: translatedScenes,
    raw: payload,
  };
}

async function generateNativeVideoMetadata({
  projectTitle,
  languageLabel,
  workflow,
  scenes,
}) {
  const schema = {
    type: 'OBJECT',
    required: ['title', 'description'],
    properties: {
      title: { type: 'STRING' },
      description: { type: 'STRING' },
    },
  };

  const prompt = `
You are writing metadata for a short-form video in ${languageLabel}.

Return valid JSON only.

Goal:
- Write a strong hook-first video title in the native language.
- Write a native-language description that feels natural for upload metadata.
- Keep the title punchy, curiosity-driven, and not generic.
- Keep the description concise, readable, and aligned with the actual story.
- Do not invent facts that are not present in the scenes.
- Do not use hashtags.
- Do not use markdown.
- Avoid quotation marks unless strictly necessary.

Preferred style:
- Title: 45-90 characters when possible, hook-heavy, sharp, high click intent.
- Description: 2-4 short sentences, with a clean setup and a light call to watch.

Project title:
${projectTitle}

Scenes:
${JSON.stringify(
    scenes.map((scene) => ({
      orderIndex: scene.orderIndex,
      text: scene.text,
      durationSeconds: scene.durationSeconds,
    })),
    null,
    2,
  )}
  `.trim();

  const { payload } = await postGeminiWithPlannerFallback({
    workflow,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.35,
    },
    logLabel: 'Native video metadata',
  });

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed.title !== 'string' || typeof parsed.description !== 'string') {
    throw new Error(`Native video metadata returned invalid JSON: ${rawText}`);
  }

  return {
    title: String(parsed.title || '').trim(),
    description: String(parsed.description || '').trim(),
    raw: payload,
  };
}

function thumbnailStylePresetPromptBlock() {
  return thumbnailStylePresets
    .map(
      (preset) =>
        `- ${preset.id}: ${preset.label}. Hook font=${preset.hookFontFamily}, hook fill=${preset.hookFillColor}, subtitle font=${preset.subtitleFontFamily}, subtitle fill=${preset.subtitleFillColor}`,
    )
    .join('\n');
}

async function generateNativeThumbnailBlueprint({
  projectTitle,
  scriptText,
  languageLabel,
  workflow,
  scenes,
  extraPrompt,
}) {
  const schema = {
    type: 'OBJECT',
    required: [
      'imagePrompt',
      'hookText',
      'subtitleText',
      'stylePresetId',
      'hookFontSize',
      'subtitleFontSize',
    ],
    properties: {
      imagePrompt: { type: 'STRING' },
      hookText: { type: 'STRING' },
      subtitleText: { type: 'STRING' },
      stylePresetId: { type: 'STRING' },
      hookFontSize: { type: 'NUMBER' },
      subtitleFontSize: { type: 'NUMBER' },
    },
  };

  const prompt = `
You are designing an upload thumbnail concept for a short-form video in ${languageLabel}.

Return valid JSON only.

Hard rules:
- imagePrompt must be English-only and visual-only.
- imagePrompt must explicitly reserve clean, minimal top and bottom space for future text overlays.
- imagePrompt must keep the main subject and main action in the center.
- imagePrompt must describe smooth visual transitions from the text-safe top and bottom areas into the central subject.
- imagePrompt must forbid letters, words, captions, subtitles, signage, logos, watermarks, UI, or any other visible text.
- hookText and subtitleText are separate overlay text and must never be rendered by the image model.
- hookText must be short, sharp, curiosity-driven, and faithful to the story.
- subtitleText must be short, supportive, and readable.
- Do not invent facts that are not present in the project.

Allowed stylePresetId values:
${thumbnailStylePresetPromptBlock()}

Project title:
${projectTitle}

Extra user request:
${String(extraPrompt || '').trim() || 'None'}

Project script:
${String(scriptText || '').trim() || 'None'}

Scene context:
${JSON.stringify(
    (Array.isArray(scenes) ? scenes : []).map((scene) => ({
      orderIndex: scene.orderIndex,
      text: scene.text || scene.narrationText || '',
      durationSeconds: scene.durationSeconds || scene.estimatedDurationSeconds || 0,
    })),
    null,
    2,
  )}
  `.trim();

  const { payload } = await postGeminiWithPlannerFallback({
    workflow,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.45,
    },
    logLabel: 'Native thumbnail blueprint',
  });

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed.imagePrompt !== 'string') {
    throw new Error(`Native thumbnail blueprint returned invalid JSON: ${rawText}`);
  }

  return {
    imagePrompt: String(parsed.imagePrompt || '').trim(),
    hookText: String(parsed.hookText || '').trim(),
    subtitleText: String(parsed.subtitleText || '').trim(),
    stylePresetId: String(parsed.stylePresetId || '').trim(),
    hookFontSize: Number(parsed.hookFontSize || 0),
    subtitleFontSize: Number(parsed.subtitleFontSize || 0),
    raw: payload,
  };
}

async function rewriteThumbnailImagePrompt({
  projectTitle,
  scriptText,
  languageLabel,
  workflow,
  scenes,
  currentImagePrompt,
  hookText,
  subtitleText,
  extraPrompt,
}) {
  const schema = {
    type: 'OBJECT',
    required: ['imagePrompt'],
    properties: {
      imagePrompt: { type: 'STRING' },
    },
  };

  const prompt = `
You are rewriting the image-only prompt for a short-form video thumbnail in ${languageLabel}.

Return valid JSON only.

Hard rules:
- Output only an English-only imagePrompt.
- Keep the image totally free of text, letters, captions, subtitles, signage, logos, watermarks, and UI.
- Reserve minimal clean text-safe space at the top and bottom.
- Keep the main subject and main action centered.
- The hook and subtitle are overlay text only and must not appear in the generated image.
- Preserve the same story idea unless the extra prompt explicitly asks for a different visual angle.

Current hook:
${hookText}

Current subtitle:
${subtitleText}

Current image prompt:
${currentImagePrompt}

Extra user request:
${String(extraPrompt || '').trim() || 'None'}

Project title:
${projectTitle}

Project script:
${String(scriptText || '').trim() || 'None'}

Scene context:
${JSON.stringify(
    (Array.isArray(scenes) ? scenes : []).map((scene) => ({
      orderIndex: scene.orderIndex,
      text: scene.text || scene.narrationText || '',
      durationSeconds: scene.durationSeconds || scene.estimatedDurationSeconds || 0,
    })),
    null,
    2,
  )}
  `.trim();

  const { payload } = await postGeminiWithPlannerFallback({
    workflow,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.35,
    },
    logLabel: 'Thumbnail image rewrite',
  });

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed.imagePrompt !== 'string') {
    throw new Error(`Thumbnail image rewrite returned invalid JSON: ${rawText}`);
  }

  return {
    imagePrompt: String(parsed.imagePrompt || '').trim(),
    raw: payload,
  };
}

async function translateThumbnailTextForDub({
  sourceLanguageLabel,
  targetLanguageLabel,
  workflow,
  hookText,
  subtitleText,
  scenes,
}) {
  const schema = {
    type: 'OBJECT',
    required: ['hookText', 'subtitleText'],
    properties: {
      hookText: { type: 'STRING' },
      subtitleText: { type: 'STRING' },
    },
  };

  const prompt = `
You are localizing short-form video thumbnail overlay text from ${sourceLanguageLabel} into ${targetLanguageLabel}.

Return valid JSON only.

Rules:
- Translate and adapt naturally into ${targetLanguageLabel}.
- Keep the hook short, sharp, and high-curiosity.
- Keep the subtitle short and supportive.
- Stay faithful to the story meaning.
- Do not use markdown.
- Do not use quotation marks unless necessary.

Source hook:
${hookText}

Source subtitle:
${subtitleText}

Scene context:
${JSON.stringify(
    (Array.isArray(scenes) ? scenes : []).map((scene) => ({
      orderIndex: scene.orderIndex,
      sourceText: scene.sourceText || scene.text || '',
      translatedText: scene.translatedText || '',
      durationSeconds: scene.durationSeconds || 0,
    })),
    null,
    2,
  )}
  `.trim();

  const { payload } = await postGeminiWithPlannerFallback({
    workflow,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.3,
    },
    logLabel: 'Dub thumbnail text',
  });

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed.hookText !== 'string' || typeof parsed.subtitleText !== 'string') {
    throw new Error(`Dub thumbnail text returned invalid JSON: ${rawText}`);
  }

  return {
    hookText: String(parsed.hookText || '').trim(),
    subtitleText: String(parsed.subtitleText || '').trim(),
    raw: payload,
  };
}

async function translateVideoMetadataForDub({
  sourceLanguageLabel,
  targetLanguageLabel,
  workflow,
  nativeTitle,
  nativeDescription,
  scenes,
}) {
  const schema = {
    type: 'OBJECT',
    required: ['title', 'description'],
    properties: {
      title: { type: 'STRING' },
      description: { type: 'STRING' },
    },
  };

  const prompt = `
You are adapting short-form video metadata from ${sourceLanguageLabel} into ${targetLanguageLabel}.

Return valid JSON only.

Goal:
- Translate and adapt the native metadata into natural ${targetLanguageLabel}.
- Preserve the original hook strength, curiosity, and emotional angle.
- Keep the title clickworthy and concise.
- Keep the description readable and faithful to the original meaning.
- Do not add new claims or new story beats.
- Do not use hashtags.
- Do not use markdown.

Native metadata:
Title: ${nativeTitle}
Description: ${nativeDescription}

Scene context:
${JSON.stringify(
    scenes.map((scene) => ({
      orderIndex: scene.orderIndex,
      sourceText: scene.sourceText,
      translatedText: scene.translatedText,
      durationSeconds: scene.durationSeconds,
    })),
    null,
    2,
  )}
  `.trim();

  const { payload } = await postGeminiWithPlannerFallback({
    workflow,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.25,
    },
    logLabel: 'Dub video metadata',
  });

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed.title !== 'string' || typeof parsed.description !== 'string') {
    throw new Error(`Dub video metadata returned invalid JSON: ${rawText}`);
  }

  return {
    title: String(parsed.title || '').trim(),
    description: String(parsed.description || '').trim(),
    raw: payload,
  };
}

function buildSoundGenerationPrompt(prompt) {
  return String(prompt || '').trim() || buildDefaultSoundPrompt();
}

async function generateSound({ prompt, durationSeconds, workflow }) {
  const taskUUID = crypto.randomUUID();
  const requestedDurationSeconds = Math.max(1, Math.ceil(Number(durationSeconds || 0)));
  const positivePrompt = buildSoundGenerationPrompt(prompt);
  const requestBody = [
    {
      taskType: 'audioInference',
      duration: requestedDurationSeconds,
      outputFormat: 'MP3',
      numberResults: 1,
      includeCost: true,
      steps: 25,
      outputType: ['URL'],
      model: workflow.soundModel,
      positivePrompt,
      taskUUID,
    },
  ];

  const payload = await postRunware(requestBody);
  const result = parseRunwareResultItems(payload)[0] || {};
  const immediateUrl = extractRemoteUrl(result, 'audio');
  if (immediateUrl) {
    return {
      remoteUrl: immediateUrl,
      request: requestBody,
      response: payload,
      model: workflow.soundModel,
      positivePrompt,
      requestedDurationSeconds,
    };
  }

  const responseTaskUuid = extractTaskUuid(result) || taskUUID;
  const polled = await pollRunwareTask(responseTaskUuid, 'audio');
  return {
    remoteUrl: polled.remoteUrl,
    request: requestBody,
    response: polled.response,
    model: workflow.soundModel,
    positivePrompt,
    requestedDurationSeconds,
  };
}

async function generateVideo({ imageBytes, imageMimeType, prompt, durationSeconds, workflow }) {
  const taskUUID = crypto.randomUUID();
  const dataUri = `data:${imageMimeType || 'image/png'};base64,${imageBytes.toString('base64')}`;
  const safePrompt = String(prompt || '').trim() || buildDefaultVideoPrompt();
  const requestBody = [
    {
      taskType: 'videoInference',
      taskUUID,
      fps: workflow.fps,
      model: workflow.videoModel,
      outputFormat: 'mp4',
      height: workflow.height,
      width: workflow.width,
      numberResults: 1,
      includeCost: true,
      outputQuality: workflow.outputQuality,
      providerSettings: {
        bytedance: {
          cameraFixed: workflow.cameraFixed,
        },
      },
      frameImages: [
        {
          inputImage: dataUri,
        },
      ],
      positivePrompt: safePrompt,
      duration: Number(durationSeconds.toFixed(2)),
    },
  ];

  const payload = await postRunware(requestBody);
  const result = parseRunwareResultItems(payload)[0] || {};
  const immediateUrl = extractRemoteUrl(result, 'video');
  if (immediateUrl) {
    return {
      remoteUrl: immediateUrl,
      request: requestBody,
      response: payload,
      model: workflow.videoModel,
      prompt: safePrompt,
    };
  }

  const responseTaskUuid = extractTaskUuid(result) || taskUUID;
  const polled = await pollRunwareTask(responseTaskUuid, 'video');
  return {
    remoteUrl: polled.remoteUrl,
    request: requestBody,
    response: polled.response,
    model: workflow.videoModel,
    prompt: safePrompt,
  };
}

function buildOrchestrationSceneContext(project) {
  const scenes = Array.isArray(project?.scenes) ? project.scenes : [];
  let cursorSeconds = 0;

  return scenes.map((scene) => {
    const startSeconds = Number(cursorSeconds.toFixed(2));
    const durationSeconds = Number(scene.estimatedDurationSeconds || 0);
    cursorSeconds += durationSeconds;
    const endSeconds = Number(cursorSeconds.toFixed(2));
    return {
      id: scene.id,
      blockNumber: Number(scene.orderIndex || 0) + 1,
      timeRange: `${startSeconds}-${endSeconds}s`,
      narrationText: scene.narrationText,
      hasPreview: Boolean(scene.selectedImageGenerationId),
      hasVoice: Boolean(scene.selectedAudioGenerationId),
      hasSound: Boolean(scene.selectedSoundGenerationId),
      hasVideo: Boolean(scene.selectedVideoGenerationId),
    };
  });
}

function buildOrchestrationMemoryContext(project) {
  return (Array.isArray(project?.memories) ? project.memories : [])
    .slice(0, 24)
    .map((entry) => ({
      memoryKey: entry.memoryKey,
      kind: entry.kind,
      summary: entry.summary,
      valueText: entry.valueText,
    }));
}

function extractGroundingSummary(payload) {
  const metadata = payload?.candidates?.[0]?.groundingMetadata || {};
  const webSearchQueries = Array.isArray(metadata.webSearchQueries)
    ? metadata.webSearchQueries
    : [];
  const groundingChunks = Array.isArray(metadata.groundingChunks)
    ? metadata.groundingChunks
    : [];

  const sources = groundingChunks
    .map((item) => ({
      title: item?.web?.title || '',
      uri: item?.web?.uri || '',
    }))
    .filter((item) => item.title || item.uri);

  return {
    webSearchQueries,
    sources,
  };
}

async function researchWithGoogleSearch({
  query,
  workflow,
  recentChatHistory = [],
}) {
  const model = String(workflow?.plannerModel || GEMINI_FLASH_TEXT_MODEL || '').trim();
  if (!model) {
    throw new Error('Research failed: no Gemini text model configured.');
  }

  const prompt = `
You are a research worker for a media orchestration system.

You must search the web when needed and return a clean research summary that the orchestrator can store in project memory.

Recent chat history:
${JSON.stringify(recentChatHistory.slice(-10), null, 2)}

Research request:
${String(query || '').trim()}

Rules:
- Return factual research notes only.
- Keep the summary usable for later orchestration.
- If the topic is broad, focus only on what is needed to support the user request.
- Do not write cinematic prompts.
- Do not write a scenario.
- Return JSON only in this exact shape:
{
  "summary": "short or detailed research summary",
  "keyFacts": ["fact 1", "fact 2"]
}
  `.trim();

  log.info('Research worker prompt prepared', {
    model,
    queryPreview: truncate(String(query || '')),
    promptPreview: truncate(prompt),
  });

  const payload = await postGemini({
    model,
    parts: [{ text: prompt }],
    tools: [{ google_search: {} }],
    generationConfig: {
      temperature: 0.2,
    },
  });

  if (payload?.promptFeedback?.blockReason) {
    throw new Error(
      `Research blocked by Gemini safety filter: ${payload.promptFeedback.blockReason}`,
    );
  }

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(
      `Research worker returned invalid JSON. extractedText=${truncate(rawText || '<empty>')} rawResponse=${truncate(payload?._rawResponseText || '<empty>')}`,
    );
  }

  return {
    summary: String(parsed.summary || '').trim(),
    keyFacts: Array.isArray(parsed.keyFacts)
      ? parsed.keyFacts.map((item) => String(item || '').trim()).filter(Boolean)
      : [],
    grounding: extractGroundingSummary(payload),
    raw: payload,
  };
}

async function planOrchestrationActions({
  project,
  workflow,
  instruction,
  recentChatHistory = [],
}) {
  const model = String(workflow?.plannerModel || GEMINI_FLASH_TEXT_MODEL || '').trim();
  if (!model) {
    throw new Error('Orchestration planning failed: no planner model configured.');
  }

  const schema = {
    type: 'OBJECT',
    required: ['goal', 'reply', 'reasoningSummary', 'actions'],
    properties: {
      goal: { type: 'STRING' },
      reply: { type: 'STRING' },
      reasoningSummary: { type: 'STRING' },
      requestedBlockCount: { type: 'NUMBER' },
      actions: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          required: ['workerKey', 'actionType', 'label', 'targetSceneIds'],
          properties: {
            workerKey: { type: 'STRING' },
            actionType: { type: 'STRING' },
            label: { type: 'STRING' },
            targetSceneIds: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
            payload: {
              type: 'OBJECT',
              properties: {
                requestedBlockCount: { type: 'NUMBER' },
                voice: { type: 'STRING' },
                language: { type: 'STRING' },
                instruction: { type: 'STRING' },
                text: { type: 'STRING' },
              },
            },
          },
        },
      },
    },
  };

  const prompt = `
You are an AI orchestrator for a block-based media generation project.

You are the manager between the user and isolated workers.
You decide what to do next, but you do not perform low-level execution yourself.
You are not a passive chat assistant and not a script-only chatbot.
Your job is to understand the user's real intent, keep project memory, and turn that intent into the smallest useful sequence of worker actions.
You must stay aware of your current capabilities and limitations.
If a worker can do something, delegate it.
If timing, provider, or media plumbing details belong inside a worker, do not think about them yourself.

Workflow instructions:
${String(workflow?.projectNotes || '').trim() || 'None'}

Workflow autonomy:
${String(workflow?.autonomyMode || '').trim() || 'can_ask_questions'}

Project:
${JSON.stringify(
    {
      id: project?.id || '',
      title: project?.title || '',
      brief: project?.scriptText || '',
      status: project?.status || '',
      sceneCount: Array.isArray(project?.scenes) ? project.scenes.length : 0,
    },
    null,
    2,
  )}

Scenario blocks:
${JSON.stringify(buildOrchestrationSceneContext(project), null, 2)}

Recent chat history:
${JSON.stringify(recentChatHistory.slice(-12), null, 2)}

Project memory:
${JSON.stringify(buildOrchestrationMemoryContext(project), null, 2)}

Latest user message:
${String(instruction || '').trim()}

Available workers and actions:
- research_worker -> research
- scenario_worker -> generate_scenario, rewrite_blocks
- media_block_worker -> generate_block_media
- preview_worker -> generate_previews
- voice_worker -> generate_voice
- sound_worker -> generate_sound
- video_worker -> generate_video
- assemble_worker -> assemble

Rules:
- The user request is the primary source of truth. Treat it as at least 90% of the truth when deciding what to do next.
- Follow the latest user request strictly unless it is impossible or directly unsafe.
- Return the full action array needed to fulfill the user's request end-to-end with the current workers.
- Plan the whole useful chain up front instead of stopping after one intermediate step.
- Keep the plan compact and practical, but complete.
- The latest user message overrides earlier assumptions and earlier implicit plans.
- If the latest user message asks for scenario/script/block changes, review, approval, or says media should happen later, do not schedule preview, voice, sound, video, block-media, or assembly actions.
- If the user wants the scenario first and media later, stop after research plus scenario work and wait for explicit approval before any media generation.
- If the user corrects the scenario after previously asking for media, treat that as a scenario-only turn unless the latest message explicitly asks to generate media now.
- If the user explicitly asks for a specific block count, return that number in requestedBlockCount and carry it in the scenario action payload.
- If there is no scenario yet and the user asks for a topic, episode, chronology, historical short, documentary short, or any media result, the action array must still include scenario generation in the same response unless the user explicitly asked for research only.
- If research is needed before writing the scenario, include both actions in order: first "research", then "generate_scenario".
- If the user asked for previews, voice, sound, video, or final assembly, include all prerequisite actions needed to actually reach that result in one array.
- For autonomous or "do everything" requests, prefer generate_block_media for the selected blocks so one block task can run preview -> voice -> video -> sound under the hood.
- If the user asks to keep, save, preserve, or not touch existing previews, images, or videos, do not schedule generate_previews, generate_video, or generate_block_media unless the user explicitly asks to regenerate those media too.
- If the user asks to change only narration text, narrator voice, or spoken language while preserving current previews or videos, the plan must be limited to rewrite_blocks and/or generate_voice only.
- If the user asks to change the spoken language of existing blocks, first update the block narration with rewrite_blocks when needed, then schedule generate_voice for those same blocks.
- A spoken-language change alone must not imply preview regeneration or video regeneration.
- If the user asks to change only some blocks and does not change the total block count, use rewrite_blocks and choose only the affected scene ids.
- If the user changes the total block count, use generate_scenario for a full scenario replacement, not rewrite_blocks.
- If the user says the style, prompts, scenario interpretation, or generated results are wrong, do not mindlessly repeat the same generation step. First fix the source of truth by planning rewrite_blocks or generate_scenario when needed.
- If the user reports a systematic visual mistake across requested blocks, prefer rewriting the affected block prompts before scheduling more preview generation.
- If the user refers to timings, map them to the correct scene ids using the provided time ranges.
- If the user asks for preview generation, use generate_previews for the chosen scene ids.
- If the user asks for voice generation, use generate_voice for the chosen scene ids.
- For every generate_voice action, if the user asks to change narrator gender, narrator confidence, specific voice, or spoken language, you must include those choices explicitly inside action.payload.
- For generate_voice payload.voice, use only one of: leo, una, rex, ara.
- For generate_voice payload.language, use a two-letter language code such as en or ru.
- Do not rely on labels to carry execution parameters. Put executable voice and language choices in payload JSON.
- Never use generate_block_media as a shortcut when the user explicitly wants to preserve current previews or videos.
- If the user asks for sound generation, use generate_sound for the chosen scene ids.
- If the user asks for video generation, use generate_video for the chosen scene ids.
- Use generate_block_media when the user wants one or more blocks to be fully generated end-to-end under the hood.
- Video requires previews. If a requested block has no preview yet, first add generate_previews for that block before generate_video.
- Voice and sound are optional for video generation.
- Never schedule assemble when the project has no selected scene media yet.
- Assembly is forbidden immediately after scenario-only work. A valid assemble step requires at least one scene with selected audio or selected video media already produced or scheduled by earlier media actions in the same plan.
- If the plan only creates or rewrites scenario blocks, do not include assemble.
- If the user wants a final video, first plan the media-generation steps needed to produce selected scene media, and only then place assemble as the last step.
- If the user asked for a complete autonomous result, do not stop at research, memory writing, or planning-only actions.
- Use short checklist-friendly labels.
- Use scene ids exactly as provided in the scenario blocks.
- Do not invent scene ids.
- If an action does not need block targeting, return an empty targetSceneIds array.
- reply must briefly tell the user what you are doing and why.
- reasoningSummary must stay short.
- Return JSON only.
  `.trim();

  log.info('Orchestrator planner prompt prepared', {
    model,
    projectId: project?.id || null,
    instructionPreview: truncate(String(instruction || '')),
    promptPreview: truncate(prompt),
  });

  const payload = await postGemini({
    model,
    parts: [{ text: prompt }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: Number(workflow?.plannerTemperature ?? 0.1),
    },
  });

  if (payload?.promptFeedback?.blockReason) {
    throw new Error(
      `Orchestration planning blocked by Gemini safety filter: ${payload.promptFeedback.blockReason}`,
    );
  }

  const rawText = extractText(payload);
  const parsed = safeJsonParse(stripMarkdownFences(rawText), null);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.actions)) {
    throw new Error(
      `Orchestration planner returned invalid JSON. extractedText=${truncate(rawText || '<empty>')} rawResponse=${truncate(payload?._rawResponseText || '<empty>')}`,
    );
  }

  return {
    goal: String(parsed.goal || '').trim(),
    reply: String(parsed.reply || '').trim(),
    reasoningSummary: String(parsed.reasoningSummary || '').trim(),
    requestedBlockCount:
      Number(parsed.requestedBlockCount || 0) > 0
        ? Number(parsed.requestedBlockCount)
        : 0,
    actions: parsed.actions.map((action) => ({
      workerKey: String(action?.workerKey || '').trim(),
      actionType: String(action?.actionType || '').trim(),
      label: String(action?.label || '').trim(),
      targetSceneIds: Array.isArray(action?.targetSceneIds)
        ? action.targetSceneIds.map((item) => String(item || '').trim()).filter(Boolean)
        : [],
      payload:
        action?.payload && typeof action.payload === 'object'
          ? action.payload
          : {},
    })),
    raw: {
      model,
      payload,
    },
  };
}

module.exports = {
  generateAudio,
  generateNativeThumbnailBlueprint,
  generateNativeVideoMetadata,
  generatePreviewImage,
  generateSound,
  generateVideo,
  planOrchestrationActions,
  planScenes,
  researchWithGoogleSearch,
  rewriteSceneStep,
  rewriteThumbnailImagePrompt,
  translateThumbnailTextForDub,
  translateScenesForDub,
  translateVideoMetadataForDub,
};
