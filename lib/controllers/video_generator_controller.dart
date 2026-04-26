import 'dart:convert';
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:get/get.dart';

import '../models/video_generator_models.dart';
import '../services/file_download_stub.dart'
    if (dart.library.html) '../services/file_download_web.dart';
import '../services/library_asset_picker_stub.dart'
    if (dart.library.html) '../services/library_asset_picker_web.dart';
import '../services/video_generator_api.dart';

T? _firstWhereOrNull<T>(Iterable<T> items, bool Function(T item) test) {
  for (final item in items) {
    if (test(item)) return item;
  }
  return null;
}

class SceneAgentMessage {
  const SceneAgentMessage({
    required this.role,
    required this.text,
    required this.createdAt,
    this.isError = false,
  });

  final String role;
  final String text;
  final DateTime createdAt;
  final bool isError;
}

class VideoGeneratorController extends GetxController {
  VideoGeneratorController({VideoGeneratorApi? api})
    : _api = api ?? VideoGeneratorApi();

  final VideoGeneratorApi _api;

  AppConfigData? config;
  final List<WorkflowRecord> workflows = [];
  final List<ProjectRecord> projects = [];
  final List<LibraryItem> libraryItems = [];
  WorkflowRecord? selectedWorkflow;
  ProjectRecord? selectedProject;
  bool showingWorkflowList = true;

  bool isBootstrapping = false;
  String? errorMessage;
  final Set<String> busyKeys = <String>{};
  final Map<String, String> narrationDrafts = <String, String>{};
  final Map<String, String?> sceneVoiceDrafts = <String, String?>{};
  final Map<String, String> imagePromptDrafts = <String, String>{};
  final Map<String, String> soundPromptDrafts = <String, String>{};
  final Map<String, String> videoPromptDrafts = <String, String>{};
  final Map<String, int> carouselIndexes = <String, int>{};
  final Map<String, String> sceneTabs = <String, String>{};
  final Map<String, bool> sceneExpandedStates = <String, bool>{};
  final Map<String, DubExportRecord> dubExports = <String, DubExportRecord>{};
  Timer? _projectTitleAutosaveTimer;
  Timer? _taskPollTimer;
  bool _projectTitleAutosaveInFlight = false;
  bool _projectTitleAutosaveQueued = false;

  String projectTitleDraft = '';
  String projectScriptDraft = '';
  String workflowTitleDraft = '';
  String workflowDescriptionDraft = '';
  String projectAgentDraft = '';
  String nativeTitleDraft = '';
  String nativeDescriptionDraft = '';
  Map<String, dynamic> workflowDraft = <String, dynamic>{};
  String dubTargetLanguageDraft = '';
  String libraryItemKindDraft = 'asset';
  String libraryItemNameDraft = '';
  String libraryItemDescriptionDraft = '';
  String? editingLibraryItemId;
  PickedLibraryAsset? pickedLibraryAsset;
  final Map<String, List<SceneAgentMessage>> sceneAgentMessages =
      <String, List<SceneAgentMessage>>{};

  Map<String, dynamic> _canonicalWorkflowDraft({
    Map<String, dynamic>? settings,
    String? autonomyMode,
  }) {
    final defaults = Map<String, dynamic>.from(
      config?.defaults ?? const <String, dynamic>{},
    );
    final merged = <String, dynamic>{
      ...defaults,
      ...(settings ?? const <String, dynamic>{}),
    };
    final resolvedAutonomy = (autonomyMode ??
            settings?['autonomyMode']?.toString() ??
            defaults['autonomyMode']?.toString() ??
            'can_ask_questions')
        .trim();
    merged['autonomyMode'] = resolvedAutonomy.isEmpty
        ? (defaults['autonomyMode']?.toString() ?? 'can_ask_questions')
        : resolvedAutonomy;
    return merged;
  }

  String _safeDownloadName(
    String title, {
    String? languageCode,
    String? languageLabel,
    String? descriptor,
    String extension = 'mp4',
  }) {
    return _safeDownloadNameWithExtension(
      title,
      extension,
      languageCode: languageCode,
      languageLabel: languageLabel,
      descriptor: descriptor,
    );
  }

  String _safeDownloadNameWithExtension(
    String title,
    String extension, {
    String? languageCode,
    String? languageLabel,
    String? descriptor,
  }) {
    String sanitizePart(String value) {
      return value
          .trim()
          .replaceAll(RegExp(r'[<>:"/\\|?*\x00-\x1F]+'), ' ')
          .replaceAll(RegExp(r'\s+'), ' ')
          .replaceAll(RegExp(r'\.+$'), '')
          .trim();
    }

    final parts = [
      sanitizePart(title),
      if ((languageCode ?? '').trim().isNotEmpty) sanitizePart(languageCode!),
      if ((languageLabel ?? '').trim().isNotEmpty) sanitizePart(languageLabel!),
      if ((descriptor ?? '').trim().isNotEmpty) sanitizePart(descriptor!),
    ].where((item) => item.isNotEmpty).toList();
    final normalized = parts.join(' - ');
    return normalized.isEmpty
        ? 'video-maker-export.$extension'
        : '$normalized.$extension';
  }

  String _defaultDubLanguageForProject(ProjectRecord project) {
    final options = config?.languages ?? const <LanguageOption>[];
    final current =
        project.workflow['language']?.toString() ?? project.projectLanguage;
    final firstDifferent = _firstWhereOrNull(
      options,
      (item) => item.code != current,
    );
    return firstDifferent?.code ?? current;
  }

  @override
  void onInit() {
    super.onInit();
    unawaited(bootstrap());
  }

  @override
  void onClose() {
    _projectTitleAutosaveTimer?.cancel();
    _taskPollTimer?.cancel();
    super.onClose();
  }

  bool isBusy(String key) => busyKeys.contains(key);

