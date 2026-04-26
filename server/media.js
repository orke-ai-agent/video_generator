const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { STORAGE_DIR } = require('./config');
const { createLogger } = require('./logger');
const { ensureDir, randomId } = require('./utils');

const log = createLogger('media');

function extFromMime(mimeType) {
  switch (mimeType) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'video/mp4':
      return 'mp4';
    default:
      return 'bin';
  }
}

function projectAssetDir(projectId, kind) {
  const dir = path.join(STORAGE_DIR, 'projects', projectId, kind);
  ensureDir(dir);
  return dir;
}

function libraryAssetDir(kind) {
  const dir = path.join(STORAGE_DIR, 'library', kind);
  ensureDir(dir);
  return dir;
}

function relativeAssetPath(absolutePath) {
  return path.relative(STORAGE_DIR, absolutePath).split(path.sep).join('/');
}

function absoluteAssetPath(relativePath) {
  return path.join(STORAGE_DIR, relativePath);
}

function saveBytesToProjectAsset({ projectId, kind, bytes, mimeType, extension }) {
  const ext = extension || extFromMime(mimeType);
  const fileName = `${Date.now()}_${randomId(kind)}.${ext}`;
  const absolutePath = path.join(projectAssetDir(projectId, kind), fileName);
  fs.writeFileSync(absolutePath, bytes);
  return {
    absolutePath,
    relativePath: relativeAssetPath(absolutePath),
  };
}

function saveBytesToLibraryAsset({ kind, bytes, mimeType, extension }) {
  const ext = extension || extFromMime(mimeType);
  const fileName = `${Date.now()}_${randomId(kind)}.${ext}`;
  const absolutePath = path.join(libraryAssetDir(kind), fileName);
  fs.writeFileSync(absolutePath, bytes);
  return {
    absolutePath,
    relativePath: relativeAssetPath(absolutePath),
  };
}

async function downloadFile(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

async function downloadToProjectAsset({ projectId, kind, url, mimeType, extension }) {
  const bytes = await downloadFile(url);
  return saveBytesToProjectAsset({
    projectId,
    kind,
    bytes,
    mimeType,
    extension,
  });
}

function runProcess(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(`${command} ${args.join(' ')} failed with code ${code}: ${stderr}`));
    });
  });
}

async function probeDurationSeconds(filePath) {
  const { stdout } = await runProcess('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  return Number(Number(stdout.trim() || '0').toFixed(2));
}

function writeConcatList(filePaths, outputPath) {
  const content = filePaths.map((item) => `file '${item.replace(/'/g, "'\\''")}'`).join('\n');
  fs.writeFileSync(outputPath, content);
}

async function createSilentAudio({ outputPath, durationSeconds }) {
  await runProcess('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=44100:cl=stereo',
    '-t',
    String(durationSeconds),
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '192k',
    outputPath,
  ]);
}

async function createAudioSegment({
  inputPath,
  outputPath,
  durationSeconds,
  volume = 1,
}) {
  const args = ['-y', '-i', inputPath];
  if (durationSeconds > 0) {
    args.push('-t', String(durationSeconds));
  }
  args.push(
    '-af',
    `volume=${volume}`,
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '192k',
    outputPath,
  );
  await runProcess('ffmpeg', args);
}

async function mixAudioTracks({
  voicePath,
  soundPath,
  outputPath,
  durationSeconds,
  speechVolume,
  backgroundSoundVolume,
}) {
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    voicePath,
    '-i',
    soundPath,
    '-filter_complex',
    `[0:a]volume=${speechVolume}[voice];[1:a]volume=${backgroundSoundVolume}[sound];[voice][sound]amix=inputs=2:duration=longest:dropout_transition=0,atrim=0:${durationSeconds},aresample=44100[aout]`,
    '-map',
    '[aout]',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '192k',
    outputPath,
  ]);
}

async function trimAudioFile({ inputPath, outputPath, durationSeconds }) {
  await createAudioSegment({
    inputPath,
    outputPath,
    durationSeconds,
    volume: 1,
  });
}

function buildAtempoChain(ratio) {
  const safeRatio = Number(ratio || 1);
  if (!Number.isFinite(safeRatio) || safeRatio <= 0) {
    return 'atempo=1';
  }
  const values = [];
  let remaining = safeRatio;
  while (remaining > 2) {
    values.push(2);
    remaining /= 2;
  }
  while (remaining < 0.5) {
    values.push(0.5);
    remaining /= 0.5;
  }
  values.push(Number(remaining.toFixed(5)));
  return values.map((value) => `atempo=${value}`).join(',');
}

