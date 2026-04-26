import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/video_generator_models.dart';

class VideoGeneratorApi {
  VideoGeneratorApi({http.Client? client}) : _client = client ?? http.Client();

  final http.Client _client;

  Uri _uri(String path) => Uri.parse('${Uri.base.origin}$path');

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final uri = _uri(path);
    final request = http.Request(method, uri);
    request.headers['content-type'] = 'application/json';
    if (body != null) {
      request.body = jsonEncode(body);
    }

    final streamed = await _client.send(request);
    final response = await http.Response.fromStream(streamed);
    final decoded = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(decoded['error']?.toString() ?? 'Request failed.');
    }
    if (decoded['ok'] != true) {
      throw Exception(
        decoded['error']?.toString() ?? 'Server rejected request.',
      );
    }
    return decoded;
  }

  Future<String> fetchPlainText(String url) async {
    final response = await _client.get(Uri.parse(url));
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception('Failed to load text asset.');
    }
    return response.body;
  }

  Future<AppConfigData> loadConfig() async {
    final json = await _request('GET', '/api/config');
    return AppConfigData.fromJson(
      Map<String, dynamic>.from(json['config'] as Map),
    );
  }

  Future<List<WorkflowRecord>> listWorkflows() async {
    final json = await _request('GET', '/api/workflows');
    return (json['workflows'] as List? ?? const [])
        .map(
          (item) =>
              WorkflowRecord.fromJson(Map<String, dynamic>.from(item as Map)),
        )
        .toList();
  }

  Future<WorkflowRecord> createWorkflow({
    required String title,
    required String description,
    required Map<String, dynamic> settings,
    required String autonomyMode,
  }) async {
    final json = await _request(
      'POST',
      '/api/workflows',
      body: {
        'title': title,
        'description': description,
        'workflow': settings,
        'autonomyMode': autonomyMode,
      },
    );
    return WorkflowRecord.fromJson(
      Map<String, dynamic>.from(json['workflow'] as Map),
    );
  }

  Future<WorkflowRecord> loadWorkflow(String workflowId) async {
    final json = await _request('GET', '/api/workflows/$workflowId');
    return WorkflowRecord.fromJson(
      Map<String, dynamic>.from(json['workflow'] as Map),
    );
  }

  Future<WorkflowRecord> updateWorkflow(
    String workflowId, {
    required String title,
    required String description,
    required Map<String, dynamic> settings,
    required String autonomyMode,
  }) async {
    final json = await _request(
      'PUT',
      '/api/workflows/$workflowId',
      body: {
        'title': title,
        'description': description,
        'workflow': settings,
        'autonomyMode': autonomyMode,
      },
    );
    return WorkflowRecord.fromJson(
      Map<String, dynamic>.from(json['workflow'] as Map),
    );
  }

  Future<void> deleteWorkflow(String workflowId) async {
    await _request('DELETE', '/api/workflows/$workflowId');
  }

  Future<List<ProjectRecord>> listProjects({String? workflowId}) async {
    final suffix = workflowId == null || workflowId.isEmpty
        ? ''
        : '?workflowId=$workflowId';
    final json = await _request('GET', '/api/projects$suffix');
    return (json['projects'] as List? ?? const [])
        .map(
          (item) =>
              ProjectRecord.fromJson(Map<String, dynamic>.from(item as Map)),
        )
        .toList();
  }

  Future<List<LibraryItem>> loadLibrary({String? kind}) async {
    final suffix = kind == null || kind.isEmpty ? '' : '?kind=$kind';
    final json = await _request('GET', '/api/library$suffix');
    return (json['items'] as List? ?? const [])
        .map(
          (item) =>
              LibraryItem.fromJson(Map<String, dynamic>.from(item as Map)),
        )
        .toList();
  }

  Future<LibraryItem> createLibraryItem({
    required String kind,
    required String name,
    required String description,
    required String assetBase64,
    required String mimeType,
  }) async {
    final json = await _request(
      'POST',
      '/api/library',
      body: {
        'kind': kind,
        'name': name,
        'description': description,
        'assetBase64': assetBase64,
        'mimeType': mimeType,
      },
    );
    return LibraryItem.fromJson(Map<String, dynamic>.from(json['item'] as Map));
  }

  Future<LibraryItem> updateLibraryItem(
    String itemId, {
    required String name,
    required String description,
    String? assetBase64,
    String? mimeType,
  }) async {
    final json = await _request(
      'PUT',
      '/api/library/$itemId',
      body: {
        'name': name,
        'description': description,
        ...?assetBase64 == null ? null : {'assetBase64': assetBase64},
        ...?mimeType == null ? null : {'mimeType': mimeType},
      },
    );
    return LibraryItem.fromJson(Map<String, dynamic>.from(json['item'] as Map));
  }

  Future<ProjectRecord> createProject({
    required String title,
    required String scriptText,
    required String workflowId,
    Map<String, dynamic>? workflow,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects',
      body: {
        'title': title,
        'scriptText': scriptText,
        'workflowId': workflowId,
        ...?workflow == null ? null : {'workflow': workflow},
      },
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> loadProject(String projectId) async {
    final json = await _request('GET', '/api/projects/$projectId');
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> updateProject(
    String projectId, {
    String? workflowId,
    required String title,
    required String scriptText,
    required Map<String, dynamic> workflow,
    required String sourceLanguage,
    required String projectLanguage,
    String? status,
    String? nativeTitle,
    String? nativeDescription,
    Map<String, dynamic>? thumbnail,
  }) async {
    final json = await _request(
      'PUT',
      '/api/projects/$projectId',
      body: {
        ...?workflowId == null ? null : {'workflowId': workflowId},
        'title': title,
        'scriptText': scriptText,
        'workflow': workflow,
        'sourceLanguage': sourceLanguage,
        'projectLanguage': projectLanguage,
        ...?status == null ? null : {'status': status},
        ...?nativeTitle == null ? null : {'nativeTitle': nativeTitle},
        ...?nativeDescription == null
            ? null
            : {'nativeDescription': nativeDescription},
        ...?thumbnail == null ? null : {'thumbnail': thumbnail},
      },
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<void> deleteProject(String projectId) async {
    await _request('DELETE', '/api/projects/$projectId');
  }

  Future<ProjectRecord> planScenes(
    String projectId, {
    required String scriptText,
    required Map<String, dynamic> workflow,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/plan-scenes',
      body: {'scriptText': scriptText, 'workflow': workflow},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> sendProjectChatInstruction(
    String projectId, {
    required String instruction,
    required Map<String, dynamic> workflow,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/chat',
      body: {'instruction': instruction, 'workflow': workflow},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> updateScene(
    String sceneId, {
    required String narrationText,
    required String? voice,
    required String imagePrompt,
    required String soundPrompt,
    required String videoPrompt,
    required double estimatedDurationSeconds,
  }) async {
    final json = await _request(
      'PATCH',
      '/api/scenes/$sceneId',
      body: {
        'narrationText': narrationText,
        'voice': voice,
        'imagePrompt': imagePrompt,
        'soundPrompt': soundPrompt,
        'videoPrompt': videoPrompt,
        'estimatedDurationSeconds': estimatedDurationSeconds,
      },
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<SceneAgentRewriteResult> rewriteSceneWithAgent(
    String sceneId, {
    required String instruction,
  }) async {
    final json = await _request(
      'POST',
      '/api/scenes/$sceneId/agent-rewrite',
      body: {'instruction': instruction},
    );
    return SceneAgentRewriteResult.fromJson(json);
  }

  Future<ProjectRecord> generateImage(
    String sceneId, {
    required String prompt,
  }) async {
    final json = await _request(
      'POST',
      '/api/scenes/$sceneId/images',
      body: {'prompt': prompt},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> generateAudio(
    String sceneId, {
    required String text,
    required String? voice,
  }) async {
    final json = await _request(
      'POST',
      '/api/scenes/$sceneId/audios',
      body: {'text': text, 'voice': voice},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> generateSound(
    String sceneId, {
    required String prompt,
  }) async {
    final json = await _request(
      'POST',
      '/api/scenes/$sceneId/sounds',
      body: {'prompt': prompt},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> generateVideo(
    String sceneId, {
    required String prompt,
    String? imageGenerationId,
    String? audioGenerationId,
    String? soundGenerationId,
  }) async {
    final json = await _request(
      'POST',
      '/api/scenes/$sceneId/videos',
      body: {
        'prompt': prompt,
        ...?imageGenerationId == null
            ? null
            : {'imageGenerationId': imageGenerationId},
        ...?audioGenerationId == null
            ? null
            : {'audioGenerationId': audioGenerationId},
        ...?soundGenerationId == null
            ? null
            : {'soundGenerationId': soundGenerationId},
      },
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> selectGeneration(
    String sceneId,
    String kind,
    String generationId,
  ) async {
    final json = await _request(
      'POST',
      '/api/scenes/$sceneId/select/$kind/$generationId',
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> assembleProject(String projectId) async {
    final json = await _request('POST', '/api/projects/$projectId/assemble');
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> insertScene(
    String projectId, {
    String? afterSceneId,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/scenes',
      body: afterSceneId == null ? const {} : {'afterSceneId': afterSceneId},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> deleteScene(String sceneId) async {
    final json = await _request('DELETE', '/api/scenes/$sceneId');
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<DubExportRecord> createDubExport(
    String projectId, {
    required String targetLanguage,
    required String targetLanguageLabel,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/dub-exports',
      body: {
        'targetLanguage': targetLanguage,
        'targetLanguageLabel': targetLanguageLabel,
      },
    );
    return DubExportRecord.fromJson(
      Map<String, dynamic>.from(json['export'] as Map),
    );
  }

  Future<ProjectRecord> generateNativeThumbnail(
    String projectId, {
    required String extraPrompt,
    required String imageModel,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/thumbnail/generate',
      body: {'extraPrompt': extraPrompt, 'imageModel': imageModel},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> regenerateNativeThumbnailImage(
    String projectId, {
    required String extraPrompt,
    required String imageModel,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/thumbnail/regenerate-image',
      body: {'extraPrompt': extraPrompt, 'imageModel': imageModel},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> localizeDubThumbnail(
    String projectId,
    String exportId,
  ) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/dub-exports/$exportId/thumbnail/localize',
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> updateDubThumbnail(
    String projectId,
    String exportId, {
    required Map<String, dynamic> thumbnail,
  }) async {
    final json = await _request(
      'PATCH',
      '/api/projects/$projectId/dub-exports/$exportId/thumbnail',
      body: {'thumbnail': thumbnail},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> regenerateDubThumbnailImage(
    String projectId,
    String exportId, {
    required String extraPrompt,
    required String imageModel,
  }) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/dub-exports/$exportId/thumbnail/regenerate-image',
      body: {'extraPrompt': extraPrompt, 'imageModel': imageModel},
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }

  Future<ProjectRecord> resetDubThumbnail(
    String projectId,
    String exportId,
  ) async {
    final json = await _request(
      'POST',
      '/api/projects/$projectId/dub-exports/$exportId/thumbnail/reset',
    );
    return ProjectRecord.fromJson(
      Map<String, dynamic>.from(json['project'] as Map),
    );
  }
}
