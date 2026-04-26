const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function nowIso() {
  return new Date().toISOString();
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function estimateSpeechSeconds(text) {
  const normalized = String(text || '').trim();
  if (!normalized) return 0;
  const words = normalized.split(/\s+/).filter(Boolean).length;
  const punctuationPauses = (normalized.match(/[,.!?;:]/g) || []).length * 0.12;
  const base = words / 2.7 + punctuationPauses;
  return Number(Math.max(1.2, Math.min(8, base)).toFixed(2));
}

function parseRequestedDurationSeconds(input) {
  const text = String(input || '').trim().toLowerCase();
  if (!text) return 0;

  const secondMatch =
    text.match(/(\d+(?:[.,]\d+)?)\s*(?:seconds?|secs?|sec|s\b|секунд(?:ы|а)?|сек|сек\.)/) ||
    text.match(/(\d+(?:[.,]\d+)?)\s*-\s*second/);
  if (secondMatch?.[1]) {
    return Number(String(secondMatch[1]).replace(',', '.')) || 0;
  }

  const minuteMatch =
    text.match(/(\d+(?:[.,]\d+)?)\s*(?:minutes?|mins?|min|минут(?:ы|а)?|мин|мин\.)/) ||
    text.match(/(\d+(?:[.,]\d+)?)\s*-\s*minute/);
  if (minuteMatch?.[1]) {
    return Number((Number(String(minuteMatch[1]).replace(',', '.')) * 60).toFixed(2)) || 0;
  }

  return 0;
}

function deriveRequestedSceneCount({
  targetDurationSeconds,
  minSceneSeconds,
  maxSceneSeconds,
}) {
  const target = Number(targetDurationSeconds || 0);
  const min = Math.max(0.5, Number(minSceneSeconds || 0) || 2);
  const max = Math.max(min, Number(maxSceneSeconds || 0) || 4);
  if (!(target > 0)) {
    return 0;
  }

  const preferredSceneSeconds = Math.min(Math.max(2.5, min), max);
  const estimatedCount = Math.round(target / preferredSceneSeconds);
  const minimumCount = Math.max(1, Math.ceil(target / max));
  const maximumCount = Math.max(minimumCount, Math.floor(target / min));
  return Math.max(minimumCount, Math.min(maximumCount, Math.max(1, estimatedCount)));
}

function rebalanceDurationsToTarget(durations, { targetDurationSeconds, minSeconds, maxSeconds }) {
  const values = (Array.isArray(durations) ? durations : []).map((item) =>
    Number.isFinite(Number(item)) ? Number(item) : 0,
  );
  const target = Number(targetDurationSeconds || 0);
  const min = Math.max(0.5, Number(minSeconds || 0) || 2);
  const max = Math.max(min, Number(maxSeconds || 0) || 4);
  if (!values.length || !(target > 0)) {
    return values.map((value) => Number(Math.max(min, Math.min(max, value || min)).toFixed(2)));
  }

  let next = values.map((value) => Math.max(min, Math.min(max, value || min)));
  const initialTotal = next.reduce((sum, value) => sum + value, 0);
  const scale = initialTotal > 0 ? target / initialTotal : 1;
  next = next.map((value) => Math.max(min, Math.min(max, value * scale)));

  for (let iteration = 0; iteration < 200; iteration += 1) {
    const total = next.reduce((sum, value) => sum + value, 0);
    const delta = Number((target - total).toFixed(4));
    if (Math.abs(delta) <= 0.02) {
      break;
    }

    const adjustableIndexes = next
      .map((value, index) => ({ value, index }))
      .filter(({ value }) => (delta > 0 ? value < max - 0.001 : value > min + 0.001))
      .map(({ index }) => index);
    if (!adjustableIndexes.length) {
      break;
    }

    const step = Math.min(0.1, Math.abs(delta) / adjustableIndexes.length);
    for (const index of adjustableIndexes) {
      next[index] = Math.max(
        min,
        Math.min(max, next[index] + (delta > 0 ? step : -step)),
      );
    }
  }

  next = next.map((value) => Number(value.toFixed(2)));
  const roundedTotal = next.reduce((sum, value) => sum + value, 0);
  const roundedDelta = Number((target - roundedTotal).toFixed(2));
  if (Math.abs(roundedDelta) > 0.01) {
    for (let index = 0; index < next.length; index += 1) {
      const candidate = Number((next[index] + roundedDelta).toFixed(2));
      if (candidate >= min && candidate <= max) {
        next[index] = candidate;
        break;
      }
    }
  }

  return next;
}

function containsAny(text, needles) {
  return needles.some((needle) => text.includes(needle));
}

function classifyPlanningInput(input) {
  const text = String(input || '').trim();
  const lowered = text.toLowerCase();
  const words = text ? text.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const lineCount = text ? text.split(/\n+/).filter((line) => line.trim()).length : 0;
  const sentenceCount = text
    ? text
        .split(/(?<=[.!?।։。！？])\s+|\n+/)
        .map((item) => item.trim())
        .filter(Boolean).length
    : 0;
  const englishCreativeSignal = containsAny(lowered, [
    'creative',
    'cinematic',
    'storyboard',
    'viral',
    'hook',
    'ad concept',
    'brand film',
    'trailer',
    'invent',
    'imagine',
    'fictional',
    'stylized',
    'absurd',
    'absurdist',
    'comedy',
    'comic',
    'funny',
    'joke',
    'gag',
    'parody',
    'satire',
    'story',
    'tale',
    'sarcastic',
    'popular science',
    'science explainer',
    'science-pop',
  ]);
  const localizedCreativeSignal = containsAny(lowered, [
    'креатив',
    'придумай',
    'сценар',
    'сториборд',
    'реклам',
    'вирусн',
    'хук',
    'трейлер',
    'синематик',
    'абсурд',
    'комед',
    'смешн',
    'шутк',
    'парод',
    'сатир',
    'рассказ',
    'истори',
    'сюжет',
    'выдумай',
    'сочини',
    'саркаст',
    'иронич',
    'научпоп',
    'научно-поп',
  ]);
  const creativeSignal =
    englishCreativeSignal || localizedCreativeSignal;
  const structureSignal =
    /[:;\-\n]/.test(text) ||
    /\b(scene|step|shot|intro|outro|point|rule)\b/i.test(text) ||
    /\b(сцена|шаг|пункт|правило|интро|аутро)\b/i.test(text);
  const detailed =
    text.length >= 420 ||
    wordCount >= 90 ||
    sentenceCount >= 4 ||
    (lineCount >= 3 && wordCount >= 30) ||
    (structureSignal && wordCount >= 45);
  const briefTopic = !detailed && wordCount > 0 && wordCount <= 24;
  const mode = detailed
    ? 'detailed_script'
    : creativeSignal
    ? 'creative_brief'
    : briefTopic
    ? 'research_topic'
    : 'research_topic';

  return {
    mode,
    wordCount,
    lineCount,
    sentenceCount,
    creativeSignal,
    detailed,
    briefTopic,
  };
}

function buildDerivedImagePrompt(narrationText, workflow) {
  return [
    String(workflow.previewStylePrompt || '').trim(),
    '',
    'Follow the workflow visual instructions exactly.',
    'If the workflow does not define a visual style, follow the latest user request and the scenario context literally.',
    'Start with the single most important visual detail first.',
    'Order every later visual detail by decreasing importance.',
    'Render one clear still frame that visually represents the narration.',
    'Do not render any words, captions, symbols, UI, interface elements, or signage.',
    `Narration context: ${String(narrationText || '').trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildDefaultSoundPrompt() {
  return [
    'Simple sound effect that matches the main action.',
    'Keep it short, clean, and easy to read.',
    'No voice, no speech, and no singing.',
  ].join(' ');
}

function buildDefaultVideoPrompt() {
  return [
    'Animate the approved still image with one small, simple motion only.',
    'No new elements and no scene changes.',
  ].join(' ');
}

function normalizeLibraryItemKind(kind) {
  const normalized = String(kind || '').trim().toLowerCase();
  if (
    normalized === 'asset' ||
    normalized === 'character' ||
    normalized === 'location'
  ) {
    return normalized;
  }
  return '';
}

function normalizeStringIdList(value) {
  const seen = new Set();
  const items = Array.isArray(value) ? value : [];
  const normalized = [];

  for (const item of items) {
    const id = String(item || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }

  return normalized;
}

function normalizeTtsLanguageCode(input, fallback = 'en') {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw || raw === 'auto' || raw === 'default') {
    return fallback;
  }
  const normalized = raw.replace(/[^a-z]/g, '');
  if (normalized.length >= 2) {
    return normalized.slice(0, 2);
  }
  return fallback;
}

function parseAspectRatioPreset(aspectRatio, presets) {
  return presets.find((item) => item.id === aspectRatio) || presets[0];
}

function normalizeWorkflowSettings(settings, defaults, presets) {
  const next = { ...defaults, ...(settings || {}) };
  const legacyClayPreviewStyle =
    'High-end clay animation still, expressive face, handcrafted texture, cinematic key light, clean composition. Start the prompt with the single most important visual detail, then place every lower-priority detail later in descending order. Keep the scene brutally simple, accurate, and easy to draw. Emphasize only one key visual detail in the frame whenever possible. Generate one simple, primitive, fully readable scene with a clear main subject, a clear main action, and the key story information in one frame. Absolutely no text, captions, symbols, labels, signage, logos, app UI, device UI, overlays, or interface elements.';
  const legacyPreviewNegativePrompt =
    'No text, no letters, no words, no captions, no subtitles, no signage, no logos, no watermark, no app UI, no device UI, no buttons, no chat bubbles, no menus, no interface elements, no extra limbs, no distorted face, no unreadable background clutter.';
  const legacyAnimationDetailsPrompt = 'One tiny motion only. Keep it simple.';
  const legacyVideoPromptPrefix = 'Animate the approved still image only.';
  const legacyVideoPromptSuffix = 'Use one small motion. No new elements. No scene changes.';
  const legacyPlannerSystemPrompt =
    'Split the script into semantically coherent narration steps short enough for cheap human review and fast asset generation. Keep visual execution brutally simple, accurate, and low-risk for image generation.';

  next.autonomyMode =
    String(next.autonomyMode || defaults.autonomyMode || '').trim() ||
    'Can ask clarifying questions before expensive generation.';
  if (!next.plannerModel) {
    next.plannerModel = defaults.plannerModel;
  }
  if (!next.audioModel) {
    next.audioModel = defaults.audioModel;
  }
  const preset = parseAspectRatioPreset(next.aspectRatio, presets);
  next.aspectRatio = preset.id;
  next.width = Number(preset.width || defaults.width);
  next.height = Number(preset.height || defaults.height);
  next.fps = Number(next.fps || defaults.fps);
  next.outputQuality = Number(next.outputQuality || defaults.outputQuality);
  next.sceneSecondsMin = Number(next.sceneSecondsMin || defaults.sceneSecondsMin);
  next.sceneSecondsMax = Number(next.sceneSecondsMax || defaults.sceneSecondsMax);
  next.plannerTemperature = Number(
    next.plannerTemperature ?? defaults.plannerTemperature,
  );
  next.speechSpeed = Number(next.speechSpeed || defaults.speechSpeed);
  next.speechVolume = Number(next.speechVolume || defaults.speechVolume);
  next.speechPitch = Number(next.speechPitch || defaults.speechPitch);
  next.speechEmotion = String(next.speechEmotion || '').trim().toLowerCase();
  next.backgroundSoundVolume = Number(
    next.backgroundSoundVolume ?? defaults.backgroundSoundVolume,
  );
  next.audioBitrate = Number(next.audioBitrate || defaults.audioBitrate);
  next.audioSampleRate = Number(next.audioSampleRate || defaults.audioSampleRate);
  next.audioChannels = Number(next.audioChannels || defaults.audioChannels);
  next.cameraFixed = Boolean(next.cameraFixed);
  next.scriptStyle = String(next.scriptStyle || '').trim();
  next.plannerSystemPrompt = String(next.plannerSystemPrompt || '').trim();
  next.plannerPromptAddon = String(next.plannerPromptAddon || '').trim();
  next.previewStylePrompt = String(next.previewStylePrompt || '').trim();
  next.previewNegativePrompt = String(next.previewNegativePrompt || '').trim();
  next.animationDetailsPrompt = String(next.animationDetailsPrompt || '').trim();
  next.videoPromptPrefix = String(next.videoPromptPrefix || '').trim();
  next.videoPromptSuffix = String(next.videoPromptSuffix || '').trim();
  next.projectNotes = String(next.projectNotes || '').trim();

  if (next.previewStylePrompt === legacyClayPreviewStyle) {
    next.previewStylePrompt = '';
  }
  if (next.previewNegativePrompt === legacyPreviewNegativePrompt) {
    next.previewNegativePrompt = '';
  }
  if (next.animationDetailsPrompt === legacyAnimationDetailsPrompt) {
    next.animationDetailsPrompt = '';
  }
  if (next.videoPromptPrefix === legacyVideoPromptPrefix) {
    next.videoPromptPrefix = '';
  }
  if (next.videoPromptSuffix === legacyVideoPromptSuffix) {
    next.videoPromptSuffix = '';
  }
  if (next.plannerSystemPrompt === legacyPlannerSystemPrompt) {
    next.plannerSystemPrompt = '';
  }

  if (typeof next.turbo === 'string') {
    const normalizedTurbo = next.turbo.trim().toLowerCase();
    next.turbo =
      normalizedTurbo === 'true' ||
      normalizedTurbo === '1' ||
      normalizedTurbo === 'yes' ||
      normalizedTurbo === 'on';
  } else if (typeof next.turbo !== 'boolean') {
    next.turbo = Boolean(defaults.turbo);
  }
  if (typeof next.strictUserPrompt === 'string') {
    const normalizedStrictUserPrompt = next.strictUserPrompt.trim().toLowerCase();
    next.strictUserPrompt =
      normalizedStrictUserPrompt === 'true' ||
      normalizedStrictUserPrompt === '1' ||
      normalizedStrictUserPrompt === 'yes' ||
      normalizedStrictUserPrompt === 'on';
  } else if (typeof next.strictUserPrompt !== 'boolean') {
    next.strictUserPrompt = Boolean(defaults.strictUserPrompt);
  }
  next.soundModel = String(next.soundModel || defaults.soundModel).trim() || defaults.soundModel;
  const allowedScriptStyles = new Set([
    '',
    'curiosity_gap',
    'open_loop',
    'pas',
    'aida',
    'majority_mistake',
    'contrarian_take',
  ]);
  if (!allowedScriptStyles.has(next.scriptStyle)) {
    next.scriptStyle = '';
  }
  const allowedSpeechEmotions = new Set([
    '',
    'happy',
    'sad',
    'angry',
    'fearful',
    'disgusted',
    'surprised',
    'calm',
    'fluent',
    'whisper',
  ]);
  if (!allowedSpeechEmotions.has(next.speechEmotion)) {
    next.speechEmotion = '';
  }
  if (!Number.isFinite(next.plannerTemperature)) {
    next.plannerTemperature = defaults.plannerTemperature;
  }
  next.plannerTemperature = Math.max(0, Math.min(1, next.plannerTemperature));
  const allowedTtsVoices = new Set(['leo', 'una', 'rex', 'ara']);
  if (next.audioModel !== 'xai:tts@0') {
    next.audioModel = defaults.audioModel;
  }
  next.voice = String(next.voice || '').trim().toLowerCase() || defaults.voice;
  if (!allowedTtsVoices.has(next.voice)) {
    next.voice = defaults.voice;
  }
  next.language = normalizeTtsLanguageCode(next.language, defaults.language);
  next.languageBoost = normalizeTtsLanguageCode(
    next.languageBoost || next.language,
    defaults.languageBoost,
  );
  const allowedBitrates = new Set([64, 96, 128, 192]);
  if (!allowedBitrates.has(next.audioBitrate)) {
    next.audioBitrate = defaults.audioBitrate;
  }
  if (next.audioSampleRate !== 24000) {
    next.audioSampleRate = defaults.audioSampleRate;
  }
  if (!(next.audioChannels > 0)) {
    next.audioChannels = defaults.audioChannels;
  }
  next.speechVolume = Math.max(0, Math.min(2, next.speechVolume));
  next.backgroundSoundVolume = Math.max(0, Math.min(1, next.backgroundSoundVolume));
  next.libraryCharacterIds = normalizeStringIdList(next.libraryCharacterIds);
  next.libraryLocationIds = normalizeStringIdList(next.libraryLocationIds);
  return next;
}

function safeJsonParse(raw, fallback = null) {
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function stripMarkdownFences(input) {
  let text = String(input || '').trim();
  if (text.startsWith('```')) {
    text = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  }
  return text;
}

module.exports = {
  ensureDir,
  buildDerivedImagePrompt,
  buildDefaultSoundPrompt,
  buildDefaultVideoPrompt,
  estimateSpeechSeconds,
  classifyPlanningInput,
  deriveRequestedSceneCount,
  normalizeLibraryItemKind,
  normalizeStringIdList,
  normalizeTtsLanguageCode,
  normalizeWorkflowSettings,
  nowIso,
  parseRequestedDurationSeconds,
  rebalanceDurationsToTarget,
  randomId,
  safeJsonParse,
  stripMarkdownFences,
  writeJson,
};