async function conformAudioToDuration({
  inputPath,
  outputPath,
  targetDurationSeconds,
  volume = 1,
}) {
  const sourceDurationSeconds = await probeDurationSeconds(inputPath);
  if (!(sourceDurationSeconds > 0)) {
    throw new Error(`Could not probe audio duration for ${inputPath}`);
  }
  const ratio = Number((sourceDurationSeconds / targetDurationSeconds).toFixed(5));
  const filter = [
    `volume=${volume}`,
    buildAtempoChain(ratio),
    'aresample=44100',
    `apad=pad_dur=${targetDurationSeconds}`,
    `atrim=0:${targetDurationSeconds}`,
  ].join(',');
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    inputPath,
    '-af',
    filter,
    '-ar',
    '44100',
    '-ac',
    '2',
    '-b:a',
    '192k',
    outputPath,
  ]);
  return {
    sourceDurationSeconds,
    targetDurationSeconds,
    speedRatio: ratio,
  };
}

async function conformVideoToDuration({
  inputPath,
  outputPath,
  targetDurationSeconds,
}) {
  const sourceDurationSeconds = await probeDurationSeconds(inputPath);
  if (!(sourceDurationSeconds > 0)) {
    throw new Error(`Could not probe video duration for ${inputPath}`);
  }
  if (!(targetDurationSeconds > 0)) {
    throw new Error(`Invalid target video duration: ${targetDurationSeconds}`);
  }
  const ptsFactor = Number((targetDurationSeconds / sourceDurationSeconds).toFixed(5));
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    inputPath,
    '-an',
    '-filter:v',
    `setpts=${ptsFactor}*PTS`,
    '-r',
    '24',
    '-t',
    String(targetDurationSeconds),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    outputPath,
  ]);
  return {
    sourceDurationSeconds,
    targetDurationSeconds,
    speedRatio: Number((sourceDurationSeconds / targetDurationSeconds).toFixed(5)),
  };
}

function scalePadFilter(width, height) {
  return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,fps=24`;
}

async function createVideoSegmentFromVideo({
  inputPath,
  audioPath,
  outputPath,
  width,
  height,
  fps,
  durationSeconds,
}) {
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    inputPath,
    '-i',
    audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-t',
    String(durationSeconds),
    '-vf',
    scalePadFilter(width, height).replace('fps=24', `fps=${fps}`),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-shortest',
    outputPath,
  ]);
}

async function createVideoSegmentFromImage({
  imagePath,
  audioPath,
  outputPath,
  width,
  height,
  fps,
  durationSeconds,
}) {
  await runProcess('ffmpeg', [
    '-y',
    '-loop',
    '1',
    '-i',
    imagePath,
    '-i',
    audioPath,
    '-t',
    String(durationSeconds),
    '-vf',
    scalePadFilter(width, height).replace('fps=24', `fps=${fps}`),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-shortest',
    outputPath,
  ]);
}

async function createVideoSegmentFromBlack({
  audioPath,
  outputPath,
  width,
  height,
  fps,
  durationSeconds,
}) {
  await runProcess('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=black:s=${width}x${height}:r=${fps}:d=${durationSeconds}`,
    '-i',
    audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-shortest',
    outputPath,
  ]);
}