  Future<void> bootstrap() async {
    isBootstrapping = true;
    errorMessage = null;
    update();
    try {
      config = await _api.loadConfig();
      final loadedLibrary = await _api.loadLibrary();
      libraryItems
        ..clear()
        ..addAll(loadedLibrary);
      final loadedWorkflows = await _api.listWorkflows();
      workflows
        ..clear()
        ..addAll(loadedWorkflows);
      if (workflows.isEmpty) {
        selectedWorkflow = null;
        selectedProject = null;
        projects.clear();
        workflowTitleDraft = '';
        workflowDescriptionDraft = '';
        workflowDraft = _canonicalWorkflowDraft();
        showingWorkflowList = true;
        return;
      }
      _applySelectedWorkflow(workflows.first);
      selectedProject = null;
      projects.clear();
      showingWorkflowList = true;
    } catch (error, trace) {
      errorMessage = error.toString();
      debugPrint('[VideoGeneratorController] bootstrap error: $error');
      debugPrint('$trace');
    } finally {
      isBootstrapping = false;
      update();
    }
  }

  void _replaceWorkflow(WorkflowRecord workflow) {
    final index = workflows.indexWhere((item) => item.id == workflow.id);
    if (index >= 0) {
      workflows[index] = workflow;
    } else {
      workflows.insert(0, workflow);
    }
    workflows.sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
  }

  Future<void> _reloadWorkflows({String? preferredWorkflowId}) async {
    final loaded = await _api.listWorkflows();
    workflows
      ..clear()
      ..addAll(loaded);
    if (workflows.isEmpty) {
      selectedWorkflow = null;
      selectedProject = null;
      projects.clear();
      workflowTitleDraft = '';
      workflowDescriptionDraft = '';
      workflowDraft = _canonicalWorkflowDraft();
      showingWorkflowList = true;
      return;
    }
    final selectedId = preferredWorkflowId ?? selectedWorkflow?.id;
    if (selectedId != null) {
      final match = _firstWhereOrNull(
        workflows,
        (item) => item.id == selectedId,
      );
      if (match != null) {
        _applySelectedWorkflow(match);
        return;
      }
    }
    _applySelectedWorkflow(workflows.first);
  }

  void _applySelectedWorkflow(WorkflowRecord workflow) {
    selectedWorkflow = workflow;
    workflowTitleDraft = workflow.title;
    workflowDescriptionDraft = workflow.description;
    workflowDraft = _canonicalWorkflowDraft(
      settings: workflow.settings,
      autonomyMode: workflow.autonomyMode,
    );
  }

  void _replaceProject(ProjectRecord project) {
    final index = projects.indexWhere((item) => item.id == project.id);
    if (index >= 0) {
      projects[index] = project;
    } else {
      projects.insert(0, project);
    }
    projects.sort((a, b) => b.createdAt.compareTo(a.createdAt));
  }

  void _applySelectedProject(ProjectRecord project) {
    final isSameProject = selectedProject?.id == project.id;
    if (project.workflowId.isNotEmpty) {
      final workflow = _firstWhereOrNull(
        workflows,
        (item) => item.id == project.workflowId,
      );
      if (workflow != null) {
        _applySelectedWorkflow(workflow);
      }
    }
    _projectTitleAutosaveTimer?.cancel();
    _projectTitleAutosaveInFlight = false;
    _projectTitleAutosaveQueued = false;
    selectedProject = project;
    projectTitleDraft = project.title;
    projectScriptDraft = project.scriptText;
    if (!isSameProject) {
      projectAgentDraft = '';
    }
    nativeTitleDraft = project.nativeTitle;
    nativeDescriptionDraft = project.nativeDescription;
    workflowDraft = _canonicalWorkflowDraft(
      settings: project.workflow,
      autonomyMode: project.workflowAutonomyMode,
    );
    dubTargetLanguageDraft = dubTargetLanguageDraft.isEmpty
        ? _defaultDubLanguageForProject(project)
        : dubTargetLanguageDraft;
    for (final scene in project.scenes) {
      narrationDrafts[scene.id] = scene.narrationText;
      sceneVoiceDrafts[scene.id] =
          scene.voice ?? project.workflow['voice']?.toString();
      imagePromptDrafts[scene.id] = scene.imagePrompt;
      soundPromptDrafts[scene.id] = scene.soundPrompt;
      videoPromptDrafts[scene.id] = scene.videoPrompt;
      _syncCarouselIndex(scene, 'image');
      _syncCarouselIndex(scene, 'video');
      sceneTabs.putIfAbsent(scene.id, () => 'image');
      sceneExpandedStates.putIfAbsent(scene.id, () => false);
    }
    _syncTaskPolling(project);
  }

  Future<void> _loadProjectsForSelectedWorkflow({
    String? preferredProjectId,
  }) async {
    final workflow = selectedWorkflow;
    if (workflow == null) {
      projects.clear();
      selectedProject = null;
      return;
    }
    final loaded = await _api.listProjects(workflowId: workflow.id);
    projects
      ..clear()
      ..addAll(loaded);
    if (loaded.isEmpty || preferredProjectId == null) {
      selectedProject = null;
      update();
      return;
    }
    final detailed = await _api.loadProject(preferredProjectId);
    _replaceProject(detailed);
    _applySelectedProject(detailed);
  }

