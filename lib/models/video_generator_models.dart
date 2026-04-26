class AppConfigData {
  const AppConfigData({
    required this.defaults,
    required this.autonomyModes,
    required this.aspectRatios,
    required this.languages,
    required this.voiceSuggestions,
    required this.speechEmotionSuggestions,
    required this.plannerModelSuggestions,
    required this.soundModelSuggestions,
    required this.videoModelSuggestions,
    required this.imageModelSuggestions,
    required this.thumbnailFontSuggestions,
    required this.thumbnailStylePresets,
  });

  final Map<String, dynamic> defaults;
  final List<AutonomyModeOption> autonomyModes;
  final List<AspectRatioPreset> aspectRatios;
  final List<LanguageOption> languages;
  final List<String> voiceSuggestions;
  final List<String> speechEmotionSuggestions;
  final List<String> plannerModelSuggestions;
  final List<String> soundModelSuggestions;
  final List<String> videoModelSuggestions;
  final List<String> imageModelSuggestions;
  final List<String> thumbnailFontSuggestions;
  final List<Map<String, dynamic>> thumbnailStylePresets;

  factory AppConfigData.fromJson(Map<String, dynamic> json) {
    return AppConfigData(
      defaults: Map<String, dynamic>.from(json['defaults'] as Map? ?? const {}),
      autonomyModes: (json['autonomyModes'] as List? ?? const [])
          .map(
            (item) => AutonomyModeOption.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
      aspectRatios: (json['aspectRatios'] as List? ?? const [])
          .map(
            (item) => AspectRatioPreset.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
      languages: (json['languages'] as List? ?? const [])
          .map(
            (item) =>
                LanguageOption.fromJson(Map<String, dynamic>.from(item as Map)),
          )
          .toList(),
      voiceSuggestions: (json['voiceSuggestions'] as List? ?? const [])
          .map((item) => item.toString())
          .toList(),
      speechEmotionSuggestions:
          (json['speechEmotionSuggestions'] as List? ?? const [])
              .map((item) => item.toString())
              .toList(),
      plannerModelSuggestions:
          (json['plannerModelSuggestions'] as List? ?? const [])
              .map((item) => item.toString())
              .toList(),
      soundModelSuggestions:
          (json['soundModelSuggestions'] as List? ?? const [])
              .map((item) => item.toString())
              .toList(),
      videoModelSuggestions:
          (json['videoModelSuggestions'] as List? ?? const [])
              .map((item) => item.toString())
              .toList(),
      imageModelSuggestions:
          (json['imageModelSuggestions'] as List? ?? const [])
              .map((item) => item.toString())
              .toList(),
      thumbnailFontSuggestions:
          (json['thumbnailFontSuggestions'] as List? ?? const [])
              .map((item) => item.toString())
              .toList(),
      thumbnailStylePresets:
          (json['thumbnailStylePresets'] as List? ?? const [])
              .map((item) => Map<String, dynamic>.from(item as Map))
              .toList(),
    );
  }
}

class AutonomyModeOption {
  const AutonomyModeOption({required this.id, required this.label});

  final String id;
  final String label;

  factory AutonomyModeOption.fromJson(Map<String, dynamic> json) {
    return AutonomyModeOption(
      id: json['id']?.toString() ?? 'can_ask_questions',
      label: json['label']?.toString() ?? 'Can ask questions',
    );
  }
}

class AspectRatioPreset {
  const AspectRatioPreset({
    required this.id,
    required this.label,
    required this.width,
    required this.height,
  });

  final String id;
  final String label;
  final int width;
  final int height;

  factory AspectRatioPreset.fromJson(Map<String, dynamic> json) {
    return AspectRatioPreset(
      id: json['id']?.toString() ?? '1:1',
      label: json['label']?.toString() ?? 'Square 1:1',
      width: (json['width'] as num?)?.toInt() ?? 640,
      height: (json['height'] as num?)?.toInt() ?? 640,
    );
  }
}

class LanguageOption {
  const LanguageOption({required this.code, required this.label});

  final String code;
  final String label;

  factory LanguageOption.fromJson(Map<String, dynamic> json) {
    return LanguageOption(
      code: json['code']?.toString() ?? 'en',
      label: json['label']?.toString() ?? 'English',
    );
  }
}

class LibraryItem {
  const LibraryItem({
    required this.id,
    required this.kind,
    required this.name,
    required this.description,
    required this.assetUrl,
    required this.relativePath,
    required this.mimeType,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String kind;
  final String name;
  final String description;
  final String? assetUrl;
  final String? relativePath;
  final String? mimeType;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory LibraryItem.fromJson(Map<String, dynamic> json) {
    return LibraryItem(
      id: json['id']?.toString() ?? '',
      kind: json['kind']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      assetUrl: json['assetUrl']?.toString(),
      relativePath: json['relativePath']?.toString(),
      mimeType: json['mimeType']?.toString(),
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class WorkflowRecord {
  const WorkflowRecord({
    required this.id,
    required this.title,
    required this.description,
    required this.settings,
    required this.autonomyMode,
    required this.projectCount,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String title;
  final String description;
  final Map<String, dynamic> settings;
  final String autonomyMode;
  final int projectCount;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory WorkflowRecord.fromJson(Map<String, dynamic> json) {
    return WorkflowRecord(
      id: json['id']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      settings: Map<String, dynamic>.from(json['settings'] as Map? ?? const {}),
      autonomyMode: json['autonomyMode']?.toString() ?? 'can_ask_questions',
      projectCount: (json['projectCount'] as num?)?.toInt() ?? 0,
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class ProjectRecord {
  const ProjectRecord({
    required this.id,
    required this.workflowId,
    required this.workflowTitle,
    required this.workflowDescription,
    required this.workflowAutonomyMode,
    required this.title,
    required this.scriptText,
    required this.sourceLanguage,
    required this.projectLanguage,
    required this.workflow,
    required this.status,
    required this.sceneCount,
    required this.finalVideoPath,
    required this.finalAudioPath,
    required this.finalVideoUrl,
    required this.finalAudioUrl,
    required this.nativeSubtitlesPath,
    required this.nativeSubtitlesUrl,
    required this.nativeTitle,
    required this.nativeDescription,
    required this.thumbnail,
    required this.createdAt,
    required this.updatedAt,
    required this.scenes,
    required this.events,
    required this.tasks,
    required this.memories,
    required this.dubExports,
    required this.selectedCharacterIds,
    required this.selectedLocationIds,
    required this.selectedCharacters,
    required this.selectedLocations,
  });

  final String id;
  final String workflowId;
  final String workflowTitle;
  final String workflowDescription;
  final String workflowAutonomyMode;
  final String title;
  final String scriptText;
  final String sourceLanguage;
  final String projectLanguage;
  final Map<String, dynamic> workflow;
  final String status;
  final int sceneCount;
  final String? finalVideoPath;
  final String? finalAudioPath;
  final String? finalVideoUrl;
  final String? finalAudioUrl;
  final String? nativeSubtitlesPath;
  final String? nativeSubtitlesUrl;
  final String nativeTitle;
  final String nativeDescription;
  final ThumbnailData thumbnail;
  final DateTime createdAt;
  final DateTime updatedAt;
  final List<SceneStep> scenes;
  final List<ProjectEventRecord> events;
  final List<ProjectTaskRecord> tasks;
  final List<ProjectMemoryRecord> memories;
  final List<DubExportRecord> dubExports;
  final List<String> selectedCharacterIds;
  final List<String> selectedLocationIds;
  final List<LibraryItem> selectedCharacters;
  final List<LibraryItem> selectedLocations;

  factory ProjectRecord.fromJson(Map<String, dynamic> json) {
    return ProjectRecord(
      id: json['id']?.toString() ?? '',
      workflowId: json['workflowId']?.toString() ?? '',
      workflowTitle: json['workflowTitle']?.toString() ?? '',
      workflowDescription: json['workflowDescription']?.toString() ?? '',
      workflowAutonomyMode:
          json['workflowAutonomyMode']?.toString() ?? 'can_ask_questions',
      title: json['title']?.toString() ?? '',
      scriptText: json['scriptText']?.toString() ?? '',
      sourceLanguage: json['sourceLanguage']?.toString() ?? 'en',
      projectLanguage: json['projectLanguage']?.toString() ?? 'en',
      workflow: Map<String, dynamic>.from(json['workflow'] as Map? ?? const {}),
      status: json['status']?.toString() ?? 'draft',
      sceneCount:
          (json['sceneCount'] as num?)?.toInt() ??
          (json['scenes'] as List? ?? const []).length,
      finalVideoPath: json['finalVideoPath']?.toString(),
      finalAudioPath: json['finalAudioPath']?.toString(),
      finalVideoUrl: json['finalVideoUrl']?.toString(),
      finalAudioUrl: json['finalAudioUrl']?.toString(),
      nativeSubtitlesPath: json['nativeSubtitlesPath']?.toString(),
      nativeSubtitlesUrl: json['nativeSubtitlesUrl']?.toString(),
      nativeTitle: json['nativeTitle']?.toString() ?? '',
      nativeDescription: json['nativeDescription']?.toString() ?? '',
      thumbnail: ThumbnailData.fromJson(
        Map<String, dynamic>.from(json['thumbnail'] as Map? ?? const {}),
      ),
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
      scenes: (json['scenes'] as List? ?? const [])
          .map(
            (item) =>
                SceneStep.fromJson(Map<String, dynamic>.from(item as Map)),
          )
          .toList(),
      events: (json['events'] as List? ?? const [])
          .map(
            (item) => ProjectEventRecord.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
      tasks: (json['tasks'] as List? ?? const [])
          .map(
            (item) => ProjectTaskRecord.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
      memories: (json['memories'] as List? ?? const [])
          .map(
            (item) => ProjectMemoryRecord.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
      dubExports: (json['dubExports'] as List? ?? const [])
          .map(
            (item) => DubExportRecord.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
      selectedCharacterIds: (json['selectedCharacterIds'] as List? ?? const [])
          .map((item) => item.toString())
          .toList(),
      selectedLocationIds: (json['selectedLocationIds'] as List? ?? const [])
          .map((item) => item.toString())
          .toList(),
      selectedCharacters: (json['selectedCharacters'] as List? ?? const [])
          .map(
            (item) =>
                LibraryItem.fromJson(Map<String, dynamic>.from(item as Map)),
          )
          .toList(),
      selectedLocations: (json['selectedLocations'] as List? ?? const [])
          .map(
            (item) =>
                LibraryItem.fromJson(Map<String, dynamic>.from(item as Map)),
          )
          .toList(),
    );
  }
}

class SceneStep {
  const SceneStep({
    required this.id,
    required this.projectId,
    required this.orderIndex,
    required this.narrationText,
    required this.voice,
    required this.estimatedDurationSeconds,
    required this.imagePrompt,
    required this.soundPrompt,
    required this.videoPrompt,
    required this.selectedImageGenerationId,
    required this.selectedAudioGenerationId,
    required this.selectedSoundGenerationId,
    required this.selectedVideoGenerationId,
    required this.status,
    required this.createdAt,
    required this.updatedAt,
    required this.libraryCharacterIds,
    required this.libraryLocationIds,
    required this.libraryCharacters,
    required this.libraryLocations,
    required this.generations,
  });

  final String id;
  final String projectId;
  final int orderIndex;
  final String narrationText;
  final String? voice;
  final double estimatedDurationSeconds;
  final String imagePrompt;
  final String soundPrompt;
  final String videoPrompt;
  final String? selectedImageGenerationId;
  final String? selectedAudioGenerationId;
  final String? selectedSoundGenerationId;
  final String? selectedVideoGenerationId;
  final String status;
  final DateTime createdAt;
  final DateTime updatedAt;
  final List<String> libraryCharacterIds;
  final List<String> libraryLocationIds;
  final List<LibraryItem> libraryCharacters;
  final List<LibraryItem> libraryLocations;
  final List<GenerationAsset> generations;

  factory SceneStep.fromJson(Map<String, dynamic> json) {
    return SceneStep(
      id: json['id']?.toString() ?? '',
      projectId: json['projectId']?.toString() ?? '',
      orderIndex: (json['orderIndex'] as num?)?.toInt() ?? 0,
      narrationText: json['narrationText']?.toString() ?? '',
      voice: json['voice']?.toString(),
      estimatedDurationSeconds:
          (json['estimatedDurationSeconds'] as num?)?.toDouble() ?? 0,
      imagePrompt: json['imagePrompt']?.toString() ?? '',
      soundPrompt: json['soundPrompt']?.toString().trim().isNotEmpty == true
          ? json['soundPrompt']!.toString()
          : 'Simple sound effect that matches the main action. Keep it short, clean, and easy to read. No voice, no speech, and no singing.',
      videoPrompt: json['videoPrompt']?.toString() ?? '',
      libraryCharacterIds: (json['libraryCharacterIds'] as List? ?? const [])
          .map((item) => item.toString())
          .toList(),
      libraryLocationIds: (json['libraryLocationIds'] as List? ?? const [])
          .map((item) => item.toString())
          .toList(),
      selectedImageGenerationId: json['selectedImageGenerationId']?.toString(),
      selectedAudioGenerationId: json['selectedAudioGenerationId']?.toString(),
      selectedSoundGenerationId: json['selectedSoundGenerationId']?.toString(),
      selectedVideoGenerationId: json['selectedVideoGenerationId']?.toString(),
      status: json['status']?.toString() ?? 'planned',
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
      libraryCharacters: (json['libraryCharacters'] as List? ?? const [])
          .map(
            (item) =>
                LibraryItem.fromJson(Map<String, dynamic>.from(item as Map)),
          )
          .toList(),
      libraryLocations: (json['libraryLocations'] as List? ?? const [])
          .map(
            (item) =>
                LibraryItem.fromJson(Map<String, dynamic>.from(item as Map)),
          )
          .toList(),
      generations: (json['generations'] as List? ?? const [])
          .map(
            (item) => GenerationAsset.fromJson(
              Map<String, dynamic>.from(item as Map),
            ),
          )
          .toList(),
    );
  }
}

class GenerationAsset {
  const GenerationAsset({
    required this.id,
    required this.sceneId,
    required this.kind,
    required this.status,
    required this.provider,
    required this.model,
    required this.promptText,
    required this.errorText,
    required this.assetUrl,
    required this.remoteUrl,
    required this.relativePath,
    required this.mimeType,
    required this.durationSeconds,
    required this.width,
    required this.height,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String sceneId;
  final String kind;
  final String status;
  final String provider;
  final String model;
  final String promptText;
  final String? errorText;
  final String? assetUrl;
  final String? remoteUrl;
  final String? relativePath;
  final String? mimeType;
  final double? durationSeconds;
  final int? width;
  final int? height;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory GenerationAsset.fromJson(Map<String, dynamic> json) {
    return GenerationAsset(
      id: json['id']?.toString() ?? '',
      sceneId: json['sceneId']?.toString() ?? '',
      kind: json['kind']?.toString() ?? '',
      status: json['status']?.toString() ?? '',
      provider: json['provider']?.toString() ?? '',
      model: json['model']?.toString() ?? '',
      promptText: json['promptText']?.toString() ?? '',
      errorText: json['errorText']?.toString(),
      assetUrl: json['assetUrl']?.toString(),
      remoteUrl: json['remoteUrl']?.toString(),
      relativePath: json['relativePath']?.toString(),
      mimeType: json['mimeType']?.toString(),
      durationSeconds: (json['durationSeconds'] as num?)?.toDouble(),
      width: (json['width'] as num?)?.toInt(),
      height: (json['height'] as num?)?.toInt(),
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class ProjectEventRecord {
  const ProjectEventRecord({
    required this.id,
    required this.level,
    required this.scope,
    required this.message,
    required this.payload,
    required this.createdAt,
  });

  final int id;
  final String level;
  final String scope;
  final String message;
  final Map<String, dynamic>? payload;
  final DateTime createdAt;

  factory ProjectEventRecord.fromJson(Map<String, dynamic> json) {
    return ProjectEventRecord(
      id: (json['id'] as num?)?.toInt() ?? 0,
      level: json['level']?.toString() ?? 'info',
      scope: json['scope']?.toString() ?? 'system',
      message: json['message']?.toString() ?? '',
      payload: json['payload'] is Map
          ? Map<String, dynamic>.from(json['payload'] as Map)
          : null,
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class ProjectTaskRecord {
  const ProjectTaskRecord({
    required this.id,
    required this.projectId,
    required this.workerKey,
    required this.actionType,
    required this.label,
    required this.status,
    required this.target,
    required this.payload,
    required this.result,
    required this.errorText,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String projectId;
  final String workerKey;
  final String actionType;
  final String label;
  final String status;
  final Map<String, dynamic> target;
  final Map<String, dynamic>? payload;
  final Map<String, dynamic>? result;
  final String? errorText;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory ProjectTaskRecord.fromJson(Map<String, dynamic> json) {
    return ProjectTaskRecord(
      id: json['id']?.toString() ?? '',
      projectId: json['projectId']?.toString() ?? '',
      workerKey: json['workerKey']?.toString() ?? '',
      actionType: json['actionType']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      status: json['status']?.toString() ?? 'todo',
      target: Map<String, dynamic>.from(json['target'] as Map? ?? const {}),
      payload: json['payload'] is Map
          ? Map<String, dynamic>.from(json['payload'] as Map)
          : null,
      result: json['result'] is Map
          ? Map<String, dynamic>.from(json['result'] as Map)
          : null,
      errorText: json['errorText']?.toString(),
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class ProjectMemoryRecord {
  const ProjectMemoryRecord({
    required this.id,
    required this.projectId,
    required this.memoryKey,
    required this.kind,
    required this.summary,
    required this.valueText,
    required this.source,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String projectId;
  final String memoryKey;
  final String kind;
  final String summary;
  final String valueText;
  final Map<String, dynamic>? source;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory ProjectMemoryRecord.fromJson(Map<String, dynamic> json) {
    return ProjectMemoryRecord(
      id: json['id']?.toString() ?? '',
      projectId: json['projectId']?.toString() ?? '',
      memoryKey: json['memoryKey']?.toString() ?? '',
      kind: json['kind']?.toString() ?? 'note',
      summary: json['summary']?.toString() ?? '',
      valueText: json['valueText']?.toString() ?? '',
      source: json['source'] is Map
          ? Map<String, dynamic>.from(json['source'] as Map)
          : null,
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class SceneAgentRewriteResult {
  const SceneAgentRewriteResult({
    required this.project,
    required this.scene,
    required this.stepJson,
  });

  final ProjectRecord project;
  final SceneStep scene;
  final Map<String, dynamic> stepJson;

  factory SceneAgentRewriteResult.fromJson(Map<String, dynamic> json) {
    return SceneAgentRewriteResult(
      project: ProjectRecord.fromJson(
        Map<String, dynamic>.from(json['project'] as Map),
      ),
      scene: SceneStep.fromJson(
        Map<String, dynamic>.from(json['scene'] as Map),
      ),
      stepJson: Map<String, dynamic>.from(json['stepJson'] as Map? ?? const {}),
    );
  }
}

class DubExportRecord {
  const DubExportRecord({
    required this.id,
    required this.projectId,
    required this.targetLanguage,
    required this.targetLanguageLabel,
    required this.audioPath,
    required this.audioUrl,
    required this.videoPath,
    required this.videoUrl,
    required this.manifestPath,
    required this.manifestUrl,
    required this.subtitlePath,
    required this.subtitleUrl,
    required this.title,
    required this.description,
    required this.thumbnail,
    required this.totalDurationSeconds,
    required this.sceneCount,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String projectId;
  final String targetLanguage;
  final String targetLanguageLabel;
  final String? audioPath;
  final String? audioUrl;
  final String? videoPath;
  final String? videoUrl;
  final String? manifestPath;
  final String? manifestUrl;
  final String? subtitlePath;
  final String? subtitleUrl;
  final String title;
  final String description;
  final ThumbnailData? thumbnail;
  final double totalDurationSeconds;
  final int sceneCount;
  final DateTime createdAt;
  final DateTime updatedAt;

  factory DubExportRecord.fromJson(Map<String, dynamic> json) {
    return DubExportRecord(
      id: json['id']?.toString() ?? '',
      projectId: json['projectId']?.toString() ?? '',
      targetLanguage: json['targetLanguage']?.toString() ?? '',
      targetLanguageLabel: json['targetLanguageLabel']?.toString() ?? '',
      audioPath: json['audioPath']?.toString(),
      audioUrl: json['audioUrl']?.toString(),
      videoPath: json['videoPath']?.toString(),
      videoUrl: json['videoUrl']?.toString(),
      manifestPath: json['manifestPath']?.toString(),
      manifestUrl: json['manifestUrl']?.toString(),
      subtitlePath: json['subtitlePath']?.toString(),
      subtitleUrl: json['subtitleUrl']?.toString(),
      title: json['title']?.toString() ?? '',
      description: json['description']?.toString() ?? '',
      thumbnail: json['thumbnail'] is Map
          ? ThumbnailData.fromJson(
              Map<String, dynamic>.from(json['thumbnail'] as Map),
            )
          : null,
      totalDurationSeconds:
          (json['totalDurationSeconds'] as num?)?.toDouble() ?? 0,
      sceneCount: (json['sceneCount'] as num?)?.toInt() ?? 0,
      createdAt:
          DateTime.tryParse(json['createdAt']?.toString() ?? '') ??
          DateTime.now(),
      updatedAt:
          DateTime.tryParse(json['updatedAt']?.toString() ?? '') ??
          DateTime.now(),
    );
  }
}

class ThumbnailData {
  const ThumbnailData({
    required this.inheritsNative,
    required this.imageModel,
    required this.extraPrompt,
    required this.imagePrompt,
    required this.baseImagePath,
    required this.baseImageUrl,
    required this.aspectRatio,
    required this.renderWidth,
    required this.renderHeight,
    required this.stylePresetId,
    required this.hook,
    required this.subtitle,
  });

  final bool inheritsNative;
  final String imageModel;
  final String extraPrompt;
  final String imagePrompt;
  final String? baseImagePath;
  final String? baseImageUrl;
  final String aspectRatio;
  final int renderWidth;
  final int renderHeight;
  final String stylePresetId;
  final ThumbnailTextLayer hook;
  final ThumbnailTextLayer subtitle;

  factory ThumbnailData.fromJson(Map<String, dynamic> json) {
    return ThumbnailData(
      inheritsNative: json['inheritsNative'] == true,
      imageModel: json['imageModel']?.toString() ?? '',
      extraPrompt: json['extraPrompt']?.toString() ?? '',
      imagePrompt: json['imagePrompt']?.toString() ?? '',
      baseImagePath: json['baseImagePath']?.toString(),
      baseImageUrl: json['baseImageUrl']?.toString(),
      aspectRatio: json['aspectRatio']?.toString() ?? '9:16',
      renderWidth: (json['renderWidth'] as num?)?.toInt() ?? 1080,
      renderHeight: (json['renderHeight'] as num?)?.toInt() ?? 1920,
      stylePresetId: json['stylePresetId']?.toString() ?? 'clean_bold',
      hook: ThumbnailTextLayer.fromJson(
        Map<String, dynamic>.from(json['hook'] as Map? ?? const {}),
      ),
      subtitle: ThumbnailTextLayer.fromJson(
        Map<String, dynamic>.from(json['subtitle'] as Map? ?? const {}),
      ),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'inheritsNative': inheritsNative,
      'imageModel': imageModel,
      'extraPrompt': extraPrompt,
      'imagePrompt': imagePrompt,
      'baseImagePath': baseImagePath,
      'aspectRatio': aspectRatio,
      'renderWidth': renderWidth,
      'renderHeight': renderHeight,
      'stylePresetId': stylePresetId,
      'hook': hook.toJson(),
      'subtitle': subtitle.toJson(),
    };
  }

  ThumbnailData copyWith({
    bool? inheritsNative,
    String? imageModel,
    String? extraPrompt,
    String? imagePrompt,
    String? baseImagePath,
    String? baseImageUrl,
    String? aspectRatio,
    int? renderWidth,
    int? renderHeight,
    String? stylePresetId,
    ThumbnailTextLayer? hook,
    ThumbnailTextLayer? subtitle,
  }) {
    return ThumbnailData(
      inheritsNative: inheritsNative ?? this.inheritsNative,
      imageModel: imageModel ?? this.imageModel,
      extraPrompt: extraPrompt ?? this.extraPrompt,
      imagePrompt: imagePrompt ?? this.imagePrompt,
      baseImagePath: baseImagePath ?? this.baseImagePath,
      baseImageUrl: baseImageUrl ?? this.baseImageUrl,
      aspectRatio: aspectRatio ?? this.aspectRatio,
      renderWidth: renderWidth ?? this.renderWidth,
      renderHeight: renderHeight ?? this.renderHeight,
      stylePresetId: stylePresetId ?? this.stylePresetId,
      hook: hook ?? this.hook,
      subtitle: subtitle ?? this.subtitle,
    );
  }
}

class ThumbnailTextLayer {
  const ThumbnailTextLayer({
    required this.text,
    required this.x,
    required this.y,
    required this.width,
    required this.align,
    required this.fontFamily,
    required this.fontSize,
    required this.fillColor,
    required this.strokeColor,
    required this.strokeWidth,
  });

  final String text;
  final double x;
  final double y;
  final double width;
  final String align;
  final String fontFamily;
  final double fontSize;
  final String fillColor;
  final String strokeColor;
  final double strokeWidth;

  factory ThumbnailTextLayer.fromJson(Map<String, dynamic> json) {
    return ThumbnailTextLayer(
      text: json['text']?.toString() ?? '',
      x: (json['x'] as num?)?.toDouble() ?? 0.08,
      y: (json['y'] as num?)?.toDouble() ?? 0.05,
      width: (json['width'] as num?)?.toDouble() ?? 0.84,
      align: json['align']?.toString() ?? 'center',
      fontFamily: json['fontFamily']?.toString() ?? 'Arial',
      fontSize: (json['fontSize'] as num?)?.toDouble() ?? 96,
      fillColor: json['fillColor']?.toString() ?? '#FFFFFF',
      strokeColor: json['strokeColor']?.toString() ?? '#111111',
      strokeWidth: (json['strokeWidth'] as num?)?.toDouble() ?? 8,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'text': text,
      'x': x,
      'y': y,
      'width': width,
      'align': align,
      'fontFamily': fontFamily,
      'fontSize': fontSize,
      'fillColor': fillColor,
      'strokeColor': strokeColor,
      'strokeWidth': strokeWidth,
    };
  }

  ThumbnailTextLayer copyWith({
    String? text,
    double? x,
    double? y,
    double? width,
    String? align,
    String? fontFamily,
    double? fontSize,
    String? fillColor,
    String? strokeColor,
    double? strokeWidth,
  }) {
    return ThumbnailTextLayer(
      text: text ?? this.text,
      x: x ?? this.x,
      y: y ?? this.y,
      width: width ?? this.width,
      align: align ?? this.align,
      fontFamily: fontFamily ?? this.fontFamily,
      fontSize: fontSize ?? this.fontSize,
      fillColor: fillColor ?? this.fillColor,
      strokeColor: strokeColor ?? this.strokeColor,
      strokeWidth: strokeWidth ?? this.strokeWidth,
    );
  }
}