async function assembleProjectMedia({ projectId, scenes, width, height, fps }) {
  log.info('Assembly started', {
    projectId,
    sceneCount: scenes.length,
    width,
    height,
    fps,
  });
  const outputDir = projectAssetDir(projectId, 'assembled');
  const workDir = path.join(outputDir, `work_${Date.now()}`);
  ensureDir(workDir);
  const videoPaths = [];
  const audioPaths = [];
  const includedScenes = [];
  const skippedScenes = [];

  for (const scene of scenes) {
    const sceneLabel = scene.orderIndex + 1;
    const hasVideo = Boolean(scene.videoPath);
    const hasVoice = Boolean(scene.audioPath);
    const hasSound = Boolean(scene.soundPath);
    const hasAudio = hasVoice || hasSound;
    const hasImage = Boolean(scene.imagePath);
    if (!hasVideo && !hasAudio) {
      skippedScenes.push({
        sceneId: scene.sceneId,
        orderIndex: scene.orderIndex,
        reason: 'No selected voiceover, sound, or video.',
      });
      continue;
    }

    let durationSeconds = Number(scene.durationSeconds || 0);
    if (!(durationSeconds > 0) && hasAudio) {
      durationSeconds = await probeDurationSeconds(scene.audioPath || scene.soundPath);
    }
    if (!(durationSeconds > 0) && hasVideo) {
      durationSeconds = await probeDurationSeconds(scene.videoPath);
    }
    if (!(durationSeconds > 0)) {
      skippedScenes.push({
        sceneId: scene.sceneId,
        orderIndex: scene.orderIndex,
        reason: 'Could not determine duration.',
      });
      continue;
    }

    const audioSegmentPath = path.join(workDir, `audio_${sceneLabel}.mp3`);
    if (hasVoice && hasSound) {
      await mixAudioTracks({
        voicePath: scene.audioPath,
        soundPath: scene.soundPath,
        outputPath: audioSegmentPath,
        durationSeconds,
        speechVolume: scene.speechVolume,
        backgroundSoundVolume: scene.backgroundSoundVolume,
      });
    } else if (hasVoice) {
      await createAudioSegment({
        inputPath: scene.audioPath,
        outputPath: audioSegmentPath,
        durationSeconds,
        volume: scene.speechVolume,
      });
    } else if (hasSound) {
      await createAudioSegment({
        inputPath: scene.soundPath,
        outputPath: audioSegmentPath,
        durationSeconds,
        volume: scene.backgroundSoundVolume,
      });
    } else {
      await createSilentAudio({
        outputPath: audioSegmentPath,
        durationSeconds,
      });
    }

    const videoSegmentPath = path.join(workDir, `video_${sceneLabel}.mp4`);
    if (hasVideo) {
      await createVideoSegmentFromVideo({
        inputPath: scene.videoPath,
        audioPath: audioSegmentPath,
        outputPath: videoSegmentPath,
        width,
        height,
        fps,
        durationSeconds,
      });
    } else if (hasImage) {
      await createVideoSegmentFromImage({
        imagePath: scene.imagePath,
        audioPath: audioSegmentPath,
        outputPath: videoSegmentPath,
        width,
        height,
        fps,
        durationSeconds,
      });
    } else {
      await createVideoSegmentFromBlack({
        audioPath: audioSegmentPath,
        outputPath: videoSegmentPath,
        width,
        height,
        fps,
        durationSeconds,
      });
    }

    videoPaths.push(videoSegmentPath);
    audioPaths.push(audioSegmentPath);
    includedScenes.push({
      sceneId: scene.sceneId,
      orderIndex: scene.orderIndex,
      durationSeconds: Number(durationSeconds.toFixed(2)),
      mode: hasVideo
        ? hasVoice && hasSound
          ? 'video+voice+sound'
          : hasVoice
          ? 'video+voice'
          : hasSound
          ? 'video+sound'
          : 'video+silent-audio'
        : hasImage
        ? hasVoice && hasSound
          ? 'image+voice+sound'
          : hasVoice
          ? 'image+voice'
          : 'image+sound'
        : hasVoice && hasSound
        ? 'black+voice+sound'
        : hasVoice
        ? 'black+voice'
        : 'black+sound',
    });
  }

  if (!videoPaths.length || !audioPaths.length) {
    throw new Error('Nothing to assemble. Add selected audio or video to at least one scene.');
  }

  const videoListPath = path.join(workDir, 'videos.txt');
  const audioListPath = path.join(workDir, 'audios.txt');
  writeConcatList(videoPaths, videoListPath);
  writeConcatList(audioPaths, audioListPath);
  const finalVideoPath = path.join(outputDir, `final_${Date.now()}.mp4`);
  const finalAudioPath = path.join(outputDir, `final_${Date.now()}.mp3`);

  await runProcess('ffmpeg', [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    videoListPath,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    finalVideoPath,
  ]);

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
    finalAudioPath,
  ]);

  const result = {
    finalVideoPath: relativeAssetPath(finalVideoPath),
    finalAudioPath: relativeAssetPath(finalAudioPath),
    includedScenes,
    skippedScenes,
  };
  fs.rmSync(workDir, { recursive: true, force: true });
  log.info('Assembly finished', {
    projectId,
    includedSceneCount: includedScenes.length,
    skippedSceneCount: skippedScenes.length,
    finalVideoPath: result.finalVideoPath,
  });
  return result;
}

async function muxVideoWithAudio({
  videoPath,
  audioPath,
  outputPath,
}) {
  await runProcess('ffmpeg', [
    '-y',
    '-i',
    videoPath,
    '-i',
    audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-shortest',
    outputPath,
  ]);
}

module.exports = {
  absoluteAssetPath,
  assembleProjectMedia,
  conformAudioToDuration,
  conformVideoToDuration,
  downloadToProjectAsset,
  mixAudioTracks,
  muxVideoWithAudio,
  probeDurationSeconds,
  relativeAssetPath,
  runProcess,
  saveBytesToLibraryAsset,
  saveBytesToProjectAsset,
  trimAudioFile,
  writeConcatList,
};
