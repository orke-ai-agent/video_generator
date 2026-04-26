const fs = require('fs');
const Database = require('better-sqlite3');

const { DB_PATH } = require('./config');
const { ensureDir, nowIso } = require('./utils');

ensureDir(require('path').dirname(DB_PATH));

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS workflows (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    settings_json TEXT NOT NULL,
    autonomy_mode TEXT NOT NULL DEFAULT 'can_ask_questions',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    workflow_id TEXT,
    title TEXT NOT NULL,
    script_text TEXT NOT NULL,
    source_language TEXT NOT NULL,
    project_language TEXT NOT NULL,
    workflow_json TEXT NOT NULL,
    status TEXT NOT NULL,
    final_video_path TEXT,
    final_audio_path TEXT,
    native_subtitles_path TEXT,
    native_title TEXT,
    native_description TEXT,
    thumbnail_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS scenes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    order_index INTEGER NOT NULL,
    narration_text TEXT NOT NULL,
    voice TEXT,
    estimated_duration_seconds REAL NOT NULL,
    image_prompt TEXT NOT NULL,
    sound_prompt TEXT NOT NULL DEFAULT '',
    video_prompt TEXT NOT NULL,
    selected_image_generation_id TEXT,
    selected_audio_generation_id TEXT,
    selected_sound_generation_id TEXT,
    selected_video_generation_id TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS scene_generations (
    id TEXT PRIMARY KEY,
    scene_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_text TEXT NOT NULL,
    request_json TEXT,
    response_json TEXT,
    error_text TEXT,
    relative_path TEXT,
    remote_url TEXT,
    mime_type TEXT,
    duration_seconds REAL,
    width INTEGER,
    height INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(scene_id) REFERENCES scenes(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS project_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT,
    scene_id TEXT,
    generation_id TEXT,
    level TEXT NOT NULL,
    scope TEXT NOT NULL,
    message TEXT NOT NULL,
    payload_json TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS project_tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    worker_key TEXT NOT NULL,
    action_type TEXT NOT NULL,
    label TEXT NOT NULL,
    status TEXT NOT NULL,
    target_json TEXT NOT NULL DEFAULT '{}',
    payload_json TEXT,
    result_json TEXT,
    error_text TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS project_memory_entries (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    memory_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    summary TEXT NOT NULL,
    value_text TEXT NOT NULL,
    source_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS dub_exports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    target_language TEXT NOT NULL,
    target_language_label TEXT NOT NULL,
    audio_path TEXT,
    video_path TEXT,
    manifest_path TEXT NOT NULL,
    subtitle_path TEXT,
    title TEXT,
    description TEXT,
    thumbnail_json TEXT NOT NULL DEFAULT '{}',
    total_duration_seconds REAL NOT NULL,
    scene_count INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS library_items (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    relative_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS telegram_chat_sessions (
    chat_id TEXT PRIMARY KEY,
    state_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_scenes_project_order ON scenes(project_id, order_index);
  CREATE INDEX IF NOT EXISTS idx_workflows_created ON workflows(created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_generations_scene_kind ON scene_generations(scene_id, kind, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_events_project_created ON project_events(project_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_project_tasks_project_created ON project_tasks(project_id, created_at ASC, id ASC);
  CREATE INDEX IF NOT EXISTS idx_project_memory_project_created ON project_memory_entries(project_id, created_at DESC, id DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_project_memory_project_key ON project_memory_entries(project_id, memory_key);
  CREATE INDEX IF NOT EXISTS idx_dub_exports_project_created ON dub_exports(project_id, created_at ASC, id ASC);
  CREATE INDEX IF NOT EXISTS idx_library_items_kind_created ON library_items(kind, created_at DESC);
`);

const sceneColumns = db.prepare('PRAGMA table_info(scenes)').all();
const sceneColumnNames = new Set(sceneColumns.map((column) => column.name));
const projectColumns = db.prepare('PRAGMA table_info(projects)').all();
const projectColumnNames = new Set(projectColumns.map((column) => column.name));
const dubExportColumns = db.prepare('PRAGMA table_info(dub_exports)').all();
const dubExportColumnNames = new Set(dubExportColumns.map((column) => column.name));

if (!projectColumnNames.has('native_subtitles_path')) {
  db.exec(`ALTER TABLE projects ADD COLUMN native_subtitles_path TEXT`);
}
if (!projectColumnNames.has('native_title')) {
  db.exec(`ALTER TABLE projects ADD COLUMN native_title TEXT`);
}
if (!projectColumnNames.has('native_description')) {
  db.exec(`ALTER TABLE projects ADD COLUMN native_description TEXT`);
}
if (!projectColumnNames.has('thumbnail_json')) {
  db.exec(`ALTER TABLE projects ADD COLUMN thumbnail_json TEXT NOT NULL DEFAULT '{}'`);
}
if (!projectColumnNames.has('workflow_id')) {
  db.exec(`ALTER TABLE projects ADD COLUMN workflow_id TEXT`);
}
db.exec(
  'CREATE INDEX IF NOT EXISTS idx_projects_workflow_created ON projects(workflow_id, created_at DESC)',
);
if (!sceneColumnNames.has('voice')) {
  db.exec(`ALTER TABLE scenes ADD COLUMN voice TEXT`);
}
if (!sceneColumnNames.has('sound_prompt')) {
  db.exec(`ALTER TABLE scenes ADD COLUMN sound_prompt TEXT NOT NULL DEFAULT ''`);
}
if (!sceneColumnNames.has('selected_sound_generation_id')) {
  db.exec(`ALTER TABLE scenes ADD COLUMN selected_sound_generation_id TEXT`);
}
if (!sceneColumnNames.has('library_character_ids_json')) {
  db.exec(`ALTER TABLE scenes ADD COLUMN library_character_ids_json TEXT NOT NULL DEFAULT '[]'`);
}
if (!sceneColumnNames.has('library_location_ids_json')) {
  db.exec(`ALTER TABLE scenes ADD COLUMN library_location_ids_json TEXT NOT NULL DEFAULT '[]'`);
}
if (!dubExportColumnNames.has('subtitle_path')) {
  db.exec(`ALTER TABLE dub_exports ADD COLUMN subtitle_path TEXT`);
}
if (!dubExportColumnNames.has('title')) {
  db.exec(`ALTER TABLE dub_exports ADD COLUMN title TEXT`);
}
if (!dubExportColumnNames.has('description')) {
  db.exec(`ALTER TABLE dub_exports ADD COLUMN description TEXT`);
}
if (!dubExportColumnNames.has('thumbnail_json')) {
  db.exec(`ALTER TABLE dub_exports ADD COLUMN thumbnail_json TEXT NOT NULL DEFAULT '{}'`);
}

const defaultAutonomyMode = 'can_ask_questions';

function createWorkflowId() {
  return `workflow_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

const workflowMigrationRows = db
  .prepare(
    'SELECT id, title, workflow_json, created_at, updated_at, workflow_id FROM projects ORDER BY created_at ASC, id ASC',
  )
  .all();

for (const row of workflowMigrationRows) {
  if (row.workflow_id) {
    continue;
  }

  const workflowId = createWorkflowId();
  const settings = parseRowJson(row.workflow_json, {});
  const title = `${String(row.title || 'Untitled').trim() || 'Untitled'} Workflow`;
  db.prepare(
    `
      INSERT INTO workflows (
        id, title, description, settings_json, autonomy_mode, created_at, updated_at
      ) VALUES (
        @id, @title, @description, @settings_json, @autonomy_mode, @created_at, @updated_at
      )
    `,
  ).run({
    id: workflowId,
    title,
    description: '',
    settings_json: JSON.stringify(settings),
    autonomy_mode: String(settings.autonomyMode || defaultAutonomyMode),
    created_at: row.created_at || nowIso(),
    updated_at: row.updated_at || row.created_at || nowIso(),
  });
  db.prepare('UPDATE projects SET workflow_id = ? WHERE id = ?').run(workflowId, row.id);
}

function parseRowJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function mapWorkflowRow(row) {
  if (!row) return null;
  const settings = parseRowJson(row.settings_json, {});
  const autonomyMode = row.autonomy_mode || settings.autonomyMode || 'can_ask_questions';
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    settings: {
      ...settings,
      autonomyMode,
    },
    autonomyMode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function readWorkflow(workflowId) {
  return mapWorkflowRow(
    db.prepare('SELECT * FROM workflows WHERE id = ? LIMIT 1').get(workflowId),
  );
}

function listWorkflows() {
  return db
    .prepare(
      `
      SELECT
        w.*,
        COUNT(p.id) AS project_count
      FROM workflows w
      LEFT JOIN projects p ON p.workflow_id = w.id
      GROUP BY w.id
      ORDER BY w.updated_at DESC, w.created_at DESC
    `,
    )
    .all()
    .map((row) => ({
      ...mapWorkflowRow(row),
      projectCount: Number(row.project_count || 0),
    }));
}

function listProjects(workflowId) {
  const rows = (workflowId
    ? db.prepare(`
      SELECT
        p.*,
        w.title AS workflow_title,
        COUNT(s.id) AS scene_count
      FROM projects p
      LEFT JOIN workflows w ON w.id = p.workflow_id
      LEFT JOIN scenes s ON s.project_id = p.id
      WHERE p.workflow_id = ?
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `).all(workflowId)
    : db.prepare(`
      SELECT
        p.*,
        w.title AS workflow_title,
        COUNT(s.id) AS scene_count
      FROM projects p
      LEFT JOIN workflows w ON w.id = p.workflow_id
      LEFT JOIN scenes s ON s.project_id = p.id
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `).all());

  return rows.map((row) => ({
    workflow: row.workflow_id
      ? mapWorkflowRow(
          db
            .prepare('SELECT * FROM workflows WHERE id = ? LIMIT 1')
            .get(row.workflow_id),
        )?.settings || parseRowJson(row.workflow_json, {})
      : parseRowJson(row.workflow_json, {}),
    id: row.id,
    workflowId: row.workflow_id || '',
    workflowTitle: row.workflow_title || '',
    title: row.title,
    scriptText: row.script_text,
    sourceLanguage: row.source_language,
    projectLanguage: row.project_language,
    status: row.status,
    sceneCount: Number(row.scene_count || 0),
    finalVideoPath: row.final_video_path,
    finalAudioPath: row.final_audio_path,
    nativeSubtitlesPath: row.native_subtitles_path,
    nativeTitle: row.native_title || '',
    nativeDescription: row.native_description || '',
    thumbnail: parseRowJson(row.thumbnail_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

function mapLibraryItemRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description || '',
    relativePath: row.relative_path,
    mimeType: row.mime_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function listLibraryItems(kind) {
  const hasKind = typeof kind === 'string' && kind.trim();
  const rows = hasKind
    ? db
        .prepare(
          'SELECT * FROM library_items WHERE kind = ? ORDER BY created_at DESC, id DESC',
        )
        .all(kind.trim())
    : db
        .prepare('SELECT * FROM library_items ORDER BY created_at DESC, id DESC')
        .all();
  return rows.map((row) => mapLibraryItemRow(row));
}

function readLibraryItem(itemId) {
  return mapLibraryItemRow(
    db.prepare('SELECT * FROM library_items WHERE id = ? LIMIT 1').get(itemId),
  );
}

function sceneReadiness(scene) {
  if (scene.selectedVideoGenerationId) return 'video-ready';
  const hasAudioLike = Boolean(
    scene.selectedAudioGenerationId || scene.selectedSoundGenerationId,
  );
  if (hasAudioLike && scene.selectedImageGenerationId) return 'waiting-video';
  if (hasAudioLike) return 'waiting-image';
  if (scene.selectedImageGenerationId) return 'waiting-audio';
  return 'planned';
}

function getProject(projectId) {
  const projectRow = db
    .prepare('SELECT * FROM projects WHERE id = ? LIMIT 1')
    .get(projectId);
  if (!projectRow) return null;
  const workflow = projectRow.workflow_id
    ? readWorkflow(projectRow.workflow_id)
    : null;

  const scenes = db
    .prepare('SELECT * FROM scenes WHERE project_id = ? ORDER BY order_index ASC')
    .all(projectId)
    .map((row) => {
      const generations = db
        .prepare(
          'SELECT * FROM scene_generations WHERE scene_id = ? ORDER BY created_at DESC',
        )
        .all(row.id)
        .map((item) => ({
          id: item.id,
          sceneId: item.scene_id,
          kind: item.kind,
          status: item.status,
          provider: item.provider,
          model: item.model,
          promptText: item.prompt_text,
          request: parseRowJson(item.request_json, null),
          response: parseRowJson(item.response_json, null),
          errorText: item.error_text,
          relativePath: item.relative_path,
          remoteUrl: item.remote_url,
          mimeType: item.mime_type,
          durationSeconds: item.duration_seconds,
          width: item.width,
          height: item.height,
          createdAt: item.created_at,
          updatedAt: item.updated_at,
        }));

      return {
        id: row.id,
        projectId: row.project_id,
        orderIndex: row.order_index,
        narrationText: row.narration_text,
        voice: row.voice,
        estimatedDurationSeconds: row.estimated_duration_seconds,
        imagePrompt: row.image_prompt,
        soundPrompt: row.sound_prompt,
        videoPrompt: row.video_prompt,
        libraryCharacterIds: parseRowJson(row.library_character_ids_json, []),
        libraryLocationIds: parseRowJson(row.library_location_ids_json, []),
        selectedImageGenerationId: row.selected_image_generation_id,
        selectedAudioGenerationId: row.selected_audio_generation_id,
        selectedSoundGenerationId: row.selected_sound_generation_id,
        selectedVideoGenerationId: row.selected_video_generation_id,
        status: sceneReadiness({
          selectedImageGenerationId: row.selected_image_generation_id,
          selectedAudioGenerationId: row.selected_audio_generation_id,
          selectedSoundGenerationId: row.selected_sound_generation_id,
          selectedVideoGenerationId: row.selected_video_generation_id,
        }),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        generations,
      };
    });

  const events = db
    .prepare(
      'SELECT * FROM project_events WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT 120',
    )
    .all(projectId)
    .map((row) => ({
      id: row.id,
      projectId: row.project_id,
      sceneId: row.scene_id,
      generationId: row.generation_id,
      level: row.level,
      scope: row.scope,
      message: row.message,
      payload: parseRowJson(row.payload_json, null),
      createdAt: row.created_at,
    }));

  const dubExports = db
    .prepare(
      'SELECT * FROM dub_exports WHERE project_id = ? ORDER BY created_at ASC, id ASC',
    )
    .all(projectId)
    .map((row) => ({
      id: row.id,
      projectId: row.project_id,
      targetLanguage: row.target_language,
      targetLanguageLabel: row.target_language_label,
      audioPath: row.audio_path,
      videoPath: row.video_path,
      manifestPath: row.manifest_path,
      subtitlePath: row.subtitle_path,
      title: row.title || '',
      description: row.description || '',
      thumbnail: parseRowJson(row.thumbnail_json, {}),
      totalDurationSeconds: Number(row.total_duration_seconds || 0),
      sceneCount: Number(row.scene_count || 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

  const tasks = db
    .prepare(
      'SELECT * FROM project_tasks WHERE project_id = ? ORDER BY created_at ASC, id ASC',
    )
    .all(projectId)
    .map((row) => ({
      id: row.id,
      projectId: row.project_id,
      workerKey: row.worker_key,
      actionType: row.action_type,
      label: row.label,
      status: row.status,
      target: parseRowJson(row.target_json, {}),
      payload: parseRowJson(row.payload_json, null),
      result: parseRowJson(row.result_json, null),
      errorText: row.error_text,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

  const memories = db
    .prepare(
      'SELECT * FROM project_memory_entries WHERE project_id = ? ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT 80',
    )
    .all(projectId)
    .map((row) => ({
      id: row.id,
      projectId: row.project_id,
      memoryKey: row.memory_key,
      kind: row.kind,
      summary: row.summary,
      valueText: row.value_text,
      source: parseRowJson(row.source_json, null),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

  return {
    id: projectRow.id,
    workflowId: projectRow.workflow_id || '',
    workflowTitle: workflow?.title || '',
    workflowDescription: workflow?.description || '',
    workflowAutonomyMode: workflow?.autonomyMode || defaultAutonomyMode,
    title: projectRow.title,
    scriptText: projectRow.script_text,
    sourceLanguage: projectRow.source_language,
    projectLanguage: projectRow.project_language,
    workflow: workflow?.settings || parseRowJson(projectRow.workflow_json, {}),
    status: projectRow.status,
    finalVideoPath: projectRow.final_video_path,
    finalAudioPath: projectRow.final_audio_path,
    nativeSubtitlesPath: projectRow.native_subtitles_path,
    nativeTitle: projectRow.native_title || '',
    nativeDescription: projectRow.native_description || '',
    thumbnail: parseRowJson(projectRow.thumbnail_json, {}),
    createdAt: projectRow.created_at,
    updatedAt: projectRow.updated_at,
    scenes,
    events,
    tasks,
    memories,
    dubExports,
  };
}

function insertProject(project) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO projects (
      id, workflow_id, title, script_text, source_language, project_language, workflow_json,
      status, final_video_path, final_audio_path, native_subtitles_path,
      native_title, native_description, thumbnail_json, created_at, updated_at
    ) VALUES (
      @id, @workflow_id, @title, @script_text, @source_language, @project_language, @workflow_json,
      @status, @final_video_path, @final_audio_path, @native_subtitles_path,
      @native_title, @native_description, @thumbnail_json, @created_at, @updated_at
    )
  `).run({
    id: project.id,
    workflow_id: project.workflowId || null,
    title: project.title,
    script_text: project.scriptText,
    source_language: project.sourceLanguage,
    project_language: project.projectLanguage,
    workflow_json: JSON.stringify(project.workflow),
    status: project.status || 'draft',
    final_video_path: project.finalVideoPath || null,
    final_audio_path: project.finalAudioPath || null,
    native_subtitles_path: project.nativeSubtitlesPath || null,
    native_title: project.nativeTitle || '',
    native_description: project.nativeDescription || '',
    thumbnail_json: JSON.stringify(project.thumbnail || {}),
    created_at: now,
    updated_at: now,
  });
}

function updateProject(projectId, patch) {
  const current = getProject(projectId);
  if (!current) return null;
  const next = {
    ...current,
    ...patch,
    workflow: patch.workflow || current.workflow,
  };
  db.prepare(`
    UPDATE projects
    SET
      workflow_id = @workflow_id,
      title = @title,
      script_text = @script_text,
      source_language = @source_language,
      project_language = @project_language,
      workflow_json = @workflow_json,
      status = @status,
      final_video_path = @final_video_path,
      final_audio_path = @final_audio_path,
      native_subtitles_path = @native_subtitles_path,
      native_title = @native_title,
      native_description = @native_description,
      thumbnail_json = @thumbnail_json,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: projectId,
    workflow_id: next.workflowId || null,
    title: next.title,
    script_text: next.scriptText,
    source_language: next.sourceLanguage,
    project_language: next.projectLanguage,
    workflow_json: JSON.stringify(next.workflow),
    status: next.status,
    final_video_path: next.finalVideoPath || null,
    final_audio_path: next.finalAudioPath || null,
    native_subtitles_path: next.nativeSubtitlesPath || null,
    native_title: next.nativeTitle || '',
    native_description: next.nativeDescription || '',
    thumbnail_json: JSON.stringify(next.thumbnail || {}),
    updated_at: nowIso(),
  });
  return getProject(projectId);
}

function insertWorkflow(workflow) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO workflows (
      id, title, description, settings_json, autonomy_mode, created_at, updated_at
    ) VALUES (
      @id, @title, @description, @settings_json, @autonomy_mode, @created_at, @updated_at
    )
  `).run({
    id: workflow.id,
    title: workflow.title,
    description: workflow.description || '',
    settings_json: JSON.stringify(workflow.settings || {}),
    autonomy_mode: workflow.autonomyMode || defaultAutonomyMode,
    created_at: now,
    updated_at: now,
  });
  return readWorkflow(workflow.id);
}

function updateWorkflow(workflowId, patch) {
  const current = readWorkflow(workflowId);
  if (!current) return null;

  const next = {
    ...current,
    ...patch,
    settings: patch.settings || current.settings,
  };

  db.prepare(`
    UPDATE workflows
    SET
      title = @title,
      description = @description,
      settings_json = @settings_json,
      autonomy_mode = @autonomy_mode,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: workflowId,
    title: next.title,
    description: next.description || '',
    settings_json: JSON.stringify(next.settings || {}),
    autonomy_mode: next.autonomyMode || defaultAutonomyMode,
    updated_at: nowIso(),
  });

  db.prepare(
    `
      UPDATE projects
      SET workflow_json = @workflow_json, updated_at = @updated_at
      WHERE workflow_id = @workflow_id
    `,
  ).run({
    workflow_id: workflowId,
    workflow_json: JSON.stringify({
      ...(next.settings || {}),
      autonomyMode: next.autonomyMode || defaultAutonomyMode,
    }),
    updated_at: nowIso(),
  });

  return readWorkflow(workflowId);
}

function deleteWorkflow(workflowId) {
  const projectCountRow = db
    .prepare('SELECT COUNT(*) AS count FROM projects WHERE workflow_id = ?')
    .get(workflowId);
  const projectCount = Number(projectCountRow?.count || 0);
  if (projectCount > 0) {
    throw new Error('Workflow still has projects attached.');
  }
  db.prepare('DELETE FROM workflows WHERE id = ?').run(workflowId);
}

function insertLibraryItem(item) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO library_items (
      id, kind, name, description, relative_path, mime_type, created_at, updated_at
    ) VALUES (
      @id, @kind, @name, @description, @relative_path, @mime_type, @created_at, @updated_at
    )
  `).run({
    id: item.id,
    kind: item.kind,
    name: item.name,
    description: item.description || '',
    relative_path: item.relativePath,
    mime_type: item.mimeType,
    created_at: now,
    updated_at: now,
  });
  return readLibraryItem(item.id);
}

function updateLibraryItem(itemId, patch) {
  const current = readLibraryItem(itemId);
  if (!current) return null;

  const next = {
    ...current,
    ...patch,
  };

  db.prepare(`
    UPDATE library_items
    SET
      name = @name,
      description = @description,
      relative_path = @relative_path,
      mime_type = @mime_type,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: itemId,
    name: next.name,
    description: next.description || '',
    relative_path: next.relativePath,
    mime_type: next.mimeType,
    updated_at: nowIso(),
  });

  return readLibraryItem(itemId);
}

function replaceScenes(projectId, scenes) {
  const now = nowIso();
  const transaction = db.transaction(() => {
    db.prepare('DELETE FROM scenes WHERE project_id = ?').run(projectId);
    const insertScene = db.prepare(`
      INSERT INTO scenes (
        id, project_id, order_index, narration_text, voice, estimated_duration_seconds,
        image_prompt, sound_prompt, video_prompt, selected_image_generation_id, selected_audio_generation_id,
        selected_sound_generation_id, selected_video_generation_id, library_character_ids_json,
        library_location_ids_json, status, created_at, updated_at
      ) VALUES (
        @id, @project_id, @order_index, @narration_text, @voice, @estimated_duration_seconds,
        @image_prompt, @sound_prompt, @video_prompt, NULL, NULL, NULL, NULL,
        @library_character_ids_json, @library_location_ids_json, @status, @created_at, @updated_at
      )
    `);
    for (const scene of scenes) {
      insertScene.run({
        id: scene.id,
        project_id: projectId,
        order_index: scene.orderIndex,
        narration_text: scene.narrationText,
        voice: scene.voice || null,
        estimated_duration_seconds: scene.estimatedDurationSeconds,
        image_prompt: scene.imagePrompt,
        sound_prompt: scene.soundPrompt || '',
        video_prompt: scene.videoPrompt,
        library_character_ids_json: JSON.stringify(scene.libraryCharacterIds || []),
        library_location_ids_json: JSON.stringify(scene.libraryLocationIds || []),
        status: 'planned',
        created_at: now,
        updated_at: now,
      });
    }
    db.prepare(
      'UPDATE projects SET status = ?, final_video_path = NULL, final_audio_path = NULL, updated_at = ? WHERE id = ?',
    ).run('scenes-planned', now, projectId);
  });
  transaction();
}

function updateScene(sceneId, patch) {
  const scene = db.prepare('SELECT * FROM scenes WHERE id = ? LIMIT 1').get(sceneId);
  if (!scene) return null;
  const next = {
    narration_text: patch.narrationText ?? scene.narration_text,
    voice: patch.voice ?? scene.voice,
    estimated_duration_seconds:
      patch.estimatedDurationSeconds ?? scene.estimated_duration_seconds,
    image_prompt: patch.imagePrompt ?? scene.image_prompt,
    sound_prompt: patch.soundPrompt ?? scene.sound_prompt,
    video_prompt: patch.videoPrompt ?? scene.video_prompt,
    library_character_ids_json:
      patch.libraryCharacterIds !== undefined
        ? JSON.stringify(patch.libraryCharacterIds)
        : scene.library_character_ids_json,
    library_location_ids_json:
      patch.libraryLocationIds !== undefined
        ? JSON.stringify(patch.libraryLocationIds)
        : scene.library_location_ids_json,
    selected_image_generation_id:
      patch.selectedImageGenerationId ?? scene.selected_image_generation_id,
    selected_audio_generation_id:
      patch.selectedAudioGenerationId ?? scene.selected_audio_generation_id,
    selected_sound_generation_id:
      patch.selectedSoundGenerationId ?? scene.selected_sound_generation_id,
    selected_video_generation_id:
      patch.selectedVideoGenerationId ?? scene.selected_video_generation_id,
  };
  db.prepare(`
    UPDATE scenes
    SET
      narration_text = @narration_text,
      voice = @voice,
      estimated_duration_seconds = @estimated_duration_seconds,
      image_prompt = @image_prompt,
      sound_prompt = @sound_prompt,
      video_prompt = @video_prompt,
      library_character_ids_json = @library_character_ids_json,
      library_location_ids_json = @library_location_ids_json,
      selected_image_generation_id = @selected_image_generation_id,
      selected_audio_generation_id = @selected_audio_generation_id,
      selected_sound_generation_id = @selected_sound_generation_id,
      selected_video_generation_id = @selected_video_generation_id,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: sceneId,
    ...next,
    updated_at: nowIso(),
  });
  touchProject(scene.project_id);
  return db.prepare('SELECT * FROM scenes WHERE id = ? LIMIT 1').get(sceneId);
}

function createGeneration(generation) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO scene_generations (
      id, scene_id, kind, status, provider, model, prompt_text,
      request_json, response_json, error_text, relative_path, remote_url,
      mime_type, duration_seconds, width, height, created_at, updated_at
    ) VALUES (
      @id, @scene_id, @kind, @status, @provider, @model, @prompt_text,
      @request_json, @response_json, @error_text, @relative_path, @remote_url,
      @mime_type, @duration_seconds, @width, @height, @created_at, @updated_at
    )
  `).run({
    id: generation.id,
    scene_id: generation.sceneId,
    kind: generation.kind,
    status: generation.status || 'running',
    provider: generation.provider,
    model: generation.model,
    prompt_text: generation.promptText || '',
    request_json: generation.request ? JSON.stringify(generation.request) : null,
    response_json: generation.response ? JSON.stringify(generation.response) : null,
    error_text: generation.errorText || null,
    relative_path: generation.relativePath || null,
    remote_url: null,
    mime_type: generation.mimeType || null,
    duration_seconds: generation.durationSeconds || null,
    width: generation.width || null,
    height: generation.height || null,
    created_at: now,
    updated_at: now,
  });
}

function updateGeneration(generationId, patch) {
  const current = db
    .prepare('SELECT * FROM scene_generations WHERE id = ? LIMIT 1')
    .get(generationId);
  if (!current) return null;
  db.prepare(`
    UPDATE scene_generations
    SET
      status = @status,
      model = @model,
      prompt_text = @prompt_text,
      request_json = @request_json,
      response_json = @response_json,
      error_text = @error_text,
      relative_path = @relative_path,
      remote_url = @remote_url,
      mime_type = @mime_type,
      duration_seconds = @duration_seconds,
      width = @width,
      height = @height,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: generationId,
    status: patch.status ?? current.status,
    model: patch.model ?? current.model,
    prompt_text: patch.promptText ?? current.prompt_text,
    request_json:
      patch.request !== undefined
        ? JSON.stringify(patch.request)
        : current.request_json,
    response_json:
      patch.response !== undefined
        ? JSON.stringify(patch.response)
        : current.response_json,
    error_text:
      patch.errorText !== undefined ? patch.errorText : current.error_text,
    relative_path:
      patch.relativePath !== undefined
        ? patch.relativePath
        : current.relative_path,
    remote_url: null,
    mime_type:
      patch.mimeType !== undefined ? patch.mimeType : current.mime_type,
    duration_seconds:
      patch.durationSeconds !== undefined
        ? patch.durationSeconds
        : current.duration_seconds,
    width: patch.width !== undefined ? patch.width : current.width,
    height: patch.height !== undefined ? patch.height : current.height,
    updated_at: nowIso(),
  });

  const sceneId = current.scene_id;
  const scene = db.prepare('SELECT project_id FROM scenes WHERE id = ?').get(sceneId);
  if (scene?.project_id) {
    touchProject(scene.project_id);
  }
}

function touchProject(projectId) {
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), projectId);
}

function insertDubExport(dubExport) {
  const now = nowIso();
  db.prepare(`
    INSERT INTO dub_exports (
      id, project_id, target_language, target_language_label,
      audio_path, video_path, manifest_path, subtitle_path, title,
      description, thumbnail_json, total_duration_seconds, scene_count, created_at, updated_at
    ) VALUES (
      @id, @project_id, @target_language, @target_language_label,
      @audio_path, @video_path, @manifest_path, @subtitle_path, @title,
      @description, @thumbnail_json, @total_duration_seconds, @scene_count, @created_at, @updated_at
    )
  `).run({
    id: dubExport.id,
    project_id: dubExport.projectId,
    target_language: dubExport.targetLanguage,
    target_language_label: dubExport.targetLanguageLabel,
    audio_path: dubExport.audioPath || null,
    video_path: dubExport.videoPath || null,
    manifest_path: dubExport.manifestPath,
    subtitle_path: dubExport.subtitlePath || null,
    title: dubExport.title || '',
    description: dubExport.description || '',
    thumbnail_json: JSON.stringify(dubExport.thumbnail || {}),
    total_duration_seconds: Number(dubExport.totalDurationSeconds || 0),
    scene_count: Number(dubExport.sceneCount || 0),
    created_at: now,
    updated_at: now,
  });
  touchProject(dubExport.projectId);
}

function readDubExport(exportId) {
  const row = db.prepare('SELECT * FROM dub_exports WHERE id = ? LIMIT 1').get(exportId);
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    targetLanguage: row.target_language,
    targetLanguageLabel: row.target_language_label,
    audioPath: row.audio_path,
    videoPath: row.video_path,
    manifestPath: row.manifest_path,
    subtitlePath: row.subtitle_path,
    title: row.title || '',
    description: row.description || '',
    thumbnail: parseRowJson(row.thumbnail_json, {}),
    totalDurationSeconds: Number(row.total_duration_seconds || 0),
    sceneCount: Number(row.scene_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function updateDubExport(exportId, patch) {
  const current = readDubExport(exportId);
  if (!current) return null;
  const next = {
    ...current,
    ...patch,
  };
  db.prepare(`
    UPDATE dub_exports
    SET
      audio_path = @audio_path,
      video_path = @video_path,
      manifest_path = @manifest_path,
      subtitle_path = @subtitle_path,
      title = @title,
      description = @description,
      thumbnail_json = @thumbnail_json,
      total_duration_seconds = @total_duration_seconds,
      scene_count = @scene_count,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: exportId,
    audio_path: next.audioPath || null,
    video_path: next.videoPath || null,
    manifest_path: next.manifestPath || null,
    subtitle_path: next.subtitlePath || null,
    title: next.title || '',
    description: next.description || '',
    thumbnail_json: JSON.stringify(next.thumbnail || {}),
    total_duration_seconds: Number(next.totalDurationSeconds || 0),
    scene_count: Number(next.sceneCount || 0),
    updated_at: nowIso(),
  });
  touchProject(current.projectId);
  return readDubExport(exportId);
}

function insertEvent(event) {
  db.prepare(`
    INSERT INTO project_events (
      project_id, scene_id, generation_id, level, scope, message, payload_json, created_at
    ) VALUES (
      @project_id, @scene_id, @generation_id, @level, @scope, @message, @payload_json, @created_at
    )
  `).run({
    project_id: event.projectId || null,
    scene_id: event.sceneId || null,
    generation_id: event.generationId || null,
    level: event.level || 'info',
    scope: event.scope || 'system',
    message: event.message,
    payload_json: event.payload ? JSON.stringify(event.payload) : null,
    created_at: nowIso(),
  });
  if (event.projectId) {
    touchProject(event.projectId);
  }
}

function readTelegramChatSession(chatId) {
  const row = db
    .prepare('SELECT * FROM telegram_chat_sessions WHERE chat_id = ? LIMIT 1')
    .get(String(chatId));
  if (!row) return null;
  return {
    chatId: row.chat_id,
    state: parseRowJson(row.state_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function listTelegramChatSessions() {
  return db
    .prepare('SELECT * FROM telegram_chat_sessions ORDER BY updated_at DESC, chat_id DESC')
    .all()
    .map((row) => ({
      chatId: row.chat_id,
      state: parseRowJson(row.state_json, {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
}

function upsertTelegramChatSession(chatId, state) {
  const normalizedChatId = String(chatId);
  const existing = readTelegramChatSession(normalizedChatId);
  const now = nowIso();
  if (existing) {
    db.prepare(`
      UPDATE telegram_chat_sessions
      SET
        state_json = @state_json,
        updated_at = @updated_at
      WHERE chat_id = @chat_id
    `).run({
      chat_id: normalizedChatId,
      state_json: JSON.stringify(state || {}),
      updated_at: now,
    });
    return readTelegramChatSession(normalizedChatId);
  }

  db.prepare(`
    INSERT INTO telegram_chat_sessions (
      chat_id, state_json, created_at, updated_at
    ) VALUES (
      @chat_id, @state_json, @created_at, @updated_at
    )
  `).run({
    chat_id: normalizedChatId,
    state_json: JSON.stringify(state || {}),
    created_at: now,
    updated_at: now,
  });
  return readTelegramChatSession(normalizedChatId);
}

function replaceProjectTasks(projectId, tasks) {
  const now = nowIso();
  const transaction = db.transaction(() => {
    db.prepare('DELETE FROM project_tasks WHERE project_id = ?').run(projectId);
    const insertTask = db.prepare(`
      INSERT INTO project_tasks (
        id, project_id, worker_key, action_type, label, status, target_json,
        payload_json, result_json, error_text, created_at, updated_at
      ) VALUES (
        @id, @project_id, @worker_key, @action_type, @label, @status, @target_json,
        @payload_json, @result_json, @error_text, @created_at, @updated_at
      )
    `);
    for (const task of tasks || []) {
      insertTask.run({
        id: task.id,
        project_id: projectId,
        worker_key: task.workerKey,
        action_type: task.actionType,
        label: task.label,
        status: task.status || 'todo',
        target_json: JSON.stringify(task.target || {}),
        payload_json: task.payload === undefined ? null : JSON.stringify(task.payload),
        result_json: task.result === undefined ? null : JSON.stringify(task.result),
        error_text: task.errorText || null,
        created_at: now,
        updated_at: now,
      });
    }
  });
  transaction();
  touchProject(projectId);
}

function updateProjectTask(taskId, patch) {
  const current = db.prepare('SELECT * FROM project_tasks WHERE id = ? LIMIT 1').get(taskId);
  if (!current) return null;

  db.prepare(`
    UPDATE project_tasks
    SET
      worker_key = @worker_key,
      action_type = @action_type,
      label = @label,
      status = @status,
      target_json = @target_json,
      payload_json = @payload_json,
      result_json = @result_json,
      error_text = @error_text,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: taskId,
    worker_key: patch.workerKey ?? current.worker_key,
    action_type: patch.actionType ?? current.action_type,
    label: patch.label ?? current.label,
    status: patch.status ?? current.status,
    target_json:
      patch.target !== undefined
        ? JSON.stringify(patch.target || {})
        : current.target_json,
    payload_json:
      patch.payload !== undefined
        ? JSON.stringify(patch.payload)
        : current.payload_json,
    result_json:
      patch.result !== undefined
        ? JSON.stringify(patch.result)
        : current.result_json,
    error_text:
      patch.errorText !== undefined ? patch.errorText : current.error_text,
    updated_at: nowIso(),
  });
  touchProject(current.project_id);
  return db.prepare('SELECT * FROM project_tasks WHERE id = ? LIMIT 1').get(taskId);
}

function upsertProjectMemoryEntry(entry) {
  const now = nowIso();
  const existing = db
    .prepare(
      'SELECT id, created_at FROM project_memory_entries WHERE project_id = ? AND memory_key = ? LIMIT 1',
    )
    .get(entry.projectId, entry.memoryKey);

  if (existing) {
    db.prepare(`
      UPDATE project_memory_entries
      SET
        kind = @kind,
        summary = @summary,
        value_text = @value_text,
        source_json = @source_json,
        updated_at = @updated_at
      WHERE id = @id
    `).run({
      id: existing.id,
      kind: entry.kind || 'note',
      summary: entry.summary || '',
      value_text: entry.valueText || '',
      source_json: entry.source ? JSON.stringify(entry.source) : null,
      updated_at: now,
    });
    touchProject(entry.projectId);
    return db.prepare('SELECT * FROM project_memory_entries WHERE id = ? LIMIT 1').get(existing.id);
  }

  db.prepare(`
    INSERT INTO project_memory_entries (
      id, project_id, memory_key, kind, summary, value_text, source_json, created_at, updated_at
    ) VALUES (
      @id, @project_id, @memory_key, @kind, @summary, @value_text, @source_json, @created_at, @updated_at
    )
  `).run({
    id: entry.id,
    project_id: entry.projectId,
    memory_key: entry.memoryKey,
    kind: entry.kind || 'note',
    summary: entry.summary || '',
    value_text: entry.valueText || '',
    source_json: entry.source ? JSON.stringify(entry.source) : null,
    created_at: now,
    updated_at: now,
  });
  touchProject(entry.projectId);
  return db.prepare('SELECT * FROM project_memory_entries WHERE id = ? LIMIT 1').get(entry.id);
}

function projectIdForScene(sceneId) {
  const row = db.prepare('SELECT project_id FROM scenes WHERE id = ? LIMIT 1').get(sceneId);
  return row?.project_id || null;
}

function selectedGeneration(sceneId, generationId) {
  return db
    .prepare(
      'SELECT g.*, s.project_id FROM scene_generations g JOIN scenes s ON s.id = g.scene_id WHERE g.id = ? AND g.scene_id = ? LIMIT 1',
    )
    .get(generationId, sceneId);
}

function readGeneration(generationId) {
  return db.prepare('SELECT * FROM scene_generations WHERE id = ? LIMIT 1').get(generationId);
}

function deleteProjectFiles(projectId) {
  const project = getProject(projectId);
  if (!project) return false;
  db.transaction(() => {
    db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  })();
  return true;
}

function insertScene(projectId, afterSceneId, scene) {
  const now = nowIso();
  const project = getProject(projectId);
  if (!project) return null;
  const afterIndex = afterSceneId == null
    ? -1
    : Number(
        db.prepare('SELECT order_index FROM scenes WHERE id = ? AND project_id = ? LIMIT 1')
          .get(afterSceneId, projectId)?.order_index ?? -1,
      );
  const targetIndex = afterIndex + 1;
  db.transaction(() => {
    db.prepare(`
      UPDATE scenes
      SET order_index = order_index + 1, updated_at = ?
      WHERE project_id = ? AND order_index >= ?
    `).run(now, projectId, targetIndex);
    db.prepare(`
      INSERT INTO scenes (
        id, project_id, order_index, narration_text, voice, estimated_duration_seconds,
        image_prompt, sound_prompt, video_prompt, selected_image_generation_id, selected_audio_generation_id,
        selected_sound_generation_id, selected_video_generation_id, library_character_ids_json,
        library_location_ids_json, status, created_at, updated_at
      ) VALUES (
        @id, @project_id, @order_index, @narration_text, @voice, @estimated_duration_seconds,
        @image_prompt, @sound_prompt, @video_prompt, NULL, NULL, NULL, NULL,
        @library_character_ids_json, @library_location_ids_json, @status, @created_at, @updated_at
      )
    `).run({
      id: scene.id,
      project_id: projectId,
      order_index: targetIndex,
      narration_text: scene.narrationText || '',
      voice: scene.voice || null,
      estimated_duration_seconds: scene.estimatedDurationSeconds,
      image_prompt: scene.imagePrompt || '',
      sound_prompt: scene.soundPrompt || '',
      video_prompt: scene.videoPrompt || '',
      library_character_ids_json: JSON.stringify(scene.libraryCharacterIds || []),
      library_location_ids_json: JSON.stringify(scene.libraryLocationIds || []),
      status: scene.status || 'planned',
      created_at: now,
      updated_at: now,
    });
    touchProject(projectId);
  })();
  return getProject(projectId);
}

function deleteScene(sceneId) {
  const scene = db.prepare('SELECT * FROM scenes WHERE id = ? LIMIT 1').get(sceneId);
  if (!scene) return null;
  db.transaction(() => {
    db.prepare('DELETE FROM scenes WHERE id = ?').run(sceneId);
    db.prepare(`
      UPDATE scenes
      SET order_index = order_index - 1, updated_at = ?
      WHERE project_id = ? AND order_index > ?
    `).run(nowIso(), scene.project_id, scene.order_index);
    touchProject(scene.project_id);
  })();
  return getProject(scene.project_id);
}

function snapshotFileExists() {
  return fs.existsSync(DB_PATH);
}

module.exports = {
  createGeneration,
  db,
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
  projectIdForScene,
  readDubExport,
  readLibraryItem,
  readGeneration,
  listTelegramChatSessions,
  readTelegramChatSession,
  readWorkflow,
  replaceScenes,
  selectedGeneration,
  snapshotFileExists,
  touchProject,
  upsertTelegramChatSession,
  updateDubExport,
  updateGeneration,
  updateLibraryItem,
  updateProject,
  updateProjectTask,
  upsertProjectMemoryEntry,
  updateWorkflow,
  updateScene,
};