  void _acceptProject(ProjectRecord project) {
    if (project.workflowId.isNotEmpty) {
      _replaceWorkflow(
        WorkflowRecord(
          id: project.workflowId,
          title: project.workflowTitle.isEmpty
              ? (selectedWorkflow?.title ?? '')
              : project.workflowTitle,
          description: project.workflowDescription,
          settings: Map<String, dynamic>.from(project.workflow),
          autonomyMode: project.workflowAutonomyMode,
          projectCount:
              _firstWhereOrNull(
                workflows,
                (item) => item.id == project.workflowId,
              )?.projectCount ??
              0,
          createdAt:
              _firstWhereOrNull(
                workflows,
                (item) => item.id == project.workflowId,
              )?.createdAt ??
              DateTime.now(),
          updatedAt: DateTime.now(),
        ),
      );
    }
    _replaceProject(project);
    _applySelectedProject(project);
    final latestDub = project.dubExports.isEmpty
        ? null
        : project.dubExports.last;
    if (latestDub == null) {
      dubExports.remove(project.id);
    } else {
      dubExports[project.id] = latestDub;
    }
    _syncTaskPolling(project);
    errorMessage = null;
    update();
  }

  bool projectHasPendingTasks(ProjectRecord project) => project.tasks.any(
    (task) => task.status == 'todo' || task.status == 'running',
  );

  void _syncTaskPolling(ProjectRecord? project) {
    final activeProject = project;
    if (activeProject == null || !projectHasPendingTasks(activeProject)) {
      _taskPollTimer?.cancel();
      _taskPollTimer = null;
      return;
    }

    if (_taskPollTimer != null && _taskPollTimer!.isActive) {
      return;
    }

    _taskPollTimer = Timer.periodic(
      const Duration(seconds: 2),
      (_) => unawaited(_pollProjectTasks()),
    );
  }

  Future<void> _pollProjectTasks() async {
    final currentProject = selectedProject;
    if (currentProject == null) {
      _taskPollTimer?.cancel();
      _taskPollTimer = null;
      return;
    }
    try {
      final refreshed = await _api.loadProject(currentProject.id);
      _acceptProject(refreshed);
    } catch (_) {
      _taskPollTimer?.cancel();
      _taskPollTimer = null;
    }
  }

  void _syncCarouselIndex(SceneStep scene, String kind) {
    final list = generationsFor(scene, kind);
    if (list.isEmpty) {
      carouselIndexes.remove('${scene.id}:$kind');
      return;
    }
    final selectedId = switch (kind) {
      'image' => scene.selectedImageGenerationId,
      'video' => scene.selectedVideoGenerationId,
      _ => null,
    };
    final selectedIndex = selectedId == null
        ? 0
        : list.indexWhere((item) => item.id == selectedId);
    carouselIndexes['${scene.id}:$kind'] = selectedIndex >= 0
        ? selectedIndex
        : 0;
  }

  Future<void> selectProject(String projectId) async {
    showingWorkflowList = false;
    final local = _firstWhereOrNull(projects, (item) => item.id == projectId);
    if (local != null && local.scenes.isNotEmpty) {
      _applySelectedProject(local);
      update();
      return;
    }
    await _runBusy('select:$projectId', () async {
      final project = await _api.loadProject(projectId);
      _acceptProject(project);
    });
  }

  Future<void> selectWorkflow(
    String workflowId, {
    bool openProjectList = true,
  }) async {
    final local = _firstWhereOrNull(workflows, (item) => item.id == workflowId);
    if (local != null) {
      _applySelectedWorkflow(local);
      showingWorkflowList = false;
      selectedProject = null;
      await _loadProjectsForSelectedWorkflow();
      if (!openProjectList && selectedProject == null) {
        update();
      }
      return;
    }

    await _runBusy('select-workflow:$workflowId', () async {
      final workflow = await _api.loadWorkflow(workflowId);
      _replaceWorkflow(workflow);
      _applySelectedWorkflow(workflow);
      showingWorkflowList = false;
      selectedProject = null;
      await _loadProjectsForSelectedWorkflow();
    });
  }

  void backToWorkflowList() {
    showingWorkflowList = true;
    selectedProject = null;
    _taskPollTimer?.cancel();
    _taskPollTimer = null;
    update();
  }

  void setProjectTitle(String value) {
    projectTitleDraft = value;
    _scheduleProjectTitleAutosave();
  }

  void setProjectAgentDraft(String value) {
    projectAgentDraft = value;
    update();
  }

  void setProjectScript(String value) {
    projectScriptDraft = value;
  }

  void setWorkflowTitle(String value) {
    workflowTitleDraft = value;
  }

  void setWorkflowDescription(String value) {
    workflowDescriptionDraft = value;
  }

  void setNativeTitle(String value) {
    nativeTitleDraft = value;
  }

  void setNativeDescription(String value) {
    nativeDescriptionDraft = value;
  }

  void setWorkflowField(String key, dynamic value) {
    workflowDraft[key] = value;
    update();
  }

  List<String> _librarySelectionIds(String kind) {
    final key = kind == 'location'
        ? 'libraryLocationIds'
        : 'libraryCharacterIds';
    return (workflowDraft[key] as List? ?? const [])
        .map((item) => item.toString())
        .where((item) => item.trim().isNotEmpty)
        .toSet()
        .toList();
  }

  List<LibraryItem> libraryItemsForKind(String kind) {
    final filtered = kind == 'asset'
        ? List<LibraryItem>.from(libraryItems)
        : libraryItems.where((item) => item.kind == kind).toList();
    filtered.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return filtered;
  }

  LibraryItem? get editingLibraryItem => editingLibraryItemId == null
      ? null
      : _firstWhereOrNull(
          libraryItems,
          (item) => item.id == editingLibraryItemId,
        );

  bool isLibraryItemSelected(LibraryItem item) {
    return _librarySelectionIds(item.kind).contains(item.id);
  }

  void setLibraryItemKind(String value) {
    libraryItemKindDraft = value;
    update();
  }

  void setLibraryItemName(String value) {
    libraryItemNameDraft = value;
  }

  void setLibraryItemDescription(String value) {
    libraryItemDescriptionDraft = value;
  }

