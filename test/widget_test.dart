import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:get/get.dart';

import 'package:news_gen_flutter/controllers/video_generator_controller.dart';
import 'package:news_gen_flutter/main.dart';
import 'package:news_gen_flutter/models/video_generator_models.dart';
import 'package:news_gen_flutter/services/video_generator_api.dart';

class _FakeApi extends VideoGeneratorApi {
  _FakeApi();

  final _workflow = WorkflowRecord.fromJson({
    'id': 'workflow_1',
    'title': 'Demo Workflow',
    'description': 'A reusable template.',
    'autonomyMode': 'can_ask_questions',
    'projectCount': 1,
    'settings': {
      'language': 'en',
      'languageLabel': 'English',
      'voice': 'leo',
      'aspectRatio': '1:1',
      'plannerModel': 'gemini-3-flash-preview',
      'previewImageModel': 'gemini-2.5-flash-image',
      'videoModel': 'bytedance:2@2',
      'autonomyMode': 'can_ask_questions',
    },
  });

  final _project = ProjectRecord.fromJson({
    'id': 'project_1',
    'workflowId': 'workflow_1',
    'workflowTitle': 'Demo Workflow',
    'workflowDescription': 'A reusable template.',
    'workflowAutonomyMode': 'can_ask_questions',
    'title': 'Demo Project',
    'scriptText': 'A short script.',
    'sourceLanguage': 'en',
    'projectLanguage': 'en',
    'workflow': {
      'language': 'en',
      'languageLabel': 'English',
      'voice': 'leo',
      'aspectRatio': '1:1',
      'plannerModel': 'gemini-3-flash-preview',
      'previewImageModel': 'gemini-2.5-flash-image',
      'videoModel': 'bytedance:2@2',
      'autonomyMode': 'can_ask_questions',
    },
    'status': 'draft',
    'sceneCount': 0,
    'createdAt': '2026-03-11T00:00:00.000Z',
    'updatedAt': '2026-03-11T00:00:00.000Z',
    'scenes': [],
    'events': [],
  });

  @override
  Future<AppConfigData> loadConfig() async {
    return AppConfigData.fromJson({
      'defaults': {
        'language': 'en',
        'languageLabel': 'English',
        'voice': 'leo',
        'speechEmotion': '',
        'aspectRatio': '1:1',
        'plannerModel': 'gemini-3-flash-preview',
        'previewImageModel': 'gemini-2.5-flash-image',
        'videoModel': 'bytedance:2@2',
        'autonomyMode': 'can_ask_questions',
      },
      'autonomyModes': [
        {'id': 'can_ask_questions', 'label': 'Can ask questions'},
        {'id': 'act_without_questions', 'label': 'Act without questions'},
      ],
      'aspectRatios': [
        {'id': '1:1', 'label': 'Square 1:1', 'width': 640, 'height': 640},
      ],
      'languages': [
        {'code': 'en', 'label': 'English'},
      ],
      'voiceSuggestions': ['leo', 'una', 'rex', 'ara'],
      'speechEmotionSuggestions': [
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
      ],
      'videoModelSuggestions': ['bytedance:2@2'],
      'imageModelSuggestions': ['gemini-2.5-flash-image'],
    });
  }

  @override
  Future<List<ProjectRecord>> listProjects({String? workflowId}) async => [
    _project,
  ];

  @override
  Future<List<WorkflowRecord>> listWorkflows() async => [_workflow];

  @override
  Future<WorkflowRecord> loadWorkflow(String workflowId) async => _workflow;

  @override
  Future<List<LibraryItem>> loadLibrary({String? kind}) async => const [];

  @override
  Future<ProjectRecord> loadProject(String projectId) async => _project;
}

void main() {
  testWidgets('renders video maker workspace shell', (
    WidgetTester tester,
  ) async {
    Get.testMode = true;
    addTearDown(() => Get.testMode = false);
    addTearDown(() async {
      if (Get.isRegistered<VideoGeneratorController>()) {
        Get.delete<VideoGeneratorController>(force: true);
      }
    });

    tester.view.physicalSize = const Size(1440, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    Get.put(VideoGeneratorController(api: _FakeApi()), permanent: true);

    await tester.pumpWidget(const VideoMakerApp());
    await tester.pumpAndSettle();

    expect(find.text('Content Farmer'), findsOneWidget);
    expect(find.text('Workflow templates'), findsOneWidget);
    expect(find.text('Demo Workflow'), findsOneWidget);
  });
}