  Future<void> pickLibraryAsset() async {
    try {
      debugPrint('[VideoGeneratorController] Starting library asset pick.');
      final picked = await pickLibraryImageAsset();
      if (picked == null) {
        debugPrint('[VideoGeneratorController] Library asset pick cancelled.');
        return;
      }
      pickedLibraryAsset = picked;
      errorMessage = null;
      debugPrint(
        '[VideoGeneratorController] Library asset picked name=${picked.fileName} mimeType=${picked.mimeType} bytes=${picked.bytes.length}',
      );
      update();
    } catch (error, trace) {
      errorMessage = 'Failed to load image asset: $error';
      debugPrint('[VideoGeneratorController] library asset pick error: $error');
      debugPrintStack(
        label: '[VideoGeneratorController] library asset pick stack',
        stackTrace: trace,
      );
      update();
    }
  }

  void clearLibraryAsset() {
    pickedLibraryAsset = null;
    update();
  }

  void startLibraryItemEditing(LibraryItem item) {
    editingLibraryItemId = item.id;
    libraryItemKindDraft = item.kind;
    libraryItemNameDraft = item.name;
    libraryItemDescriptionDraft = item.description;
    pickedLibraryAsset = null;
    update();
  }

  void cancelLibraryItemEditing() {
    editingLibraryItemId = null;
    libraryItemKindDraft = 'asset';
    libraryItemNameDraft = '';
    libraryItemDescriptionDraft = '';
    pickedLibraryAsset = null;
    update();
  }

  void setDubTargetLanguage(String value) {
    dubTargetLanguageDraft = value;
    update();
  }

  void setSceneNarration(String sceneId, String value) {
    narrationDrafts[sceneId] = value;
  }

  void setSceneVoice(String sceneId, String? value) {
    sceneVoiceDrafts[sceneId] = value;
  }

  void setSceneImagePrompt(String sceneId, String value) {
    imagePromptDrafts[sceneId] = value;
  }

  void setSceneVideoPrompt(String sceneId, String value) {
    videoPromptDrafts[sceneId] = value;
  }

  void setSceneSoundPrompt(String sceneId, String value) {
    soundPromptDrafts[sceneId] = value;
  }

  List<GenerationAsset> generationsFor(SceneStep scene, String kind) {
    final list = scene.generations.where((item) => item.kind == kind).toList();
    list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return list;
  }

  GenerationAsset? currentCarouselGeneration(SceneStep scene, String kind) {
    final list = generationsFor(scene, kind);
    if (list.isEmpty) return null;
    final index = carouselIndexes['${scene.id}:$kind'] ?? 0;
    final safeIndex = index.clamp(0, list.length - 1);
    return list[safeIndex];
  }

  GenerationAsset? selectedGeneration(SceneStep scene, String kind) {
    final selectedId = switch (kind) {
      'image' => scene.selectedImageGenerationId,
      'audio' => scene.selectedAudioGenerationId,
      'sound' => scene.selectedSoundGenerationId,
      'video' => scene.selectedVideoGenerationId,
      _ => null,
    };
    if (selectedId == null) return null;
    return _firstWhereOrNull(
      scene.generations,
      (item) => item.id == selectedId,
    );
  }

  void cycleCarousel(SceneStep scene, String kind, int delta) {
    final list = generationsFor(scene, kind);
    if (list.isEmpty) return;
    final key = '${scene.id}:$kind';
    final current = carouselIndexes[key] ?? 0;
    carouselIndexes[key] = (current + delta) % list.length;
    if ((carouselIndexes[key] ?? 0) < 0) {
      carouselIndexes[key] = list.length - 1;
    }
    update();
  }

  void setCarouselIndex(SceneStep scene, String kind, int index) {
    carouselIndexes['${scene.id}:$kind'] = index;
    update();
  }

  String sceneTab(SceneStep scene) => sceneTabs[scene.id] ?? 'image';

  void setSceneTab(SceneStep scene, String value) {
    sceneTabs[scene.id] = value;
    update();
  }

  bool isSceneExpanded(SceneStep scene) =>
      sceneExpandedStates[scene.id] ?? false;

  void toggleSceneExpanded(SceneStep scene) {
    sceneExpandedStates[scene.id] = !isSceneExpanded(scene);
    update();
  }

  Future<void> _persistSceneDraftsIfNeeded(SceneStep scene) async {
    final narration = narrationDrafts[scene.id] ?? scene.narrationText;
    final voice =
        sceneVoiceDrafts[scene.id] ??
        scene.voice ??
        workflowDraft['voice']?.toString();
    final imagePrompt = imagePromptDrafts[scene.id] ?? scene.imagePrompt;
    final soundPrompt = soundPromptDrafts[scene.id] ?? scene.soundPrompt;
    final videoPrompt = videoPromptDrafts[scene.id] ?? scene.videoPrompt;
    if (narration == scene.narrationText &&
        voice == (scene.voice ?? workflowDraft['voice']?.toString()) &&
        imagePrompt == scene.imagePrompt &&
        soundPrompt == scene.soundPrompt &&
        videoPrompt == scene.videoPrompt) {
      return;
    }
    final updated = await _api.updateScene(
      scene.id,
      narrationText: narration,
      voice: voice,
      imagePrompt: imagePrompt,
      soundPrompt: soundPrompt,
      videoPrompt: videoPrompt,
      estimatedDurationSeconds: scene.estimatedDurationSeconds,
    );
    _acceptProject(updated);
  }

  GenerationAsset? latestFailedGeneration(SceneStep scene) {
    final failed = scene.generations
        .where((item) => item.status == 'failed')
        .toList();
    if (failed.isEmpty) return null;
    failed.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    final latestFailure = failed.first;

    final success = scene.generations
        .where((item) => item.status == 'success')
        .toList();
    if (success.isEmpty) return latestFailure;
    success.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    if (success.first.createdAt.isAfter(latestFailure.createdAt)) {
      return null;
    }
    return latestFailure;
  }

  String sceneVisualState(SceneStep scene) {
    if (latestFailedGeneration(scene) != null) return 'error';
    if (scene.selectedVideoGenerationId != null) {
      return 'ready';
    }
    return 'editing';
  }

  bool _projectDraftsChanged(ProjectRecord project) {
    if (project.title != projectTitleDraft) return true;
    if (project.scriptText != projectScriptDraft) return true;
    return jsonEncode(project.workflow) != jsonEncode(workflowDraft);
  }

  Future<void> _persistProjectDraftsIfNeeded() async {
    final project = selectedProject;
    if (project == null) return;
    if (!_projectDraftsChanged(project)) return;
    final updated = await _api.updateProject(
      project.id,
      title: projectTitleDraft,
      scriptText: projectScriptDraft,
      workflow: Map<String, dynamic>.from(workflowDraft),
      sourceLanguage:
          workflowDraft['language']?.toString() ?? project.sourceLanguage,
      projectLanguage:
          workflowDraft['language']?.toString() ?? project.projectLanguage,
    );
    _acceptProject(updated);
  }

  bool nativeMetadataChanged(ProjectRecord project) {
    return nativeTitleDraft != project.nativeTitle ||
        nativeDescriptionDraft != project.nativeDescription;
  }

  Future<void> saveNativeDubMetadata() async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('save-native-dub-metadata:${project.id}', () async {
      final updated = await _api.updateProject(
        project.id,
        title: projectTitleDraft,
        scriptText: projectScriptDraft,
        workflow: Map<String, dynamic>.from(workflowDraft),
        sourceLanguage:
            workflowDraft['language']?.toString() ?? project.sourceLanguage,
        projectLanguage:
            workflowDraft['language']?.toString() ?? project.projectLanguage,
        nativeTitle: nativeTitleDraft,
        nativeDescription: nativeDescriptionDraft,
      );
      _acceptProject(updated);
    });
  }

  Future<void> saveNativeThumbnail(ThumbnailData thumbnail) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('save-native-thumbnail:${project.id}', () async {
      final updated = await _api.updateProject(
        project.id,
        title: projectTitleDraft,
        scriptText: projectScriptDraft,
        workflow: Map<String, dynamic>.from(workflowDraft),
        sourceLanguage:
            workflowDraft['language']?.toString() ?? project.sourceLanguage,
        projectLanguage:
            workflowDraft['language']?.toString() ?? project.projectLanguage,
        nativeTitle: nativeTitleDraft,
        nativeDescription: nativeDescriptionDraft,
        thumbnail: thumbnail.toJson(),
      );
      _acceptProject(updated);
    });
  }

  Future<void> generateNativeThumbnail({
    required String extraPrompt,
    required String imageModel,
  }) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('generate-native-thumbnail:${project.id}', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.generateNativeThumbnail(
        project.id,
        extraPrompt: extraPrompt,
        imageModel: imageModel,
      );
      _acceptProject(updated);
    });
  }

  Future<void> regenerateNativeThumbnailImage({
    required String extraPrompt,
    required String imageModel,
  }) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('regen-native-thumbnail:${project.id}', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.regenerateNativeThumbnailImage(
        project.id,
        extraPrompt: extraPrompt,
        imageModel: imageModel,
      );
      _acceptProject(updated);
    });
  }

  Future<String> loadRemoteText(String url) {
    return _api.fetchPlainText(url);
  }

  void _scheduleProjectTitleAutosave() {
    _projectTitleAutosaveTimer?.cancel();
    _projectTitleAutosaveTimer = Timer(
      const Duration(milliseconds: 180),
      () => unawaited(_persistProjectTitleAutosave()),
    );
  }

  Future<void> _persistProjectTitleAutosave() async {
    final project = selectedProject;
    if (project == null) return;

    if (_projectTitleAutosaveInFlight) {
      _projectTitleAutosaveQueued = true;
      return;
    }

    final normalizedTitle = projectTitleDraft;
    if (project.title == normalizedTitle) {
      return;
    }

    _projectTitleAutosaveInFlight = true;
    try {
      final updated = await _api.updateProject(
        project.id,
        title: normalizedTitle,
        scriptText: projectScriptDraft,
        workflow: Map<String, dynamic>.from(workflowDraft),
        sourceLanguage:
            workflowDraft['language']?.toString() ?? project.sourceLanguage,
        projectLanguage:
            workflowDraft['language']?.toString() ?? project.projectLanguage,
      );
      _acceptProject(updated);
    } catch (error, trace) {
      errorMessage = error.toString();
      debugPrint(
        '[VideoGeneratorController] project title autosave error: $error',
      );
      debugPrint('$trace');
      update();
    } finally {
      _projectTitleAutosaveInFlight = false;
      if (_projectTitleAutosaveQueued) {
        _projectTitleAutosaveQueued = false;
        _scheduleProjectTitleAutosave();
      }
    }
  }

  Future<void> createProject() async {
    final workflow = selectedWorkflow;
    if (workflow == null) return;
    await _runBusy('create-project', () async {
      final project = await _api.createProject(
        title: '',
        scriptText: '',
        workflowId: workflow.id,
        workflow: Map<String, dynamic>.from(workflowDraft),
      );
      await _reloadWorkflows(preferredWorkflowId: workflow.id);
      _acceptProject(project);
      await _loadProjectsForSelectedWorkflow(preferredProjectId: project.id);
    });
  }

  Future<void> createWorkflow() async {
    final defaults = Map<String, dynamic>.from(
      config?.defaults ?? const <String, dynamic>{},
    );
    await _runBusy('create-workflow', () async {
      final workflow = await _api.createWorkflow(
        title: '',
        description: '',
        settings: defaults,
        autonomyMode:
            defaults['autonomyMode']?.toString() ?? 'can_ask_questions',
      );
      _replaceWorkflow(workflow);
      _applySelectedWorkflow(workflow);
      projects.clear();
      selectedProject = null;
      showingWorkflowList = false;
      update();
    });
  }

  Future<void> duplicateWorkflow() async {
    final workflow = selectedWorkflow;
    if (workflow == null) return;
    await _runBusy('duplicate-workflow:${workflow.id}', () async {
      final duplicated = await _api.createWorkflow(
        title:
            '${workflowTitleDraft.isEmpty ? workflow.title : workflowTitleDraft} Copy',
        description: workflowDescriptionDraft,
        settings: Map<String, dynamic>.from(workflowDraft),
        autonomyMode:
            workflowDraft['autonomyMode']?.toString() ?? workflow.autonomyMode,
      );
      _replaceWorkflow(duplicated);
      _applySelectedWorkflow(duplicated);
      projects.clear();
      selectedProject = null;
      showingWorkflowList = false;
      update();
    });
  }

  Future<void> saveWorkflow() async {
    final workflow = selectedWorkflow;
    if (workflow == null) return;
    await _runBusy('save-workflow:${workflow.id}', () async {
      final updated = await _api.updateWorkflow(
        workflow.id,
        title: workflowTitleDraft,
        description: workflowDescriptionDraft,
        settings: Map<String, dynamic>.from(workflowDraft),
        autonomyMode:
            workflowDraft['autonomyMode']?.toString() ?? workflow.autonomyMode,
      );
      _replaceWorkflow(updated);
      _applySelectedWorkflow(updated);
      await _reloadWorkflows(preferredWorkflowId: updated.id);
      await _loadProjectsForSelectedWorkflow(
        preferredProjectId: selectedProject?.id,
      );
    });
  }

  Future<void> saveProject() async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('save-project', () async {
      await _persistProjectDraftsIfNeeded();
    });
  }

  Future<void> deleteSelectedProject() async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('delete-project:${project.id}', () async {
      final sceneIds = project.scenes.map((scene) => scene.id).toSet();
      await _api.deleteProject(project.id);
      await _reloadWorkflows(preferredWorkflowId: selectedWorkflow?.id);
      projects.removeWhere((item) => item.id == project.id);
      narrationDrafts.removeWhere((key, _) => sceneIds.contains(key));
      sceneVoiceDrafts.removeWhere((key, _) => sceneIds.contains(key));
      imagePromptDrafts.removeWhere((key, _) => sceneIds.contains(key));
      soundPromptDrafts.removeWhere((key, _) => sceneIds.contains(key));
      videoPromptDrafts.removeWhere((key, _) => sceneIds.contains(key));
      carouselIndexes.removeWhere((key, _) {
        final sceneId = key.split(':').first;
        return sceneIds.contains(sceneId);
      });
      sceneTabs.removeWhere((key, _) => sceneIds.contains(key));
      sceneExpandedStates.removeWhere((key, _) => sceneIds.contains(key));
      if (projects.isEmpty) {
        selectedProject = null;
        _applySelectedWorkflow(selectedWorkflow!);
      } else {
        final next = await _api.loadProject(projects.first.id);
        _replaceProject(next);
        _applySelectedProject(next);
      }
      errorMessage = null;
      update();
    });
  }

  Future<void> planScenes() async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('plan-scenes', () async {
      await _persistProjectDraftsIfNeeded();
      final planned = await _api.planScenes(
        project.id,
        scriptText: projectScriptDraft,
        workflow: Map<String, dynamic>.from(workflowDraft),
      );
      _acceptProject(planned);
    });
  }

  Future<void> sendProjectAgentMessage() async {
    final project = selectedProject;
    final instruction = projectAgentDraft.trim();
    if (project == null || instruction.isEmpty) return;

    await _runBusy('project-agent-chat:${project.id}', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.sendProjectChatInstruction(
        project.id,
        instruction: instruction,
        workflow: Map<String, dynamic>.from(workflowDraft),
      );
      projectAgentDraft = '';
      _acceptProject(updated);
    });
  }

  Future<void> saveScene(SceneStep scene) async {
    await _runBusy('scene-save:${scene.id}', () async {
      await _persistProjectDraftsIfNeeded();
      await _persistSceneDraftsIfNeeded(scene);
    });
  }

  Future<void> generateImage(SceneStep scene) async {
    await _runBusy('scene-image:${scene.id}', () async {
      await _persistProjectDraftsIfNeeded();
      await _persistSceneDraftsIfNeeded(scene);
      final updated = await _api.generateImage(
        scene.id,
        prompt: imagePromptDrafts[scene.id] ?? scene.imagePrompt,
      );
      _acceptProject(updated);
    });
  }

  Future<void> generateAudio(SceneStep scene) async {
    await _runBusy('scene-audio:${scene.id}', () async {
      await _persistProjectDraftsIfNeeded();
      await _persistSceneDraftsIfNeeded(scene);
      final updated = await _api.generateAudio(
        scene.id,
        text: narrationDrafts[scene.id] ?? scene.narrationText,
        voice:
            sceneVoiceDrafts[scene.id] ??
            scene.voice ??
            workflowDraft['voice']?.toString(),
      );
      _acceptProject(updated);
    });
  }

  Future<void> generateSound(SceneStep scene) async {
    await _runBusy('scene-sound:${scene.id}', () async {
      await _persistProjectDraftsIfNeeded();
      await _persistSceneDraftsIfNeeded(scene);
      final updated = await _api.generateSound(
        scene.id,
        prompt: soundPromptDrafts[scene.id] ?? scene.soundPrompt,
      );
      _acceptProject(updated);
    });
  }

  Future<void> generateVideo(SceneStep scene) async {
    await _runBusy('scene-video:${scene.id}', () async {
      await _persistProjectDraftsIfNeeded();
      await _persistSceneDraftsIfNeeded(scene);
      final updated = await _api.generateVideo(
        scene.id,
        prompt: videoPromptDrafts[scene.id] ?? scene.videoPrompt,
        imageGenerationId: selectedGeneration(scene, 'image')?.id,
        audioGenerationId: selectedGeneration(scene, 'audio')?.id,
        soundGenerationId: selectedGeneration(scene, 'sound')?.id,
      );
      _acceptProject(updated);
    });
  }

  Future<void> pickGeneration(
    SceneStep scene,
    String kind,
    GenerationAsset generation,
  ) async {
    await _runBusy('select:$kind:${scene.id}', () async {
      final updated = await _api.selectGeneration(
        scene.id,
        kind,
        generation.id,
      );
      _acceptProject(updated);
    });
  }

  Future<void> assembleProject() async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('assemble-project', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.assembleProject(project.id);
      _acceptProject(updated);
      final url = updated.finalVideoUrl;
      if (url != null && url.isNotEmpty) {
        triggerBrowserDownload(
          url,
          _safeDownloadName(
            updated.title,
            languageCode: updated.projectLanguage,
            languageLabel:
                updated.workflow['languageLabel']?.toString() ??
                updated.projectLanguage,
            descriptor: 'assembled video',
          ),
        );
      }
    });
  }

  DubExportRecord? dubExportFor(ProjectRecord project) =>
      dubExports[project.id];

  Future<void> createDubExport() async {
    final project = selectedProject;
    if (project == null) return;
    final options = config?.languages ?? const <LanguageOption>[];
    final target = _firstWhereOrNull(
      options,
      (item) => item.code == dubTargetLanguageDraft,
    );
    if (target == null) {
      errorMessage = 'Choose a target dub language first.';
      update();
      return;
    }

    await _runBusy('dub-export:${project.id}', () async {
      await _persistProjectDraftsIfNeeded();
      final export = await _api.createDubExport(
        project.id,
        targetLanguage: target.code,
        targetLanguageLabel: target.label,
      );
      final refreshed = await _api.loadProject(project.id);
      _acceptProject(refreshed);
      dubExports[project.id] = export;
    });
  }

  Future<void> localizeDubThumbnail(DubExportRecord export) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('localize-dub-thumbnail:${export.id}', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.localizeDubThumbnail(project.id, export.id);
      _acceptProject(updated);
    });
  }

  Future<void> saveDubThumbnail(
    DubExportRecord export,
    ThumbnailData thumbnail,
  ) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('save-dub-thumbnail:${export.id}', () async {
      final updated = await _api.updateDubThumbnail(
        project.id,
        export.id,
        thumbnail: thumbnail.toJson(),
      );
      _acceptProject(updated);
    });
  }

  Future<void> regenerateDubThumbnailImage(
    DubExportRecord export, {
    required String extraPrompt,
    required String imageModel,
  }) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('regen-dub-thumbnail:${export.id}', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.regenerateDubThumbnailImage(
        project.id,
        export.id,
        extraPrompt: extraPrompt,
        imageModel: imageModel,
      );
      _acceptProject(updated);
    });
  }

  Future<void> resetDubThumbnail(DubExportRecord export) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('reset-dub-thumbnail:${export.id}', () async {
      final updated = await _api.resetDubThumbnail(project.id, export.id);
      _acceptProject(updated);
    });
  }

  void downloadDubAudio(ProjectRecord project, [DubExportRecord? record]) {
    final export = record ?? dubExports[project.id];
    final url = export?.audioUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'mp3',
        languageCode: export!.targetLanguage,
        languageLabel: export.targetLanguageLabel,
        descriptor: 'dub audio',
      ),
    );
  }

  void downloadDubVideo(ProjectRecord project, [DubExportRecord? record]) {
    final export = record ?? dubExports[project.id];
    final url = export?.videoUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'mp4',
        languageCode: export!.targetLanguage,
        languageLabel: export.targetLanguageLabel,
        descriptor: 'dub video',
      ),
    );
  }

  void downloadDubManifest(ProjectRecord project, [DubExportRecord? record]) {
    final export = record ?? dubExports[project.id];
    final url = export?.manifestUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'json',
        languageCode: export!.targetLanguage,
        languageLabel: export.targetLanguageLabel,
        descriptor: 'dub manifest',
      ),
    );
  }

  void downloadDubSubtitle(ProjectRecord project, [DubExportRecord? record]) {
    final export = record ?? dubExports[project.id];
    final url = export?.subtitleUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'srt',
        languageCode: export!.targetLanguage,
        languageLabel: export.targetLanguageLabel,
        descriptor: 'dub subtitles',
      ),
    );
  }

  void downloadNativeDubAudio(ProjectRecord project) {
    final url = project.finalAudioUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'mp3',
        languageCode: project.projectLanguage,
        languageLabel:
            project.workflow['languageLabel']?.toString() ??
            project.projectLanguage,
        descriptor: 'native audio',
      ),
    );
  }

  void downloadNativeDubVideo(ProjectRecord project) {
    final url = project.finalVideoUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'mp4',
        languageCode: project.projectLanguage,
        languageLabel:
            project.workflow['languageLabel']?.toString() ??
            project.projectLanguage,
        descriptor: 'native video',
      ),
    );
  }

  void downloadNativeDubSubtitle(ProjectRecord project) {
    final url = project.nativeSubtitlesUrl;
    if (url == null || url.isEmpty) return;
    triggerBrowserDownload(
      url,
      _safeDownloadNameWithExtension(
        project.title,
        'srt',
        languageCode: project.projectLanguage,
        languageLabel:
            project.workflow['languageLabel']?.toString() ??
            project.projectLanguage,
        descriptor: 'native subtitles',
      ),
    );
  }

  Future<void> insertScene(String? afterSceneId) async {
    final project = selectedProject;
    if (project == null) return;
    await _runBusy('insert-scene:${afterSceneId ?? 'start'}', () async {
      await _persistProjectDraftsIfNeeded();
      final updated = await _api.insertScene(
        project.id,
        afterSceneId: afterSceneId,
      );
      _acceptProject(updated);
    });
  }

  Future<void> deleteScene(SceneStep scene) async {
    await _runBusy('delete-scene:${scene.id}', () async {
      final updated = await _api.deleteScene(scene.id);
      narrationDrafts.remove(scene.id);
      sceneVoiceDrafts.remove(scene.id);
      imagePromptDrafts.remove(scene.id);
      soundPromptDrafts.remove(scene.id);
      videoPromptDrafts.remove(scene.id);
      carouselIndexes.removeWhere((key, _) => key.startsWith('${scene.id}:'));
      sceneTabs.remove(scene.id);
      sceneExpandedStates.remove(scene.id);
      sceneAgentMessages.remove(scene.id);
      _acceptProject(updated);
    });
  }

  Future<void> createLibraryItem() async {
    final project = selectedProject;
    final asset = pickedLibraryAsset;
    final currentEditingItem = editingLibraryItem;
    if (project == null) return;
    if (libraryItemNameDraft.trim().isEmpty) {
      errorMessage = 'Library item name is required.';
      update();
      return;
    }
    if (currentEditingItem == null && asset == null) {
      errorMessage = 'Pick an image asset first.';
      update();
      return;
    }

    await _runBusy('save-library-item', () async {
      if (currentEditingItem != null) {
        final updatedItem = await _api.updateLibraryItem(
          currentEditingItem.id,
          name: libraryItemNameDraft.trim(),
          description: libraryItemDescriptionDraft.trim(),
          assetBase64: asset?.base64Data,
          mimeType: asset?.mimeType,
        );
        libraryItems.removeWhere((item) => item.id == updatedItem.id);
        libraryItems.insert(0, updatedItem);
      } else {
        final created = await _api.createLibraryItem(
          kind: libraryItemKindDraft,
          name: libraryItemNameDraft.trim(),
          description: libraryItemDescriptionDraft.trim(),
          assetBase64: asset!.base64Data,
          mimeType: asset.mimeType,
        );
        libraryItems.removeWhere((item) => item.id == created.id);
        libraryItems.insert(0, created);
        final key = created.kind == 'location'
            ? 'libraryLocationIds'
            : 'libraryCharacterIds';
        final nextIds = {
          ..._librarySelectionIds(created.kind),
          created.id,
        }.toList();
        workflowDraft[key] = nextIds;
        await _persistProjectDraftsIfNeeded();
      }

      final projectId = selectedProject?.id;
      if (projectId != null) {
        final refreshed = await _api.loadProject(projectId);
        _acceptProject(refreshed);
      }
      cancelLibraryItemEditing();
    });
  }

  List<SceneAgentMessage> sceneAgentMessagesFor(String sceneId) =>
      sceneAgentMessages[sceneId] ?? const <SceneAgentMessage>[];

  void _appendSceneAgentMessage(String sceneId, SceneAgentMessage message) {
    final current = List<SceneAgentMessage>.from(
      sceneAgentMessages[sceneId] ?? const <SceneAgentMessage>[],
    )..add(message);
    if (current.length > 12) {
      current.removeRange(0, current.length - 12);
    }
    sceneAgentMessages[sceneId] = current;
    update();
  }

  Future<bool> runSceneAgent(SceneStep scene, String instruction) async {
    final trimmedInstruction = instruction.trim();
    if (trimmedInstruction.isEmpty) {
      return false;
    }

    _appendSceneAgentMessage(
      scene.id,
      SceneAgentMessage(
        role: 'user',
        text: trimmedInstruction,
        createdAt: DateTime.now(),
      ),
    );

    var success = false;
    await _runBusy('scene-agent:${scene.id}', () async {
      await _persistProjectDraftsIfNeeded();
      await _persistSceneDraftsIfNeeded(scene);
      final rewritten = await _api.rewriteSceneWithAgent(
        scene.id,
        instruction: trimmedInstruction,
      );
      _acceptProject(rewritten.project);
      _appendSceneAgentMessage(
        scene.id,
        SceneAgentMessage(
          role: 'assistant',
          text: const JsonEncoder.withIndent('  ').convert(rewritten.stepJson),
          createdAt: DateTime.now(),
        ),
      );
      success = true;
    });

    if (!success && errorMessage != null) {
      _appendSceneAgentMessage(
        scene.id,
        SceneAgentMessage(
          role: 'assistant',
          text: errorMessage!,
          createdAt: DateTime.now(),
          isError: true,
        ),
      );
    }

    return success;
  }

  Future<void> toggleLibraryItemSelection(
    LibraryItem item,
    bool selected,
  ) async {
    await _runBusy('library-select:${item.id}', () async {
      final key = item.kind == 'location'
          ? 'libraryLocationIds'
          : 'libraryCharacterIds';
      final nextIds = _librarySelectionIds(item.kind).toList();
      if (selected) {
        if (!nextIds.contains(item.id)) {
          nextIds.add(item.id);
        }
      } else {
        nextIds.removeWhere((id) => id == item.id);
      }
      workflowDraft[key] = nextIds;
      await _persistProjectDraftsIfNeeded();
    });
  }

  Future<void> _runBusy(String key, Future<void> Function() action) async {
    busyKeys.add(key);
    errorMessage = null;
    update();
    try {
      await action();
    } catch (error, trace) {
      errorMessage = error.toString();
      debugPrint('[VideoGeneratorController] action error: $error');
      debugPrint('$trace');
      final projectId = selectedProject?.id;
      if (projectId != null) {
        try {
          final refreshed = await _api.loadProject(projectId);
          _acceptProject(refreshed);
        } catch (_) {}
      }
      update();
    } finally {
      busyKeys.remove(key);
      update();
    }
  }
}
